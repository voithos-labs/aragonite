import { rendered } from '#lib/rendered.js';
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
import { describeConvergence } from '#lib/testing/parse-convergence.js';
import { nodeAt } from '#lib/tree-operations/node-primitives.js';
import { spliceChildren } from '#lib/tree-operations/children.js';
import { getStateForNode, isUnmountedBlockListState } from '#lib/block-lists/state-registry.js';
import type { CstNode, Document, PluginBlockKind } from '#lib/core/nodes.js';
import type { Block } from '#lib/schema/doc-view.js';
import type { Pin } from '#lib/schema/view.js';
import type { ImportTicket } from '#lib/schema/plugin-unit.js';
import type { GapCaretPosition } from '#lib/selection/gap-caret.js';
import type { EditorSelection } from '#lib/selection/primitives.js';
import { createDocPaints } from './doc-paints';
import type { KeybindingOverride } from '#lib/schema/keybinding-overrides.js';
import {
	augmentBuiltin,
	getAllRegisteredKinds,
	getBlockKindDescriptor,
	isBlockKindRegistered,
	registerKindWithView,
	tryGetBlockKindDescriptor
} from '#lib/schema/block-kind-descriptor.js';
import { definePlugin, fencedBlock } from '#lib/plugin.js';
import { registerAsCore } from '#lib/schema/plugin-registry.js';
import type { PluginsProp } from '#lib/schema/plugin-unit.js';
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

// A kind stored with no view draws none in any editor, as a block type whose plugin left does.
const ORPHAN_KIND = 'orphanTest' as PluginBlockKind;

function orphanKind(): PluginBlockKind {
	if (isBlockKindRegistered(ORPHAN_KIND)) return ORPHAN_KIND;
	const fields = { gapEdges: 'none', mergeRole: 'not-mergeable', editable: true } as const;
	const registration = { ...fields, supportsInline: false, view: undefined as never };
	registerAsCore(() => registerKindWithView(ORPHAN_KIND, registration));
	return ORPHAN_KIND;
}
let listRebuildThrows = false;
let listThrowProbeInstalled = false;

// The list's own rebuild, wrapped once per page to throw while the probe is on.
function wrapListRebuild(): void {
	const original = tryGetBlockKindDescriptor('list')!.rebuildRaw!;
	registerAsCore(() =>
		augmentBuiltin('list', {
			container: {
				rebuildRaw: (...args: Parameters<typeof original>) => {
					if (listRebuildThrows) throw new Error('probe rebuildRaw blew up');
					return original(...args);
				}
			}
		})
	);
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
	/** Stay pending until `release`, so a spec can move the caret mid-import. */
	hold?: boolean;
}

interface ImagePasteCall {
	mimeType: string;
	suggestedName: string | null;
	bytes: number;
}

let imagePasteResponses: ImagePasteResponse[] = [];
const imagePasteCalls: ImagePasteCall[] = [];
// The imports a spec holds, oldest first.
let heldImports: (() => void)[] = [];
// The error the hook threw last, so a spec can tell the `error` event hands that same object on.
let lastRejection: Error | null = null;
let importTicket: ImportTicket | null = null;

/** A harness page's `onPasteImage`, on for `?imagePaste=on`: the prop is fixed at mount, so the
 *  opt-in is a URL flag and each image's response is swapped behind the one hook. */
export const harnessPasteImageFor = (flag: string | null) =>
	flag === 'on' ? harnessPasteImage : undefined;

async function harnessPasteImage(image: PastedImage): Promise<string | null> {
	const response = imagePasteResponses[
		Math.min(imagePasteCalls.length, imagePasteResponses.length - 1)
	] ?? { markdown: null };
	imagePasteCalls.push({
		mimeType: image.mimeType,
		suggestedName: image.suggestedName ?? null,
		bytes: image.blob.size
	});
	if (response.hold) await new Promise<void>((resolve) => heldImports.push(resolve));
	if (response.reject) throw (lastRejection = new Error('harness image import rejected'));
	return response.markdown ?? null;
}

