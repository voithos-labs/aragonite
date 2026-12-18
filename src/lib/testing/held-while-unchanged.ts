/**
 * Bytes held where nothing records what a write changed (a headless suite, a one-off read): they
 * stand while the document holds the text they were held over, and any write makes them stale.
 */

import type { HeldBytes } from '../selection/range-bytes';

export function heldWhileUnchanged(
	source: () => string
): (range: { from: number; to: number }) => HeldBytes {
	return () => {
		const over = source();
		return {
			get stale() {
				return source() !== over;
			},
			now: (range) => range,
			end() {}
		};
	};
}
