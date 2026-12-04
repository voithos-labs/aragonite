// A block's last line ending, given or given up, and a hard break stranded at its end, taken off,
// down the children holding that line.
import { ownTrailingLineEnding, trimTrailingLineEnding } from '../../core/lines';
import type { CstNode } from '../../core/nodes';
import type { Caret, Host, ListEdit } from './types';
import type { Mark, Work } from './work';
import { bodyStart } from './reading';

/** `node` with its last line ended by `ending`, or `node` itself when it already ends. */
export function endLastLine(
	node: CstNode | undefined,
	ending: string,
	host: Host
): CstNode | undefined {
	if (!node || ownTrailingLineEnding(node.raw) !== '') return node;
	// A container's bytes can lag its children, whose last line may end already.
	const end = (text: string) => (ownTrailingLineEnding(text) === '' ? text + ending : text);
	return rewriteLastLine(node, end, host);
}

/** `node` with its last line's ending given up. */
export const withoutLastEnding = (node: CstNode, host: Host): CstNode =>
	rewriteLastLine(node, trimTrailingLineEnding, host);

/** Takes off the backslash of each hard break the edit stranded at a placed block's end; a write
 *  notes each one's offset into its text, which its caret is counted in. */
export function dropStrandedBreaks(work: Work, edit: ListEdit, host: Host): void {
	const { written } = edit;
	const span = edit.span ?? (written && { at: written.index, removed: 1, added: 1 });
	if (!span || edit.moved || span.added === 0) return;
	// A commit with no saved list hands an empty one; its write still says what it replaced.
	const was = edit.before?.length
		? edit.before.slice(span.at, span.at + span.removed)
		: written && [written.previous];
	if (!was) return;
	const placed = work.blocks.slice(span.at, span.at + span.added);
	for (const { index, offset } of host.strandedBreaks(was, placed)) {
		const at = span.at + index;
		const block = placed[index];
		// A leaf loses the byte where it stands (a setext heading's text ends above its underline);
		// a container only on its last line, the one line it can rewrite down to its leaf.
		const lastLine = offset === trimTrailingLineEnding(block.raw).length - 1;
		if (block.children?.length && !lastLine) continue;
		const raw = block.raw.slice(0, offset) + block.raw.slice(offset + 1);
		work.blocks.set(
			at,
			lastLine ? rewriteLastLine(block, withoutLastByte, host) : { ...block, raw }
		);
		for (const [name, mark] of Object.entries(work.marks) as [Mark, Caret][])
			if (mark.index === at && mark.offset > offset)
				work.marks[name] = { index: at, offset: mark.offset - 1 };
		if (written?.index !== span.at) continue;
		const before = placed
			.slice(0, index)
			.reduce((n, b, k) => n + (k > 0 ? b.leadingTrivia.length : 0) + b.raw.length, 0);
		(work.dropped ??= []).push(
			before + (index > 0 ? placed[index].leadingTrivia.length : 0) + offset
		);
	}
}

function withoutLastByte(text: string): string {
	const line = trimTrailingLineEnding(text);
	return line.slice(0, -1) + text.slice(line.length);
}

/** Rewrites the line down the path of containers holding it, then rebuilds the path upward. */
function rewriteLastLine(node: CstNode, rewrite: (text: string) => string, host: Host): CstNode {
	const path: { container: CstNode; inner: number; own: boolean }[] = [];
	let leaf: CstNode | undefined = node;
	while (leaf?.children) {
		// A quote's closing blank line is its own while it holds one, or while the quote ends on it
		// unended; bytes not yet rebuilt can end on a line a moved child left behind.
		const last: CstNode | undefined = leaf.children[leaf.children.length - 1];
		const own: boolean =
			host.kindTraits(leaf.kind).stripContainer &&
			last !== undefined &&
			(!!leaf.innerSuffix ||
				(last.raw.endsWith('\n') !== leaf.raw.endsWith('\n') && host.endsOnOwnBlankLine(leaf)));
		const inner: number = own ? -1 : host.childWithLastLine(leaf);
		path.push({ container: leaf, inner, own });
		leaf = inner >= 0 ? leaf.children[inner] : undefined;
	}
	let rebuilt = leaf && { ...leaf, raw: rewrite(leaf.raw) };
	for (const { container, inner, own } of path.reverse()) {
		const changed: CstNode = { ...container, raw: rewrite(container.raw) };
		if (inner >= 0)
			changed.children = container.children!.map((child, i) => (i === inner ? rebuilt! : child));
		else if (own) changed.innerSuffix = rewrite(container.innerSuffix ?? '');
		rebuilt = host.containerAfterRewrite(changed, container.raw).node;
	}
	return rebuilt!;
}

/** Every placed block, and the block right above them, ends its last line. */
export function endPlaced(
	work: Work,
	edit: ListEdit,
	from: number,
	count: number,
	host: Host
): void {
	// A title row sits on its container's first line and a table cell inside its row's line.
	const owner = work.list.owner;
	const cells = owner !== undefined && host.kindTraits(owner.kind).grid;
	for (let i = Math.max(from - 1, bodyStart(work, host)); i < from + count; i++) {
		if (cells && !host.kindTraits(work.blocks.at(i).kind).grid) continue;
		endLine(work, i, host, edit.endingsFromBelow);
	}
}

/** After a move or a removal, a merge that read the list's unended last block anew, or into a
 *  placed block, ends it. */
export function endMergedLast(
	work: Work,
	edit: ListEdit,
	from: number,
	count: number,
	host: Host
): void {
	if (!edit.moved && !edit.removed) return;
	const [first, placed] = edit.moved && edit.span ? [edit.span.at, edit.span.added] : [from, count];
	const last = work.blocks.length - 1;
	const origin = work.blocks.origin(last);
	if (origin === -1 || (origin >= first - 1 && origin < first + placed)) endLine(work, last, host);
}

/** Ends block `index`'s last line; with `fromBelow`, by the bare line ending the block below starts
 *  its blank lines with, when it has one, so no byte is added. */
function endLine(work: Work, index: number, host: Host, fromBelow = false): void {
	const below = work.blocks.at(index + 1);
	const taken = fromBelow ? /^\r?\n/.exec(below?.leadingTrivia ?? '')?.[0] : undefined;
	if (fromBelow && !taken) return;
	const ended = endLastLine(work.blocks.at(index), taken ?? work.list.lineEnding, host);
	if (!ended || ended === work.blocks.at(index)) return;
	work.blocks.set(index, ended);
	if (taken)
		work.blocks.set(index + 1, {
			...below,
			leadingTrivia: below.leadingTrivia.slice(taken.length)
		});
}
