/**
 * Changes to a text as runs of bytes: the change between two texts, cut to the bytes that differ, a
 * text with changes made, the whole lines a change writes or takes, and one write moved past another,
 * composed or undone. A write's changes are in the bytes before it, in order, each starting at or
 * past the last one's end; inserts at one byte land in the order given. No cut splits a character.
 */

import { splitLines, splitsSurrogatePair } from '../core/lines';
import { splitsLineEndingPair } from '../core/line-ending-pairs';
import { sharedPrefixLength, sharedSuffixLength } from '../core/written-span';
import { devChecksOn } from '@voithos-labs/aragonite/dev-checks';
import { changeCuts } from '../perf/instruments';

/** One run of the current bytes replaced: `[from, to)` gives way to `insert`. */
export interface ByteChange {
	from: number;
	to: number;
	insert: string;
}

/** `after` as changes to `before`: none when they're equal, else the one run between their
 *  shared start and end. */
export const changesBetween = (before: string, after: string): ByteChange[] =>
	trimmedChange(before, over(before, after), null);

/** `change` cut to the one run it changes; `typedEnd`, where typed text ends in its `insert`, says
 *  which of several equal places the text went in. */
export function trimmedChange(
	before: string,
	{ from, to, insert }: ByteChange,
	typedEnd: number | null
): ByteChange[] {
	const old = before.slice(from, to);
	if (old === insert) return [];
	const [head, oldEnd, newEnd] = trim(old, insert, typedEnd ?? -1);
	return [{ from: from + head, to: from + oldEnd, insert: insert.slice(head, newEnd) }];
}

/** `change` cut to the bytes that differ: its lines paired in order, by `lineKey` from either end
 *  where their count changed, each pair trimmed, and a pair's text found whole in the other kept. */
export function smallestChanges(
	before: string,
	change: ByteChange,
	typedEnd: number | null,
	lineKey: (line: string) => string
): ByteChange[] {
	const [cut] = trimmedChange(before, change, typedEnd);
	if (!cut) return [];
	const start = cut.from && before.lastIndexOf('\n', cut.from - 1) + 1;
	const end = before.indexOf('\n', cut.to) + 1 || before.length;
	const a = linesOf(before.slice(start, end));
	const b = linesOf(before.slice(start, cut.from) + cut.insert + before.slice(cut.to, end));
	let head = a.length === b.length ? a.length : 0;
	let tail = 0;
	if (!head) {
		const [aKeys, bKeys]: string[][] = [[], []];
		const same = (i: number, j: number) =>
			(aKeys[i] ??= lineKey(a[i])) === (bKeys[j] ??= lineKey(b[j]));
		const most = Math.min(a.length, b.length);
		while (head < most && same(head, head)) head++;
		while (tail < most - head && same(a.length - 1 - tail, b.length - 1 - tail)) tail++;
	}
	const out: ByteChange[] = [];
	let at = start;
	let typed = typedEnd === null ? -1 : change.from + typedEnd - start;
	const pair = (x: string, y: string) => {
		if (x !== y) for (const piece of pieces(x, y, at, typed)) out.push(piece);
		at += x.length;
		typed -= y.length;
	};
	for (let i = 0; i < head; i++) pair(a[i], b[i]);
	pair(a.slice(head, a.length - tail).join(''), b.slice(head, b.length - tail).join(''));
	for (let i = tail; i > 0; i--) pair(a[a.length - i], b[b.length - i]);
	return out;
}

/** `after` as changes to `before`, one write's whole run: its `exact` changes with what else it
 *  wrote, each cut to the bytes that differ; else `smallestChanges` over the run. */
