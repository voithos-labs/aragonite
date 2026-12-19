/**
 * The editor's options and instance handle, free of Svelte types: `<Editor>`'s props add a
 * snippet `header` to these, and `createEditor`'s add an element one. Editor.svelte annotates its
 * props and methods against these, so neither can drift from the component.
 */
import type { Draft } from './schema/drafts';
import type { AnyBlockKind } from './core/nodes';
import type {
	CodeMenuItemsHook,
	PasteImageHook,
	ResolveImageUrl,
	ImageCrossOrigin,
	ResolveLinkUrl,
	RunCodeHook
} from './host-hooks';
import type { ImageLoadPolicy } from './core/inline-render';
import type { PresentationMode } from './presentation-mode';
import type { LinkClick } from './activation-click';
import type { KeybindingOverride } from './schema/keybinding-overrides';
import type { SearchState } from './search/search-state.svelte';
import type { PluginsProp } from './schema/plugin-unit';
import type { Editor, PluginError } from './schema/plugin-unit';
import type { Doc } from './schema/doc-view';
import type { SyntaxOptions } from './schema/editor-grammar';
import type { InteractionTraceEntry } from './debug/interaction-trace';
import type { InputRecordingHandle, InputRecordingOptions } from './debug/input-recorder';

export type { SyntaxOptions } from './schema/editor-grammar';
export type { InteractionTraceEntry } from './debug/interaction-trace';
export type { InputRecordingHandle, InputRecordingOptions } from './debug/input-recorder';
export type { InputRecording } from './debug/input-recording';

/** Every editor prop but `header`, whose type depends on how the editor is mounted. */
export interface EditorOptions {
	/** The Markdown the editor mounts with. A later write replaces the document, clearing undo,
	 *  when it differs from `doc.text`, and does nothing when it doesn't or is `undefined`. The
	 *  editor never writes back into it. */
	source?: string;
	resolveImageUrl?: ResolveImageUrl;
	imageCrossOrigin?: ImageCrossOrigin;
	resolveLinkUrl?: ResolveLinkUrl;
	imageLoadPolicy?: ImageLoadPolicy;
	onLinkActivate?: (url: string, event: MouseEvent) => void;
	/** Import hook for image-bearing pastes and dropped image files. Each image is offered in
	 *  order and the markdown returned is inserted at the caret (a drop's, for a drop); `null`
	 *  skips it. Installing it takes the whole paste: the clipboard's `text/plain` is not pasted. */
	onPasteImage?: PasteImageHook;
	/** Execution hook for code blocks. The editor runs nothing itself: installing this is what
	 *  puts the run button in a code block's side gutter, and the host owns the runtime, the
	 *  result, and where output goes. Absent, no run button renders. */
	onRunCode?: RunCodeHook;
	/** Overflow-menu hook for code blocks, consulted each time a menu opens so items can read
	 *  live state. Absent, or returning nothing, renders no overflow button: the editor has no
	 *  app-level actions of its own to offer there. */
	codeMenuItems?: CodeMenuItemsHook;
	/** The block drag handle (default on; never in reading mode), shown on hover, or outright on
	 *  touch. Only blocks a user picks up whole have one (code, tables, equations, diagrams,
	 *  pictures, list items, dividers, cards), never prose. `false` removes them, except on a
	 *  picture, whose handle is its only pointer move. Alt+Arrow reorder always works. */
	blockDragHandles?: boolean;
	/** The browser's own spell checker on prose (default on). `false` turns it off; a plugin that
	 *  checks spelling itself turns it off on its own while it runs. */
	spellcheck?: boolean;
	/** Faint text an empty block shows until something is typed, read live. A string shows only in
	 *  an empty document, never in reading mode; a function is asked for each empty block on screen
	 *  and returns the text or null. Painted in `--md-placeholder-color` and announced as
	 *  `aria-placeholder`. */
	placeholder?: string | ((block: PlaceholderBlock) => string | null);
	searchBar?: boolean;
	/** The editor's own formatting popover beside a prose selection (default on; reading mode
	 *  never shows it). A host with its own bar over `run` passes false. A finger's selection
	 *  on a touch screen still gets a small Cut, Copy and Paste bar then, since the editor replaced
	 *  the phone's own menu. */
	selectionToolbar?: boolean;
	/** Where the editor's own find/replace bar renders. Absent, it stays fixed inside the editor
	 *  root; an element moves that same bar into it, theme styling included, so an embed that
	 *  scrolls in the host can put it in a pane's own frame instead of mid-page. Read live, and
	 *  ignored while `searchBar` is false. Positioning inside it is the element's own business. */
	searchBarAnchor?: HTMLElement | null;
	/** Who owns the scroll, set once at mount. `'self'` (default) makes the editor root its own
	 *  scroll container, filling the element it sits in; give that element a height, or every block
	 *  stays mounted. `'host'` lets an ancestor scroll it, and the editor windows against that
	 *  scroller instead. The one behavioural difference is scroll anchoring; the consumer guide's
	 *  scrollMode section has the trade. */
	scrollMode?: 'self' | 'host';
	/** Theme name reflected to `data-editor-theme` on the editor root. Built-ins:
	 *  `'dark'` (default) and `'light'`; any other value activates a consumer's
	 *  own `.editor[data-editor-theme='<name>']` token block. The editor paints no
	 *  background, so the name should match the page; a host color the page leaves
	 *  undeclared takes this theme's built-in value. */
	theme?: string;
	/** Who draws the caret, read live; only a drawn one shows the format the next letter will get.
	 *  `'auto'` (default) draws on a fine pointer and leaves a touch screen the browser's own;
	 *  `'drawn'` draws on any pointer; `'native'` keeps the browser's wherever it can draw one (the
	 *  editor still draws beside a widget, at a gap and at a code chip's edge). Forced colors keep
	 *  the browser's. The selection stays the browser's, so IME and screen readers don't change. */
	caret?: 'auto' | 'native' | 'drawn';
	/** How the document presents, read live like `theme`; `'source'` by default. The consumer
	 *  guide's Presentation modes section describes what each mode shows and allows. */
	presentationMode?: PresentationMode;
	/** Which click follows a link, or a widget that goes somewhere, in live mode, read live:
	 *  `'modifier'` (default) is Ctrl/Cmd-click, and `'plain'` any click, as on a web page, with a
	 *  link edited by the arrow keys, Mod+K or its "Edit link" menu row. Reading mode follows any
	 *  click; source and preview modes, which show a link's syntax, keep Ctrl/Cmd. */
	linkClick?: LinkClick;
	/** Per-instance keymap overrides over the built-in command vocabulary. */
	keybindings?: KeybindingOverride[];
	/** The plugins this editor runs, read at mount; `use` changes them later, a new value here
	 *  doesn't. Each is read for this editor alone: call it with options for per-editor ones. */
	plugins?: PluginsProp;
	/** Hears what a plugin throws installing, reading its options, setting up, in a listener or in a
	 *  command, the errors raised while the editor mounts included. Its views and decorations still
	 *  report on the `error` event alone. */
	onError?: (error: PluginError) => void;
	/** GFM syntaxes to switch off in this editor, each on by default and read once at mount:
	 *  `indentedCode: false` reads a line indented by a tab or four spaces as prose, and
	 *  `setextHeading: false` reads `===` or `---` under text as prose or a divider. Only the
	 *  reading changes: a loaded file keeps every byte, and saves as it came. */
	syntax?: SyntaxOptions;
}

