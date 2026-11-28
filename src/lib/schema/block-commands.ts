/**
 * The `(kind, id) → handler` registry of block commands and every dispatch path over it. A chord
 * on a leaf or a container, `EditorInstance.runCommand`, and the "can this run" read all resolve
 * through the same lookup, so a rule that holds however a command was invoked is enforced once.
 * Register-once, throw on duplicate. Not in `./commands`: `commands → block-commands → command-id`
 * would be an import cycle.
 */
import type { AnyBlockKind } from '../core/nodes';
import type { NodeView } from '../core/node-views';
import { mintCommandId, type AnyCommandId, type PluginCommandId } from './command-id';
import type { PluginActivation } from './plugin-activation';
import { createPluginRegistry } from './plugin-registry';
import {
	resolveBinding,
	resolveKindBinding,
	getCommand,
	canRunGlobalCommand,
	warnDeadKeyCommand,
	isBuiltinCommandId,
	runPluginCommand,
	warnSelectionKept,
	AFTER_RANGE_REMOVAL_COMMAND_IDS,
	AFTER_SELECTION_REMOVAL_COMMAND_IDS,
	CROSS_BLOCK_RANGE_COMMAND_IDS,
	kindKeymap,
	ONE_BLOCK_COMMAND_IDS,
	RANGE_DECLINED_COMMAND_IDS,
	type CommandDispatchPath,
	type GlobalCommandContext,
	type GlobalCommandRun
} from './commands';
import type { KeybindingOverrideMap } from './keybinding-overrides';
import { inlineMarkForCommand } from './inline-construct-policy';
import { pluginEditorFor, type EditorContext } from './plugin-install';
import { isReadingMode, type PresentationMode } from '../presentation-mode';
import type { MarkActivation } from '../decorations/mark-activation';
import type { ContributedCommand } from './editor-contributions';
import { AT_CARET, type CommandRun } from './plugin-command';
import { recordPlacedLookup } from '../perf/instruments';

export interface BlockCommandContext extends CommandRun {
	/** A read-only view of the node; a command changes it through one of the writes below. */
	node: NodeView;
	arg: unknown;
	/** A container's metadata patch, which the editor writes into its bytes. A leaf's
	 *  metadata comes from its bytes, so on a leaf this writes nothing and reports an error. */
	updateMetadata(patch: Record<string, unknown>): void;
	/** Rewrite the block's bytes as one undo entry; the parse derives its kind and metadata. Being
	 *  replaced by `Draft`, once a draft can write a block inside a container without its markers. */
	replaceRaw(raw: string): void;
	/**
	 * The mounted component's view-state hooks, cast by the plugin to its own type. `undefined`
	 * when no component is mounted, and a handler must then decline cleanly.
	 */
	hooks?: unknown;
	/** The dispatching editor's `EditorContext` for the plugin that registered the command.
	 *  Undefined when the dispatch is not wired to an editor instance. */
	editor?: EditorContext;
}

export type { CommandRun };

export type BlockCommandHandler = (ctx: BlockCommandContext) => boolean;

/** How a block command behaves over a selection. `'afterRemoval'` removes the selection first:
 *  `overRange`, over a selection spanning blocks by a key bound to the command, then runs it where
 *  text typed over the selection would land; `overSelection`, over one inside the command's own
 *  block however it runs, at the caret the removal leaves. A line-break command wants both. */
export interface BlockCommandOptions {
	overRange?: 'afterRemoval';
	overSelection?: 'afterRemoval';
}

/** What the focused block supplies; the dispatch adds the argument and the editor context. */
export type BlockCommandTarget = Omit<BlockCommandContext, 'arg' | 'editor' | 'afterRemoval'>;

/** The writes of the list holding a block, which its command context reaches at its index. */
export interface BlockCommandWrites {
	updateBlockMetadata(index: number, patch: Record<string, unknown>): Promise<boolean>;
	replaceRaw(index: number, raw: string, caret?: number): Promise<boolean>;
}

/** The command target a leaf and a container both hand the dispatch, read live so a node swap is
 *  seen; `getCaret` is a leaf's caret in its bytes, which `replaceRaw` keeps on its text. */
export function blockCommandTarget(
	block: { getNode(): NodeView; getIndex(): number; commandHooks?: () => unknown },
	writes: BlockCommandWrites,
	getCaret?: () => number | null
): BlockCommandTarget {
	return {
		node: block.getNode(),
		updateMetadata: (patch) => void writes.updateBlockMetadata(block.getIndex(), patch),
		replaceRaw: (raw) => void writes.replaceRaw(block.getIndex(), raw, getCaret?.() ?? undefined),
		hooks: block.commandHooks?.()
	};
}

interface RegisteredBlockCommand {
	id: PluginCommandId;
	handler: BlockCommandHandler;
	options: BlockCommandOptions;
}

const blockCommands = createPluginRegistry<string, RegisteredBlockCommand>({
	label: 'registerBlockCommand',
	isBuiltin: () => false
});

const compositeKey = (kind: AnyBlockKind, id: string): string => `${kind} ${id}`;