export function writeChanges(
	before: string,
	after: string,
	exact: readonly ByteChange[] | null,
	typedEnd: number | null,
	lineKey: (line: string) => string
): ByteChange[] {
	if (!exact?.length) return smallestChanges(before, over(before, after), typedEnd, lineKey);
	const made = changedBytes(before, 0, before.length, exact);
	// Compose joins a change to the one it touches, which may leave equal bytes at the join's ends.
	return composeChanges(exact, smallestChanges(made, over(made, after), null, lineKey)).flatMap(
		(change) => trimmedChange(before, change, null)
	);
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

/** `changes` counted from `from`, or null when one falls outside `[from, to]`. */
export function changesWithin(
	changes: readonly ByteChange[],
	from: number,
	to: number
): ByteChange[] | null {
	const out = changes.map((c) => ({ from: c.from - from, to: c.to - from, insert: c.insert }));
	return changes.every((c) => c.from >= from && c.to <= to) ? out : null;
}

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

/** Where `pos` stands after `changes`, one write's in the bytes before it: before a replaced run's
 *  new text when the run starts at `pos`, else on the `assoc` side of text written at it or over it. */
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

/** Two edits of `before` made together, `mine` past `theirs`, so a field's unsaved text and a write
 *  under it both stand. */
export function mergedText(before: string, mine: string, theirs: string): string {
	const moved = mapChanges(changesBetween(before, mine), changesBetween(before, theirs), 'past');
	return changedBytes(theirs, 0, theirs.length, moved);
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

/** The write that undoes `changes`, which were made to `before`: only the bytes they replaced are
 *  read. */
export function invertChanges(
	changes: readonly ByteChange[],
	before: Pick<string, 'slice'>
): ByteChange[] {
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

// The run between `a` and `b`'s shared start and end, as `[start, end in a, end in b]`, each edge
// between whole characters; `typed` (in `b`, or -1) moves an insert or a delete to the typed place.
function trim(a: string, b: string, typed: number): [number, number, number] {
	const shorter = Math.min(a.length, b.length);
	let head = sharedPrefixLength(a, b, shorter);
	if (!whole(a, head) || !whole(b, head)) head--;
	let tail = sharedSuffixLength(a, b, shorter - head);
	if (!whole(a, a.length - tail) || !whole(b, b.length - tail)) tail--;
	const removed = a.length - tail - head;
	const inserted = b.length - tail - head;
	const typedFrom = typed - inserted;
	if (
		(!removed || !inserted) &&
		typedFrom >= 0 &&
		typedFrom < head &&
		whole(a, typedFrom) &&
		a.slice(typedFrom + removed) === b.slice(typedFrom + inserted)
	)
		head = typedFrom;
	return [head, head + removed, head + inserted];
}

// One line pair's changes, `x` standing at byte `at`: the trimmed run, or the bytes either side of
// one text found whole inside the other, as a format chord's two markers.
function pieces(x: string, y: string, at: number, typed: number): ByteChange[] {
	if (devChecksOn) changeCuts.pairsTrimmed++;
	const [head, xEnd, yEnd] = trim(x, y, typed);
	const [old, now] = [x.slice(head, xEnd), y.slice(head, yEnd)];
	const run = (from: number, to: number, insert: string) =>
		from < to || insert ? [{ from: at + from, to: at + to, insert }] : [];
	const grew = old.length < now.length;
	const [inner, outer, text] = grew ? [old, now, y] : [now, old, x];
	const k = inner ? outer.indexOf(inner) : -1;
	if (k > 0 && whole(text, head + k) && whole(text, head + k + inner.length)) {
		const [pre, post] = [outer.slice(0, k), outer.slice(k + inner.length)];
		return grew
			? [...run(head, head, pre), ...run(xEnd, xEnd, post)]
			: [...run(head, head + k, ''), ...run(xEnd - post.length, xEnd, '')];
	}
	return run(head, xEnd, now);
}

const over = (before: string, after: string): ByteChange => ({
	from: 0,
	to: before.length,
	insert: after
});

const whole = (text: string, at: number) =>
	!splitsLineEndingPair(text, at) && !splitsSurrogatePair(text, at);

const linesOf = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
