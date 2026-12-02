/** The keydown and compositionstart half of cross-block dispatch. */

import type { CrossBlockDispatchContext } from './dispatch';
import type { AnyBlockKind, Document } from '../../core/nodes';
import { heldInLeaf, kindOfPath, replaceRange, replaceWidget } from './range-replace';
import {
	bindsAfterRemoval,
	cellLandingKind,
	landingAt,
	landingBeneath,
	refusedAtLanding,
	type LandingCommand
} from './range-removal';
import { overRangeAnswer, placeKind, type PlaceAnswer } from './range-paste';
import { headingOverRange } from './format-toggle';
import { spannedKinds, type HeadingLevelAt } from './format-range';
import { headingLevelOf } from '../../tree-operations/heading-level';
import { bindsIndentAt, coversIndentBinding, indentFormsFor, indentRange } from './range-indent';
import { coverRange, rangeCoverage } from '../range-coverage';
import type { SelectionState } from '../selection-state.svelte';
import { blockNodeAt } from '../../tree-operations/node-primitives';
import { isReadingMode } from '../../presentation-mode';
import { usesMacEditingConventions } from '../../schema/platform-conventions';
import {
	caretEdgeKey,
	eventToChord,
	isSelectAllChord,
	pageKey,
	typesCharacter
} from '../../schema/keybindings';
import {
	commandOverRange,
	dispatchKeyCommand,
	removesFirst,
	runsAfterRangeRemoval,
	runsOnItsBlock,
	type CommandDispatchContext
} from '../../schema/block-commands';
import type { ContributedCommand } from '../../schema/editor-contributions';
import {
	chordsBoundTo,
	commandForKey,
	containerMayBind,
	resolveBinding,
	resolveKindBinding
} from '../../schema/commands';
import type { AnyCommandId } from '../../schema/command-id';
import { rangeIndentCommands } from '../../schema/range-indent-forms';
import {
	collapseCrossBlock,
	extendFocusToDocEdge,
	extendByPage,
	moveByPage,
	extendRangeByArrow,
	extendToLineEdge,
	selectWholeDocument
} from '../keyboard-extend';
import type { ArrowKey } from '../table-rect-extend';
import { applySurfaceContentRange, type RangeCaretDeps } from '../native-bridge';
import { rawSelectionIn, readNativeSelection } from '../../browser/selection-read';
import type { RawRange } from '../../browser/offsets';
import { selectInBlock } from '../place-caret';
import { returnBlockRangeToBrowser } from '../finger-takeover';

// ── Public API ─────────────────────────────────────────────────────────────

/** What a composition's start found: a selection the replace took, none, or a range the editor
 *  holds inside the starting block, which that block composes over itself. */
export type CompositionClaim =
	'claimed' | 'declined' | { composeOver: { start: number; end: number } };

export interface CrossBlockKeydown {
	handleKeyDown(e: KeyboardEvent): Promise<boolean>;
	/** `seated`: the starting block can compose over a range it doesn't hold natively. */
	handleCompositionStart(seated: boolean): CompositionClaim;
	handleCompositionEnd(): void;
}

export function createCrossBlockKeydown(ctx: CrossBlockDispatchContext): CrossBlockKeydown {
	return {
		handleKeyDown: (e) => handleKeyDown(ctx, e),
		handleCompositionStart: (seated) => handleCompositionStart(ctx, seated),
		// The composition's own write is done, so a later write never joins its removal.
		handleCompositionEnd: () => ctx.controller.endContinuedBurst()
	};
}

/** What a keypress resolves to at the block at `getMyPath`, or at global scope with none. */
export function commandAtBlock(
	e: KeyboardEvent,
	ctx: Pick<CrossBlockDispatchContext, 'getDoc' | 'getMyPath' | 'commands'>
): AnyCommandId | null {
	const kind = blockNodeAt(ctx.getDoc(), ctx.getMyPath())?.kind ?? null;
	return commandForKey(e, kind, ctx.commands);
}

// ── Keydown ────────────────────────────────────────────────────────────────

