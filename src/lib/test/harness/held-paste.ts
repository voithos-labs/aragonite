// A paste over the range a test's handlers hold now, as a paste event holds it and lands.

import type { CrossBlockHandlers } from '#lib/selection/cross-block/dispatch.js';
import type { RewrittenClip } from '#lib/tree-operations/paste/paste-rewrites.js';

export function pasteHeld(
	handlers: Pick<CrossBlockHandlers, 'holdRange' | 'pasteOverRange'>,
	clip: RewrittenClip
): Promise<boolean> {
	const held = handlers.holdRange();
	const ends = held?.now();
	held?.release();
	return ends ? handlers.pasteOverRange(clip, ends) : Promise.resolve(false);
}
