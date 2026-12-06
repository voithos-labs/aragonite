/**
 * G4.484: a block's own removal of a selection is written in one file. A cut, a menu's Cut and a
 * break key or command over a selection in a text block or a table cell remove it through
 * `components/blocks/editable/surface-write.ts`, which waits for a shown source first.
 */

import { collectEditorSources, LIBRARY_ROOTS } from './scan-source';
import { describeCallSiteRules, type CallSiteRule } from './call-site-rule';
import { SOURCE, SOURCE_DIR } from './source-paths';

const HOME = SOURCE.surfaceWrite;

const REMOVAL_IN_ONE_FILE: CallSiteRule = {
	id: 'G4.484 a block’s own removal of a selection is written in one file',
	population: (file) => file.relPath !== HOME && file.relPath.startsWith(SOURCE_DIR.components),
	calls: ['selectionRemoval', 'replaceDrawnRange', 'drawnRangeWrite'],
	// An insertion over a range is the typed edit's own write; only a removal is bound here.
	holds: (args, callee) => callee !== 'selectionRemoval' && !/,\s*''\s*,/.test(args),
	reason: 'remove the selection with the block’s `removeSelection` (`selectionRemover`)',
	hits: [
		{
			relPath: 'src/lib/components/x.ts',
			code: "function f(n, r, s) {\n\treplaceDrawnRange(n, r, '', s);\n}"
		},
		{
			relPath: 'src/lib/components/x.svelte',
			code: 'function f(n, r, s) {\n\treturn selectionRemoval(n, r, s);\n}'
		},
		{
			relPath: 'src/lib/components/x.ts',
			code: "function f(n, r, s) {\n\treturn drawnRangeWrite(n, r, '', s);\n}"
		}
	],
	misses: [
		{ relPath: HOME, code: 'function f(n, r, s) {\n\treturn selectionRemoval(n, r, s);\n}' },
		{
			relPath: 'src/lib/components/x.ts',
			code: 'function f(n, r, t, s) {\n\treplaceDrawnRange(n, r, t, s);\n}'
		}
	]
};

describeCallSiteRules([REMOVAL_IN_ONE_FILE], collectEditorSources(LIBRARY_ROOTS));