async function handleKeyDown(ctx: CrossBlockDispatchContext, e: KeyboardEvent): Promise<boolean> {
	const { selection } = ctx;
	// Reading mode leaves Tab to the page's focus walk, over a range too.
	if (isTabKey(e) && isReadingMode(ctx.reading.mode)) return false;

	// Before the dispatch, since every branch below can consume the key and the collapse and
	// extend branches commit nothing that would update the caret memory.
	ctx.caretMemory.noteKey(e, commandAtBlock(e, ctx));

	// The doc-edge and page extends behave the same from a caret and from a range, so they run
	// before the split.
	const edge = caretEdgeKey(e);
	if (edge?.to === 'doc') return handleDocEdgeExtend(ctx, e, edge.side);
	const page = pageKey(e);
	if (page?.extend) return handlePageExtend(ctx, e, page.direction);
	if (page) return handlePageMove(ctx, e, page.direction);

	if (selection.ownsRange) {
		const handled = await handleCrossBlockActive(ctx, e);
		if (handled) return true;
	} else if (takesIdleTab(ctx, e)) {
		e.preventDefault();
		return true;
	}

	return handleCrossBlockEntry(ctx, e);
}

/** A key as the range reads it: a keydown, or the one a line break with no key stands for. */
type RangeKey = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

/** Keystroke dispatch while cross-block mode is already active. */
async function handleCrossBlockActive(
	ctx: CrossBlockDispatchContext,
	e: KeyboardEvent
): Promise<boolean> {
	const el = ctx.getEl();
	if (!el) return false;
	// Ctrl+C and Ctrl+X have no role: the copy and cut events write the clipboard synchronously.
	const role = rangeKeyRole(e, ctx);
	if (role === null) return false;
	// A keyboard's range inside one block is the browser's (G1.170); the editor's own step is a block.
	if (role === 'extend') {
		const { anchor } = ctx.selection;
		const blockEl = anchor && ctx.getBlockElByPath(anchor.path);
		if (returnBlockRangeToBrowser(ctx.selection, ctx.caretWriter, blockEl ?? null)) return false;
	}
	e.preventDefault();
	await runRangeKey(ctx, e, role, el);
	return true;
}

/** A line break that came as input over the range, run as its key: the key's role, else the
 *  keymap of the block it lands in, else a break where text over the range would go. */
export async function breakAsKey(
	ctx: CrossBlockDispatchContext,
	paragraph: boolean
): Promise<void> {
	const e: RangeKey = {
		key: 'Enter',
		shiftKey: !paragraph,
		ctrlKey: false,
		metaKey: false,
		altKey: false
	};
	const role = rangeKeyRole(e, ctx);
	const el = ctx.getEl();
	if (role !== null && el) return runRangeKey(ctx, e, role, el);
	// The block's keymap declining leaves its key's default, which is this break.
	if (boundCommand(e, ctx) && (await dispatchOverRange(ctx, e, ctx.getMyPath()))) return;
	await replaceRange(ctx, { kind: 'break', chord: paragraph ? 'Enter' : 'Shift+Enter' });
}

/** What the range does with a key it claimed in `role`. */
async function runRangeKey(
	ctx: CrossBlockDispatchContext,
	e: RangeKey,
	role: RangeKeyRole,
	el: HTMLElement
): Promise<void> {
	const doc = ctx.getDoc();

	// Reading mode consumes every key that writes, and still extends, collapses and selects all.
	switch (role) {
		case 'delete':
			if (!isReadingMode(ctx.reading.mode)) {
				await replaceRange(ctx, { kind: 'none', gesture: e.key as 'Backspace' | 'Delete' });
			}
			return;
		case 'rewrite':
			if (!isReadingMode(ctx.reading.mode)) await dispatchOverRange(ctx, e, ctx.getMyPath());
			return;
		case 'indent':
			if (!isReadingMode(ctx.reading.mode)) await indentRange(ctx, e);
			return;
		case 'heading': {
			const chord = eventToChord(e);
			if (chord && !isReadingMode(ctx.reading.mode)) await headingOver(ctx, chord);
			return;
		}
		case 'eachBlock':
			if (!isReadingMode(ctx.reading.mode))
				ctx.commands.activation.contributions?.runEach(eachBlockCommands(e, ctx), undefined);
			return;
		case 'command': {
			const chord = eventToChord(e);
			if (chord && !isReadingMode(ctx.reading.mode)) {
				const place = placesByEvent.get(e) ?? null;
				const run = landingsByEvent.get(e) ?? { chord };
				await replaceRange(ctx, { kind: 'command', run, place });
			}
			return;
		}
		case 'type':
			if (!isReadingMode(ctx.reading.mode)) {
				await replaceRange(ctx, { kind: 'text', text: e.key });
			}
			return;
		case 'extend':
			extendRangeByArrow(ctx, el, e.key as ArrowKey);
			return;
		case 'lineEdge': {
			const edge = caretEdgeKey(e);
			const focus = ctx.selection.focus;
			if (!edge || !focus) return;
			// The end can have scrolled out of the rendered window since the key that last moved it.
			await ctx.caretLanding.mount(focus.path);
			const focusEl = ctx.getBlockElByPath(focus.path);
			if (focusEl) extendToLineEdge(ctx, focusEl, edge.side);
			return;
		}
		case 'collapse': {
			const toEnd = e.key === 'ArrowRight' || e.key === 'ArrowDown';
			const to = toEnd ? 'end' : 'start';
			await collapseCrossBlock(ctx.selection, ctx.caretWriter, to, doc, ctx.caretLanding.restore);
			return;
		}
		case 'selectAll':
			selectWholeDocument(ctx.selection, doc, rangeCaretDeps(ctx));
			return;
	}
}

