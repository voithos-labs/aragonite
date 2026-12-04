/**
 * Every dispatch path of a block's commands. A chord on a leaf or a container,
 * `EditorInstance.runCommand`, and the "can this run" read all resolve through the same lookup, so
 * a rule that holds however a command was invoked is enforced once. Not in `./commands`:
 * `commands → block-commands` would be an import cycle.
 */
import type { AnyBlockKind } from '../core/nodes';
import type { NodeView } from '../core/node-views';
import type { AnyCommandId } from './command-id';
import type { PluginActivation } from './plugin-activation';
import {
	bindingBeneath,
	resolveBinding,
	resolveKindBinding,
	getCommand,
	canRunGlobalCommand,
	warnDeadKeyCommand,
	isBuiltinCommandId,
	warnSelectionKept,
	AFTER_RANGE_REMOVAL_COMMAND_IDS,
	AFTER_SELECTION_REMOVAL_COMMAND_IDS,
	CROSS_BLOCK_RANGE_COMMAND_IDS,
	INLINE_COMMAND_IDS,
	kindBindsCommand,
	ONE_BLOCK_COMMAND_IDS,
	RANGE_DECLINED_COMMAND_IDS,
	type CommandDispatchPath,
	type GlobalCommandContext,
	type GlobalCommandRun
} from './commands';
import type { KeybindingOverrideMap } from './keybinding-overrides';
import type { KeyBinding } from './keybindings';
import { inlineMarkForCommand } from './inline-construct-policy';
import { tryGetBlockKindDescriptor } from './block-kind-descriptor';
import { isReadingMode, type PresentationMode } from '../presentation-mode';
import type { MarkActivation } from '../decorations/mark-activation';
import type { ContributedCommand } from './editor-contributions';
import { AT_CARET, type CommandRun } from './plugin-command';
import { recordPlacedLookup } from '../perf/instruments';

export type { CommandRun };

// The two ids every block answers the same way, so they resolve here rather than per component.
const MOVE_STEP: Partial<Record<string, -1 | 1>> = { 'block.moveUp': -1, 'block.moveDown': 1 };

/** Every command a key over a range runs after removing it: the built-ins, and each placed value
 *  command whose `overRange` asks for it. */
export function afterRangeRemovalCommands(activation: PluginActivation): Set<AnyCommandId> {
	const ids = new Set<AnyCommandId>(AFTER_RANGE_REMOVAL_COMMAND_IDS);
	for (const entry of activation.contributions?.commands ?? [])
		if (entry.placedBy.size > 0 && removesFirst(entry)) ids.add(entry.id as AnyCommandId);
	return ids;
}

/** What a command at `kind` does over a selection spanning blocks: a built-in in
 *  `AFTER_RANGE_REMOVAL_COMMAND_IDS`, else what its placed value asks. */
export function commandOverRange(
	kind: AnyBlockKind,
	id: AnyCommandId,
	activation: PluginActivation
): 'afterRemoval' | undefined {
	if (AFTER_RANGE_REMOVAL_COMMAND_IDS.has(id)) return 'afterRemoval';
	return placedOverRange(kind, id, activation);
}

/** What a command at `kind` does over a selection inside its block: a built-in in
 *  `AFTER_SELECTION_REMOVAL_COMMAND_IDS`, else a placed value's `overRange`. */
function commandOverSelection(
	kind: AnyBlockKind,
	id: AnyCommandId,
	activation: PluginActivation
): 'afterRemoval' | undefined {
	if (AFTER_SELECTION_REMOVAL_COMMAND_IDS.has(id)) return 'afterRemoval';
	return placedOverRange(kind, id, activation);
}

function placedOverRange(kind: AnyBlockKind, id: AnyCommandId, activation: PluginActivation) {
	const entry = activation.contributions?.placedAt(id, kind);
	return entry && removesFirst(entry) ? ('afterRemoval' as const) : undefined;
}

/** Whether a value command asks a key over a selection to remove it first; else the key runs it on
 *  each covered block its block types place it in. */