// The two ids every block answers the same way, so they resolve here rather than per component.
const MOVE_STEP: Partial<Record<string, -1 | 1>> = { 'block.moveUp': -1, 'block.moveDown': 1 };

/**
 * A duplicate `(kind, name)` reports as a register-once conflict, not an id collision, and the
 * name is validated before the handler is stored, so an invalid name leaves no orphaned handler.
 */
export function registerBlockCommand(
	kind: AnyBlockKind,
	name: string,
	handler: BlockCommandHandler,
	options: BlockCommandOptions = {}
): PluginCommandId {
	const key = compositeKey(kind, name);
	// A taken key throws here, or on a dev server replaces the handler under the id it already has.
	const id = blockCommands.has(key) ? (name as PluginCommandId) : mintCommandId(name);
	blockCommands.register(
		key,
		{ id, handler, options },
		`registerBlockCommand: (${kind}, ${name}) is already registered — block commands are register-once`
	);
	return id;
}

/** The handler where `activation` resolves the plugin that registered it. */
export function getBlockCommand(
	kind: AnyBlockKind,
	id: AnyCommandId,
	activation: PluginActivation
): BlockCommandHandler | undefined {
	return blockCommands.get(compositeKey(kind, id), activation)?.handler;
}

/** Every command a key over a range runs after removing it: the built-ins, each plugin command
 *  registered with `overRange`, and each placed value command whose `overRange` asks for it. */
export function afterRangeRemovalCommands(activation: PluginActivation): Set<AnyCommandId> {
	const ids = new Set<AnyCommandId>(AFTER_RANGE_REMOVAL_COMMAND_IDS);
	for (const [, entry] of blockCommands.entries(activation))
		if (entry.options.overRange) ids.add(entry.id);
	for (const entry of activation.contributions?.commands ?? [])
		if (entry.placedBy.size > 0 && removesFirst(entry)) ids.add(entry.id as PluginCommandId);
	return ids;
}

/** What a command at `kind` does over a selection spanning blocks: a built-in in
 *  `AFTER_RANGE_REMOVAL_COMMAND_IDS`, else what its registration or its placed value asks. */
export function commandOverRange(
	kind: AnyBlockKind,
	id: AnyCommandId,
	activation: PluginActivation
): BlockCommandOptions['overRange'] {
	if (AFTER_RANGE_REMOVAL_COMMAND_IDS.has(id)) return 'afterRemoval';
	return (
		blockCommands.get(compositeKey(kind, id), activation)?.options.overRange ??
		placedOverRange(kind, id, activation)
	);
}

/** What a command at `kind` does over a selection inside its block: a built-in in
 *  `AFTER_SELECTION_REMOVAL_COMMAND_IDS`, else `overSelection`, or a placed value's `overRange`. */
function commandOverSelection(
	kind: AnyBlockKind,
	id: AnyCommandId,
	activation: PluginActivation
): BlockCommandOptions['overSelection'] {
	if (AFTER_SELECTION_REMOVAL_COMMAND_IDS.has(id)) return 'afterRemoval';
	return (
		blockCommands.get(compositeKey(kind, id), activation)?.options.overSelection ??
		placedOverRange(kind, id, activation)
	);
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
	return (
		AFTER_RANGE_REMOVAL_COMMAND_IDS.has(id) &&
		kindKeymap(kind).some((binding) => binding.command === id)
	);
}

// ── Dispatch ─────────────────────────────────────────────────────────────

/**
 * The cross-block handler a range command routes to, injected because this schema module may not
 * import the selection code. `canRun` asks whether the handler is reachable, not whether it will
 * act: a keypress whose range reaches no block still consumes the chord and writes nothing. An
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
	pluginEditor: GlobalCommandContext['pluginEditor'];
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
	// What a plugin block command runs against, supplied by the focused block; without it no
	// plugin command resolves, and both dispatch and the "can this run" read fall to `runCommand`.
	getCommandContext?(): BlockCommandTarget;
	/** The block's node and path, the block a command its block type places runs on. Absent, such a
	 *  command runs on the nearest block at the caret whose type places it. */
	getBlockPlace?(): { node: NodeView; path: readonly number[] };
	/** Whether the id is toggled on at this block's caret or selection, which a toolbar shows as
	 *  pressed. Absent means the block has no toggle state to report, which reads as inactive. */
	isCommandActive?(id: AnyCommandId): boolean;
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
 *  block or `runCommand` to reach, `'unlisted'` is a plugin command this editor left inactive. */
type BlockLocalResolution =
	| {
			tier: 'minted';
			target: KindCommandTarget;
			handler: BlockCommandHandler;
			context: BlockCommandTarget;
			/** The plugin whose setup registered the handler, whose editor context it runs with. */
			owner: string | null;
	  }
	| { tier: 'builtin'; target: KindCommandTarget }
	| { tier: 'placed'; target: KindCommandTarget; entry: ContributedCommand }
	| { tier: 'move'; target: KindCommandTarget; path: () => number[]; dir: -1 | 1 }
	| { tier: 'dead' }
	| { tier: 'no-surface' }
	| { tier: 'unlisted' };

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
	recordPlacedLookup();
	const entry = activation.contributions?.placedAt(id, target.kind);
	return entry ? { tier: 'placed', target, entry } : null;
}

