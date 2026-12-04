/**
 * The hard breaks an edit strands: a backslash break whose line the edit moved out of its block, so
 * the backslash now ends the block and a reload reads it as a literal backslash. The commit drops
 * each one with the edit, at both places a commit settles its bytes: the list fix-up and the byte
 * splice (`docs/design/editor.md` § Shift+Enter at the end of a block).
 */

import type { NodeView } from '../core/node-views';
import { lineEndingAt } from '../core/lines';
import { endsInHardBreak, getContentRange, isProseKind } from '../core/inline';
import { holdsHardBreak } from '../schema/block-kind-descriptor';
import { blockByteOfLeaf, leafAtBlockByte } from './container-offsets';
import type { ByteChange } from './byte-changes';
import type { SpliceReading } from './byte-splice';
import type { Measured } from './top-level-starts';
import type { GrammarView } from '../schema/block-openers';
import { readAsOpened } from '../schema/opened-reading';
import type { InvariantViolation } from '@voithos-labs/aragonite/dev-checks';

const HARD_BREAK = /\\\r?\n/;

/** A stranded break: block `index` of the blocks after the edit, its backslash's offset in that
 *  block's raw, and the backslash's byte in the blocks before the edit. */
export interface StrandedBreak {
	index: number;
	offset: number;
	was: number;
}

/** The breaks an edit from blocks `before` to blocks `after` stranded: bytes it left alone that read
 *  as a break before and end a leaf after. A backslash the edit wrote is the author's, kept. */
export function strandedBreaks(
	before: readonly NodeView[],
	after: readonly NodeView[]
): StrandedBreak[] {
	const was = before.map((block) => block.leadingTrivia + block.raw).join('');
	// Only bytes that held a backslash break can hold a stranded one.
	if (!HARD_BREAK.test(was)) return [];
	const out: StrandedBreak[] = [];
	let now = '';
	const starts: number[] = [];
	for (const block of after) {
		now += block.leadingTrivia;
		starts.push(now.length);
		now += block.raw;
	}
	for (const [index, block] of after.entries()) {
		for (const offset of breaksEndingLeaves(block)) {
			const at = untouched(was, now, starts[index] + offset);
			if (at !== null && wasBreak(before, at)) out.push({ index, offset, was: at });
		}
	}
	return out;
}

/** The bytes of `block`'s raw holding a backslash that ends a leaf's text on an odd run. */
function breaksEndingLeaves(block: NodeView, path: number[] = [], top = block): number[] {
	if (block.children?.length)
		return block.children.flatMap((child, i) => breaksEndingLeaves(child, [...path, i], top));
	if (!isProseKind(block.kind)) return [];
	const text = block.raw.slice(0, getContentRange(block).end);
	if (!endsInHardBreak(text)) return [];
	const at = blockByteOfLeaf(top, path, text.length - 1);
	return at === null ? [] : [at];
}

/** Where byte `at` of `now` stood in `was`, or null where it lies in the bytes the edit changed. */
function untouched(was: string, now: string, at: number): number | null {
	let head = 0;
	const most = Math.min(was.length, now.length);
	while (head < most && was[head] === now[head]) head++;
	if (at < head) return at;
	let tail = 0;
	while (tail < most - head && was[was.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
	return at >= now.length - tail ? at - (now.length - was.length) : null;
}

/** Whether byte `at` of the blocks `before` was a hard break: an odd backslash run with a line of
 *  its leaf's text after it. */
function wasBreak(before: readonly NodeView[], at: number): boolean {
	let start = 0;
	for (const block of before) {
		start += block.leadingTrivia.length;
		if (at < start + block.raw.length) {
			const found = leafIn(block, at - start);
			if (!found || !holdsHardBreak(found.leaf.kind)) return false;
			const { leaf, offset } = found;
			const ending = lineEndingAt(leaf.raw, offset + 1);
			return (
				ending !== '' &&
				endsInHardBreak(leaf.raw.slice(0, offset + 1)) &&
				offset + 1 + ending.length < getContentRange(leaf).end
			);
		}
		start += block.raw.length;
	}
	return false;
}

function leafIn(block: NodeView, offset: number): { leaf: NodeView; offset: number } | null {
	const position = leafAtBlockByte(block, offset);
	if (!position) return null;
	let leaf = block;
	for (const i of position.path) leaf = leaf.children![i];
	return { leaf, offset: position.offset };
}

/** The byte splice's side: for each break the changes `reading` read strand, its removal, at its
 *  byte of `was`. */
export function splicedStrandedBreaks(was: Measured, reading: SpliceReading): ByteChange[] {
	return reading.windows.flatMap(({ at, count, blocks }) =>
		strandedBreaks(was.doc.children.slice(at, at + count), blocks).map((found) => {
			const from = was.starts.start(at) + found.was;
			return { from, to: from + 1, insert: '' };
		})
	);
}

/** G1.303 over one write, from the document's bytes before it to its bytes after: a break it
 *  stranded is one neither the list fix-up nor the byte splice saw. */
export function checkNoStrandedBreak(
	before: string,
	after: string,
	grammar: GrammarView
): InvariantViolation | null {
	if (before === after || !HARD_BREAK.test(nearChange(before, after))) return null;
	const read = (source: string) => readAsOpened(source, { grammar, scope: 'document' }).children;
	const found = strandedBreaks(read(before), read(after));
	if (found.length === 0) return null;
	return {
		code: 'stranded-break',
		message: 'a write left a hard break with no line after it, which a reload reads as a backslash',
		detail: { found }
	};
}

/** The paragraphs of `before` around the bytes a write changed: the only place it can strand one. */
function nearChange(before: string, after: string): string {
	const most = Math.min(before.length, after.length);
	let head = 0;
	while (head < most && before[head] === after[head]) head++;
	let tail = 0;
	while (tail < most - head && before.at(-1 - tail) === after.at(-1 - tail)) tail++;
	const from = Math.max(before.lastIndexOf('\n\n', head), 0);
	const to = before.indexOf('\n\n', before.length - tail);
	return before.slice(from, to < 0 ? before.length : to + 2);
}
