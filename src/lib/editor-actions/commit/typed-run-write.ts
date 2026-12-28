/**
 * Typing on from a marker the text typed so far finished: a `#` typed in front of ` here` makes a
 * heading at once, and the caret stands past the marker's space. The next text still goes right
 * after the `#`: the document becomes its bytes from before the run with the whole run in them.
 */

import type { TypedRunWrites } from '../../action-contracts';
import type { TypedRun } from '../../caret/typed-run';
import type { Change } from '../../core/change';
import type { DocPath } from '../../core/coordinate-spaces';
import { readCurrentSelection } from '../../selection/native-bridge';
import { rangeRead } from '../../selection/range-bytes';
import { changedBytes, trimmedChange } from '../../tree-operations/byte-changes';
import type { EditorActionsDeps, UndoController } from '../deps';

/** The run as a keystroke at `began` in the block at `path` finds it; `onKept` hears each write
 *  that left the caret off the run's end. */
export function createTypedRuns(
	deps: EditorActionsDeps,
	controller: Pick<UndoController, 'commitSource'>,
	onKept: () => void
): (path: DocPath, began: number) => TypedRunWrites {
	const { bytes, caretMemory } = deps;
	const byteAt = (path: readonly number[], offset: number) =>
		rangeRead(bytes, [path], (layout) => {
			const at = layout.byteOf(path, offset);
			return at === null ? null : { from: at, to: at };
		});

	async function keeping(run: Omit<TypedRun, 'after' | 'caret'>, write: () => Promise<boolean>) {
		const landing = write();
		// Read before the caret lands, which lets a peer's waiting changes in.
		const after = bytes.source();
		if (!(await landing)) return false;
		const caret = readCurrentSelection(deps.selectionState, deps.blockRefs)?.focus;
		const read = caret && byteAt(caret.path, caret.offset);
		if (read?.source !== after) return true;
		const { without, from, typed } = run;
		const { range } = read;
		// A fix-up can move the bytes on either side of the run, so either side names its end.
		const atEnd =
			after.slice(range.from) === without.slice(from) ||
			after.slice(0, range.from) === without.slice(0, from) + typed;
		if (atEnd) return true;
		caretMemory.typedRun.keep({ ...run, after, caret: range.from });
		onKept();
		return true;
	}

	return (path, began) => ({
		goOn(key) {
			const run = caretMemory.typedRun.spend();
			const next = run && key();
			if (!next || next.over > 0 || run.after !== bytes.source()) return null;
			if (byteAt(path, began)?.range.from !== run.caret) return null;
			const { without, from } = run;
			const typed = run.typed + next.typed;
			const changes = runChange(run, typed, next.paired);
			return keeping({ without, from, typed }, () =>
				controller.commitSource({
					changes,
					exact: () => changes,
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
			const over = { from, to: from + key.over, insert: '' };
			const without = changedBytes(read.source, 0, read.source.length, [over]);
			return keeping({ without, from, typed: key.typed }, write);
		}
	});
}

/** What puts `typed`, then `paired`, where `run` stands: cut from the run's own bytes, or from the
 *  whole document where the last key's marker moved bytes beside the run too. */
function runChange(run: TypedRun, typed: string, paired: string): Change[] {
	const { without, from, after } = run;
	const tail = without.slice(from);
	const to = after.length - tail.length;
	if (to >= from && after.startsWith(without.slice(0, from)) && after.endsWith(tail))
		return trimmedChange(after, { from, to, insert: typed + paired }, typed.length);
	const insert = without.slice(0, from) + typed + paired + tail;
	return trimmedChange(after, { from: 0, to: after.length, insert }, from + typed.length);
}