function resolveUnplaced(
	id: AnyCommandId,
	target: KindCommandTarget,
	activation: PluginActivation
): BlockLocalResolution {
	const marks = marksHere(id, activation);
	if (!marks && getCommand(id, activation)) return { tier: 'dead' };
	const handler = getBlockCommand(target.kind, id, activation);
	// A context is built only where a handler matched, so a built-in id costs nothing extra on the
	// read a host may run per selection change.
	const context = handler ? target.getCommandContext?.() : undefined;
	if (handler && context) {
		const owner = blockCommands.ownerOf(compositeKey(target.kind, id));
		return { tier: 'minted', target, handler, context, owner };
	}
	const dir = MOVE_STEP[id];
	if (dir && target.getPath) return { tier: 'move', target, path: target.getPath, dir };
	if (marks || isBuiltinCommandId(id)) {
		return target.runCommand ? { tier: 'builtin', target } : { tier: 'no-surface' };
	}
	const installedElsewhere = blockCommands.has(compositeKey(target.kind, id));
	return installedElsewhere && !handler ? { tier: 'unlisted' } : { tier: 'dead' };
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
	activation: PluginActivation
): CommandResolution {
	const placed = target && placedAt(id, target, activation);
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
		case 'minted': {
			const { target } = resolved;
			if (!target.afterSourceCommit) return runMinted(resolved, id, arg, ctx, run);
			// Resolved again once a shown source is written, so the handler reads those bytes. A
			// handler that runs later has already had the key, whatever it answers.
			let answer = true;
			target.afterSourceCommit(() => {
				const written = resolveBlockLocalCommand(id, target, ctx.activation);
				answer = written.tier === 'minted' && runMinted(written, id, arg, ctx, run);
			});
			return answer;
		}
		case 'builtin':
			return resolved.target.runCommand?.(id, arg, run) ?? false;
		case 'placed': {
			const { target, entry } = resolved;
			// Run once a shown source is written, so the command reads those bytes.
			const runIt = () => runPlaced(entry, target, arg, ctx.activation, run);
			if (!target.afterSourceCommit) return runIt();
			let answer = true;
			target.afterSourceCommit(() => void (answer = runIt()));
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
		case 'unlisted':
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
	run: CommandRun
): boolean {
	const contributions = activation.contributions!;
	const place = target.getBlockPlace?.();
	const block = place && contributions.blockOf(place.node, place.path);
	return contributions.runAtKey(entry, block, arg, run);
}

/** {@link runPlaced}'s "can this run" read. */
function canRunPlaced(
	entry: ContributedCommand,
	target: KindCommandTarget,
	arg: unknown,
	activation: PluginActivation
): boolean {
	const contributions = activation.contributions!;
	const place = target.getBlockPlace?.();
	return contributions.canAtKey(entry, place && contributions.blockOf(place.node, place.path), arg);
}

/** A plugin's handler under its own editor context, a throw caught and reported. */
function runMinted(
	resolved: Extract<BlockLocalResolution, { tier: 'minted' }>,
	id: AnyCommandId,
	arg: unknown,
	ctx: CommandDispatchContext,
	run: CommandRun
): boolean {
	const { owner, handler, context, target } = resolved;
	const editor = pluginEditorFor(ctx.pluginEditor, owner);
	return runPluginCommand(owner, { kind: target.kind, command: id }, ctx.onCommandError, () =>
		handler({ ...context, editor, arg, afterRemoval: run.afterRemoval })
	);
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
	// An after-removal command run by id over a range goes the way its key does: the range's handler
	// removes the range, then runs it where typed text would land.
	const rangeForm =
		CROSS_BLOCK_RANGE_COMMAND_IDS.has(id) ||
		marksHere(id, gates.activation) ||
		removesRangeFirst(id, gates.activation);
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
	run: CommandRun
): boolean {
	if (isReadingMode(ctx.getPresentationMode)) return false;
	const route = rangeRouteFor(id, ctx);
	if (route.kind === 'decline') return false;
	if (route.kind === 'cross-block') return route.router.run(id, arg);
	const resolved = resolveCommand(id, target, ctx.activation);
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
	return reachesHandler(resolved);
}

/** A block-level resolution with a handler to run, rather than one that declines. */
function reachesHandler(resolved: BlockLocalResolution): boolean {
	const { tier } = resolved;
	return tier === 'minted' || tier === 'builtin' || tier === 'placed' || tier === 'move';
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
	const binding = resolveBinding(chord, target.kind, ctx.keybindingOverrides(), ctx.activation);
	if (!binding || leftUnderLiveRange(binding.command, target.kind, ctx)) return false;
	return runResolvedCommand(binding.command, binding.arg, target, ctx, 'chord', run);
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
	return { binding, resolved: resolveBlockLocalCommand(binding.command, target, ctx.activation) };
}

/** Whether `dispatchKindCommand` would reach a handler for `chord` at `target`, short of running it. */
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
