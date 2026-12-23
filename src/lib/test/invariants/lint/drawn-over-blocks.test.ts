/**
 * What the editor draws over its blocks from outside them, and what hears every scroller. G4.537:
 * a file that puts an element at a measured place follows the layout track, or is listed with what
 * moves it instead. G4.538: each capture of every scroller's scroll is listed with its reason.
 */

import { collectEditorSources, type SourceFile } from './scan-source';
import {
	describeFileRules,
	describeManifests,
	under,
	type FileRule,
	type Probe
} from './file-rule';
import { SOURCE, SOURCE_DIR } from './source-paths';

const at = (relPath: string, code: string): Probe => ({ relPath, code });

/** A `top` written in px from a value, as a style property or in markup. */
const MEASURED_TOP = /\.style\.top\s*=\s*`\$\{|\bstyle:top="?\{|\btop:\s*\$?\{/;
/** A call of the layout track, not of the open menus' own `menuPresence.track`. */
const TRACKS = /(?<!menuPresence\.)\btrack\(/;

const OVERLAYS = SOURCE_DIR.overlays;
const BLOCKS = SOURCE_DIR.blocks;
const COMPONENTS = SOURCE_DIR.components;

const PLACED_OVER_BLOCKS: FileRule = {
	id: 'G4.537 what is drawn over the blocks from outside them follows the layout track',
	population: (file: SourceFile) =>
		under(COMPONENTS, `${SOURCE_DIR.library}editor-actions/`)(file) ||
		file.relPath === SOURCE.editorView,
	matches: (file) => MEASURED_TOP.test(file.code) && !TRACKS.test(file.code),
	allowed: {
		[`${OVERLAYS}SelectionHandles.svelte`]:
			'the selection handles, which measure on the selection’s own changes, a scroll and the root’s size',
		[`${OVERLAYS}SelectionGapFill.svelte`]:
			'the paint between blocks, which measures on each change to the paint inside them',
		[`${OVERLAYS}SelectionOverlay.svelte`]: 'drawn inside its block, on `remeasure.ts`',
		[`${OVERLAYS}DecorationOverlay.svelte`]: 'drawn inside its block, on `remeasure.ts`',
		[`${BLOCKS}code/CodeBlockRail.svelte`]: 'a popout open against its button, in the viewport',
		[`${BLOCKS}table/TableActionMenu.svelte`]: 'a menu open against its button, in the viewport',
		[`${BLOCKS}table/TableBlock.svelte`]: 'the table’s own buttons, inside it',
		[`${COMPONENTS}drag-handle.ts`]: 'the grip, inside its block',
		[`${COMPONENTS}Editor.svelte`]: 'the drop line, the drop caret and the drag ghost, for a drag',
		[`${COMPONENTS}menu/BlockMenu.svelte`]: 'a menu, in the viewport',
		[`${COMPONENTS}menu/flyout-placement.ts`]: 'a submenu beside its row',
		[`${COMPONENTS}menu/InlineMenuHost.svelte`]: 'the typed-trigger list, in the viewport',
		[`${COMPONENTS}menu/SelectionToolbar.svelte`]: 'the toolbar, in the viewport',
		'src/lib/editor-actions/whole-block-focus-surface.svelte.ts':
			'the unseen input a held block types into, placed as it takes the focus'
	},
	reaches: [SOURCE.editorView, SOURCE.linkCardCommit, SOURCE.imageEditCommit],
	reason:
		'an element beside the blocks stays put when they move, and a list of what moves them kept per element always misses one: place it from `LayoutTrack.track` (`components/overlays/layout-track.ts`)',
	hits: [
		at(`${COMPONENTS}x.ts`, 'el.style.top = `${box.top}px`;'),
		at(`${COMPONENTS}X.svelte`, '<div style="left: {at.left}px; top: {at.top}px">'),
		at(`${COMPONENTS}X.svelte`, '<div style:top="{at.top}px">')
	],
	misses: [
		at(`${COMPONENTS}x.ts`, 'deps.track(() => () => { el.style.top = `${y}px`; });'),
		at(`${COMPONENTS}x.ts`, 'const top = el.style.top;')
	]
};

const SCROLL_CAPTURE = {
	id: 'G4.538 each capture of every scroller’s scroll is a listed file',
	matches:
		/addEventListener\(\s*'scroll',[^;]*?(?:\bcapture:\s*true|,\s*true\s*\)|\bSCROLL_CAPTURE\b)/,
	declared: {
		[`${OVERLAYS}layout-track.ts`]: 'what is drawn over the blocks from outside them',
		[`${OVERLAYS}remeasure.ts`]: 'what is drawn over a block from inside it',
		[`${OVERLAYS}SelectionHandles.svelte`]: 'the selection handles, which no track moves yet',
		'src/lib/caret/drawn-caret.svelte.ts': 'the drawn caret, under a scroller in its own block',
		[`${BLOCKS}code/CodeBlockRail.svelte`]: 'a popout in the viewport, which every scroll moves',
		[`${COMPONENTS}menu/InlineMenuHost.svelte`]: 'a list in the viewport, which every scroll moves',
		[`${COMPONENTS}menu/menu-anchor.svelte.ts`]: 'a menu in the viewport, which every scroll moves',
		[`${COMPONENTS}menu/SelectionToolbar.svelte`]:
			'the toolbar in the viewport, which every scroll moves',
		[`${COMPONENTS}corner-controls.ts`]: 'a block’s corner controls, moved clear of the find bar',
		'src/lib/decorations/mark-hover.ts': 'the mark under a still pointer, while one is hovered'
	},
	reason:
		'a scroll handler runs each frame of every scroll: something that follows its text goes through `LayoutTrack.track`, and anything else says here why it can’t',
	hits: [
		"window.addEventListener('scroll', place, true);",
		"root.addEventListener('scroll', onScroll, { capture: true, passive: true });",
		"window.addEventListener('scroll', onScroll, SCROLL_CAPTURE);"
	],
	misses: [
		"el.addEventListener('scroll', measure, { passive: true });",
		"window.removeEventListener('scroll', place, true);"
	]
};

const SOURCES = collectEditorSources();
describeFileRules([PLACED_OVER_BLOCKS], SOURCES);
describeManifests([SCROLL_CAPTURE], SOURCES);