/** The entry branch: chords that start a selection from a collapsed caret. */
async function handleCrossBlockEntry(
	ctx: CrossBlockDispatchContext,
	e: KeyboardEvent
): Promise<boolean> {
	const el = ctx.getEl();
	if (!el) return false;
	const { selection, caretWriter: writer, getDoc } = ctx;

	if (isSelectAllChord(e)) {
		e.preventDefault();
		// The block's text first, unless selecting it would change nothing, so every press shows.
		const inBlock = selection.selectAllCount === 0 && !holdsBlockText(ctx, el);
		// Ended before the count moves, since ending a selected widget restarts the run.
		selection.batch(() => {
			if (inBlock) selectInBlock(selection, writer, () => applySurfaceContentRange(writer, el));
			selection.incrementSelectAllCount();
		});
		if (!inBlock) selectWholeDocument(selection, getDoc(), rangeCaretDeps(ctx));
		return true;
	}

	return false;
}

/** Whether the selection already holds every offset a caret reaches in the block, as a caret in an
 *  empty block does. True where there is no block, as at the editor root. */
function holdsBlockText(ctx: CrossBlockDispatchContext, el: HTMLElement): boolean {
	const bounds = ctx.caretBounds();
	if (!bounds) return true;
	const held = heldRangeIn(ctx.selection, el);
	return held !== null && held.start <= bounds.start && held.end >= bounds.end;
}

/** The selection in the block's raw offsets: a finger's range the editor holds, else the browser's. */
function heldRangeIn(selection: SelectionState, el: HTMLElement): RawRange | null {
	if (selection.ownsRange) {
		const { start, end } = selection;
		return start && end ? { start: start.offset, end: end.offset } : null;
	}
	const live = rawSelectionIn(el);
	return live?.start != null && live.end != null ? { start: live.start, end: live.end } : null;
}

// ── Keydown Helpers ───────────────────────────────────────────────────────

/** What parks the caret for the range a key leaves; the root takes focus where neither end has text. */
function rangeCaretDeps(ctx: CrossBlockDispatchContext): RangeCaretDeps {
	return {
		caretWriter: ctx.caretWriter,
		getBlockElByPath: ctx.getBlockElByPath,
		withoutCaret: ctx.getEditorRoot
	};
}

/** Tab over a selection inside one block, where neither the block nor one holding it binds the key
 *  to an indent: taken for nothing, as over a range. */
function takesIdleTab(ctx: CrossBlockDispatchContext, e: KeyboardEvent): boolean {
	if (!isTabKey(e)) return false;
	const el = ctx.getEl();
	const live = readNativeSelection();
	if (!el || !live || live.collapsed) return false;
	if (!el.contains(live.anchor.node) || !el.contains(live.focus.node)) return false;
	return !bindsIndentAt(ctx.getDoc(), ctx.getMyPath(), indentFormsFor(e, ctx.commands));
}

/** Resolves a swallowed format chord against the kind of the block that took the key, as a
 *  single-block keystroke would, so a consumer's rebinding reaches the same handler. */