export function removesFirst(entry: ContributedCommand): boolean {
	return entry.spec.overRange === 'afterRemoval';
}

/** Whether `id`, run over a selection across blocks, removes it first wherever a block runs it. */
function removesRangeFirst(id: AnyCommandId, activation: PluginActivation): boolean {
	if (AFTER_RANGE_REMOVAL_COMMAND_IDS.has(id)) return true;
	const entry = activation.contributions?.command(id);
	return !!entry && entry.placedBy.size > 0 && removesFirst(entry);
}

/** Whether a block of `kind` runs `id` after a range's removal: its type places `id` as a command
 *  asking for that, or its keymap binds a built-in that does. */
export function runsAfterRangeRemoval(
	kind: AnyBlockKind,
	id: AnyCommandId,
	activation: PluginActivation
): boolean {
	const placed = activation.contributions?.placedAt(id, kind);
	if (placed) return removesFirst(placed);
	return AFTER_RANGE_REMOVAL_COMMAND_IDS.has(id) && kindBindsCommand(kind, id);
}

/** What a block of `kind` does with a built-in id or a mark's toggle: runs what its keymap binds,
 *  but an inline command only where it has inline content, else takes the key and writes nothing. */
export function kindAnswer(kind: AnyBlockKind, id: AnyCommandId): 'runs' | 'taken' | null {
	const bound = kindBindsCommand(kind, id);
	const builtin = isBuiltinCommandId(id);
	// A built-in is looked up in its own set, so a keystroke's command asks no mark registry.
	const inline = builtin ? INLINE_COMMAND_IDS.has(id) : inlineMarkForCommand(id) !== null;
	if (inline && !tryGetBlockKindDescriptor(kind)?.supportsInline) return bound ? 'taken' : null;
	// A plugin's mark is in no keymap, so it runs wherever there is inline content.
	return bound || (inline && !builtin) ? 'runs' : null;
}

// ── Dispatch ─────────────────────────────────────────────────────────────

/**
 * The cross-block handler a range command routes to, injected because this schema module may not
 * import the selection code. Across blocks `canRun` asks whether the handler is reachable, not
 * whether it will act; inside one block it asks whether that block runs the command. An
 * after-removal command is reachable only where the block text would land in runs it.
 */
export interface CrossBlockCommandRouter {
	canRun(id: AnyCommandId): boolean;
	/** `arg` is the binding's or `runCommand`'s argument (a heading's level). */
	run(id: AnyCommandId, arg?: unknown): boolean;
	isActive(id: AnyCommandId): boolean;
}

/**
 * The editor state that decides whether a command may run, whatever invoked it. Getters, never
 * values: they change between one dispatch and the next.
 */
export interface CommandGates {
	getPresentationMode: () => PresentationMode;
	/** The plugins the editor activated: a plugin's command resolves only where it is listed. */
	activation: PluginActivation;
	/** Whether the editor holds the range (`SelectionState.ownsRange`). */
	ownsRange(): boolean;
	/** Whether that range is text inside one block (`SelectionState.rangeInOneBlock`). */
	rangeInOneBlock(): boolean;
	/** Whether the user holds a selected range (`selection/held-selection.ts`), which a command
	 *  that can't remove it warns about. */
	holdsRange(): boolean;
	crossBlockCommands: CrossBlockCommandRouter;
	/** The interactive mark at the caret, which `decorations.activateAtCaret` runs. */
	markActivation: MarkActivation;
	/** Whether an undo or a redo would change the document, which the history commands answer. */
	undoStack: { readonly canUndo: boolean; readonly canRedo: boolean };
}

/** Moves the block at a path one step among its siblings: the editor's reorder action. Resolves to
 *  whether the move landed. */
export interface BlockMover {
	nudgeReorderUnit(path: number[], dir: -1 | 1): Promise<boolean>;
}

/** Everything a chord or `EditorInstance.runCommand` dispatches against, built once per editor so
 *  every dispatch site shares one history, one set of overrides and one error channel. */
