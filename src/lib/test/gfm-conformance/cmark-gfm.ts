/**
 * cmark-gfm, GitHub's own Markdown library, through its Python binding (`pip install cmarkgfm`),
 * for runs too wide for GitHub's API. Raw HTML is rendered unsafe, as GitHub renders before it
 * sanitizes; the outline reader treats both outputs alike.
 */
import { spawnSync } from 'node:child_process';

const RENDER = `
import json, sys, cmarkgfm
from cmarkgfm.cmark import Options
options = Options.CMARK_OPT_UNSAFE | Options.CMARK_OPT_FOOTNOTES
documents = json.loads(sys.stdin.buffer.read().decode('utf-8'))
html = [cmarkgfm.github_flavored_markdown_to_html(d, options=options) for d in documents]
sys.stdout.buffer.write(json.dumps(html).encode('utf-8'))
`;

/** Each document's HTML, in one Python process. */
export function cmarkGfmHtml(documents: string[]): string[] {
	const result = spawnSync('python3', ['-c', RENDER], {
		input: JSON.stringify(documents),
		maxBuffer: 1 << 30,
		// Stops a hung interpreter; 50,000 documents render in seconds.
		timeout: 600_000
	});
	if (result.status !== 0) {
		throw new Error(`cmark-gfm failed (python3 with cmarkgfm installed?): ${result.stderr}`);
	}
	return JSON.parse(result.stdout.toString('utf8'));
}

/** An outline line read past where cmark-gfm's answer is not GitHub's: GitHub links a bare `www.`
 *  right after a `[`, and reads a task marker its own way. */
export function outsideCmarkGfmGaps(line: string): string {
	const indent = /^ */.exec(line)![0];
	const content = line
		.slice(indent.length)
		.replace(/^item \[[ x]\]$/, 'item')
		.replace(/\bautolink\b/g, '')
		.replace(/\(\s+/g, '(')
		.replace(/\s+\)/g, ')')
		.replace(/\b(\w+)\(\)/g, '$1')
		.replace(/ {2,}/g, ' ')
		.replace(/:? $|:$/, '');
	return indent + content;
}

/** Shapes past `outsideCmarkGfmGaps` where cmark-gfm's outline is not GitHub's. */
export const CMARK_GFM_GAPS: Record<string, RegExp> = {
	'task marker': /(?:[-*+]|\d{1,9}[.)])[ \t]+\[[ xX]\]/,
	// GitHub reads no definition there; cmark-gfm reads one.
	'angle destination with a space': /\]:[ \t]*<[^>\r\n]* [^>\r\n]*>/
};

/** The gap `source` holds, if any, which a divergence's key is filed under. */
export function cmarkGfmGap(source: string): string | undefined {
	return Object.keys(CMARK_GFM_GAPS).find((name) => CMARK_GFM_GAPS[name].test(source));
}
