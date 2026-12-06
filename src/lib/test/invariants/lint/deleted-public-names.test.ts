/**
 * G4.414: a public name the plugin API freeze deleted is named nowhere: not in the library's code,
 * the bundled packages, the examples or the docs. A retired catalog entry names the deleted name
 * on purpose, so that line is skipped. verify-pack.mjs holds the published declarations.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { deletedNamesIn } from '../../../../../scripts/pack/deleted-names.mjs';
import { collectFiles } from './scan-source';
import { SOURCE_DIR } from './source-paths';

const SKIP = ['node_modules', 'dist', '.svelte-kit', 'build'];
const CODE = ['.ts', '.svelte', '.tsx', '.vue', '.js', '.mjs'];

// Only what the repo holds: a checkout's ignored or untracked files (a smoke's copied example,
// a local runbook) are nobody's published text.
const tracked = new Set(
	execFileSync('git', ['ls-files', '-z'], { timeout: 30_000 }).toString().split('\0')
);

// The library's suites are left out: a row that pins a name's absence names it.
const codeFiles = (): string[] =>
	[
		...collectFiles(SOURCE_DIR.library, { extensions: CODE, skip: [...SKIP, 'test', 'e2e'] }),
		...collectFiles('packages', { extensions: CODE, skip: [...SKIP, 'test'] }),
		...collectFiles('examples', { extensions: CODE, skip: SKIP })
	].filter((file) => tracked.has(file));

const docFiles = (): string[] =>
	collectFiles('docs', { extensions: ['.md'], skip: ['changelog', 'research'] }).filter(
		(file) => file !== 'docs/changelog.md' && tracked.has(file)
	);

const RETIRED = /_Retired_|· Retired\./;

/** The deleted names `text` holds outside a retired catalog entry's line. */
function namesOutsideRetired(text: string): string[] {
	const lines = text.split('\n').filter((line) => !RETIRED.test(line));
	return deletedNamesIn(lines.join('\n'));
}

const hitsIn = (files: string[]) =>
	files
		.map((file) => ({ file, names: namesOutsideRetired(readFileSync(file, 'utf8')) }))
		.filter(({ names }) => names.length > 0);

describe('G4.414 no deleted public name is left', () => {
	it('names none in the library, the packages or the examples', () => {
		expect(hitsIn(codeFiles())).toEqual([]);
	});

	it('names none in the docs', () => {
		expect(hitsIn(docFiles())).toEqual([]);
	});

	it('finds a name as a word and skips a retired entry', () => {
		expect(namesOutsideRetired('call registerBlockKind(x) and registerBlockKindLater')).toEqual([
			'registerBlockKind'
		]);
		expect(namesOutsideRetired('**G9.1 · Retired.** `installPlugins` went.')).toEqual([]);
	});
});
