import type { Page } from '@playwright/test';
import { test, expect } from '../../../fixtures';
import { EditorPage } from '../../../editor-page';
import { endTypingBatch } from '../../../typing-batch';

// What a key writes to a highlighted fence's element, counted in nodes from the key through the
// exact colours landing as its burst ends. A key costs the runs near it and the view, so the count
// at 10,000 lines stays at the count at 500; a block drawn whole writes every line's spans.
const line = (i: number) => `const value${i} = compute(${i}, "row");`;
const fence = (lines: number) =>
	'```js\n' + Array.from({ length: lines }, (_, i) => line(i)).join('\n') + '\n```\n\nafter\n';

interface Gesture {
	/** Where the caret goes in the block's text before the key. */
	at: (source: string) => number;
	key: string;
	/** What the source holds once the key has landed. */
	landed: string;
}

const GESTURES: Record<string, Gesture> = {
	'a letter at the end': {
		at: (source) => source.indexOf('\n```\n'),
		key: 'x',
		landed: '");x\n```'
	},
	'a letter at line 1': {
		at: (source) => source.indexOf(line(0)),
		key: 'x',
		landed: `x${line(0)}`
	},
	'Enter at line 1': {
		at: (source) => source.indexOf(line(0)) + 'const'.length,
		key: 'Enter',
		landed: '```js\nconst\n'
	},
	'Backspace joining line 2 to line 1': {
		at: (source) => source.indexOf(line(1)),
		key: 'Backspace',
		landed: `${line(0)}${line(1)}`
	}
};

/** The nodes `gesture` adds under the fence's element in a fence of `lines` lines. */
async function nodesWritten(page: Page, editor: EditorPage, lines: number, gesture: Gesture) {
	const source = fence(lines);
	await editor.loadContent(source);
	await page.evaluate(
		(at) => (window as any).__test.parkCaretInBlockComponent([0], at),
		gesture.at(source)
	);
	await editor.waitForRenderFlush();
	await page.evaluate(() => {
		const code = document.querySelector('[data-block-path="[0]"] .code-block')!;
		const w = window as any;
		w.__written = 0;
		const count = (node: Node) => {
			w.__written++;
			node.childNodes.forEach(count);
		};
		w.__writes = new MutationObserver((records) => {
			for (const record of records) record.addedNodes.forEach(count);
		});
		w.__writes.observe(code, { subtree: true, childList: true });
	});
	await page.keyboard.press(gesture.key);
	await editor.bridge.waitForSourceContains(gesture.landed);
	await endTypingBatch(page);
	await editor.waitForRenderFlush();
	return page.evaluate(() => {
		const w = window as any;
		w.__writes
			.takeRecords()
			.forEach((r: MutationRecord) => r.addedNodes.forEach(() => w.__written++));
		w.__writes.disconnect();
		return w.__written as number;
	});
}

test.describe('what a key writes to a big fence', () => {
	for (const [name, gesture] of Object.entries(GESTURES)) {
		test(`${name}: no more nodes at 10,000 lines than at 500`, async ({ page }) => {
			test.setTimeout(120_000);
			const editor = new EditorPage(page);
			await editor.goto('?presentationMode=live');
			const small = await nodesWritten(page, editor, 500, gesture);
			const big = await nodesWritten(page, editor, 10_000, gesture);
			expect(small).toBeGreaterThan(0);
			// A run of 64 lines draws about 800 nodes, the whole 10,000-line body about 120,000. Either
			// fence's key may draw exact colours or moved ones and their landing, so four runs is the slack.
			expect(big).toBeLessThanOrEqual(small + 4 * 800);
		});
	}
});
