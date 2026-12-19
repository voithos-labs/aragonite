/**
 * The remote write: changes another editor made, written exactly as given (`applyChanges`). Each
 * is cut to the bytes that differ and written as one byte splice with no undo entry, heard as
 * `edit` with the caller's `origin`. A call whose changes don't fit the current bytes throws and
 * writes nothing (`docs/design/commit-and-undo.md` § Remote writes).
 */

import { untrack } from 'svelte';
import { docPathFrom } from '../../core/coordinate-spaces';
import { splitsSurrogatePair } from '../../core/lines';
import { splitsLineEndingPair } from '../../core/line-ending-pairs';
import { trimmedChange, type ByteChange } from '../../tree-operations/byte-changes';
import type { Change } from '../../core/change';
import type { UndoController } from '../deps';

export interface RemoteWritesDeps {
	controller: Pick<UndoController, 'commitSource'>;
	/** The document's bytes now. */
	source(): string;
}

export function createRemoteWrites(deps: RemoteWritesDeps) {
	return {
		apply(changes: readonly Change[], origin: unknown): void {
			const text = deps.source();
			const narrowed = fitted(text, changes).flatMap((change) => trimmedChange(text, change, null));
			if (narrowed.length === 0) return;
			// Untracked, so a host's effect that calls it doesn't subscribe to the document it writes.
			untrack(
				() =>
					void deps.controller.commitSource({
						changes: narrowed,
						exact: () => narrowed,
						caret: 'keep',
						op: { kind: 'applyChanges' },
						snapshot: { path: docPathFrom([0]), offset: 0 },
						history: 'remote',
						origin,
						reveal: 'mount'
					})
			);
		}
	};
}

/** `changes` as plain changes to `text`, or a throw naming the first that doesn't fit: each must be
 *  whole characters inside it, in order, none overlapping the one before. */
function fitted(text: string, changes: readonly Change[]): ByteChange[] {
	let end = 0;
	return changes.map(({ from, to, insert }, i) => {
		const fits =
			Number.isInteger(from) &&
			Number.isInteger(to) &&
			end <= from &&
			from <= to &&
			to <= text.length &&
			typeof insert === 'string' &&
			![from, to].some((at) => splitsLineEndingPair(text, at) || splitsSurrogatePair(text, at));
		if (!fits) throw new RangeError(`aragonite: applyChanges change ${i} doesn't fit the document`);
		end = to;
		return { from, to, insert };
	});
}