async function dispatchOverRange(
	ctx: CrossBlockDispatchContext,
	e: RangeKey,
	path: number[]
): Promise<boolean> {
	const chord = eventToChord(e);
	if (!chord) return false;
	const surface = await ctx.caretLanding.mount(path);
	return dispatchKeyCommand(
		chord,
		// The block may have no `runCommand` of its own; the range's handler is reached in the
		// dispatcher ahead of any per-block `runCommand`, so an absent one is not a decline.
		{
			kind: kindOfPath(path, ctx.getDoc()),
			runCommand: (id, arg) => surface?.runCommand?.(id, arg) ?? false,
			getPath: () => path
		},
		ctx.commands
	);
}

/** The command the key runs in the keymap of the block it runs in: for a key run after a removal,
 *  the block at the core's place for text (a table's cell over cells); else the range's focus. */
function boundCommand(
	e: RangeKey,
	reads: RangeKeyReads
): { kind: AnyBlockKind; command: AnyCommandId } | null {
	const chord = eventToChord(e);
	const { anchor, focus } = reads.selection;
	if (!chord || !anchor || !focus) return null;
	const doc = reads.getDoc();
	if (!bindsAfterRemoval(chord, reads.commands)) {
		const kind = blockNodeAt(doc, focus.path)?.kind ?? null;
		const command = commandForKey(e, kind, reads.commands);
		return kind && command ? { kind, command } : null;
	}
	const { over, kind } = landingPlace(reads);
	if (over) placesByEvent.set(e, over);
	// The place binding no key is a break input's to answer.
	const command = kind && commandForKey(e, kind, reads.commands);
	return kind && command ? { kind, command } : null;
}

/** Where text typed over the range would land: the core's place and its block's kind, or a table
 *  cell's kind, the one range with no place for text. */
function landingPlace(reads: RangeKeyReads): {
	over: PlaceAnswer | null;
	kind: AnyBlockKind | null;
} {
	const { anchor, focus } = reads.selection;
	if (!anchor || !focus) return { over: null, kind: null };
	const doc = reads.getDoc();
	const coverage = rangeCoverage(doc, coverRange(doc, anchor, focus));
	const over = overRangeAnswer(reads, coverage, 'place');
	return { over, kind: over ? placeKind(over) : cellLandingKind(doc, coverage) };
}

/** The place `run(id)` over the range removes it for and runs `id` at, as `id`'s key would; null
 *  where the block there doesn't run `id` after a removal. */
export function runPlace(
	id: AnyCommandId,
	reads: RangeKeyReads
): { place: PlaceAnswer | null } | null {
	const { over, kind } = landingPlace(reads);
	if (!kind || !runsAfterRangeRemoval(kind, id, reads.commands.activation)) return null;
	return refusedAtLanding(kind, { id, arg: undefined }, reads) ? null : { place: over };
}

/** What the key runs after the range's removal: its own command, or where `when` refuses that at
 *  the landing, what the key binds beneath it; null where it runs nothing there. */
function landingAfterRemoval(
	chord: string,
	{ kind, command }: { kind: AnyBlockKind; command: AnyCommandId },
	reads: RangeKeyReads
): LandingCommand | null {
	if (!runsAfterRemoval(kind, command, reads)) return null;
	const landing = landingAt(kind, { chord }, reads);
	return landsAfterRemoval(kind, landing, reads) ? landing : null;
}

/** Whether `landing` runs a command after the range's removal in a block of `kind`. */
function landsAfterRemoval(
	kind: AnyBlockKind,
	landing: LandingCommand | null,
	reads: RangeKeyReads
): boolean {
	if (landing && 'id' in landing) return runsAfterRemoval(kind, landing.id, reads);
	return !!landing?.chord;
}

function runsAfterRemoval(kind: AnyBlockKind, command: AnyCommandId, reads: RangeKeyReads) {
	if (runsOnItsBlock(command, reads.selection.rangeInOneBlock)) return false;
	return commandOverRange(kind, command, reads.commands.activation) !== undefined;
}

/** What reading a key over a live range takes: the range, its document and its bytes, and the keymap. */
export interface RangeKeyReads extends Pick<CrossBlockDispatchContext, 'bytes' | 'reading'> {
	selection: Pick<
		SelectionState,
		'ownsRange' | 'rangeInOneBlock' | 'anchor' | 'focus' | 'start' | 'end'
	>;
	getDoc: () => Document;
	commands: Pick<CommandDispatchContext, 'keybindingOverrides' | 'activation'>;
}