export interface CommandDispatchContext extends CommandGates {
	history: GlobalCommandContext['history'];
	keybindingOverrides(): KeybindingOverrideMap | undefined;
	onCommandError: CommandErrorSink;
	/** Runs `block.moveUp` and `block.moveDown` for every block, against the target's path. */
	reorder: BlockMover;
}

export interface KindCommandTarget {
	kind: AnyBlockKind;
	/** The block's own built-in commands. Absent on a block that owns none (a plugin container),
	 *  where a built-in id declines. */
	runCommand?(id: AnyCommandId, arg?: unknown, run?: CommandRun): boolean;
	/** The block's node and path, the block a command its block type places runs on. Absent, such a
	 *  command runs on the nearest block at the caret whose type places it. */
	getBlockPlace?(): { node: NodeView; path: readonly number[] };
	/** Whether the id is toggled on at this block's caret or selection, which a toolbar shows as
	 *  pressed. Absent means the block has no toggle state to report, which reads as inactive. */
	isCommandActive?(id: AnyCommandId): boolean;
	/** Whether a built-in the block runs would act at its caret or selection now. Absent, it would. */
	canRunCommand?(id: AnyCommandId): boolean;
	/** The focused block's path, which `block.moveUp` and `block.moveDown` move. A container a key
	 *  bubbles up to supplies none: the block below it already ran the move. */
	getPath?(): number[];
	/** Runs `run` once a source the block shows is hidden and written, so a move takes the written
	 *  bytes along. Absent runs it at once. */
	afterSourceCommit?(run: () => void): void;
	/** Removes the block's own selection, then runs `run` at the caret that's left, one undo entry
	 *  with the removal; with nothing selected it returns `run`'s answer. Absent runs it at once. */
	afterSelectionRemoved?(run: (removed: boolean) => boolean): boolean;
}

/**
 * A caught plugin command failure, naming the plugin that registered the command; a block command
 * also reports its `kind`. Dispatch hands it to the caller's callback, which routes it to the
 * editor's error event (`origin: 'command'`, `editor-events.ts`), injected so this schema module
 * imports nothing from the editor shell.
 */
export interface CommandErrorReport {
	kind?: AnyBlockKind;
	command: AnyCommandId;
	plugin?: string;
	error: unknown;
}
export type CommandErrorSink = (report: CommandErrorReport) => void;

/** Which level answers an id: `'dead'` is bound but unanswered (and warns), `'no-surface'` has no
 *  block or `runCommand` to reach. */
type BlockLocalResolution =
	| { tier: 'builtin'; target: KindCommandTarget }
	// A key bound to a command the block has nothing to run on, taken so the browser's own never runs.
	| { tier: 'taken' }
	// `asked`: the key's dispatch already had the command's `when` admit the target's block.
	| { tier: 'placed'; target: KindCommandTarget; entry: ContributedCommand; asked?: true }
	| { tier: 'move'; target: KindCommandTarget; path: () => number[]; dir: -1 | 1 }
	| { tier: 'dead' }
	| { tier: 'no-surface' };

type CommandResolution = { tier: 'global'; run: GlobalCommandRun } | BlockLocalResolution;

/**
 * The block-level lookups in dispatch order, the target's block type's command first. A global id
 * resolves as dead here: the leaf already ran it, and a container must never re-fire its undo.
 */
function resolveBlockLocalCommand(
	id: AnyCommandId,
	target: KindCommandTarget | null,
	activation: PluginActivation
): BlockLocalResolution {
	if (!target) return { tier: 'no-surface' };
	return placedAt(id, target, activation) ?? resolveUnplaced(id, target, activation);
}

/** A command the target's block type places in its keys or menu rows, which runs on that block. */
function placedAt(
	id: AnyCommandId,
	target: KindCommandTarget,
	activation: PluginActivation
): BlockLocalResolution | null {
	const entry = placedEntry(id, target.kind, activation);
	return entry ? { tier: 'placed', target, entry } : null;
}

function placedEntry(id: AnyCommandId, kind: AnyBlockKind, activation: PluginActivation) {
	recordPlacedLookup();
	return activation.contributions?.placedAt(id, kind);
}

