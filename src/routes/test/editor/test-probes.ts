import { tick } from 'svelte';
import type {
	InputRecording,
	InputRecordingHandle,
	InputRecordingOptions,
	PastedImage,
	PresentationMode
} from '#lib';
import type { Editor, EditorProps } from '#lib/svelte.js';
import { readBlocks } from '#lib/core/parser.js';
import { hashSource } from '#lib/core/string-hash.js';
import type { GrammarView } from '#lib/schema/block-openers.js';
import { serialize } from '#lib/core/serializer.js';
import { parseConverges } from '#lib/testing/parse-convergence.js';
import { nodeAt } from '#lib/tree-operations/node-primitives.js';
import { spliceChildren } from '#lib/tree-operations/children.js';
import { getStateForNode, isUnmountedBlockListState } from '#lib/block-lists/state-registry.js';
import type { CstNode, Document, PluginBlockKind } from '#lib/core/nodes.js';
import type { Block } from '#lib/schema/doc-view.js';
import type { GapCaretPosition } from '#lib/selection/gap-caret.js';
import type { EditorSelection } from '#lib/selection/primitives.js';
import type { DecorationSource, DecorationSourceHandle } from '#lib/decorations/types.js';
import type { KeybindingOverride } from '#lib/schema/keybinding-overrides.js';
import {
	augmentBuiltin,
	getAllRegisteredKinds,
	getBlockKindDescriptor,
	registerBlockKind,
	tryGetBlockKindDescriptor
} from '#lib/schema/block-kind-descriptor.js';
import { fencedBlock } from '#lib/plugin.js';
import { textBlockView } from '#lib/components/blocks/text/text-block-view.js';
import { declarePluginKind } from '#lib/schema/plugin-kind.js';
import { definePlugin, installPlugins, type PluginsProp } from '#lib/schema/plugin-install.js';
import type { HarnessSource } from './harness-source.svelte';
import {
	dumpTree,
	dumpUndoStack,
	dumpOperationsLog,
	dumpInteractionTrace
} from '#lib/debug/inspect.js';
import {
	dumpFocusedInlineTree,
	isCrossBlockSnapshot,
	liveSelectionText
} from '../../debug-panel/panel-sections';
import {
	enablePerfInstruments,
	resetPerfInstruments,
	perfSnapshot
} from '#lib/perf/instruments.js';
import {
	enableInteractionTrace,
	disableInteractionTrace,
	interactionTraceKeydownCount,
	interactionTraceSnapshot
} from '#lib/debug/interaction-trace.js';
import { blockContentElAt } from '#lib/caret/block-el-lookup.js';
import { TABLE_CELL_SELECTOR } from '#lib/caret/block-content-selector.js';
import { domDescendants } from '#lib/browser/dom-descendants.js';
import { isHiddenMarkerText } from '#lib/browser/painted.js';
import { childIdDrifts } from '#lib/invariants/child-id-parity.js';
import { isProseLeaf } from '#lib/schema/page-role.js';
import { definitionsOf } from '#lib/core/inline/scan/definitions.js';
import { probeEditor, setProbePaint } from './paint-probe-plugin';

type EditorInstance = ReturnType<typeof Editor>;

// A block type whose drawing throws, so a block made one reaches BlockHost's error boundary. A
// route lists the plugin for `makeBlockThrowOnRender` to find the type in its editor.
const throwTest = fencedBlock({
	name: 'throw-test',
	label: 'Throw test',
	fence: { info: 'throw-test' },
	sample: '```throw-test\n```',
	insert: { none: 'a test probe' },
	edit: 'box',
	draw: () => {
		throw new Error('throw probe: its drawing fails on purpose');
	}
});

export const throwProbePlugin = definePlugin({
	name: 'throw-probe',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({ blocks: [throwTest] })
});

// The two `setup` plugins below stay until the setup API goes: only a setup plugin may augment a
// built-in, and only one whose setup throws leaves a kind registered with no view.
let orphanKind: PluginBlockKind | undefined;
let listRebuildThrows = false;
let listThrowProbeInstalled = false;

// The list's own rebuild, wrapped once per page to throw while the probe is on.
const listThrowProbePlugin = definePlugin({
	name: 'list-throw-probe',
	setup() {
		const original = tryGetBlockKindDescriptor('list')!.rebuildRaw!;
		augmentBuiltin('list', {
			container: {
				rebuildRaw: (...args: Parameters<typeof original>) => {
					if (listRebuildThrows) throw new Error('probe rebuildRaw blew up');
					return original(...args);
				}
			}
		});
	}
});

// The plugin installs once per page, and a failed install can't be retried, so the kind is kept.
function installOrphanKind(): PluginBlockKind {
	try {
		installPlugins([
			definePlugin({
				name: 'orphan-probe',
				setup() {
					orphanKind = declarePluginKind('orphanTest');
					registerBlockKind(orphanKind, {
						gapEdges: 'none',
						mergeRole: 'not-mergeable',
						editable: true,
						supportsInline: false,
						view: textBlockView()
					});
					throw new Error('orphan-probe: setup fails on purpose');
				}
			})
		]);
	} catch {
		// The failed setup is the point: it leaves the kind registered under a plugin that never
		// installed.
	}
	return orphanKind!;
}

export interface TestProbeDeps {
	editor: EditorInstance;
	source: HarnessSource;
	setKeybindings: (overrides: KeybindingOverride[] | undefined) => void;
	setPresentationMode: (mode: PresentationMode) => void;
	/** Only the editor harness takes it; another route leaves the prop alone. */
	setPlaceholder?: (placeholder: EditorProps['placeholder']) => void;
	/** Only the editor harness takes it, like `setPlaceholder`. */
	setCaret?: (mode: NonNullable<EditorProps['caret']>) => void;
	/** The plugins the route mounted with, which `usePlugins` picks from by name. */
	plugins?: PluginsProp;
}