/** Every key the range's own handler claims, which a container the key bubbles through must leave
 *  to it: the range's handler awaits before claiming, so the key can reach the container first. */
export function rangeOwnsKey(e: KeyboardEvent, reads: RangeKeyReads): boolean {
	if (!reads.selection.ownsRange) return false;
	return caretEdgeKey(e)?.to === 'doc' || rangeKeyRole(e, reads) !== null;
}

type RangeKeyRole =
	| 'delete'
	| 'rewrite'
	| 'indent'
	| 'heading'
	| 'eachBlock'
	| 'command'
	| 'type'
	| 'extend'
	| 'lineEdge'
	| 'collapse'
	| 'selectAll';

// Each container the key bubbles through asks, and then the range's handler: one answer per event.
const rolesByEvent = new WeakMap<RangeKey, RangeKeyRole | null>();
// The place a line break's claim asked the core for, which the key's gesture then runs on.
const placesByEvent = new WeakMap<RangeKey, PlaceAnswer>();
// What the claim resolved the key to run there, its `when` asked once.
const landingsByEvent = new WeakMap<RangeKey, LandingCommand>();

/** What the range's handler does with a key, or null when it leaves the key to the block. */
function rangeKeyRole(e: RangeKey, reads: RangeKeyReads): RangeKeyRole | null {
	if (rolesByEvent.has(e)) return rolesByEvent.get(e)!;
	const role = readRangeKeyRole(e, reads);
	rolesByEvent.set(e, role);
	return role;
}

function readRangeKeyRole(e: RangeKey, reads: RangeKeyReads): RangeKeyRole | null {
	if (isRangeDeleteKey(e)) return 'delete';
	// Before the command candidates: deleting the range and toggling a format at the collapsed
	// caret would leave empty marker pairs where the text stood.
	if (isClaimedRewriteChord(e)) return 'rewrite';
	if (isIndentKey(e, reads)) return 'indent';
	if (isHeadingKey(e, reads)) return 'heading';
	const edge = caretEdgeKey(e);
	if (edge?.to === 'line' && edge.extend) return 'lineEdge';
	// Any other caret-edge key (Cmd+ArrowUp, plain Home) the range leaves to the block.
	const step = isArrowKey(e.key) && edge === null;
	if (e.shiftKey && step) return 'extend';
	const plain = !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
	if ((e.key === 'Escape' && plain) || (!e.shiftKey && step)) return 'collapse';
	// Inside one block the first Mod+A selects that block, as from the browser's own range there.
	if (isSelectAllChord(e)) return reads.selection.rangeInOneBlock ? null : 'selectAll';
	// Last, since it reads the range's coverage: the navigation keys above never need it. A key
	// the keymap binds runs its command, never types, as at a caret.
	const chord = eventToChord(e)!;
	const bound = boundCommand(e, reads);
	const landing = bound && landingAfterRemoval(chord, bound, reads);
	if (landing) return claimed(e, landing);
	if (eachBlockCommands(e, reads).length > 0) {
		// A built-in the key's block or a container around it binds runs there, as at a caret.
		const own = bound ?? containerBinding(e, reads);
		if (!own || runsPerBlock(own, reads)) return 'eachBlock';
	}
	// A per-block command refused on every block hands the key to what it binds beneath.
	if (bound && refusedOnEveryBlock(e, bound, reads)) {
		const beneath = landingBeneath(bound.kind, { chord }, reads.commands);
		if (landsAfterRemoval(bound.kind, beneath, reads)) return claimed(e, beneath);
	}
	if (bound) return null;
	// At its keydown, since beside a widget with no text node an engine sends no `beforeinput`.
	return typesCharacter(e) && !containerBinding(e, reads) ? 'type' : null;
}

/** The `command` role, keeping what the key runs after the removal for its run. */
function claimed(e: RangeKey, landing: LandingCommand): 'command' {
	landingsByEvent.set(e, landing);
	return 'command';
}

/** Whether the key's per-block command is one `eachBlockCommands` left out, its `when` refusing
 *  every covered block; inside one block that read asks nothing, and the block runs the key. */