function resolveUnplaced(
	id: AnyCommandId,
	target: KindCommandTarget,
	activation: PluginActivation
): BlockLocalResolution {
	const marks = marksHere(id, activation);
	if (!marks && getCommand(id, activation)) return { tier: 'dead' };
	const dir = MOVE_STEP[id];
	if (dir && target.getPath) return { tier: 'move', target, path: target.getPath, dir };
	if (!marks && !isBuiltinCommandId(id)) return { tier: 'dead' };
	const answer = target.runCommand ? kindAnswer(target.kind, id) : null;
	if (answer === 'runs') return { tier: 'builtin', target };
	return answer === 'taken' ? { tier: 'taken' } : { tier: 'no-surface' };
}

/** Whether `id` is a plugin mark's toggle in this editor: its own plugins list it and a row names
 *  it. The list is asked first, since every key that runs a command ends here at that one lookup. */
function marksHere(id: AnyCommandId, activation: PluginActivation): boolean {
	return activation.contributions?.command(id) !== undefined && inlineMarkForCommand(id) !== null;
}

/** The full lookup, a command the target's block type places first, then global commands. The
 *  dispatch and the "can this run" read both use it, so a greyed button agrees with its click. */
function resolveCommand(
	id: AnyCommandId,
	target: KindCommandTarget | null,
	activation: PluginActivation,
	// The placed lookup a key's dispatch already made, its entry admitted by `when`.
	read?: ContributedCommand | null
): CommandResolution {
	const placed =
		target &&
		(read === undefined
			? placedAt(id, target, activation)
			: read && { tier: 'placed' as const, target, entry: read, asked: true as const });
	if (placed) return placed;
	// A plugin mark's toggle runs at the block, as Mod+B does, though its plugin lists it.
	const globalRun = !marksHere(id, activation) && getCommand(id, activation);
	if (globalRun) return { tier: 'global', run: globalRun };
	return target ? resolveUnplaced(id, target, activation) : { tier: 'no-surface' };
}

/** Run a resolved block-level command, after removing the block's own selection where the command
 *  asks for that, however it was invoked. */
function runBlockLocalCommand(
	resolved: BlockLocalResolution,
	id: AnyCommandId,
	arg: unknown,
	path: CommandDispatchPath,
	ctx: CommandDispatchContext,
	run: CommandRun
): boolean {
	const target = 'target' in resolved ? resolved.target : null;
	// Under a range the editor holds, the range owns the selection; the block holds none of its own.
	if (!target || ctx.ownsRange() || !commandOverSelection(target.kind, id, ctx.activation)) {
		return runAtCaret(resolved, id, arg, path, ctx, run);
	}
	if (!target.afterSelectionRemoved) {
		warnSelectionKept(target.kind, id, ctx.holdsRange);
		return runAtCaret(resolved, id, arg, path, ctx, run);
	}
	// Asked of the block before its selection goes, as over a range across blocks.
	if (
		resolved.tier === 'placed' &&
		!resolved.asked &&
		!canRunPlaced(resolved.entry, target, arg, ctx.activation)
	)
		return false;
	// Resolved again after the removal, so a plugin's handler reads the block it left.
	return target.afterSelectionRemoved((removed) =>
		runAtCaret(resolveBlockLocalCommand(id, target, ctx.activation), id, arg, path, ctx, {
			afterRemoval: removed || run.afterRemoval
		})
	);
}

/** Run a resolved block-level command, catching and reporting a plugin throw; an id no handler
 *  answers declines with a warning. */
