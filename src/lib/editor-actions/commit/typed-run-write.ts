/**
 * Typing on from a marker the text typed so far finished: a `#` typed in front of ` here` makes a
 * heading at once, and the caret stands past the marker's space. The next text still goes right
 * after the `#`: the document becomes its bytes from before the run with the whole run in them.
 */

import type { TypedRunWrites } from '../../action-contracts';
import type { TypedRun } from '../../caret/typed-run';
import type { DocPath } from '../../core/coordinate-spaces';
import { readCurrentSelection } from '../../selection/native-bridge';
import { rangeRead } from '../../selection/range-bytes';
import { changedBytes, changesBetween } from '../../tree-operations/byte-changes';
import type { EditorActionsDeps, UndoController } from '../deps';

/** The run as a keystroke at `began` in the block at `path` finds it; `onKept` hears each write
 *  that left the caret off the run's end. */
export function createTypedRuns(
	deps: EditorActionsDeps,
	controller: Pick<UndoController, 'commitSource'>,
	onKept: () => void
): (path: DocPath, began: number) => TypedRunWrites {
	const { bytes, caretMemory } = deps;
	const spliced = (text: string, from: number, to: number, insert: string) =>
		changedBytes(text, 0, text.length, [{ from, to, insert }]);
	const byteAt = (path: readonly number[], offset: number) =>
		rangeRead(bytes, [path], (layout) => {
			const at = layout.byteOf(path, offset);
			return at === null ? null : { from: at, to: at };
		});

	async function keeping(run: Omit<TypedRun, 'after'>, write: () => Promise<boolean>) {
		if (!(await write())) return false;
		const caret = readCurrentSelection(deps.selectionState, deps.blockRefs)?.focus;
		const read = caret && byteAt(caret.path, caret.offset);
		if (!read) return true;
		const { without, from, typed } = run;
		const { source: after, range } = read;
		// A fix-up can move the bytes on either side of the run, so either side names its end.
		const atEnd =
			after.slice(range.from) === without.slice(from) ||
			after.slice(0, range.from) === without.slice(0, from) + typed;
		if (atEnd) return true;
		caretMemory.typedRun.keep({ ...run, after });
		onKept();
		return true;
	}

	return (path, began) => ({
		goOn(key) {
			const run = caretMemory.typedRun.spend();
			const next = run && key();
			if (!next || next.over > 0 || run.after !== bytes.source()) return null;
			const { without, from, after } = run;
			const typed = run.typed + next.typed;
			const written = spliced(without, from, from, typed + next.paired);
			return keeping({ without, from, typed }, () =>
				controller.commitSource({
					changes: changesBetween(after, written),
					caret: { at: from + typed.length, holds: 'text' },
					op: { kind: 'updateContent', detail: { length: next.typed.length } },
					snapshot: { path, offset: began },
					history: 'join-typing'
				})
			);
		},
		start(key, write) {
			const read = key && byteAt(path, key.at);
			if (!read) return write();
			const { from } = read.range;
			const without = spliced(read.source, from, from + key.over, '');
			return keeping({ without, from, typed: key.typed }, write);
		}
	});
}
