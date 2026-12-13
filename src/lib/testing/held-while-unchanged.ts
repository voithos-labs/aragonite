/**
 * Bytes held where nothing records what a write changed (a headless suite, a one-off read): they
 * stand while the document holds the text they were held over, and any write loses them.
 */

import type { HeldBytes } from '../selection/range-bytes';

export function heldWhileUnchanged(
	source: () => string
): (range: { from: number; to: number }) => HeldBytes {
	return (range) => {
		const over = source();
		let released = false;
		return {
			now: (asked = range) => (released || source() !== over ? null : asked),
			release: () => void (released = true)
		};
	};
}