// ── Conformance sweep entries (backs the browser sweep e2e) ────────────────

// The focus, selection and search cells the headless suite records as `boundary`: they work only
// against mounted DOM, so the browser sweep runs them per kind.
interface ConformanceSweepEntry {
	kind: string;
	fixture: string;
	// Taken from the fixture's first text leaf, so a match can only come from this block; null
	// when the block has no searchable text.
	token: string | null;
	/** Focused as one unit, so arrival puts DOM focus on the block's hidden editing host. */
	wholeBlock: boolean;
	/** Search reads its text: it's editable, or a container whose children are. */
	searchable: boolean;
}

function firstNodeOfKind(node: CstNode | Document, kind: string): CstNode | null {
	if ('kind' in node && node.kind === kind) return node as CstNode;
	for (const child of node.children ?? []) {
		const found = firstNodeOfKind(child, kind);
		if (found) return found;
	}
	return null;
}

// The leaf's raw text, not the node's own: a container's opener (`:::note`, `> `) is syntax
// the search never scans, so a token taken from it would never paint.
function firstTextLeafToken(node: CstNode): string | null {
	if (node.children && node.children.length > 0) {
		for (const child of node.children) {
			const token = firstTextLeafToken(child);
			if (token) return token;
		}
		return null;
	}
	return node.raw.match(/[A-Za-z0-9]+/)?.[0] ?? null;
}

// Parsed against this route's registry, so a fixture another plugin's opener takes first comes
// back with a null token and the sweep records the gap.
function collectConformanceEntries(grammar: GrammarView): ConformanceSweepEntry[] {
	const entries: ConformanceSweepEntry[] = [];
	for (const kind of getAllRegisteredKinds()) {
		const descriptor = getBlockKindDescriptor(kind);
		const fixture = descriptor.samples?.[0];
		if (fixture === undefined) continue;
		const node = firstNodeOfKind(readBlocks(fixture, { grammar, scope: 'document' }), kind);
		entries.push({
			kind,
			fixture,
			token: node ? firstTextLeafToken(node) : null,
			wholeBlock: descriptor.blockFocus === 'whole-block',
			searchable: descriptor.editable || descriptor.isContainer
		});
	}
	// A sweep over zero rows checks nothing about any kind, so this fails loudly instead.
	if (entries.length === 0) {
		throw new Error(
			'collectConformanceEntries: no registered kind declares a sample; the browser sweep would run over an empty set'
		);
	}
	return entries;
}

// ── Aim points: where the editor puts a raw offset or a word on screen ─────
// Backs `src/lib/e2e/text-runs.ts`; the coordinates are the viewport's, as a mouse gesture takes.

interface PlainRect {
	left: number;
	top: number;
	right: number;
	bottom: number;
	width: number;
	height: number;
}

interface TextRunRect extends PlainRect {
	/** The block holding the run, or null for text outside every block. */
	path: number[] | null;
}

const plainRect = (r: DOMRect): PlainRect => ({
	left: r.left,
	top: r.top,
	right: r.right,
	bottom: r.bottom,
	width: r.width,
	height: r.height
});

// The harness routes mount one editor, so the first editor root on the page is this one.
const editorRoot = (): HTMLElement | null => document.querySelector<HTMLElement>('.editor');

/** A block with nothing editable (a rule, an image) answers itself; a table cell's path gets its
 *  row and column appended. */
function editableLeafAt(
	path: number[],
	which: 'first' | 'last'
): { path: number[]; el: HTMLElement } | null {
	const root = editorRoot();
	const content = root && blockContentElAt(root, path);
	if (!content) return null;
	const editables = content.matches('[contenteditable="true"]')
		? [content]
		: [...content.querySelectorAll<HTMLElement>('[contenteditable="true"]')];
	const leaf = (which === 'last' ? editables.at(-1) : editables[0]) ?? content;
	if (leaf === content) return { path, el: leaf };
	const owner = leaf.closest('[data-block-path]')!;
	const leafPath = JSON.parse(owner.getAttribute('data-block-path')!) as number[];
	if (leaf.matches(TABLE_CELL_SELECTOR)) {
		const row = leaf.closest<HTMLElement>('[data-table-row-idx]')!;
		const cells = [...row.querySelectorAll(`:scope > ${TABLE_CELL_SELECTOR}`)];
		leafPath.push(Number(row.dataset.tableRowIdx), cells.indexOf(leaf));
	}
	return { path: leafPath, el: leaf };
}

/** Hidden marker text and zero-width runs are skipped, since a click aimed at either lands
 *  somewhere else. A match split across text nodes is not found. */
function* paintedTextRuns(needle: string, path?: number[]): Generator<TextRunRect> {
	const root = editorRoot();
	const scope = root && (path ? blockContentElAt(root, path) : root);
	if (!scope) return;
	for (const node of domDescendants(scope)) {
		if (node.nodeType !== Node.TEXT_NODE) continue;
		const editable = node.parentElement?.closest<HTMLElement>('[contenteditable]') ?? scope;
		if (isHiddenMarkerText(node, editable)) continue;
		const data = (node as Text).data;
		for (let at = data.indexOf(needle); at >= 0; at = data.indexOf(needle, at + needle.length)) {
			const range = document.createRange();
			range.setStart(node, at);
			range.setEnd(node, at + needle.length);
			const rect = range.getBoundingClientRect();
			if (rect.width === 0) continue;
			const host = node.parentElement?.closest('[data-block-path]');
			const hostPath = host?.getAttribute('data-block-path');
			yield { ...plainRect(rect), path: hostPath ? (JSON.parse(hostPath) as number[]) : null };
		}
	}
}