function runAtCaret(
	resolved: BlockLocalResolution,
	id: AnyCommandId,
	arg: unknown,
	path: CommandDispatchPath,
	ctx: CommandDispatchContext,
	run: CommandRun
): boolean {
	switch (resolved.tier) {
		case 'builtin':
			// Called by id, a command that would do nothing says so; a key is still taken.
			if (path === 'door' && resolved.target.canRunCommand?.(id) === false) return false;
			return resolved.target.runCommand?.(id, arg, run) ?? false;
		case 'taken':
			return path === 'chord';
		case 'placed': {
			const { target, entry } = resolved;
			const runIt = (asked: boolean) => runPlaced(entry, target, arg, ctx.activation, run, asked);
			if (!target.afterSourceCommit) return runIt(!!resolved.asked);
			// Run once a shown source is written, so the command reads those bytes; a run put off
			// until then asks `when` again, since the dispatch's answer read the bytes before them.
			let answer = true;
			let now = true;
			target.afterSourceCommit(() => void (answer = runIt(now && !!resolved.asked)));
			now = false;
			return answer;
		}
		case 'move': {
			const { target, path, dir } = resolved;
			const move = () => void ctx.reorder.nudgeReorderUnit(path(), dir);
			if (target.afterSourceCommit) target.afterSourceCommit(move);
			else move();
			return true;
		}
		case 'dead':
			warnDeadKeyCommand(id, path);
			return false;
		case 'no-surface':
			return false;
	}
}

/** A placed command on the block `arg` names, else the target's block, or the nearest placing one
 *  where the target names no node; the table runs it under its plugin, a throw reported. */
function runPlaced(
	entry: ContributedCommand,
	target: KindCommandTarget,
	arg: unknown,
	activation: PluginActivation,
	run: CommandRun,
	asked: boolean
): boolean {
	const contributions = activation.contributions!;
	const place = target.getBlockPlace?.();
	const block = place && contributions.blockOf(place.node, place.path);
	return contributions.runAtKey(entry, block, arg, run, asked);
}

/** {@link runPlaced}'s "can this run" read. */
function canRunPlaced(
	entry: ContributedCommand,
	target: Pick<KindCommandTarget, 'getBlockPlace'>,
	arg: unknown,
	activation: PluginActivation
): boolean {
	const contributions = activation.contributions!;
	const place = target.getBlockPlace?.();
	return contributions.canAtKey(entry, place && contributions.blockOf(place.node, place.path), arg);
}

/** `ranged` travels with the block-level answer because a selection no handler reads is not the
 *  same state as a caret, and only this lookup has already asked the question. */
type RangeRoute =
	| { kind: 'block-local'; ranged: boolean }
	| { kind: 'decline' }
	| { kind: 'cross-block'; router: CrossBlockCommandRouter };

/**
 * While the editor holds a range, a single-block command routes to the range's handler or declines
 * (`RANGE_DECLINED_COMMAND_IDS`); anything else runs on the focused block.
 */
function rangeRouteFor(id: AnyCommandId, gates: CommandGates): RangeRoute {
	// Called directly, not optionally: a caller without the getter throws rather than skipping.
	if (!gates.ownsRange() || runsOnItsBlock(id, gates.rangeInOneBlock()))
		return { kind: 'block-local', ranged: false };
	// An after-removal command run by id over a range across blocks goes the way its key does: the
	// range's handler removes the range, then runs it where typed text would land.
	const rangeForm =
		CROSS_BLOCK_RANGE_COMMAND_IDS.has(id) ||
		marksHere(id, gates.activation) ||
		(!gates.rangeInOneBlock() && removesRangeFirst(id, gates.activation));
	if (rangeForm) {
		const router = gates.crossBlockCommands;
		return router.canRun(id) ? { kind: 'cross-block', router } : { kind: 'decline' };
	}
	return RANGE_DECLINED_COMMAND_IDS.has(id)
		? { kind: 'decline' }
		: { kind: 'block-local', ranged: true };
}

/** The one dispatch keyed by id, which a chord and `EditorInstance.runCommand` both reach. With no
 *  focused block (a null target) only global commands run; reading mode runs none. */
