import { test, expect } from '../../fixtures';
import { gotoReady } from '../../goto-ready';
import { edgeKey } from '../../platform-keys';
import { clickInPlace } from '../../click-in-place';

// A peer's change made from inside a local write's `edit` waits for that write's caret
// (`/test/collab`). The host's listener holds the page so a key is typed while the landing waits.

const HELD_MS = 1000;

test('a key typed while a landing waits lands at its caret, after the peer change', async ({
	page
}) => {
	await gotoReady(page, '/test/collab?paragraphs=300');
	await clickInPlace(page.getByTestId('editor-a').getByText('Alpha paragraph'));
	await page.keyboard.press(edgeKey('lineEnd'));
	await page.evaluate((held) => {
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
			if (e.key === 'x') seen.key = e.timeStamp;
			if (e.key !== 'F9') return;
			e.preventDefault();
			const at = (a.doc.text as string).indexOf('Line 290') + 'Line 290'.length;
			void a
				.edit()
				.replace({ from: at, to: at }, 'L')
				.commit({ caret: at + 1 });
		});
	}, HELD_MS);
	const draft = page.keyboard.press('F9');
	await page.keyboard.press('x');
	await draft;
	await expect
		.poll(() => page.evaluate(() => (window as any).__test.text('a') as string))
		.toContain('Line 290Lx paragraph');
	const seen = await page.evaluate(() => (window as any).__seen);
	// The key was in the browser's queue before the landing could start.
	expect(seen.key).toBeLessThan(seen.heldUntil);
	expect(seen.heard).toEqual(['replaceBlock', 'applyChanges', 'input']);
});