function refusedOnEveryBlock(
	e: RangeKey,
	bound: { kind: AnyBlockKind; command: AnyCommandId },
	reads: RangeKeyReads
): boolean {
	if (reads.selection.rangeInOneBlock || !runsPerBlock(bound, reads)) return false;
	return !eachBlockCommands(e, reads).some((entry) => entry.id === bound.command);
}

/** Whether a block type's own key runs per block: a placed value command not asking for removal. */
function runsPerBlock(
	{ kind, command }: { kind: AnyBlockKind; command: AnyCommandId },
	reads: RangeKeyReads
): boolean {
	const entry = reads.commands.activation.contributions?.placedAt(command, kind);
	return !!entry && !removesFirst(entry);
}

// The commands a key runs on each selected block, read once for the claim and its run.
const eachBlockByEvent = new WeakMap<RangeKey, readonly ContributedCommand[]>();

/** The per-block commands the covered blocks' types bind the key to, wherever it landed, less those
 *  whose `when` refuses every block. Inside one block the block's own key runs the command. */
function eachBlockCommands(e: RangeKey, reads: RangeKeyReads): readonly ContributedCommand[] {
	const known = eachBlockByEvent.get(e);
	if (known) return known;
	const chord = eventToChord(e);
	const contributions = reads.commands.activation.contributions;
	if (!chord || !contributions || reads.selection.rangeInOneBlock) return [];
	const overrides = reads.commands.keybindingOverrides();
	const binds = (entry: ContributedCommand) =>
		[...entry.placedBy].some(
			(kind) => resolveKindBinding(chord, kind as AnyBlockKind, overrides)?.command === entry.id
		);
	const found = contributions.commands.filter(
		(entry) => !removesFirst(entry) && binds(entry) && contributions.can(entry, undefined)
	);
	eachBlockByEvent.set(e, found);
	return found;
}

/** What the nearest container holding the range's focus binds the key to, if one does: the
 *  block's container walk runs it after the block's own keys, as at a caret. */
function containerBinding(
	e: RangeKey,
	reads: RangeKeyReads
): { kind: AnyBlockKind; command: AnyCommandId } | null {
	const chord = eventToChord(e);
	const focus = reads.selection.focus;
	const overrides = reads.commands.keybindingOverrides();
	if (!chord || !focus || !containerMayBind(chord, overrides)) return null;
	const doc = reads.getDoc();
	for (let depth = focus.path.length - 1; depth >= 1; depth--) {
		const container = blockNodeAt(doc, focus.path.slice(0, depth));
		const binding = container && resolveKindBinding(chord, container.kind, overrides);
		if (binding) return { kind: container.kind, command: binding.command };
	}
	return null;
}

const HEADING = new Set<AnyCommandId>(['heading.cycle']);

/** A heading key over a range across blocks: inside one block the block runs it. */
function isHeadingKey(e: RangeKey, reads: RangeKeyReads): boolean {
	const chord = eventToChord(e);
	return !!chord && !reads.selection.rangeInOneBlock && bindsHeading(chord, reads);
}

/** Whether `chord` is a heading key over the range: a block it reaches binds it to a heading, or
 *  none binds it at all, taken for nothing as a format chord is. */
function bindsHeading(chord: string, reads: RangeKeyReads): boolean {
	const { anchor, focus } = reads.selection;
	if (!anchor || !focus || !chordsBoundTo(HEADING, reads.commands).has(chord)) return false;
	const doc = reads.getDoc();
	const overrides = reads.commands.keybindingOverrides();
	const commands = spannedKinds(doc, coverRange(doc, anchor, focus), reads.reading).map(
		(kind) => resolveBinding(chord, kind, overrides, reads.commands.activation)?.command
	);
	return commands.includes('heading.cycle') || commands.every((command) => !command);
}

/** Each block the range reaches takes the level `chord` sets in its kind's keymap, so a kind that
 *  binds it to nothing keeps its kind. */
function headingOver(ctx: CrossBlockDispatchContext, chord: string): Promise<void> {
	const overrides = ctx.commands.keybindingOverrides();
	const levelAt: HeadingLevelAt = (kind) => {
		const binding = resolveBinding(chord, kind, overrides, ctx.commands.activation);
		return binding?.command === 'heading.cycle' ? headingLevelOf(binding.arg) : null;
	};
	return headingOverRange(ctx, levelAt);
}

