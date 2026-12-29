// The plugin-authoring API, published at the `@voithos-labs/aragonite/plugin` subpath: no embedding
// API (index.ts), no test helpers, and no type that names Svelte's (those are on `/svelte`). The
// grammar helpers a plugin's own syntax reads are on `/plugin/grammar`. The names are pinned
// by a test: adding or dropping one is a change to the plugin contract.

// ── Plugin unit ──────────────────────────────────────────────────────────────
// A spec with `contributes` makes a plugin value each editor reads for itself.
export { definePluginUnit as definePlugin } from './schema/plugin-unit';
export type {
	BlockType,
	Contribution,
	Editor,
	ImportOutcome,
	ImportPlace,
	ImportTicket,
	Plugin,
	PluginError,
	PluginList,
	PluginSpec
} from './schema/plugin-unit';
export { builtin } from './components/block-makers/builtin';
// A command a plugin lists, run by value, by `plugin/id` or by its chord.
export { command } from './schema/plugin-command';
export type { Chord, Command, CommandRun, CommandSpec } from './schema/plugin-command';
// The built-in command ids, which `editor.run` takes beside a plugin's own.
export type { CommandId } from './schema/commands';
// A list under the caret, opened by its trigger; a pick writes through a `MenuPick`.
export { menu } from './schema/caret-menu';
export type { CaretMenu, MenuPick, MenuRow, MenuRowProps } from './schema/caret-menu';
// Rows over the selection, or a range captured around the caret, in the editor's menus.
export type { ActionRow, Captured, SelectionAction } from './schema/selection-action';
export type { Icon, MenuIconName } from './menu-icons';
// The rows the insert menus offer, read through `editor.inserts`.
export type { InsertRow } from './schema/insert-catalogue';

// ── Block types ──────────────────────────────────────────────────────────────
// A plugin lists its block types in `contributes(...).blocks`; the editor derives how each behaves
// from its shape and writes its bytes.
export { lineBlock } from './components/block-makers/line-block';
export { fencedBlock } from './components/block-makers/fenced-block';
export { container } from './components/block-makers/container';
export type { ContainerLines, ContainerSpec } from './schema/container-block';
export type {
	BlockAction,
	BlockCommon,
	BlockInsert,
	BlockKey,
	Completion,
	Fence,
	FencedBlockSpec,
	LeafCommon,
	LeafDraw,
	LineBlockSpec
} from './schema/block-shapes';
// How a container's lines look; the editor writes its bytes from that.
export { QUOTE_LINES } from './core/parsers/blockquote';
export { fencedLines } from './schema/fenced-lines';
// A colon type's lines bring `directives`, the generic directive grammar, into the editors that
// list it; a host lists `directives` itself to read directives with no colon type.
export { colonLines } from './components/block-makers/colon-lines';
export { directives } from './components/blocks/directive/directives';
export type { ColonSpec } from './components/block-makers/colon-lines';
export { headedLines } from './schema/headed-lines';
export type {
	LineShape,
	MarkedLines,
	HeadedLines,
	IndentedLines,
	FencedLines,
	ColonLines
} from './core/strip-lines';

// ── Reading the document ─────────────────────────────────────────────────────
export type { Block, Doc, InlineType, Piece } from './schema/doc-view';
export type {
	FencedCodeData,
	HeadingData,
	LinkReferenceDefinitionData,
	ListData,
	ListItemData,
	SetextHeadingData,
	TableData,
	TableRowData,
	ThematicBreakData
} from './schema/builtin-data';
// What a block type's `height` reads besides the block: the editor's width and type metrics.
export type { HeightMetrics } from './schema/height-estimates';
export type { Mode } from './presentation-mode';
export type { Pin, View } from './schema/view';
export type { Selection, SelectionInput } from './schema/selection-read';
// What `editor.on` hears; `EditInfo` pairs each operation name with its detail.
export type { Change } from './core/change';
// Where a byte your plugin keeps stands after an edit's `changes`.
export { mapPos } from './tree-operations/byte-changes';
export type { EditInfo, EditorError, Events } from './editor-events';
// Text read as an editor running these plugins reads it, with no editor mounted.
export { grammar } from './components/editor-root/headless-grammar';
export type { Grammar } from './components/editor-root/headless-grammar';

// ── Inline constructs ────────────────────────────────────────────────────────
// A plugin lists its inline constructs in `contributes(...).inlines`: claimed at a prefix, drawn as
// a widget, a built-in image or link in its own syntax, or its bytes with a class.
export { inline } from './schema/inline-maker';
// A mark: a run of one character around text, drawn in its own element, toggled by its chord.
export { mark, type Mark, type MarkSpec } from './schema/mark-maker';
// A marker pair: two markers around text, in one block or two, drawn as nothing in live mode.
export { markerPair, type MarkerPair, type MarkerPairSpec } from './schema/marker-pair-maker';
// A wrap: two sides with text between them in one block, read as one construct that holds the text.
export { wrap, type WrapData, type WrapSpec } from './components/blocks/wrap/wrap-maker';
export type {
	FunctionMatcher,
	ImagePiece,
	Inline,
	InlineArm,
	InlineSpec,
	LinkPiece,
	MarkerSide,
	RegexMatcher,
	Widget,
	WidgetProps
} from './schema/inline-type';

// ── Drawing, paint and writes ────────────────────────────────────────────────
// What a block type's `draw` gets and hands back; the editor makes every editable element.
export type {
	BoxDrawContext,
	BoxFocus,
	ContainerDrawContext,
	DrawContext,
	Drawn,
	TextDrawContext,
	ViewportPoint
} from './schema/drawing';
// What `contributes(...).paint` lays over a block, in document bytes; `editor.repaint` asks again.
export type { BlockPaint, MarkAt, Paint, PaintContext } from './decorations/paint';
// The one shape a widget and a menu row take: fill the element the editor hands over, take new
// props through `update`. `/svelte` makes one from a Svelte component.
export type { PluginView, PluginViewHandle } from './plugin-view';
// `Editor.edit()`'s write, in the document's bytes, and what its commit came to.
export type { Draft, DraftResult } from './schema/drafts';
// A drawing whose renderer failed shows its source with the editor's own look.
export { renderSourceFallback } from './render-fallback';

// ── Code-block languages ─────────────────────────────────────────────────────
// What `contributes(...).code` answers, the editor drawing the tokens; a fence no plugin highlights
// paints plain.
export type {
	CodeHighlighter,
	CodeLanguage,
	CodePainter,
	CodeToken
} from './schema/code-highlighter';

// ── Paste rewrites ───────────────────────────────────────────────────────────
// A plugin value's rewrites of a paste: of the whole paste before it lands, and of pasted blocks by
// type where it lands as blocks.
export { blockRewrite, pasteRewrite } from './schema/paste-rewrite';
export type { BlockRewrite, PasteRewrite } from './schema/paste-rewrite';

// ── Helpers ──────────────────────────────────────────────────────────────────
// For a grammar with no early-stop byte: collect candidate positions once per block, then answer
// the first at or after `from` (-1 when none) behind a two-entry memo.
export { createScanIndex } from './scan-index';
// A keydown handler of your own that acts on a key starts with `if (neverACommand(e)) return;`,
// the question every editor keydown handler asks first.
export { neverACommand } from './browser/composition';
// Resolves once the editor's render of every state write made before the call is in the DOM, in
// either Svelte mode: await it before focusing or measuring what your block's last write drew.
export { rendered } from './rendered';