// ── The `window.__test` probes the e2e suite drives ────────────────────────

type ProbeRect = { top: number; left: number; width: number; height: number } | null;
type CaretProbeState = { captured: boolean; rect: ProbeRect };

// A session's array outlives a remount but its subscription does not, so after `invalidate` a
// read throws instead of returning an array that proves nothing.
function createSessionProbe<T>(init: () => T): {
	start: (subscribe: (accumulator: T) => () => void) => void;
	stop: () => T;
	peek: () => T;
	invalidate: (reason: string) => void;
} {
	let value = init();
	let dispose: (() => void) | undefined;
	let staleReason: string | undefined;
	const assertLive = () => {
		if (staleReason) throw new Error(`test probe session is dead: ${staleReason}`);
	};
	return {
		start(subscribe) {
			dispose?.();
			staleReason = undefined;
			value = init();
			dispose = subscribe(value);
		},
		stop() {
			assertLive();
			dispose?.();
			dispose = undefined;
			return value;
		},
		peek() {
			assertLive();
			return value;
		},
		invalidate(reason) {
			if (!dispose) return;
			dispose();
			dispose = undefined;
			staleReason = reason;
		}
	};
}

const editOpProbe = createSessionProbe<string[]>(() => []);
const errorProbe = createSessionProbe<string[]>(() => []);
const menuProbe = createSessionProbe<boolean[]>(() => []);
const sourceSwapProbe = createSessionProbe<number[]>(() => []);
const caretProbe = createSessionProbe<CaretProbeState>(() => ({ captured: false, rect: null }));
const selectionProbe = createSessionProbe<SelectionChangeRecord[]>(() => []);
const positionProbe = createSessionProbe<(number | null)[]>(() => []);

/** A container whose registered BlockListState has drifted from its children. */
interface StateDrift {
	path: number[];
	kind: string;
	childrenLen: number;
	idsLen: number;
	refsLen: number;
	/** The registry handed back a state whose container has unmounted. */
	unmounted?: true;
}

/** `raw` is the focus block's source when the event fired, so a spec can tell an announcement
 *  made before a keystroke's bytes landed from one made after. */
interface SelectionChangeRecord {
	anchor: { path: number[]; offset: number } | null;
	focus: { path: number[]; offset: number } | null;
	raw: string | null;
}

// ── The host's image-paste hook ────────────────────────────────────────────
// `onPasteImage` is fixed at mount, so a spec swaps the responses behind this one function.
// Responses are used one per image; the last one repeats.

interface ImagePasteResponse {
	/** Markdown to insert; omitted or null exercises the case where the image is skipped. */
	markdown?: string | null;
	reject?: boolean;
	/** Stay pending until `release()`, so a spec can move the caret mid-import. */
	hold?: boolean;
}

interface ImagePasteCall {
	mimeType: string;
	suggestedName: string | null;
	bytes: number;
}

let imagePasteResponses: ImagePasteResponse[] = [];
const imagePasteCalls: ImagePasteCall[] = [];
let releaseHeldImport: (() => void) | null = null;

export async function harnessPasteImage(image: PastedImage): Promise<string | null> {
	const response = imagePasteResponses[
		Math.min(imagePasteCalls.length, imagePasteResponses.length - 1)
	] ?? { markdown: null };
	imagePasteCalls.push({
		mimeType: image.mimeType,
		suggestedName: image.suggestedName ?? null,
		bytes: image.blob.size
	});
	if (response.hold) await new Promise<void>((resolve) => (releaseHeldImport = resolve));
	if (response.reject) throw new Error('harness image import rejected');
	return response.markdown ?? null;
}

let capturedBlockRef: ReturnType<EditorInstance['__test']['getBlockComponent']> = null;
const viewProbe: { held: Block | null; drop: (() => void) | null } = { held: null, drop: null };
type TwinRead = { anchor: number | null; head: number | null };
const twinProbe: {
	keys: { key: string; legacy: TwinRead | null; selection: TwinRead | null }[] | null;
	stop: (() => void) | null;
} = { keys: null, stop: null };

/** The block at a path of child indices, read through the document's blocks. */
function blockAtPath(blocks: readonly Block[], path: readonly number[]): Block | null {
	let block: Block | undefined = blocks[path[0]];
	for (const index of path.slice(1)) block = block?.children[index];
	return block ?? null;
}

/** A path-and-offset point as a document byte; null where no block sits at the path. */
function byteAtPoint(
	blocks: readonly Block[],
	point: { path: readonly number[]; offset: number }
): number | null {
	return blockAtPath(blocks, point.path)?.byteAt(point.offset) ?? null;
}
// Handles kept by source name so a spec can dispose or invalidate a source it registered:
// the handle holds functions and cannot cross page.evaluate.
const decorationHandles = new Map<string, DecorationSourceHandle>();

