// @vitest-environment jsdom
// A range that starts on a block with no text (a divider, a table) and ends inside the first text of
// a container leaves the rest of that text where it was: no start text is left for it to join, so
// the container keeps its opening (a footnote's label, an alert's type line, a quote's or an item's
// marker), and text, a break and every removal land before the rest. Controls: a range that leaves
// no rest, a code block start, a paragraph start (the twin, whose text the rest joins), a callout.
// Miss-analysis: the core's kept openings were held only on fenced hosts; no row ran a range from a
// block with no text into a footnote definition, an alert or a quote.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	destroyMountedEditors,
	installLayoutStubs
} from '#lib/test/harness/mount-editor.svelte.js';
import {
	installClipboardEvents,
	installSystemClipboard
} from '#lib/test/harness/clipboard-events.js';
import { takeDevWarns } from '#lib/test/support/warn-gate.js';
import { lettered, type Gesture } from './atom-start';

beforeAll(installLayoutStubs);
beforeEach(() => {
	installClipboardEvents();
	installSystemClipboard();
});
afterEach(async () => {
	await destroyMountedEditors();
	takeDevWarns();
});

const ATOMS: Record<string, string> = {
	divider: '***',
	table: '| a | b |\n| - | - |\n| c | d |'
};
// Each end with `⟧` where the range stops, and what it leaves with `@` before the rest.
const ENDS: Record<string, [string, string]> = {
	'a footnote definition': ['[^1]: fi⟧rst', '[^1]: @rst'],
	'an alert': ['> [!NOTE]\n> fi⟧rst', '> [!NOTE]\n> @rst'],
	'a quote': ['> fi⟧rst', '> @rst'],
	'a list item': ['- fi⟧rst\n- second', '- @rst\n- second']
};
// What each gesture writes before the rest, the letter after it included.
const WRITES: [Gesture, string][] = [
	['type', 'Qx'],
	['paste', 'Qx'],
	['Delete', 'x'],
	['cut', 'x']
];

const doc = (start: string, end: string) => `before[^1]\n\n⟦${start}\n\n${end}\n\nafter\n`;

describe('a range from a block with no text keeps the container it enters', () => {
	for (const [atom, start] of Object.entries(ATOMS))
		for (const [name, [end, left]] of Object.entries(ENDS))
			for (const [gesture, written] of WRITES)
				it(`${atom} into ${name}, ${gesture}`, async () => {
					const table = atom === 'table' ? 1 : undefined;
					expect(await lettered(doc(start, end), 'source', gesture, table)).toBe(
						`before[^1]\n\n${left.replace('@', written)}\n\nafter\n`
					);
				});

	it('Backspace lands at the end of the block before, the container kept', async () => {
		expect(await lettered(doc('***', '> fi⟧rst'), 'source', 'Backspace')).toBe(
			'before[^1]x\n\n> rst\n\nafter\n'
		);
	});

	it('Enter breaks before the rest, inside the container', async () => {
		expect(await lettered(doc('***', '[^1]: fi⟧rst'), 'source', 'Enter')).toBe(
			'before[^1]\n\n[^1]: \n    xrst\n\nafter\n'
		);
	});

	it('live mode and CRLF', async () => {
		const crlf = doc('***', '> [!NOTE]\n> fi⟧rst').replace(/\n/g, '\r\n');
		expect(await lettered(crlf, 'source', 'type')).toBe(
			'before[^1]\r\n\r\n> [!NOTE]\r\n> Qxrst\r\n\r\nafter\r\n'
		);
		await destroyMountedEditors();
		expect(await lettered(doc('***', '[^1]: fi⟧rst'), 'live', 'type')).toBe(
			'before[^1]\n\n[^1]: Qxrst\n\nafter\n'
		);
	});
});

describe('controls', () => {
	it('with no rest left, text stands where the range was, outside the quote', async () => {
		const marked = 'first\n\n⟦***\n\nbody\n\n> one⟧\n>\n> two\n';
		expect(await lettered(marked, 'source', 'type')).toBe('first\n\nQx\n\n>\n> two\n');
	});

	it('a code block start keeps its bytes: the rest joins where the block stood', async () => {
		expect(await lettered(doc('```\ncode\n```', '[^1]: fi⟧rst'), 'source', 'type')).toBe(
			'before[^1]\n\nQxrst\n\nafter\n'
		);
	});

	it('a paragraph start takes the rest onto its own line', async () => {
		expect(await lettered(doc('para', '> fi⟧rst'), 'source', 'type')).toBe(
			'before[^1]\n\nQxrst\n\nafter\n'
		);
	});

	it('a callout keeps its opening row, as before', async () => {
		expect(await lettered(doc('***', ':::note\nfi⟧rst\n:::'), 'source', 'type')).toBe(
			'before[^1]\n\n:::note\nQxrst\n:::\n\nafter\n'
		);
	});
});
