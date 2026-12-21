import { test, expect } from '../../fixtures';
import { gotoReady } from '../../goto-ready';
import { edgeKey } from '../../platform-keys';
import { clickInPlace } from '../../click-in-place';
import { skipUnlessSupported } from '../../browser-engine';

// A peer's change made from inside a local write's `edit` waits for that write's caret
// (`/test/collab`). F9 starts the host's draft and the next key follows it: straight after, as
// fast typing sends it, or queued while the host's listener holds the page.

const ROWS = [
	{
		row: 'a letter, the page held',
		key: 'x',
		heldMs: 1000,
		lands: 'Line 290Lx paragraph',
		op: 'input'
	},
	{
		row: 'a letter, at typing speed',
		key: 'x',
		heldMs: 0,
		lands: 'Line 290Lx paragraph',
		op: 'input'
	},
	{
		row: 'Enter, at typing speed',
		key: 'Enter',
		heldMs: 0,
		lands: 'Line 290L\n\n paragraph',
		op: 'split'
	}
];

for (const { row, key, heldMs, lands, op } of ROWS) {
	test(`a key typed while a landing waits lands at its caret, after the peer change: ${row}`, async ({
		page
	}) => {
		if (heldMs) skipUnlessSupported(page, 'queuedKey');
		await gotoReady(page, '/test/collab?paragraphs=300');
		await clickInPlace(page.getByTestId('editor-a').getByText('Alpha paragraph'));
		await page.keyboard.press(edgeKey('lineEnd'));
		await page.evaluate(
			({ held, typed }) => {
				const a = (window as any).__test.editor('a');
				const seen = { heard: [] as string[], heldUntil: 0, key: 0 };
				(window as any).__seen = seen;
				let fired = false;
				a.on('edit', (e: any) => {
					if (fired || e.origin !== undefined) return;
					fired = true;
					a.applyChanges([{ from: 0, to: 0, insert: 'R' }], { origin: 'peer' });
					const until = performance.now() + held;
					while (performance.now() < until) {
						// The page stays busy, so the key below waits in the browser's queue.
					}
					seen.heldUntil = until;
				});
				a.on('edit', (e: any) => seen.heard.push(e.op));
				document.addEventListener('keydown', (e) => {
					if (e.key === typed) seen.key = e.timeStamp;
					if (e.key !== 'F9') return;
					e.preventDefault();
					const at = (a.doc.text as string).indexOf('Line 290') + 'Line 290'.length;
					void a
						.edit()
						.replace({ from: at, to: at }, 'L')
						.commit({ caret: at + 1 });
				});
			},
			{ held: heldMs, typed: key }
		);
		const draft = page.keyboard.press('F9');
		await page.keyboard.press(key);
		await draft;
		await expect
			.poll(() => page.evaluate(() => (window as any).__test.text('a') as string))
			.toContain(lands);
		const seen = await page.evaluate(() => (window as any).__seen);
		// The key was in the browser's queue before the landing could start.
		if (heldMs) expect(seen.key).toBeLessThan(seen.heldUntil);
		expect(seen.heard).toEqual(['replaceBlock', 'applyChanges', op]);
	});
}
