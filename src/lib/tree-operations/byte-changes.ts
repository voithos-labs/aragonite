/**
 * Changes to a text as runs of bytes: the change between two texts, a text with changes made, the
 * whole lines a change writes or takes, and one write moved past another, composed or undone.
 * A write's changes are in the bytes before it, in order, each starting at or past the last one's
 * end; inserts at one byte land in the order given.
 */

import { splitLines } from '../core/lines';
import { sharedPrefixLength, sharedSuffixLength } from '../core/written-span';

/** One run of the current bytes replaced: `[from, to)` gives way to `insert`. */
export interface ByteChange {
	from: number;
	to: number;
	insert: string;
}

/** `after` as changes to `before`: none when they're equal, else the one run between their
 *  shared start and end. */
export function changesBetween(before: string, after: string): ByteChange[] {
	if (before === after) return [];
	const shorter = Math.min(before.length, after.length);
	const from = sharedPrefixLength(before, after, shorter);
	const tail = sharedSuffixLength(before, after, shorter - from);
	return [{ from, to: before.length - tail, insert: after.slice(from, after.length - tail) }];
}

/** `before[from, to)` with `made`, the changes inside it, made. */
export function changedBytes(
	before: string,
	from: number,
	to: number,
	made: readonly ByteChange[]
): string {
	let text = '';
	let at = from;
	for (const change of made) {
		text += before.slice(at, change.from) + change.insert;
		at = change.to;
	}
	return text + before.slice(at, to);
}

/** `change` cut down to the bytes it changes, so a range wider than them names only what moved. */
export const narrowed = (before: string, { from, to, insert }: ByteChange): ByteChange[] =>
	changesBetween(before.slice(from, to), insert).map((c) => ({
		from: from + c.from,
		to: from + c.to,
		insert: c.insert
	}));

/** The whole lines `change` leaves where it was made. */
export function writtenLines(before: string, change: ByteChange): string[] {
	const from = before.lastIndexOf('\n', change.from - 1) + 1;
	// Through the line break, so a CRLF line's `\r` leaves with its ending.
	const end = before.indexOf('\n', change.to);
	const rest = before.slice(change.to, end < 0 ? before.length : end + 1);
	return splitLines(before.slice(from, change.from) + change.insert + rest).map((l) => l.text);
}

/** The whole lines of `before` that `change` writes over. */
export function takenLines(before: string, change: ByteChange): string[] {
	const from = before.lastIndexOf('\n', change.from - 1) + 1;
	const end = before.indexOf('\n', change.to);
	return splitLines(before.slice(from, end < 0 ? before.length : end + 1)).map((l) => l.text);
}

/** Where `pos`, a byte before `changes`, stands after them: before a replaced run's new text when
 *  the run starts at it, else on the `assoc` side of text written at it or over it. */
export function mapPos(pos: number, changes: readonly ByteChange[], assoc: 1 | -1 = 1): number {
	let moved = 0;
	for (const { from, to, insert } of changes) {
		if (from > pos || (from === pos && (to > from || assoc < 0))) break;
		if (to > pos) return from + moved + (assoc < 0 ? 0 : insert.length);
		moved += insert.length - (to - from);
	}
	return pos + moved;
}

/** `changes` moved past `past`, another write on the same bytes; where both write text from one
 *  byte, `remote` names the write whose text goes first. A delete keeps clear of the other's text. */
export function mapChanges(
	changes: readonly ByteChange[],
	past: readonly ByteChange[],
	remote: 'past' | 'changes'
): ByteChange[] {
	const moved: ByteChange[] = [];
	for (const { from, to, insert } of changes) {
		const at = textAt(from, past, remote === 'past');
		if (insert) moved.push({ from: at, to: at, insert });
		let start = from;
		for (const other of past) {
			if (other.from >= to) break;
			if (other.to <= from) continue;
			if (other.from > start) moved.push(deleted(start, other.from, past));
			start = Math.max(start, other.to);
		}
		if (start < to) moved.push(deleted(start, to, past));
	}
	return moved;
}

/** `first`, then `then` in the bytes `first` left, as one write on the bytes before `first`. */
export function composeChanges(
	first: readonly ByteChange[],
	then: readonly ByteChange[]
): ByteChange[] {
	const out: ByteChange[] = [];
	const add = (change: ByteChange) => {
		const last = out.at(-1);
		if (last?.to === change.from) [last.to, last.insert] = [change.to, last.insert + change.insert];
		else out.push({ ...change });
	};
	const rest = [...first];
	let i = 0;
	// What `first`'s changes before `i` grew: `rest[i]` stands at its `from` plus that.
	let grown = 0;
	const startOf = () => (i < rest.length ? rest[i].from + grown : Infinity);
	const endOf = () => startOf() + (rest[i]?.insert.length ?? 0);
	const take = () => {
		const change = rest[i++];
		grown += change.insert.length - (change.to - change.from);
		return change;
	};
	for (const { from, to, insert } of then) {
		while (endOf() <= from) add(take());
		const head = startOf() < from ? rest[i].insert.slice(0, from - startOf()) : '';
		const change = { from: head ? rest[i].from : from - grown, to: 0, insert: head + insert };
		while (startOf() < to && endOf() <= to) take();
		if (startOf() < to) {
			// `then` ends inside text `first` wrote: what's left of that text stays for later.
			const { from: start, to: end, insert: text } = rest[i];
			const tail = text.slice(to - startOf());
			grown += text.length - tail.length - (end - start);
			rest[i] = { from: end, to: end, insert: tail };
		}
		change.to = to - grown;
		add(change);
	}
	while (i < rest.length) add(take());
	return out;
}

/** The write that undoes `changes`, which were made to `before`. */
export function invertChanges(changes: readonly ByteChange[], before: string): ByteChange[] {
	let grown = 0;
	return changes.map(({ from, to, insert }) => {
		const at = from + grown;
		grown += insert.length - (to - from);
		return { from: at, to: at + insert.length, insert: before.slice(from, to) };
	});
}

// Where text written at `pos` lands among `past`'s: after the text of a past change at `pos` when
// `pastFirst`, and after a past replace's text when `pos` is inside its run, so both ways converge.
function textAt(pos: number, past: readonly ByteChange[], pastFirst: boolean): number {
	let moved = 0;
	for (const { from, to, insert } of past) {
		if (from > pos || (from === pos && !pastFirst)) break;
		moved += insert.length - (Math.min(to, pos) - from);
	}
	return pos + moved;
}

// Bytes `[from, to)` that `past` left whole, deleted where `past` left them.
const deleted = (from: number, to: number, past: readonly ByteChange[]): ByteChange => ({
	from: mapPos(from, past, 1),
	to: mapPos(to, past, -1),
	insert: ''
});