/** When a prop's new value takes effect: `live` at once (a hook is called as it stands at each
 *  use), `once` never, since it is read at mount. */
export type PropTiming = 'live' | 'once';

/** What a wrapper needs to know about one option. `boolean` marks the options typed `boolean`,
 *  which a wrapper like Vue must declare with no default so an absent one keeps the editor's. */
export type EditorOptionSpec<T> = [NonNullable<T>] extends [boolean]
	? { readonly timing: PropTiming; readonly boolean: true }
	: { readonly timing: PropTiming; readonly boolean?: never };

/** One spec for every key of `P`, optional keys included. */
export type EditorOptionSpecs<P = EditorOptions & { header?: unknown }> = {
	readonly [K in keyof Required<P>]: EditorOptionSpec<P[K]>;
};

/**
 * Every editor option, `header` included, with when a new value takes effect and whether it's a
 * boolean. `createEditor` skips the `once` options on `update`, and a framework wrapper declares
 * its props from this list.
 */
export const EDITOR_OPTION_SPECS = {
	source: { timing: 'live' },
	theme: { timing: 'live' },
	presentationMode: { timing: 'live' },
	linkClick: { timing: 'live' },
	caret: { timing: 'live' },
	keybindings: { timing: 'live' },
	placeholder: { timing: 'live' },
	searchBar: { timing: 'live', boolean: true },
	searchBarAnchor: { timing: 'live' },
	selectionToolbar: { timing: 'live', boolean: true },
	blockDragHandles: { timing: 'live', boolean: true },
	spellcheck: { timing: 'live', boolean: true },
	imageLoadPolicy: { timing: 'live' },
	header: { timing: 'live' },
	resolveImageUrl: { timing: 'live' },
	imageCrossOrigin: { timing: 'live' },
	resolveLinkUrl: { timing: 'live' },
	onLinkActivate: { timing: 'live' },
	onPasteImage: { timing: 'live' },
	onRunCode: { timing: 'live' },
	codeMenuItems: { timing: 'live' },
	plugins: { timing: 'once' },
	onError: { timing: 'live' },
	syntax: { timing: 'once' },
	scrollMode: { timing: 'once' }
} as const satisfies EditorOptionSpecs;

