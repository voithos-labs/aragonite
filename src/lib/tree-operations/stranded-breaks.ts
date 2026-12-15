/**
 * The hard breaks an edit strands: a backslash break whose line the edit moved out of its block, so
 * the backslash now ends the block and a reload reads it as a literal backslash. The commit drops
 * each one with the edit, at both places a commit settles its bytes: the list fix-up and the byte
 * splice (`docs/design/editor.md` § Shift+Enter at the end of a block). A caret left on the dropped
 * line is the content write's to open again (`content-write.ts` :: `legalizeWrite`).
 */

import type { NodeView } from '../core/node-views';
import { lineEndingAt } from '../core/lines';
import { endsInHardBreak, getContentRange, isProseKind } from '../core/inline';
import { holdsHardBreak } from '../schema/block-kind-descriptor';
import { blockByteOfLeaf, leafAtBlockByte } from './container-offsets';
import { changesBetween, type ByteChange } from './byte-changes';
import type { SpliceReading } from './byte-splice';
import type { Measured } from './top-level-starts';
import type { GrammarView } from '../schema/block-openers';
import { readAsOpened } from '../schema/opened-reading';
import type { InvariantViolation } from '@voithos-labs/aragonite/dev-checks';

/** A stranded break: block `index` of the blocks after the edit and its backslash's offset in that
 *  block's raw; `now` and `was` are the backslash's byte in the blocks after and before. */
export interface StrandedBreak {
	index: number;
	offset: number;
	now: number;
	was: number;
}

/** The breaks an edit from blocks `before` to blocks `after` stranded: bytes outside every change
 *  `changesOf` names that read as a break before and end a leaf after. */
export function strandedBreaks(
	before: readonly NodeView[],
	after: readonly NodeView[],
	changesOf: (was: string, now: string) => readonly ByteChange[]
): StrandedBreak[] {
	// Leaves whose text ends on no backslash strand nothing: a keystroke stops here, joining no bytes.
	// A container goes on to the test of the bytes before, cheaper than walking its leaves.
	if (after.every((block) => !block.children?.length && breaksEndingLeaves(block).length === 0))
		return [];
	const was = before.map((block) => block.leadingTrivia + block.raw).join('');
	if (!/\\\r?\n/.test(was)) return [];
	const now = after.map((block) => block.leadingTrivia + block.raw).join('');
	const changes = changesOf(was, now);
	const out: StrandedBreak[] = [];
	let start = 0;
	for (const [index, block] of after.entries()) {
		start += block.leadingTrivia.length;
		for (const offset of breaksEndingLeaves(block)) {
			const at = start + offset;
			const stood = stoodAt(changes, at);
			if (stood >= 0 && wasBreak(before, stood)) out.push({ index, offset, now: at, was: stood });
		}
		start += block.raw.length;
	}
	return out;
}

/** The byte of the bytes before `changes` that byte `at` of the bytes after them stood at, or -1
 *  where a change wrote it. */
function stoodAt(changes: readonly ByteChange[], at: number): number {
	let shift = 0;
	for (const { from, to, insert } of changes) {
		if (at < from + shift) break;
		if (at < from + shift + insert.length) return -1;
		shift += insert.length - (to - from);
	}
	return at - shift;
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

/** Whether byte `at` of the blocks `before` was a hard break: an odd backslash run with a line of
 *  its leaf's text after it. */
function wasBreak(before: readonly NodeView[], at: number): boolean {
	let start = 0;
	for (const block of before) {
		start += block.leadingTrivia.length;
		if (at < start + block.raw.length) {
			const position = leafAtBlockByte(block, at - start);
			if (!position) return false;
			const leaf = position.path.reduce((node, i) => node.children![i], block);
			const end = position.offset + 1;
			const ending = lineEndingAt(leaf.raw, end);
			return (
				holdsHardBreak(leaf.kind) &&
				ending !== '' &&
				endsInHardBreak(leaf.raw.slice(0, end)) &&
				end + ending.length < getContentRange(leaf).end
			);
		}
		start += block.raw.length;
	}
	return false;
}

/** The byte splice's side: for each break `changes` to the bytes of `was` strand, its removal, at
 *  its byte of `was`; `reading` is the splice's read of them. */
export function splicedStrandedBreaks(
	was: Measured,
	changes: readonly ByteChange[],
	reading: SpliceReading
): ByteChange[] {
	return reading.windows.flatMap(({ at, count, blocks }) => {
		const base = was.starts.start(at);
		const end = count > 0 ? was.starts.end(at + count - 1) : base;
		const inWindow = () =>
			changes
				.filter((c) => c.to >= base && c.from <= end)
				.map((c) => ({ ...c, from: c.from - base, to: c.to - base }));
		return strandedBreaks(was.doc.children.slice(at, at + count), blocks, inWindow).map(
			(found) => ({ from: base + found.was, to: base + found.was + 1, insert: '' })
		);
	});
}

/** G1.303 over one write, from the document's bytes before it to its bytes after: a break it
 *  stranded is one neither the list fix-up nor the byte splice saw. */
export function checkNoStrandedBreak(
	before: string,
	after: string,
	grammar: GrammarView
): InvariantViolation | null {
	const [change] = changesBetween(before, after);
	if (!change) return null;
	// Only the paragraphs around the change can hold a break it stranded.
	const from = Math.max(before.lastIndexOf('\n\n', change.from), 0);
	const to = before.indexOf('\n\n', change.to);
	if (!/\\\r?\n/.test(before.slice(from, to < 0 ? before.length : to + 2))) return null;
	const read = (source: string) => readAsOpened(source, { grammar, scope: 'document' }).children;
	// The document's bytes alone can't tell two changes apart, so the write reads as one run here.
	const found = strandedBreaks(read(before), read(after), changesBetween);
	if (found.length === 0) return null;
	return {
		code: 'stranded-break',
		message: 'a write left a hard break with no line after it, which a reload reads as a backslash',
		detail: { found }
	};
}
