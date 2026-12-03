/**
 * A key over a range across blocks picks the block its end goes to through the stop finder (G4.432):
 * `selection/range-end-stops.ts`, which asks each block for its own stops, so a code block's end
 * stays in its body and a block's edge is one stop. A key route that walks to a neighbour by path
 * itself lands on a fence or skips a block's text, as every arrow over a range once did.
 */

import { collectEditorSources, LIBRARY_ROOTS } from './scan-source';
import { describeCallSiteRules, type CallSiteRule } from './call-site-rule';

const SEL = 'src/lib/selection/';
const KEY_ROUTES = new Set([
	`${SEL}keyboard-extend.ts`,
	`${SEL}shared-keydown.ts`,
	`${SEL}motion-keys.ts`,
	`${SEL}cross-block/keydown.ts`,
	`${SEL}range-end-stops.ts`
]);
const PROBE = `${SEL}keyboard-extend.ts`;

const RULE: CallSiteRule = {
	id: 'G4.432 a key over a range finds its end’s block through the stop finder',
	population: (file) => KEY_ROUTES.has(file.relPath),
	calls: [
		'nextCaretPath',
		'previousCaretPath',
		'firstOpaqueLeafAfter',
		'lastOpaqueLeafBefore',
		'firstCaretLeaf',
		'lastCaretLeaf'
	],
	holds: () => false,
	allowed: {
		[`${SEL}range-end-stops.ts :: sidewaysStop`]: 'the stop finder: past a block’s edge stop',
		[`${SEL}range-end-stops.ts :: lineStop`]: 'the stop finder: past a block’s first or last line',
		[`${SEL}range-end-stops.ts :: documentEdge`]:
			'the stop finder: the document’s first or last stop',
		[`${SEL}range-end-stops.ts :: firstOpaqueLeafAfter`]:
			'the leaf a line key stops on, past an image-only line',
		[`${SEL}range-end-stops.ts :: lastOpaqueLeafBefore`]:
			'the leaf a line key stops on, past an image-only line',
		[`${SEL}keyboard-extend.ts :: extendSidewaysFromCaret`]:
			'asks only whether a neighbour exists before the range opens; the end lands through `arrivalAt`',
		[`${SEL}keyboard-extend.ts :: extendOutOfTable`]:
			'a table steps by row, and leaving one lands at the start of the line past it',
		[`${SEL}keyboard-extend.ts :: extendFocusToDocEdge`]:
			'Mod+Shift+Home and End go to the document’s first or last leaf',
		[`${SEL}keyboard-extend.ts :: firstNonTransparentLeafFrom`]:
			'the document edge, past an image-only edge leaf',
		[`${SEL}keyboard-extend.ts :: lastNonTransparentLeafFrom`]:
			'the document edge, past an image-only edge leaf'
	},
	reason:
		'move a range end through `selection/range-end-stops.ts` (`sidewaysStop`, `lineStop`, `arrivalAt`), which asks the block for its own stops',
	hits: [
		{
			relPath: PROBE,
			code: 'function step(ctx) {\n\tconst next = nextCaretPath(doc, from.path);\n}'
		},
		{
			relPath: PROBE,
			code: 'function down(ctx) {\n\treturn firstOpaqueLeafAfter(doc, r, path);\n}'
		}
	],
	misses: [
		{
			relPath: PROBE,
			code: 'function step(ctx) {\n\treturn sidewaysStop(ctx, from, unit, dir);\n}'
		},
		{ relPath: `${SEL}path-lookup.ts`, code: 'function f() {\n\treturn nextCaretPath(doc, p);\n}' }
	]
};

describeCallSiteRules([RULE], collectEditorSources(LIBRARY_ROOTS));