function runResolvedCommand(
	id: AnyCommandId,
	arg: unknown,
	target: KindCommandTarget | null,
	ctx: CommandDispatchContext,
	path: CommandDispatchPath,
	run: CommandRun,
	read?: ContributedCommand | null
): boolean {
	if (isReadingMode(ctx.getPresentationMode)) return false;
	const route = rangeRouteFor(id, ctx);
	if (route.kind === 'decline') return false;
	if (route.kind === 'cross-block') return route.router.run(id, arg);
	const resolved = resolveCommand(id, target, ctx.activation, read);
	if (resolved.tier === 'global') return resolved.run({ ...ctx, arg });
	return runBlockLocalCommand(resolved, id, arg, path, ctx, run);
}

/**
 * The read behind `EditorInstance.canRunCommand`, through the dispatch's own checks and lookup.
 * Silent, since a host may ask on every selection change and must not spend the dead-key warnings.
 */
export function canRunCommandById(
	id: AnyCommandId,
	target: KindCommandTarget | null,
	gates: CommandGates,
	arg?: unknown
): boolean {
	if (isReadingMode(gates.getPresentationMode)) return false;
	const route = rangeRouteFor(id, gates);
	if (route.kind !== 'block-local') return route.kind === 'cross-block';
	const resolved = resolveCommand(id, target, gates.activation);
	if (resolved.tier === 'global') return canRunGlobalCommand(id, gates.activation, gates, arg);
	if (resolved.tier === 'placed')
		return canRunPlaced(resolved.entry, resolved.target, arg, gates.activation);
	if (resolved.tier === 'builtin') return resolved.target.canRunCommand?.(id) ?? true;
	return reachesHandler(resolved);
}

/** A block-level resolution with a handler to run, rather than one that declines. */
function reachesHandler(resolved: BlockLocalResolution): boolean {
	const { tier } = resolved;
	return tier === 'builtin' || tier === 'placed' || tier === 'move';
}

/** The read behind `EditorInstance.isCommandActive`: state, not permission, so a disabled button
 *  may still show pressed. Whoever would run the command answers. */
export function isCommandActiveById(
	id: AnyCommandId,
	target: KindCommandTarget | null,
	gates: CommandGates
): boolean {
	const route = rangeRouteFor(id, gates);
	if (route.kind === 'cross-block') return route.router.isActive(id);
	// A selection no handler reads has no pressed state: the focused block only holds a resting
	// caret, whose bytes are not the ones the command would rewrite.
	if (route.kind === 'decline' || route.ranged) return false;
	return target?.isCommandActive?.(id) ?? false;
}

/** The `EditorInstance.runCommand` entry point: an id with no keystroke behind it. A command run
 *  once a range's removal landed says so in `run`. */
export function runCommandById(
	id: AnyCommandId,
	arg: unknown,
	target: KindCommandTarget | null,
	ctx: CommandDispatchContext,
	run: CommandRun = AT_CARET
): boolean {
	return runResolvedCommand(id, arg, target, ctx, 'door', run);
}

/** Chord dispatch on the focused leaf: an editable block, or a container's title row. A key that
 *  runs after a range's removal says so in `run`. */
export function dispatchKeyCommand(
	chord: string,
	target: KindCommandTarget,
	ctx: CommandDispatchContext,
	run: CommandRun = AT_CARET
): boolean {
	const key = leafKey(chord, target, ctx, run);
	if (!key || leftUnderLiveRange(key.binding.command, target.kind, ctx)) return false;
	const { command, arg } = key.binding;
	return runResolvedCommand(command, arg, target, ctx, 'chord', run, key.placed);
}

/** What `chord` names at the focused leaf, read by its dispatch and its claim alike: the block
 *  type's own command, or what the key does unbound where that command's `when` refuses. */
export function leafKeyBinding(
	chord: string,
	target: Pick<KindCommandTarget, 'kind' | 'getBlockPlace'>,
	ctx: Pick<CommandDispatchContext, 'keybindingOverrides' | 'activation'>,
	run: CommandRun = AT_CARET
): KeyBinding | null {
	return leafKey(chord, target, ctx, run)?.binding ?? null;
}

/** {@link leafKeyBinding}'s read, keeping the placed lookup it made for the binding's command (an
 *  entry `when` admitted, or null for none) so the dispatch makes neither again. */
