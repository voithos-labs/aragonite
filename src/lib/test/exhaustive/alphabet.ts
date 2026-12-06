// What the bounded-exhaustive suites enumerate: every string up to a length over the characters
// that change how Markdown reads (block and inline markers, a letter, a space, a newline). The
// lengths `npm test` runs keep each suite to seconds; `npm run test:exhaustive` raises them.

import { useFixturePlugins } from '#lib/test/harness/fixture-grammar.js';
import { admonitions } from '#packages/admonitions/src/index.js';
import { footnotes } from '#packages/footnotes/src/index.js';
import { latex } from '#packages/latex/src/index.js';

export const EXHAUSTIVE_ALPHABET = [
	'#',
	'>',
	'-',
	'*',
	'_',
	'[',
	']',
	'|',
	'`',
	'$',
	':',
	'!',
	'a',
	' ',
	'\n'
] as const;

const FULL = process.env.EXHAUSTIVE_FULL === '1';

/** The plugin syntax gets the longer full run, since it reads every built-in construct too. */
export const ROUND_TRIP_LENGTH = FULL ? 7 : 5;
export const BUILT_IN_ROUND_TRIP_LENGTH = FULL ? 6 : 5;
export const INLINE_LENGTH = FULL ? 6 : 5;
/** A release raises it to 4 (about 14 minutes); past that the count outgrows any run. */
export const EDIT_LENGTH = Number(process.env.EXHAUSTIVE_EDIT_LENGTH ?? (FULL ? 3 : 2));

/** Lists the bundled plugins whose syntax these characters spell on the fixture editor: `$` math,
 *  `:::` and `> [!` boxes, `[^` footnotes. Called in each test, since the list clears between tests. */
export function useAlphabetPlugins(): void {
	useFixturePlugins([admonitions, footnotes, latex]);
}

/** Failures past this many are counted, not listed. */
export const LISTED_FAILURES = Number(process.env.EXHAUSTIVE_LISTED ?? 20);