/** The empty block a function `placeholder` is asked about. */
export interface PlaceholderBlock {
	kind: string;
	/** Child indices from the document root. */
	path: number[];
	/** The whole document is this one empty block. */
	documentEmpty: boolean;
	/** The caret is in this block. */
	focused: boolean;
	/** False in reading mode. */
	editable: boolean;
}

export interface InsertMarkdownOptions {
	/** `caret` (the default) inserts where the caret is; `below` inserts a block of its own: at the
	 *  caret on an empty line, item or to-do, else in a new paragraph after the top-level block. */
	placement?: 'caret' | 'below';
}

/** The `bind:this` handle a consumer can name and hold a ref to. */
export interface EditorInstance extends Editor {
	/** Replaces the document with `text`, even text it already holds, clearing undo; heard as
	 *  `load`, never `edit`. Returns the new document. */
	load(text: string): Doc;
	/** Switches the presentation mode until the `presentationMode` prop next changes. */
	setMode(mode: PresentationMode): void;
	/** Switches the theme until the `theme` prop next changes. */
	setTheme(theme: string): void;
	/** Turns plugins on and off in this editor; undo history stays. A list that reads the text
	 *  differently reads the document again and drops the selection; one that doesn't keeps both.
	 *  What a plugin turned off added goes away with it. A call that fails part way leaves the
	 *  editor running the list it ran and says so on `error`. */
	use(plugins: PluginsProp): void;
	/**
	 * The block kind at `path` (child indices from the document root), or null when the path
	 * addresses no block: an out-of-range index, and the empty root path, which is the document
	 * itself. A read, not a handle: the node stays inside the editor. A plugin block answers its
	 * own declared kind name.
	 */
	getBlockKindAt(path: number[]): AnyBlockKind | null;
	/**
	 * An edit against the document as it is now, in byte offsets of its text: `replace` ranges,
	 * `insert` Markdown at the caret, then `commit` them as one undo step, now or after a wait. A
	 * write that landed in a range since makes the commit refuse, with the reason, rather than throw.
	 */
	edit(): Draft;
	/**
	 * Writes changes another editor made, exactly as given, with no undo entry; heard as `edit` with
	 * `op: 'applyChanges'` and `origin`. The changes are in the bytes the editor holds now, in order,
	 * none overlapping. One that doesn't fit throws, with nothing written.
	 */
	applyChanges(
		changes: readonly { from: number; to: number; insert: string }[],
		options?: { origin?: unknown }
	): void;
	/**
	 * Insert markdown as pasting it would, less its last line ending (a snippet's terminator): the
	 * selection deleted first (a lone URL links it), one undo entry, focus at the last place it
	 * holds, one line after text as text. False, with nothing changed, with no caret or in reading
	 * mode. `placement: 'below'` makes it a block of its own: an empty line, item or to-do at the
	 * caret takes it, else an empty paragraph added after the caret's top-level block.
	 */
	insertMarkdown(md: string, options?: InsertMarkdownOptions): Promise<boolean>;
	/**
	 * Whether the command's toggle reads on where a keypress would land: a toolbar's pressed
	 * state, from the same bytes the toggle would rewrite. State, not permission, so a disabled
	 * button may still paint pressed. Over a cross-block range, true only where every touched block
	 * has the mark. False for an id with no state, and with nothing focused.
	 */
	isCommandActive(commandId: string): boolean;
	getSearch(): SearchState;
	getDiagnostics(): EditorDiagnostics;
	/**
	 * Every modifier chord `claims` can answer true for somewhere, normalized (`Mod` covers Ctrl
	 * and Cmd): every block kind's keymap, the text keys, active plugins, `keybindings` and search,
	 * composed live, for a host's accelerator table. Bare keys aren't listed, nor is a keymap chord
	 * turned off with `command: null`, unless it's also a text key (undo, redo), which stays. For the
	 * keystroke in hand, ask `claims`.
	 */
	reservedChords(): ReadonlySet<string>;
}

/**
 * Diagnostics for a bug report: turn the interaction trace on, read it, and serialize a
 * report a user can attach. Recording is off by default, so a consumer opts in, reproduces
 * the problem, then serializes. The trace is process-global: two instances interleave entries.
 */
export interface EditorDiagnostics {
	enableTrace(): void;
	disableTrace(): void;
	isTraceEnabled(): boolean;
	traceSnapshot(): InteractionTraceEntry[];
	/**
	 * A fenced-markdown snapshot (timestamp, trace tail, ops-log tail, selection). The
	 * document source is left out by default; pass `{ includeSource: true }` to opt in.
	 */
	serializeDiagnostics(opts?: { includeSource?: boolean }): string;
	/**
	 * Records this editor's input until `stop()`, which returns the recording as JSON-ready data:
	 * each step's events, bytes hash and selection. Text (typed characters, key codes, event data,
	 * clipboard and DOM text) is left out unless `includeText` is set. The format is a diagnostics
	 * file, not a stable contract before 1.0. Recordings run independently of each other.
	 */
	recordInput(options?: InputRecordingOptions): InputRecordingHandle;
}