// Installs the e2e probes on `window.__test`. What they do must stay exactly as it is:
// the e2e suite drives the editor through them.
export function installTestProbes({
	editor,
	source,
	setKeybindings,
	setPresentationMode,
	setPlaceholder,
	setCaret,
	plugins = []
}: TestProbeDeps): void {
	if (typeof window === 'undefined' || !editor) return;

	// A reinstall means a new editor instance, and a session still open is subscribed to
	// the previous instance's events.
	const remounted = 'the editor remounted while the session was open';
	let inputRecording: InputRecordingHandle | null = null;
	editOpProbe.invalidate(remounted);
	errorProbe.invalidate(remounted);
	menuProbe.invalidate(remounted);
	sourceSwapProbe.invalidate(remounted);
	caretProbe.invalidate(remounted);
	selectionProbe.invalidate(remounted);
	positionProbe.invalidate(remounted);

	// Nothing is filtered out: the requirement files claim "exactly one edit event per user
	// gesture" with no exceptions, so a filter would let a second commit go uncounted.
	const subscribeEditOps = (ops: string[]): (() => void) =>
		editor.getEvents().on('edit', (e: { op: string }) => {
			ops.push(e.op);
		});

	// The plugin each `error` event names, from mount on, so a spec counts one failure's reports.
	const errorPlugins: (string | null)[] = [];
	editor.getEvents().on('error', (e: { context?: { plugin?: string } }) => {
		errorPlugins.push(e.context?.plugin ?? null);
	});

	(window as any).__test = {
		getSource: () => editor.getSource(),
		errorPlugins: () => [...errorPlugins],
		getDocument: () => editor.__test.getDocument(),
		// The height guesses a windowed list's spacers are built from, so a spec can recompute them.
		getHeightOracle: () => editor.__test.getHeightOracle(),
		// Every load is a fresh document. The editor keeps its document for a write equal to its own
		// text, so that write goes through another document first; a load that never swapped throws.
		setSource: async (md: string): Promise<void> => {
			let swaps = 0;
			const off = editor.getEvents().on('sourceSwap', () => swaps++);
			try {
				if (editor.getSource() === md) {
					source.load(md === '' ? '\n' : '');
					await tick();
				}
				source.load(md);
				await tick();
			} finally {
				off();
			}
			if (swaps === 0) throw new Error('setSource: the editor never replaced its document');
		},
		setKeybindings: (overrides: KeybindingOverride[] | undefined) => {
			setKeybindings(overrides);
		},
		// The route's own plugins, keeping only the named ones, through the editor's `use`.
		usePlugins: (names: string[]) =>
			editor.use(
				plugins.filter((entry) =>
					names.includes(
						'plugin' in entry && typeof entry !== 'function' ? entry.plugin.name : entry.name
					)
				)
			),
		// Changes the prop without moving DOM focus, the one path that exercises how the editor
		// reconciles data-focused on a mode change (the header toggles blur instead).
		setPresentationMode: (mode: PresentationMode) => {
			setPresentationMode(mode);
		},
		// A spec builds the function form inside the page, since a function cannot cross `evaluate`.
		setPlaceholder: (placeholder: EditorProps['placeholder']) => {
			if (!setPlaceholder) throw new Error('this route mounts no settable placeholder');
			setPlaceholder(placeholder);
		},
		setCaret: (mode: NonNullable<EditorProps['caret']>) => {
			if (!setCaret) throw new Error('this route mounts no settable caret prop');
			setCaret(mode);
		},
		// getBlockCount, getBlockKind and dumpTree read the live CST: a reparse cannot see a
		// block whose kind has left its raw text behind, or a short-lived block the serializer trims.
		getBlockCount: () => editor.__test.getDocument().children.length,
		// Rebuilds a nested child list's windowing without moving the scroll; a root path is
		// ignored. Ancestors' raw is left stale, so check through getDocument() or parseConverged().
		spliceContainerChildren: (
			path: number[],
			at: number,
			removeCount: number,
			markdown: string
		): void => {
			if (path.length === 0) return;
			const container = nodeAt(editor.__test.getDocument(), path) as CstNode | null;
			if (!container) return;
			const grammar = editor.__test.getGrammar();
			const inserted = markdown
				? readBlocks(markdown, { grammar, scope: 'fragment' }).children
				: [];
			spliceChildren(container, at, removeCount, inserted);
			container.children = [...(container.children ?? [])];
		},
		getBlockKind: (index: number) => editor.__test.getDocument().children[index]?.kind ?? '',
		// Whether a top-level block is prose the caret writes in, as the editor's own reading says.
		isProseLeafAt: (index: number): boolean => {
			const doc = editor.__test.getDocument();
			const node = doc.children[index];
			if (!node) return false;
			const refs = definitionsOf(doc.children);
			const grammar = editor.__test.getGrammar();
			return isProseLeaf(node, {
				grammar,
				resolver: refs.resolve,
				resolverSignature: refs.signature
			});
		},
		getConformanceEntries: (): ConformanceSweepEntry[] =>
			collectConformanceEntries(editor.__test.getGrammar()),
		// A kind whose plugin's setup threw resolves no view in any editor, so it reaches BlockHost's
		// visible-raw fallback, the way a broken plugin's blocks do.
		makeBlockOrphan: (index: number): void => {
			const kind = orphanKind ?? installOrphanKind();
			const doc = editor.__test.getDocument();
			const node = doc.children[index] as CstNode | undefined;
			if (!node) return;
			node.kind = kind;
			doc.children = [...doc.children];
		},
		// A list whose rebuild throws, as a broken plugin container's would, until it is turned
		// off; a keystroke inside one rolls back.
		throwOnListRebuild: (on: boolean): void => {
			if (on && !listThrowProbeInstalled) {
				installPlugins([listThrowProbePlugin]);
				listThrowProbeInstalled = true;
			}
			listRebuildThrows = on;
		},
		// A drawing that throws reaches BlockHost's <svelte:boundary> failed-snippet path.
		makeBlockThrowOnRender: (index: number): void => {
			const doc = editor.__test.getDocument();
			const node = doc.children[index] as CstNode | undefined;
			if (!node) return;
			node.kind = throwTest.name as PluginBlockKind;
			doc.children = [...doc.children];
		},
		// Reads SelectionState, not the `data-painted-range` attribute: the attribute lags a tick,
		// which turns every `false` check into a pass, and can answer for another editor.
		ownsRange: (): boolean => editor.__test.ownsRange(),
		// The third selection mode, read from the state for the same reason as above.
		getGapCaret: (): GapCaretPosition | null => editor.__test.getGapCaret(),
		// Narrower than the check above: a rectangle inside one table turns that on while both
		// endpoints keep the table's own path.
		isCrossBlockSelection: (): boolean => {
			const sel = editor?.getSelection();
			if (!sel) return false;
			return isCrossBlockSnapshot(sel);
		},
		getSelectionPaths: () => {
			const sel = editor?.getSelection();
			if (!sel) return null;
			return {
				anchor: { path: sel.anchor.path, offset: sel.anchor.offset },
				focus: { path: sel.focus.path, offset: sel.focus.offset }
			};
		},
		// Exact copies, unlike getSelectionPaths above: a round-trip spec has to hand back the
		// same endpoint variant it got, and the path-only form drops `cellCoordinate`.
		getSelection: (): EditorSelection | null => editor.getSelection(),
		setSelection: (selection: EditorSelection): Promise<boolean> => editor.setSelection(selection),
		// Through the editor's own block lookup, so a table cell, which has no path attribute, counts.
		isBlockMounted: (path: number[]): boolean => {
			const root = editorRoot();
			return !!root && blockContentElAt(root, path) !== null;
		},
		// Spec setup's one caret placement: through `setSelection`, the call every real placement
		// ends in, at a raw offset of the leaf a caret at `path` goes to. It clamps past the end.
		placeCaret: (path: number[], position: 'start' | 'end' | number): Promise<boolean> => {
			const leaf = editableLeafAt(path, position === 'end' ? 'last' : 'first');
			if (!leaf) throw new Error(`placeCaret: no block content at ${JSON.stringify(path)}`);
			const offset = position === 'start' ? 0 : position === 'end' ? Infinity : position;
			leaf.el.focus();
			return editor.setSelection({
				anchor: { path: leaf.path, offset },
				focus: { path: leaf.path, offset }
			});
		},
		// Measured through `getRects().rangeRects` so a click there lands at the offset; falls
		// back to the other side of the offset, then to the end of the leaf.
		pointAtRaw: (
			path: number[],
			offset: number,
			edge: 'before' | 'after'
		): { x: number; y: number } | null => {
			const leaf = editableLeafAt(path, 'first');
			if (!leaf) return null;
			const painted = (start: number, end: number) =>
				editor
					.getRects()
					.rangeRects(leaf.path, start, end)
					.filter((r) => r.width > 0);
			const after = () => {
				const r = painted(offset, offset + 1)[0];
				return r && { x: r.left + 1, y: r.top + r.height / 2 };
			};
			const before = () => {
				const r = offset > 0 ? painted(offset - 1, offset).at(-1) : undefined;
				return r && { x: r.right - 1, y: r.top + r.height / 2 };
			};
			const point = edge === 'after' ? (after() ?? before()) : (before() ?? after());
			if (point) return point;
			const box = leaf.el.getBoundingClientRect();
			return { x: box.right - 1, y: box.top + box.height / 2 };
		},
		textRunRect: (needle: string, path?: number[]): TextRunRect | null =>
			paintedTextRuns(needle, path).next().value ?? null,
		textRunRects: (needle: string, path?: number[]): TextRunRect[] => [
			...paintedTextRuns(needle, path)
		],
		undoDepth: (): number => editor.__test.getUndoStack().undo.length,
		// The real call on the instance, made the way an app answering a click on its own UI
		// makes it: viewport coordinates the app read off its own element.
		placeCaretAtPoint: (x: number, y: number): boolean => editor.placeCaretAtPoint(x, y),
		// The insertion call, made the way a consumer's toolbar makes it.
		insertMarkdown: (md: string): Promise<boolean> => editor.insertMarkdown(md),
		// The byte splice with a text caret, which the perf rows time beside today's paste.
		spliceSource: (md: string, at: number): Promise<boolean> =>
			editor.__test.spliceSource(
				md,
				{ at, holds: 'text' },
				{ kind: 'paste', detail: { count: 1 } }
			),
		// The command call, made the way a toolbar's button makes it: an id and its argument,
		// no key combination, no keydown.
		runCommand: (commandId: string, arg?: unknown): boolean => editor.runCommand(commandId, arg),
		canRunCommand: (commandId: string): boolean => editor.canRunCommand(commandId),
		roundTripStable: (): boolean => {
			const src = editor.getSource();
			return (
				serialize(readBlocks(src, { grammar: editor.__test.getGrammar(), scope: 'document' })) ===
				src
			);
		},
		// Unlike roundTripStable, compares the live CST with a reparse of its serialization, so
		// it catches a tree that has drifted from its raw.
		parseConverged: (): boolean =>
			parseConverges(editor.__test.getDocument(), editor.__test.getGrammar()),
		// The bar shows a match count instead of "N replaced" whenever matches survive a
		// replace (skipped container matches), so specs read the replaced count here.
		getSearchReplacedCount: (): number | null => editor.getSearch().replacedCount,
		// ── Image-paste controls (the hook itself is installed by the page) ──
		imagePaste: {
			setResponses: (responses: ImagePasteResponse[]): void => {
				imagePasteResponses = responses;
			},
			release: (): void => {
				releaseHeldImport?.();
				releaseHeldImport = null;
			},
			getCalls: (): ImagePasteCall[] => [...imagePasteCalls],
			reset: (): void => {
				imagePasteResponses = [];
				imagePasteCalls.length = 0;
				releaseHeldImport = null;
			}
		},
		// ── Paint probe (with `?paint=on`: the probe plugin's paint and its repaint) ────
		// A spec builds the paint inside the page; `repaint` takes document bytes, one per block.
		paint: {
			set: (paint: Parameters<typeof setProbePaint>[0]) => setProbePaint(paint),
			repaint: (at?: number[]) =>
				probeEditor().repaint(at?.flatMap((byte) => probeEditor().blockAt(byte) ?? [])),
			blockAt: (at: number) => probeEditor().blockAt(at)
		},
		// ── Decoration source probe (register sources without a plugin) ────
		decorations: {
			addSource: (source: DecorationSource): void => {
				decorationHandles.set(source.name, editor.getDecorations().addSource(source));
			},
			disposeSource: (name: string): void => {
				decorationHandles.get(name)?.dispose();
				decorationHandles.delete(name);
			},
			invalidateSource: (name: string): void => {
				decorationHandles.get(name)?.invalidate();
			}
		},
		// ── Rect API probe (drives editor.getRects() from e2e) ─────────────
		// DOMRects don't survive page.evaluate as class instances, so each spec extracts
		// the numeric fields it needs inside its own evaluate.
		rects: {
			blockRect: (path: number[]): DOMRect | null => editor.getRects().blockRect(path),
			rangeRects: (path: number[], start: number, end: number): DOMRect[] =>
				editor.getRects().rangeRects(path, start, end),
			caretRect: (): DOMRect | null => editor.getRects().caretRect(),
			reveal: (path: number[]): Promise<boolean> => editor.getRects().reveal(path),
			scrollTo: (path: number[], opts?: { block?: 'nearest' | 'center' }): Promise<boolean> =>
				editor.getRects().scrollTo(path, opts),
			navigateTo: (path: number[], offset?: number): Promise<boolean> =>
				editor.getRects().navigateTo(path, offset)
		},
		// ── The handle's old members beside their twins, read at one moment ──
		twins: {
			// What a host's capture listener on the editor reads at each keydown, before the editor.
			startKeydown: (): void => {
				twinProbe.keys = [];
				const listen = (e: KeyboardEvent) => {
					const legacy = editor.getSelection();
					const sel = editor.selection;
					twinProbe.keys!.push({
						key: e.key,
						legacy: legacy && {
							anchor: byteAtPoint(editor.doc.blocks, legacy.anchor),
							head: byteAtPoint(editor.doc.blocks, legacy.focus)
						},
						selection: sel && { anchor: sel.anchor, head: sel.head }
					});
				};
				editor.element.addEventListener('keydown', listen, true);
				twinProbe.stop = () => editor.element.removeEventListener('keydown', listen, true);
			},
			stopKeydown: () => {
				twinProbe.stop?.();
				return twinProbe.keys;
			},
			rects: (path: number[], start: number, end: number) => {
				const rects = editor.getRects();
				const block = blockAtPath(editor.doc.blocks, path);
				const box = block && editor.view.boxOf(block);
				const caret = rects.caretRect();
				const caretBox = editor.view.caretBox();
				return {
					blockRect: rects.blockRect(path) && plainRect(rects.blockRect(path)!),
					boxOf: box ? plainRect(box) : null,
					rangeRects: rects.rangeRects(path, start, end).map(plainRect),
					boxesOf: block
						? editor.view
								.boxesOf({ from: block.byteAt(start), to: block.byteAt(end) })
								.map(plainRect)
						: [],
					caretRect: caret && plainRect(caret),
					caretBox: caretBox && plainRect(caretBox)
				};
			},
			placeCaretAtPoint: async (x: number, y: number) => {
				const placed = editor.placeCaretAtPoint(x, y);
				await tick();
				return { placed, head: editor.selection?.head ?? null };
			},
			selectPosAt: async (x: number, y: number) => {
				const at = editor.view.posAt({ x, y });
				const placed = at !== null && (await editor.select(at));
				await tick();
				return { at, placed, head: editor.selection?.head ?? null };
			},
			run: async (id: string, old: boolean) => {
				const ran = old ? editor.runCommand(id) : editor.run(id);
				await tick();
				return { ran, source: editor.getSource() };
			},
			// Where a scroll to `path` leaves its block: in view, and its top against the root's.
			scrollTo: async (path: number[], old: boolean) => {
				const block = blockAtPath(editor.doc.blocks, path)!;
				const done = old ? await editor.getRects().scrollTo(path) : await editor.view.reveal(block);
				await tick();
				const box = editor.view.boxOf(blockAtPath(editor.doc.blocks, path)!);
				return { done, top: box && Math.round(box.top) + 0 };
			},
			navigate: async (path: number[], offset: number, old: boolean) => {
				const block = blockAtPath(editor.doc.blocks, path)!;
				const done = old
					? await editor.getRects().navigateTo(path, offset)
					: (await editor.view.reveal(block)) && (await editor.select(block.byteAt(offset)));
				await tick();
				const sel = editor.selection;
				const box = editor.view.boxOf(blockAtPath(editor.doc.blocks, path)!);
				return {
					done,
					head: sel?.head ?? null,
					focused: editor.element.contains(document.activeElement),
					top: box && Math.round(box.top) + 0
				};
			}
		},
		// ── The view probe (drives `editor.view` from e2e) ──────────────────
		// A held block and an overlay can't cross page.evaluate, so the probe keeps them.
		view: {
			hold: (index: number): void => void (viewProbe.held = editor.doc.blocks[index] ?? null),
			// A command run on the held block, as a toolbar's button over that block runs it.
			run: (commandId: string): boolean => editor.run(commandId, viewProbe.held),
			head: (): number | null => editor.selection?.head ?? null,
			posAt: (x: number, y: number): number | null => editor.view.posAt({ x, y }),
			caretBox: (): PlainRect | null => {
				const box = editor.view.caretBox();
				return box && plainRect(box);
			},
			boxOf: (): PlainRect | null => {
				const box = viewProbe.held && editor.view.boxOf(viewProbe.held);
				return box ? plainRect(box) : null;
			},
			boxesOf: (from: number, to: number): PlainRect[] =>
				editor.view.boxesOf({ from, to }).map(plainRect),
			reveal: (at: number | null, align?: 'nearest' | 'center' | 'start'): Promise<boolean> =>
				editor.view.reveal(at ?? viewProbe.held!, { align }),
			overlay: (at: number | null, html = 'pinned'): void => {
				const el = document.createElement('div');
				el.dataset.testid = 'view-overlay';
				el.innerHTML = html;
				viewProbe.drop = editor.view.overlay(el, at ?? viewProbe.held!);
			},
			dropOverlay: (): void => viewProbe.drop?.()
		},
		// ── Cross-block caretRect timing probe ─────────────────────────────
		// Read inside the synchronous handler, before the data-painted-range attribute updates, so
		// the probe fails if caretRect reads the attribute instead of SelectionState.
		startCrossBlockCaretProbe: (): void =>
			caretProbe.start((state) =>
				editor.getEvents().on('selectionChange', (sel) => {
					if (state.captured || !sel || !isCrossBlockSnapshot(sel)) return;
					const r = editor.getRects().caretRect();
					state.captured = true;
					state.rect = r ? { top: r.top, left: r.left, width: r.width, height: r.height } : null;
				})
			),
		readCrossBlockCaretProbe: (): { captured: boolean; rect: ProbeRect } => caretProbe.stop(),
		// ── selectionChange emission capture ──────────────────────────────
		// Every payload in order, so a spec can check what a subscriber sees mid-gesture: the
		// whole run of events, not only the last one.
		startSelectionChangeCapture: (): void =>
			selectionProbe.start((records) =>
				editor.getEvents().on('selectionChange', (sel) => {
					const node = sel
						? (nodeAt(editor.__test.getDocument(), sel.focus.path) as CstNode | null)
						: null;
					records.push({
						anchor: sel && { path: sel.anchor.path, offset: sel.anchor.offset },
						focus: sel && { path: sel.focus.path, offset: sel.focus.offset },
						raw: node && 'raw' in node ? node.raw : null
					});
				})
			),
		stopSelectionChangeCapture: (): SelectionChangeRecord[] => selectionProbe.stop(),
		// ── The performance instruments ───────────────────────────────────
		perf: {
			enable: enablePerfInstruments,
			reset: resetPerfInstruments,
			snapshot: perfSnapshot
		},
		// ── The interaction trace ─────────────────────────────────────────
		trace: {
			enable: enableInteractionTrace,
			disable: disableInteractionTrace,
			snapshot: interactionTraceSnapshot,
			keydownCount: interactionTraceKeydownCount
		},
		// The harness's one way to wait out a gesture that records no keydown result.
		drainTick: (): Promise<void> => tick(),
		// ── The consumer's diagnostics call (real, not the extracted builder) ──
		// Through the real call, so the `includeSource ?? false` default is exercised where
		// it lives.
		serializeDiagnostics: (opts?: { includeSource?: boolean }) =>
			editor.getDiagnostics().serializeDiagnostics(opts),
		// A page evaluation can't hand back a handle, so the bridge holds the one recording.
		startInputRecording: (options?: InputRecordingOptions): void => {
			inputRecording?.stop();
			inputRecording = editor.getDiagnostics().recordInput(options);
		},
		getSourceHash: (): string => hashSource(editor.getSource()),
		stopInputRecording: (): InputRecording | null => {
			const recording = inputRecording?.stop() ?? null;
			inputRecording = null;
			return recording;
		},
		// ── The debug dumps ───────────────────────────────────────────────
		dumpTree: (opts?: Parameters<typeof dumpTree>[1]) =>
			dumpTree(editor.__test.getDocument(), opts),
		dumpSelection: () => liveSelectionText(editor),
		dumpInlineTree: () => dumpFocusedInlineTree(editor),
		dumpUndoStack: (n = 10) => dumpUndoStack(editor.__test.getUndoStack(), n),
		dumpOperationsLog: (n = 20) => dumpOperationsLog(editor.__test.getOperationsLog(), n),
		dumpInteractionTrace: (n = 50) => dumpInteractionTrace(interactionTraceSnapshot(), n),
		// ── Position-read probe ───────────────────────────────────────────
		// Asks where the edited block starts on every edit, as a plugin following the caret asks.
		startPositionReads: (): void =>
			positionProbe.start((bytes) =>
				editor.getEvents().on('edit', (e: { path: readonly number[] }) => {
					bytes.push(editor.__test.byteOf(e.path, 0));
				})
			),
		stopPositionReads: (): (number | null)[] => positionProbe.stop(),
		// ── Edit-event capture probe ──────────────────────────────────────
		// One array; a second start replaces the first. A caller wanting a count takes the
		// array's length.
		startEditOpCapture: (): void => editOpProbe.start(subscribeEditOps),
		stopEditOpCapture: (): string[] => editOpProbe.stop(),
		// ── Error-event capture probe ─────────────────────────────────────
		// Subscribes to the same EditorEvents instance BlockHost emits to, so a caught render
		// failure shows up here.
		startErrorCapture: (): void =>
			errorProbe.start((origins) =>
				editor.getEvents().on('error', (e) => {
					origins.push(e.origin);
				})
			),
		getCapturedErrors: (): string[] => errorProbe.peek(),
		// ── Menu-change capture probe ─────────────────────────────────────
		startMenuChangeCapture: (): void =>
			menuProbe.start((changes) =>
				editor.getEvents().on('menuChange', (open) => {
					changes.push(open);
				})
			),
		stopMenuChangeCapture: (): boolean[] => menuProbe.stop(),
		// ── Source-swap capture probe ─────────────────────────────────────
		startSourceSwapCapture: (): void =>
			sourceSwapProbe.start((generations) =>
				editor.getEvents().on('sourceSwap', ({ generation }) => {
					generations.push(generation);
				})
			),
		stopSourceSwapCapture: (): number[] => sourceSwapProbe.stop(),
		// ── List item id probe ────────────────────────────────────────────
		getListItemIds: (blockIndex: number): string[] => {
			const doc = editor.__test.getDocument();
			const node = doc.children[blockIndex] as CstNode | undefined;
			if (!node) return [];
			const state = getStateForNode(node);
			return state ? [...state.innerBlockIds] : [];
		},
		// Every block id the document holds now, top level and nested, mounted or not.
		liveBlockIds: (): string[] => {
			const ids = [...editor.__test.getBlockIds()];
			const walk = (node: CstNode): void => {
				if (!node.children) return;
				ids.push(...(getStateForNode(node)?.innerBlockIds ?? node.childIds ?? []));
				for (const child of node.children) walk(child);
			};
			for (const block of editor.__test.getDocument().children) walk(block as CstNode);
			return ids;
		},
		measuredIds: (): string[] => editor.__test.getMeasuredIds(),
		// The height the block list holding `path` keeps for it, from its height table.
		tableHeightAt: (path: number[]): number | null =>
			editor.__test.getListTree().resolve(path)?.height ?? null,
		// ── Stale ref-slot probes ────────────────────────────────────────
		// Recreates the rare stale component reference the windowed loop's cleanup leaves:
		// capture here, then write it into a cleared position with `replantBlockRef`.
		captureBlockRef: (index: number): boolean => {
			capturedBlockRef = editor.__test.getBlockComponent([index]);
			return capturedBlockRef !== null;
		},
		replantBlockRef: (index: number): boolean => {
			if (!capturedBlockRef) return false;
			editor.__test.setBlockRefSlot(index, capturedBlockRef);
			return true;
		},
		// ── The BlockComponent caret calls ───────────────────────────────
		// Calls a plugin container makes directly, which no gesture reaches. `parkCaret` is
		// optional, so its probe reports false rather than falling back to another call.
		focusBlockComponent: (path: number[], offset: number): boolean => {
			const block = editor.__test.getBlockComponent(path);
			if (!block) return false;
			block.focus(offset);
			return true;
		},
		parkCaretInBlockComponent: (path: number[], offset: number): boolean => {
			const block = editor.__test.getBlockComponent(path);
			if (!block?.parkCaret) return false;
			block.parkCaret(offset);
			return true;
		},
		// The two cursor readings `getSelection()` hides; a table returns null from the flat
		// getCursorOffset because (row, column) does not fit one integer.
		getBlockCursorSurface: (
			path: number[]
		): {
			exists: boolean;
			cursorOffset: number | null;
			cursorPosition: { path: number[]; offset: number } | null;
		} => {
			const block = editor.__test.getBlockComponent(path);
			if (!block) return { exists: false, cursorOffset: null, cursorPosition: null };
			const cursorOffset = block.getCursorOffset();
			const cursorPosition = block.getCursorPosition?.() ?? null;
			return { exists: true, cursorOffset, cursorPosition };
		},
		// ── BlockListState consistency probe ─────────────────────────────
		// Throws when containers exist but none resolved a state, since callers assert
		// `toEqual([])` and a broken registration would otherwise pass.
		auditBlockListStateConsistency: (): StateDrift[] => {
			const doc = editor.__test.getDocument();
			const violations: StateDrift[] = [];
			// The ids go through the shared keyed-container check; the refs are this list state's own.
			const idDrifts = new Set(
				doc.children.flatMap((block, i) =>
					childIdDrifts(block).map((drift) => [i, ...drift.path].join())
				)
			);
			let containers = 0;
			let resolved = 0;
			function walk(node: CstNode, path: number[]): void {
				if (!node.children) return;
				containers++;
				const state = getStateForNode(node);
				if (state && isUnmountedBlockListState(state)) {
					// Its getters read the dead component's props, so nothing else is read off it.
					violations.push({
						path: [...path],
						kind: node.kind,
						childrenLen: node.children.length,
						idsLen: node.childIds?.length ?? 0,
						refsLen: 0,
						unmounted: true
					});
				} else if (state) {
					resolved++;
					const childrenLen = node.children.length;
					const idsLen = state.innerBlockIds.length;
					const refsLen = state.innerBlockRefs.length;
					if (idDrifts.has(path.join()) || refsLen !== childrenLen) {
						violations.push({ path: [...path], kind: node.kind, childrenLen, idsLen, refsLen });
					}
				}
				for (let i = 0; i < node.children.length; i++) {
					walk(node.children[i], [...path, i]);
				}
			}
			for (let i = 0; i < doc.children.length; i++) {
				walk(doc.children[i], [i]);
			}
			if (containers > 0 && resolved === 0) {
				throw new Error(
					`auditBlockListStateConsistency: ${containers} container(s) in the live tree resolved no BlockListState; the audit visited nothing and must not report vacuous success`
				);
			}
			return violations;
		}
	};
}
