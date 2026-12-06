// Editor selections written as values, for tests that hand one to the editor or expect one back.

import type { EditorSelection, SelectionPoint } from '#lib/selection/primitives.js';

/** The point at `offset` in the block at `path`. */
export const at = (path: number[], offset: number): SelectionPoint => ({ path, offset });

/** A collapsed caret at `offset` in the block at `path`. */
export const caretAt = (path: number[], offset: number): EditorSelection => ({
	anchor: { path, offset },
	focus: { path, offset }
});
