/**
 * G4.443: every block surface takes `beforeinput` through `editableSurface.onBeforeInput`, which asks
 * first whether the input is the default of a key the keymap already answered (G4.442). A block
 * that listened itself would run a disabled Enter's or Shift+Enter's break, at a caret or over a
 * range.
 */

import { describeFileRules, type FileRule } from './file-rule';
import { collectEditorSources } from './scan-source';
import { SOURCE, SOURCE_DIR } from './source-paths';

const PROBE = `${SOURCE_DIR.blocks}probe.svelte`;

const RULE: FileRule = {
	id: 'G4.443 a block surface takes beforeinput through the editable surface',
	population: (file) =>
		file.relPath.startsWith(SOURCE_DIR.blocks) || file.relPath === SOURCE.drawnBody,
	// An attribute or a property whose handler is not the surface's; a property's type is none.
	matches:
		/onbeforeinput\s*(?:=\s*\{|:)(?!\s*editableSurface\.onBeforeInput\b)(?![^\n]*=>\s*void;)|addEventListener\(\s*['"]beforeinput['"]/,
	reason:
		'a block that hears beforeinput past the editable surface misses the check that a break is a disabled key’s default; bind `editableSurface.onBeforeInput`',
	reaches: [
		SOURCE.textBlockComponent,
		SOURCE.codeBlockComponent,
		SOURCE.tableCell,
		SOURCE.editableLeaf
	],
	hits: [
		{ relPath: PROBE, code: '<div onbeforeinput={onBeforeInput}></div>' },
		{ relPath: PROBE, code: 'const attrs = { onbeforeinput: (e) => write(e) };' },
		{ relPath: PROBE, code: "el.addEventListener('beforeinput', handle);" }
	],
	misses: [
		{ relPath: PROBE, code: '<div onbeforeinput={editableSurface.onBeforeInput}></div>' },
		{ relPath: PROBE, code: 'const attrs = { onbeforeinput: editableSurface.onBeforeInput };' },
		{ relPath: PROBE, code: 'onbeforeinput: (e: InputEvent) => void;' }
	]
};

describeFileRules([RULE], collectEditorSources());
