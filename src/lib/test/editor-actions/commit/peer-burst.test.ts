// A peer's writes are one burst until the peer pauses, so a big fence moves its colours during a
// peer's typing and reads them once after, as it does for the person's.
// Miss-analysis: the burst was asked only of the person's keystrokes, and a peer's write opened none.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { docPathFrom } from '#lib/core/coordinate-spaces.js';
import { UNDO_DEBOUNCE_MS } from '#lib/editor-actions/commit/text-batch.js';
import { makeTopHarness } from '#lib/test/harness/editor-actions.js';

describe("a peer's writes", () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('keep a burst open while they come 30 ms apart, and end it once at their pause', async () => {
		const h = makeTopHarness('```js\nconst a = 1;\n```\n');
		let ends = 0;
		h.controller.onTypingBurstEnd(() => ends++);
		for (let i = 0; i < 20; i++) {
			const insert = [{ from: 6, to: 6, insert: 'x' }];
			await h.controller.commitSource({
				changes: insert,
				exact: () => insert,
				caret: 'keep',
				op: { kind: 'applyChanges' },
				snapshot: { path: docPathFrom([0]), offset: 0 },
				history: 'remote',
				reveal: 'mount'
			});
			vi.advanceTimersByTime(30);
			expect(h.controller.typingBurstOpen()).toBe(true);
		}
		expect(ends).toBe(0);
		vi.advanceTimersByTime(UNDO_DEBOUNCE_MS);
		expect([h.controller.typingBurstOpen(), ends]).toEqual([false, 1]);
	});
});
