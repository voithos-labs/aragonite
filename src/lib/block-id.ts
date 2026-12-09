import type { CstNode } from './core/nodes';
import type { NodeView } from './core/node-views';

// A per-module-instance prefix: a dev-server reload restarts the counter while the live tree
// still holds ids created before it, and a repeat collides in Svelte's keyed each.
const RUN = Math.random().toString(36).slice(2, 8);
let sequence = 0;

/** Keys for Svelte's `{#each}`: unique within the process and cheap per block, not unguessable. */
export function generateBlockId(): string {
	sequence += 1;
	return `b${RUN}-${sequence}`;
}

// `childIds` is the one field safe to write even on a node an undo snapshot shares. Sized from
// `length`, so a `$state` array costs one proxy read, not one per child.
export function assignIds(children: readonly NodeView[]): string[] {
	const ids = new Array<string>(children.length);
	for (let i = 0; i < ids.length; i++) ids[i] = generateBlockId();
	return ids;
}

/** `next`, a keystroke's re-read of `previous`, takes back the children whose bytes it left alone,
 *  and its own level's ids. A kept node an undo entry holds stays shared, so a write copies it (G1.9). */
export function keepUnchanged(previous: CstNode, next: CstNode): void {
	keepChildren(previous, next);
}

/** {@link keepUnchanged} for bytes from outside the tree, nodes and ids down a changed child too: a
 *  keystroke's leaf can show text its re-read moved, which a kept id would hide. */
export function keepUnchangedDeep(previous: CstNode, next: CstNode): void {
	const run = keepChildren(previous, next);
	if (run) {
		const now = next.children!.slice(run.at, run.now);
		keepRunDeep(previous.children!, run.at, run.was - run.at, now);
	}
}

/** {@link keepUnchangedDeep} for the `count` blocks of `was` from `at`, read back as `now`. Indexed,
 *  never sliced: `was` can be the tree's own list, where each read past the run costs. */
export function keepRunDeep(
	was: readonly CstNode[],
	at: number,
	count: number,
	now: CstNode[]
): void {
	if (count === 0 || now.length === 0) return;
	keepUnchangedDeep(was[at], now[0]);
	for (let i = 1; i < now.length; i++)
		if (keepsId(count, now.length, i)) keepIdsBelow(was[at + i], now[i]);
}

/** Whether the `i`th block a changed run is read back as keeps the id of the block in its place:
 *  the first does (the edit was in it), and so does each block of a run read back block for block. */
export function keepsId(changed: number, made: number, i: number): boolean {
	return made === changed || (i === 0 && changed > 0);
}

/** Where the changed run starts, and where it ends on each side, when both sides still hold one. */
function keepChildren(
	previous: CstNode,
	next: CstNode
): { at: number; was: number; now: number } | null {
	if (previous.kind !== next.kind || !previous.children || !next.children) return null;
	const [was, now] = [previous.children, next.children];
	const { head, tail } = unchangedEnds(was, now);
	next.childIds = idsAcross(previous.childIds, was.length, now.length, head, tail);
	for (let i = 0; i < head; i++) now[i] = was[i];
	for (let i = 1; i <= tail; i++) now[now.length - i] = was[was.length - i];
	if (head === was.length - tail || head === now.length - tail) return null;
	return { at: head, was: was.length - tail, now: now.length - tail };
}

/** The ids alone, down a subtree a re-read of outside bytes made. */
function keepIdsBelow(previous: NodeView, next: CstNode): void {
	if (previous.kind !== next.kind || !previous.children || !next.children) return;
	const [was, now] = [previous.children, next.children];
	const { head, tail } = unchangedEnds(was, now);
	next.childIds = idsAcross(previous.childIds, was.length, now.length, head, tail);
	if (!next.childIds) return;
	for (let i = 0; i < head; i++) keepIdsBelow(was[i], now[i]);
	for (let i = 1; i <= tail; i++) keepIdsBelow(was[was.length - i], now[now.length - i]);
	const [changed, made] = [was.length - head - tail, now.length - head - tail];
	for (let i = 0; i < made; i++)
		if (keepsId(changed, made, i)) keepIdsBelow(was[head + i], now[head + i]);
}

/** The ids after a re-read: an unchanged run at either end keeps its ids, so does each block of
 *  the changed run {@link keepsId} names, and every other block the re-read made is new. */
function idsAcross(
	ids: readonly string[] | undefined,
	before: number,
	after: number,
	head: number,
	tail: number
): string[] | undefined {
	if (!ids || ids.length !== before) return undefined;
	const [changed, made] = [before - head - tail, after - head - tail];
	const created = Array.from({ length: made }, (_, i) =>
		keepsId(changed, made, i) ? ids[head + i] : generateBlockId()
	);
	return [...ids.slice(0, head), ...created, ...ids.slice(before - tail)];
}

// The child count too: a table row's bytes read as one cell per column of its table.
const same = (a: NodeView, b: NodeView): boolean =>
	a.kind === b.kind &&
	a.leadingTrivia === b.leadingTrivia &&
	a.raw === b.raw &&
	a.children?.length === b.children?.length;

/** How many blocks at the start, then at the end, `next` holds as `previous` did. */
export function unchangedEnds(previous: readonly NodeView[], next: readonly NodeView[]) {
	const shorter = Math.min(previous.length, next.length);
	let head = 0;
	while (head < shorter && same(previous[head], next[head])) head++;
	let tail = 0;
	while (
		tail < shorter - head &&
		same(previous[previous.length - 1 - tail], next[next.length - 1 - tail])
	)
		tail++;
	return { head, tail };
}

/** Call before a freshly parsed subtree is spliced in: a reused container reads `childIds` in its
 *  keyed each synchronously, so a missing array shows up as `undefined` keys. */
export function assignChildIdsDeep(node: NodeView): void {
	if (node.children && node.children.length > 0 && !node.childIds) {
		node.childIds = assignIds(node.children);
	}
	for (const child of node.children ?? []) assignChildIdsDeep(child);
}