let capturedBlockRef: ReturnType<EditorInstance['__test']['getBlockComponent']> = null;
const viewProbe: {
	held: Block | null;
	drop: (() => void) | null;
	pin: Pin | null;
	stopNotes: (() => void) | null;
} = { held: null, drop: null, pin: null, stopNotes: null };
type KeyRead = { anchor: number | null; head: number | null };
const keyProbe: {
	keys: { key: string; live: KeyRead | null; selection: KeyRead | null }[] | null;
	stop: (() => void) | null;
} = { keys: null, stop: null };
type HeardEdit = {
	before: string;
	changes: readonly { from: number; to: number; insert: string }[];
};
const editProbe: { heard: HeardEdit[]; stop: (() => void) | null } = { heard: [], stop: null };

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
		editor.__test.getEventChannel().on('edit', (e: { op: string }) => {
			ops.push(e.op);
		});

	// The plugin each `error` event names, from mount on, so a spec counts one failure's reports.
	const clipboardErrors: { message: string; hooks: boolean }[] = [];
	editor.__test.getEventChannel().on('error', (e: { origin: string; error: unknown }) => {
		if (e.origin !== 'clipboard') return;
		const message = (e.error as Error)?.message ?? String(e.error);
		clipboardErrors.push({ message, hooks: e.error === lastRejection });
	});
	const errorPlugins: (string | null)[] = [];
	editor.__test.getEventChannel().on('error', (e: { context?: { plugin?: string } }) => {
		errorPlugins.push(e.context?.plugin ?? null);
	});

	(window as any).__test = {
		getSource: () => editor.__test.readSource(),
		errorPlugins: () => [...errorPlugins],
		getDocument: () => editor.__test.getDocument(),
		// The height guesses a windowed list's spacers are built from, so a spec can recompute them.
		getHeightOracle: () => editor.__test.getHeightOracle(),
		// Every load is a fresh document. The editor keeps its document for a write equal to its own
		// text, so that write goes through another document first; a load that never swapped throws.
		setSource: async (md: string): Promise<void> => {
			let swaps = 0;
			const off = editor.__test.getEventChannel().on('sourceSwap', () => swaps++);
			try {
				if (editor.__test.readSource() === md) {
					source.load(md === '' ? '\n' : '');
					await rendered();
				}
				source.load(md);
				await rendered();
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
			editor.use(plugins.filter((entry) => names.includes(entry.name))),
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
		// A kind with no view reaches BlockHost's visible-raw fallback, the way a block type whose
		// plugin left does.
		makeBlockOrphan: (index: number): void => {
			const kind = orphanKind();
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
				wrapListRebuild();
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
			const sel = editor?.__test.getPathSelection();
			if (!sel) return false;
			return isCrossBlockSnapshot(sel);
		},
		getSelectionPaths: () => {
			const sel = editor?.__test.getPathSelection();
			if (!sel) return null;
			return {
				anchor: { path: sel.anchor.path, offset: sel.anchor.offset },
				focus: { path: sel.focus.path, offset: sel.focus.offset }
			};
		},
		// Exact copies, unlike getSelectionPaths above: a round-trip spec has to hand back the
		// same endpoint variant it got, and the path-only form drops `cellCoordinate`.
		getSelection: (): EditorSelection | null => editor.__test.getPathSelection(),
		setSelection: (selection: EditorSelection): Promise<boolean> =>
			editor.__test.setPathSelection(selection),
		// Through the editor's own block lookup, so a table cell, which has no path attribute, counts.
		isBlockMounted: (path: number[]): boolean => {
			const root = editorRoot();
			return !!root && blockContentElAt(root, path) !== null;
		},
		// Spec setup's one caret placement: through the path-form placement every real one
		// ends in, at a raw offset of the leaf a caret at `path` goes to. It clamps past the end.
		placeCaret: (path: number[], position: 'start' | 'end' | number): Promise<boolean> => {
			const leaf = editableLeafAt(path, position === 'end' ? 'last' : 'first');
			if (!leaf) throw new Error(`placeCaret: no block content at ${JSON.stringify(path)}`);
			const offset = position === 'start' ? 0 : position === 'end' ? Infinity : position;
			leaf.el.focus();
			return editor.__test.setPathSelection({
				anchor: { path: leaf.path, offset },
				focus: { path: leaf.path, offset }
			});
		},
		// Measured through the rects' `rangeRects` so a click there lands at the offset; falls
		// back to the other side of the offset, then to the end of the leaf.
		pointAtRaw: (
			path: number[],
			offset: number,
			edge: 'before' | 'after'
		): { x: number; y: number } | null => {
			const leaf = editableLeafAt(path, 'first');
			if (!leaf) return null;
			const painted = (start: number, end: number) =>
				editor.__test
					.getEditorRects()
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
		placeCaretAtPoint: (x: number, y: number): boolean => editor.__test.placeCaretAtPoint(x, y),
		// The insertion call, made the way a consumer's toolbar makes it.
		insertMarkdown: (md: string, below = false): Promise<boolean> =>
			editor.insertMarkdown(md, below ? { placement: 'below' } : undefined),
		recordsWrites: (): boolean => editor.__test.recordsWrites(),
		// A write the author didn't make, as a host relaying another writer's change makes it; `more`
		// are further changes the same draft writes.
		hostReplace: async (
			from: number,
			to: number,
			text: string,
			...more: [number, number, string][]
		): Promise<boolean> => {
			let draft = editor.edit().replace({ from, to }, text);
			for (const [f, t, x] of more) draft = draft.replace({ from: f, to: t }, x);
			return (await draft.commit()).ok;
		},
		// Another editor's write, as a host relaying a peer's change makes it.
		peerWrite: (from: number, to: number, insert: string): void =>
			editor.applyChanges([{ from, to, insert }], { origin: 'peer' }),
		// The byte splice with a text caret, which the perf rows time beside today's paste.
		spliceSource: (md: string, at: number): Promise<boolean> =>
			editor.__test.spliceSource(
				md,
				{ at, holds: 'text' },
				{ kind: 'paste', detail: { count: 1 } }
			),
		// The command call, made the way a toolbar's button makes it: an id and its argument,
		// no key combination, no keydown.
		runCommand: (commandId: string, arg?: unknown): boolean => editor.run(commandId, arg),
		canRunCommand: (commandId: string): boolean => editor.can(commandId),
		roundTripStable: (): boolean => {
			const src = editor.__test.readSource();
			return (
				serialize(readBlocks(src, { grammar: editor.__test.getGrammar(), scope: 'document' })) ===
				src
			);
		},
		// Unlike roundTripStable, compares the live CST with a reparse of its serialization, so
		// it catches a tree that has drifted from its raw.
		parseConverged: (): boolean =>
			describeConvergence(editor.__test.getDocument(), editor.__test.getGrammar()) === null,
		// The bar shows a match count instead of "N replaced" whenever matches survive a
		// replace (skipped container matches), so specs read the replaced count here.
		getSearchReplacedCount: (): number | null => editor.getSearch().replacedCount,
		// ── Image-paste controls (the hook itself is installed by the page) ──
		imagePaste: {
			setResponses: (responses: ImagePasteResponse[]): void => {
				imagePasteResponses = responses;
			},
			release: (at = 0): void => heldImports.splice(at, 1)[0]?.(),
			getCalls: (): ImagePasteCall[] => [...imagePasteCalls],
			reset: (): void => {
				imagePasteResponses = [];
				imagePasteCalls.length = 0;
				heldImports = [];
				clipboardErrors.length = 0;
			},
			// Each clipboard `error` since the reset, and whether it carried the hook's own throw.
			errors: () => [...clipboardErrors],
			canImportImages: (): boolean => editor.canImportImages,
			// `editor.importImages` into the block at `path`, files made here by name and type.
			importImages: (path: number[], slot: number, files: { name: string; type: string }[]) => {
				const into = blockAtPath(editor.doc.blocks, path)!;
				const made = files.map(({ name, type }) => new File(['x'], name, { type }));
				importTicket = editor.importImages(made, { into, slot });
			},
			importSlot: (): number | null => importTicket?.slot() ?? null,
			// The settled ticket's files by name, in its three outcomes.
			importSettled: async () => {
				const outcome = await importTicket!.settled;
				const names = (files: readonly File[]) => files.map((file) => file.name);
				return {
					landed: names(outcome.landed),
					declined: names(outcome.declined),
					failed: names(outcome.failed)
				};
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
		// ── Paint over the whole document, by block path, listed after the route's plugins ────
		docPaint: createDocPaints(editor, () => plugins),
		// ── Rect probe: geometry by block path, for specs that scroll or measure ──
		// DOMRects don't survive page.evaluate as class instances, so each spec extracts
		// the numeric fields it needs inside its own evaluate.
		rects: {
			blockRect: (path: number[]): DOMRect | null => editor.__test.getEditorRects().blockRect(path),
			rangeRects: (path: number[], start: number, end: number): DOMRect[] =>
				editor.__test.getEditorRects().rangeRects(path, start, end),
			caretRect: (): DOMRect | null => editor.__test.getEditorRects().caretRect(),
			reveal: (path: number[]): Promise<boolean> => editor.__test.getEditorRects().reveal(path),
			scrollTo: (path: number[], opts?: { block?: 'nearest' | 'center' }): Promise<boolean> =>
				editor.__test.getEditorRects().scrollTo(path, opts)
		},
		// ── Each `edit`'s changes, with the text before it, as a host relaying them reads them ──
		edits: {
			start: (): void => {
				let text = editor.doc.text;
				editProbe.heard = [];
				editProbe.stop = editor.on('edit', (info) => {
					editProbe.heard.push({ before: text, changes: info.changes });
					text = info.doc.text;
				});
			},
			stop: (): HeardEdit[] => {
				editProbe.stop?.();
				return editProbe.heard;
			}
		},
		// ── What a host's key handler reads, beside what the editor's own key commands read ──
		keyReads: {
			start: (): void => {
				keyProbe.keys = [];
				const listen = (e: KeyboardEvent) => {
					const live = editor.__test.getPathSelection();
					const sel = editor.selection;
					keyProbe.keys!.push({
						key: e.key,
						live: live && {
							anchor: byteAtPoint(editor.doc.blocks, live.anchor),
							head: byteAtPoint(editor.doc.blocks, live.focus)
						},
						selection: sel && { anchor: sel.anchor, head: sel.head }
					});
				};
				editor.element.addEventListener('keydown', listen, true);
				keyProbe.stop = () => editor.element.removeEventListener('keydown', listen, true);
			},
			stop: () => {
				keyProbe.stop?.();
				return keyProbe.keys;
			}
		},
		// ── The view probe (drives `editor.view` from e2e) ──────────────────
		// A held block and an overlay can't cross page.evaluate, so the probe keeps them.
		view: {
			hold: (index: number): void => void (viewProbe.held = editor.doc.blocks[index] ?? null),
			// A command run on the held block, as a toolbar's button over that block runs it.
			run: (commandId: string): boolean => editor.run(commandId, viewProbe.held),
			head: (): number | null => editor.selection?.head ?? null,
			// The ends a host reads, and the document's text between them.
			selected: () => {
				const sel = editor.selection;
				if (!sel) return null;
				const { anchor, head, from, to } = sel;
				return { anchor, head, text: editor.doc.text.slice(from, to) };
			},
			selectRange: (anchor: number, head: number): Promise<boolean> =>
				editor.select({ anchor, head }),
			posAt: (x: number, y: number): number | null => editor.view.posAt({ x, y }),
			caretBox: (): PlainRect | null => {
				const box = editor.view.caretBox();
				return box && plainRect(box);
			},
			caretBoxAt: (at: number): PlainRect | null => {
				const box = editor.view.caretBoxAt(at);
				return box && plainRect(box);
			},
			select: (at: number): Promise<boolean> => editor.select(at),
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
			dropOverlay: (): void => viewProbe.drop?.(),
			// A line two px wide and as tall as the caret it stands for.
			pin: (at: number): void => {
				const el = document.createElement('div');
				el.dataset.testid = 'view-pin';
				el.style.cssText =
					'width: 2px; height: var(--editor-pin-height); background: magenta; pointer-events: none';
				viewProbe.pin = editor.view.pin(el, at);
			},
			// `count` pins spread over the first `span` bytes.
			pins: (count: number, span: number): void => {
				for (let i = 0; i < count; i++) {
					const el = document.createElement('div');
					el.dataset.testid = 'many-pins';
					editor.view.pin(el, Math.floor((i * span) / count));
				}
			},
			pinsShown: (): number =>
				[...editor.element.querySelectorAll<HTMLElement>('[data-testid="many-pins"]')].filter(
					(el) => el.style.visibility !== 'hidden'
				).length,
			// Notes in a column of the page's own, each level with its range's first line and pushed
			// down by the one above it, `tall` px each.
			notes: (ranges: { from: number; to: number }[], tall: number): void => {
				const column = document.createElement('div');
				column.dataset.testid = 'notes';
				column.style.cssText = 'position: absolute; top: 0; right: 0; width: 80px';
				const parent = editor.element.parentElement!;
				parent.style.position = 'relative';
				parent.append(column);
				const notes = ranges.map((_, i) => {
					const el = column.appendChild(document.createElement('div'));
					el.textContent = `note ${i}`;
					el.style.cssText = `position: absolute; height: ${tall}px`;
					return el;
				});
				viewProbe.stopNotes = editor.view.track(() => {
					const top = column.getBoundingClientRect().top;
					const lines = ranges.map((range) => editor.view.boxesOf(range)[0]?.top);
					return () => {
						let floor = 0;
						notes.forEach((note, i) => {
							const line = lines[i];
							note.style.visibility = line === undefined ? 'hidden' : '';
							if (line === undefined) return;
							const y = Math.max(line - top, floor);
							note.style.top = `${y}px`;
							floor = y + tall;
						});
					};
				});
			},
			// A host whose measure narrows the editor's text by a tenth of the text's height, so its
			// own write changes the sizes the editor watches.
			narrowByHeight: (): void => {
				const root = editor.element;
				const list = root.querySelector(':scope > .block-list')!;
				viewProbe.stopNotes = editor.view.track(() => {
					const { height } = list.getBoundingClientRect();
					return () => void (root.style.paddingRight = `${Math.round(height / 10)}px`);
				});
			}
		},
		// ── Cross-block caretRect timing probe ─────────────────────────────
		// Read inside the synchronous handler, before the data-painted-range attribute updates, so
		// the probe fails if caretRect reads the attribute instead of SelectionState.
		startCrossBlockCaretProbe: (): void =>
			caretProbe.start((state) =>
				editor.__test.getEventChannel().on('selectionChange', (sel) => {
					if (state.captured || !sel || !isCrossBlockSnapshot(sel)) return;
					const r = editor.__test.getEditorRects().caretRect();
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
				editor.__test.getEventChannel().on('selectionChange', (sel) => {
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
		drainRender: (): Promise<void> => rendered(),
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
		getSourceHash: (): string => hashSource(editor.__test.readSource()),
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
				editor.__test.getEventChannel().on('edit', (e: { path: readonly number[] }) => {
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
				editor.__test.getEventChannel().on('error', (e) => {
					origins.push(e.origin);
				})
			),
		getCapturedErrors: (): string[] => errorProbe.peek(),
		// ── Menu-change capture probe ─────────────────────────────────────
		startMenuChangeCapture: (): void =>
			menuProbe.start((changes) =>
				editor.__test.getEventChannel().on('menuChange', (open) => {
					changes.push(open);
				})
			),
		stopMenuChangeCapture: (): boolean[] => menuProbe.stop(),
		// ── Source-swap capture probe ─────────────────────────────────────
		startSourceSwapCapture: (): void =>
			sourceSwapProbe.start((generations) =>
				editor.__test.getEventChannel().on('sourceSwap', ({ generation }) => {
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