function leafKey(
	chord: string,
	target: Pick<KindCommandTarget, 'kind' | 'getBlockPlace'>,
	ctx: Pick<CommandDispatchContext, 'keybindingOverrides' | 'activation'>,
	run: CommandRun
): { binding: KeyBinding; placed?: ContributedCommand | null } | null {
	const bound = resolveBinding(chord, target.kind, ctx.keybindingOverrides(), ctx.activation);
	// After a removal the landing already asked `when`, before it, and that answer stands.
	if (!bound || run.afterRemoval) return bound && { binding: bound };
	const entry = placedEntry(bound.command, target.kind, ctx.activation);
	if (!entry || canRunPlaced(entry, target, bound.arg, ctx.activation))
		return { binding: bound, placed: entry ?? null };
	const beneath = bindingBeneath(chord, target.kind, bound.command, ctx.activation);
	return beneath && { binding: beneath };
}

function refusedAt(
	binding: KeyBinding,
	target: Pick<KindCommandTarget, 'kind' | 'getBlockPlace'>,
	activation: PluginActivation
): boolean {
	const entry = placedEntry(binding.command, target.kind, activation);
	return !!entry && !canRunPlaced(entry, target, binding.arg, activation);
}

/** Whether the focused leaf's chord dispatch would run `id` at `kind` now, short of running it. */
export function leafKeyCommandRuns(id: AnyCommandId, kind: AnyBlockKind, gates: CommandGates) {
	if (isReadingMode(gates.getPresentationMode) || leftUnderLiveRange(id, kind, gates)) return false;
	return rangeRouteFor(id, gates).kind !== 'decline';
}

/** A command meant to run once a range is removed, reached by a key the range didn't claim (the
 *  block it would land in binds the key otherwise): run here, it would write under the live range. */
function leftUnderLiveRange(id: AnyCommandId, kind: AnyBlockKind, gates: CommandGates): boolean {
	if (!gates.ownsRange() || runsOnItsBlock(id, gates.rangeInOneBlock())) return false;
	return commandOverRange(kind, id, gates.activation) !== undefined;
}

/** A link or a heading level over a range the editor holds inside one block runs on that block, as
 *  over the browser's own range there. */
export function runsOnItsBlock(id: AnyCommandId, rangeInOneBlock: boolean): boolean {
	return rangeInOneBlock && ONE_BLOCK_COMMAND_IDS.has(id);
}

/** A chord at a container, against its kind's bindings only: undo/redo and the range commands
 *  belong to the focused leaf and would otherwise fire twice. Null where the container runs none. */
function resolveKindChord(chord: string, target: KindCommandTarget, ctx: CommandDispatchContext) {
	const binding = resolveKindBinding(chord, target.kind, ctx.keybindingOverrides());
	if (!binding || isReadingMode(ctx.getPresentationMode)) return null;
	if (leftUnderLiveRange(binding.command, target.kind, ctx)) return null;
	if (rangeRouteFor(binding.command, ctx).kind !== 'block-local') return null;
	// A type's own command its `when` refuses passes the key on, to the next container out or the page.
	if (refusedAt(binding, target, ctx.activation)) return null;
	return { binding, resolved: resolveBlockLocalCommand(binding.command, target, ctx.activation) };
}

/** Whether `dispatchKindCommand` would run a command for `chord` at `target`, short of running it. */
export function kindChordRuns(
	chord: string,
	target: KindCommandTarget,
	ctx: CommandDispatchContext
): boolean {
	const found = resolveKindChord(chord, target, ctx);
	return !!found && reachesHandler(found.resolved);
}

/** Dispatch for a chord at a container, through the lookup `kindChordRuns` reads. */
export function dispatchKindCommand(
	chord: string,
	target: KindCommandTarget,
	ctx: CommandDispatchContext
): boolean {
	const found = resolveKindChord(chord, target, ctx);
	if (!found) return false;
	const { binding, resolved } = found;
	return runBlockLocalCommand(resolved, binding.command, binding.arg, 'chord', ctx, AT_CARET);
}
