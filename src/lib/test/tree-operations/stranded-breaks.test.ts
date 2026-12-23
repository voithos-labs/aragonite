// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { checkNoStrandedBreak, strandedBreaks } from '#lib/tree-operations/stranded-breaks.js';
import { closedSplice } from '#lib/tree-operations/spliced-openers.js';
import { changedBytes, changesBetween } from '#lib/tree-operations/byte-changes.js';
import type { Change } from '#lib/core/change.js';
import { measured } from '#lib/tree-operations/top-level-starts.js';
import { readAsOpened } from '#lib/schema/opened-reading.js';
import { fixtureGrammar, parseFixture as parse } from '#lib/test/harness/fixture-grammar.js';
import { defaultGrammarView } from '#lib/schema/editor-grammar.js';
import { docPathFrom } from '#lib/core/coordinate-spaces.js';
import { createUndoController } from '#lib/editor-actions/commit/undo-controller.js';
import { legalizeWrite } from '#lib/tree-operations/content-write.js';
import { documentBody } from '#lib/tree-operations/node-primitives.js';
import { makeEditorActionsDeps } from '#lib/test/harness/editor-actions.js';

const BR = '\\\n';
const LF = '\n';

// Each row: the bytes before an edit, the bytes after it, and the stranded breaks it leaves, as
// [block, offset of the backslash in that block's raw].
const ROWS: [string, string, string, [number, number][]][] = [
	['Enter on the line after a break', `ab${BR}cd\n`, `ab${BR}\ncd\n`, [[0, 2]]],
	['a typed heading opener there', `ab${BR}cd\n`, `ab${BR}# cd\n`, [[0, 2]]],
	['a heading level over the block', `ab${BR}cd\n`, `## ab${BR}cd\n`, [[0, 5]]],
	['CRLF', `ab\\\r\ncd\r\n`, `ab\\\r\n\r\ncd\r\n`, [[0, 2]]],
	['a list item split', `- ab${BR}  cd\n`, `- ab${BR}- cd\n`, [[0, 4]]],
	['a quote cut below the break', `> ab${BR}> cd\n`, `> ab${BR}\ncd\n`, [[0, 4]]],
	[
		'a setext heading split at its second line',
		`ab${BR}cd${LF}===${LF}`,
		`ab${BR}===${LF}${LF}cd${LF}`,
		[[0, 2]]
	],
	['a line that stays: Shift+Enter again', `ab${BR}cd\n`, `ab${BR}${BR}cd\n`, []],
	['a backslash already ending its block', `ab${BR}`, `ab${BR}\n\n`, []],
	['an even run, no break', `ab\\\\\ncd\n`, `ab\\\\\n\ncd\n`, []],
	['a backslash the edit wrote', `ab\n`, `x${BR}\n# y\n`, []],
	['a code block', '```\nab\\\ncd\n```\n', '```\nab\\\n```\n\ncd\n', []]
];

describe('strandedBreaks', () => {
	for (const [name, was, now, expected] of ROWS)
		it(name, () => {
			const found = strandedBreaks(parse(was).children, parse(now).children, changesBetween);
			expect(found.map(({ index, offset }) => [index, offset])).toEqual(expected);
		});
});

// Miss-analysis: every splice row handed the minimal change, as the core's routes do; a draft's
// change can name the kept backslash, and its drop then overlapped the change.
describe('closedSplice', () => {
	const before = `ab${BR}cd${LF}`;
	const was = measured(readAsOpened(before, { grammar: fixtureGrammar, scope: 'document' }));
	const spliced = (change: Change) => {
		const { changes } = closedSplice(was, before, [change], fixtureGrammar);
		return changedBytes(before, 0, before.length, changes);
	};

	it('drops a break the change left alone', () => {
		expect(spliced({ from: 4, to: 4, insert: `# y${LF}` })).toBe(`ab${LF}# y${LF}cd${LF}`);
	});

	it('leaves a backslash a change names to that change', () => {
		const insert = `ab${BR}# cd${LF}`;
		expect(spliced({ from: 0, to: before.length, insert })).toBe(insert);
	});
});

// Miss-analysis: every splice row handed one change, so nothing told a byte between two changes of
// one write from a byte a change wrote, and the kept backslash between them read as written.
describe('closedSplice over a write of several changes', () => {
	const splicedOver = (before: string, changes: Change[]) => {
		const was = measured(readAsOpened(before, { grammar: fixtureGrammar, scope: 'document' }));
		const closed = closedSplice(was, before, changes, fixtureGrammar).changes;
		return changedBytes(before, 0, before.length, closed);
	};
	const before = `ab${BR}cd${LF}`;
	const X = { from: 0, to: 0, insert: 'X' };
	const HEADING = { from: 4, to: 4, insert: `# y${LF}` };

	it('drops a break left alone between two changes', () => {
		expect(splicedOver(before, [X, HEADING])).toBe(`Xab${LF}# y${LF}cd${LF}`);
	});

	it('drops it between three', () => {
		const Y = { from: 1, to: 1, insert: 'Y' };
		expect(splicedOver(before, [X, Y, HEADING])).toBe(`XaYb${LF}# y${LF}cd${LF}`);
	});

	it('drops it in a CRLF document', () => {
		const crlf = `ab\\\r\ncd\r\n`;
		const heading = { from: 5, to: 5, insert: '# y\r\n' };
		expect(splicedOver(crlf, [X, heading])).toBe('Xab\r\n# y\r\ncd\r\n');
	});

	it('keeps a backslash one change wrote whole, as the author’s', () => {
		const whole = { from: 0, to: 4, insert: `Xab${BR}# y${LF}` };
		expect(splicedOver(before, [whole])).toBe(`Xab${BR}# y${LF}cd${LF}`);
	});

	it('keeps a backslash a change wrote over its own byte', () => {
		const own = { from: 2, to: 3, insert: '\\' };
		expect(splicedOver(before, [X, own, HEADING])).toBe(`Xab${BR}# y${LF}cd${LF}`);
	});
});

// Miss-analysis: every in-place row emptied a paragraph's last line, which the write of its text
// drops; a setext heading's text ends above its underline, where that write doesn't look.
describe('a block written in place', () => {
	it('drops a break that now ends a setext heading’s text', () => {
		const { deps } = makeEditorActionsDeps(`ab${BR}cd${LF}===${LF}`);
		const text = `ab${BR}===${LF}`;
		const write = legalizeWrite(documentBody(deps.doc), 0, text, 'authored', defaultGrammarView);
		createUndoController(deps).typeLeaf(docPathFrom([0]), write, 0);
		expect(deps.doc.children[0].raw).toBe(`ab${LF}===${LF}`);
	});
});

describe('G1.303 over a write’s bytes', () => {
	const was = `ab${BR}cd${LF}`;

	it('names a break a write left stranded', () => {
		const found = checkNoStrandedBreak(was, `ab${BR}${LF}cd${LF}`, fixtureGrammar);
		expect(found?.code).toBe('stranded-break');
	});

	it('passes the same write with the break dropped', () => {
		expect(checkNoStrandedBreak(was, `ab${LF}${LF}cd${LF}`, fixtureGrammar)).toBeNull();
	});
});