/** Backspace and Delete, which remove the range. */
function isRangeDeleteKey(e: RangeKey): boolean {
	return e.key === 'Backspace' || e.key === 'Delete';
}

/** Tab and Shift+Tab always, so focus never leaves the editor even when nothing indents; any
 *  other key when a block the range covers binds it to a command its kind indents a range with. */
export function isIndentKey(e: RangeKey, reads: RangeKeyReads): boolean {
	if (isTabKey(e)) return true;
	const { anchor, focus } = reads.selection;
	const chord = eventToChord(e);
	if (!anchor || !focus || !chord) return false;
	// The range is walked only for a chord some keymap binds to indent; any other key costs nothing.
	const indents = rangeIndentCommands();
	if (!chordsBoundTo(indents, reads.commands).has(chord)) return false;
	const doc = reads.getDoc();
	const coverage = rangeCoverage(doc, coverRange(doc, anchor, focus));
	return coversIndentBinding(doc, coverage, indentFormsFor(e, reads.commands));
}

/** Tab or Shift+Tab, with no other modifier. */
function isTabKey(e: RangeKey): boolean {
	return e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey;
}

export const isArrowKey = (key: string): key is ArrowKey =>
	key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight';

/** Chords the range handles itself, swallowed before the browser's bold or Ctrl+K kill-line runs.
 *  Mod+Shift+X is here on its own, since unshifted Mod+X is the block cut. */
function isClaimedRewriteChord(e: RangeKey): boolean {
	if (!(e.ctrlKey || e.metaKey) || e.altKey) return false;
	// Literal comparisons, not a character class: the chord scan reads the keys a file compares,
	// and a regex would hide this file's use of Mod+B/I/E/K from it (G4.29).
	if (e.shiftKey) return e.key === 'x' || e.key === 'X';
	return (
		e.key === 'b' ||
		e.key === 'B' ||
		e.key === 'i' ||
		e.key === 'I' ||
		e.key === 'e' ||
		e.key === 'E' ||
		e.key === 'k' ||
		e.key === 'K'
	);
}

async function handleDocEdgeExtend(
	ctx: CrossBlockDispatchContext,
	e: KeyboardEvent,
	direction: 'start' | 'end'
): Promise<boolean> {
	const el = ctx.getEl();
	if (!el) return false;
	e.preventDefault();
	extendFocusToDocEdge(ctx, el, ctx.getMyPath(), direction);
	return true;
}

async function handlePageExtend(
	ctx: CrossBlockDispatchContext,
	e: KeyboardEvent,
	direction: 'up' | 'down'
): Promise<boolean> {
	const el = ctx.getEl();
	if (!el) return false;
	e.preventDefault();
	await extendByPage(ctx, el, ctx.getMyPath(), direction);
	return true;
}

/** On a Mac the page keys scroll and leave the caret, and in reading mode there's no caret to move,
 *  so both stay the browser's. */
async function handlePageMove(
	ctx: CrossBlockDispatchContext,
	e: KeyboardEvent,
	direction: 'up' | 'down'
): Promise<boolean> {
	const el = ctx.getEl();
	if (!el || usesMacEditingConventions() || isReadingMode(ctx.reading.mode)) return false;
	e.preventDefault();
	await moveByPage(ctx, el, ctx.getMyPath(), direction);
	return true;
}

// ── CompositionStart ───────────────────────────────────────────────────────

/** Unawaited: the replace only awaits ticks, so the selection is gone and the caret is in the
 *  block the removal kept before the IME writes, and the composed text joins its undo entry. */
function handleCompositionStart(ctx: CrossBlockDispatchContext, seated: boolean): CompositionClaim {
	if (ctx.selection.widgetIn(ctx.getMyPath())) {
		void replaceWidget(ctx, { kind: 'composition' });
		// Ended even where nothing was removed: the caret a selected widget keeps is put back on
		// every move, which would end the IME's run.
		ctx.selection.clearWidget();
		return 'claimed';
	}
	if (!ctx.selection.ownsRange) return 'declined';
	// Nothing is written before the IME is: an emptied run or heading text reads back as another block.
	const over = seated ? heldInLeaf(ctx, ctx.getMyPath()) : null;
	if (over) {
		ctx.selection.collapse();
		return { composeOver: over };
	}
	void replaceRange(ctx, { kind: 'composition' });
	return 'claimed';
}
