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
 *  and the ids. A kept node an undo entry holds stays shared, so a write copies it first (G1.9). */
export function keepUnchanged(previous: CstNode, next: CstNode): void {
	keepChildren(previous, next, false);
}

/** {@link keepUnchanged} for bytes from outside the tree, nodes and ids down a changed child too: a
 *  keystroke's leaf can show text its re-read moved, which a kept id would hide. */
export function keepUnchangedDeep(previous: CstNode, next: CstNode): void {
	const changed = keepChildren(previous, next, true);
	if (changed !== null) keepUnchangedDeep(previous.children![changed], next.children![changed]);
}

/** {@link keepUnchangedDeep} for a run of top-level blocks read back as `now`. */
export function keepRunDeep(was: readonly CstNode[], now: CstNode[]): void {
	if (was.length === 0 || now.length === 0) return;
	keepUnchangedDeep(was[0], now[0]);
	if (was.length === now.length) for (let i = 1; i < now.length; i++) keepIdsBelow(was[i], now[i]);
}

/** Whose id the `i`th block a changed run is read back as keeps: the first keeps its own (the edit
 *  was in it), and with `wholeRun` so does each block of a run read back block for block. */
export function keptFrom(
	changed: number,
	made: number,
	i: number,
	wholeRun: boolean
): number | undefined {
	return (wholeRun && made === changed) || (i === 0 && changed > 0) ? i : undefined;
}

/** Where `next`'s first changed child is, when both sides still hold one there. */
function keepChildren(previous: CstNode, next: CstNode, wholeRun: boolean): number | null {
	if (previous.kind !== next.kind || !previous.children || !next.children) return null;
	const [was, now] = [previous.children, next.children];
	const { head, tail } = unchangedEnds(was, now);
	next.childIds = idsAcross(previous.childIds, was.length, now.length, head, tail, wholeRun);
	for (let i = 0; i < head; i++) now[i] = was[i];
	for (let i = 1; i <= tail; i++) now[now.length - i] = was[was.length - i];
	const [changed, made] = [was.length - head - tail, now.length - head - tail];
	if (changed === 0 || made === 0) return null;
	if (wholeRun && made === changed) {
		for (let i = 1; i < made; i++) keepIdsBelow(was[head + i], now[head + i]);
	}
	return head;
}

/** The ids alone, down a subtree a re-read of outside bytes made. */
function keepIdsBelow(previous: NodeView, next: CstNode): void {
	if (previous.kind !== next.kind || !previous.children || !next.children) return;
	const [was, now] = [previous.children, next.children];
	const { head, tail } = unchangedEnds(was, now);
	next.childIds = idsAcross(previous.childIds, was.length, now.length, head, tail, true);
	if (!next.childIds) return;
	for (let i = 0; i < head; i++) keepIdsBelow(was[i], now[i]);
	for (let i = 1; i <= tail; i++) keepIdsBelow(was[was.length - i], now[now.length - i]);
	const [changed, made] = [was.length - head - tail, now.length - head - tail];
	for (let i = 0; i < made; i++) {
		const from = keptFrom(changed, made, i, true);
		if (from !== undefined) keepIdsBelow(was[head + from], now[head + i]);
	}
}

/** The ids after a re-read: an unchanged run at either end keeps its ids, the changed run keeps
 *  what {@link keptFrom} gives it, and every other block the re-read made is new. */
function idsAcross(
	ids: readonly string[] | undefined,
	before: number,
	after: number,
	head: number,
	tail: number,
	wholeRun: boolean
): string[] | undefined {
	if (!ids || ids.length !== before) return undefined;
	const [changed, made] = [before - head - tail, after - head - tail];
	const created = Array.from({ length: made }, (_, i) => {
		const from = keptFrom(changed, made, i, wholeRun);
		return from === undefined ? generateBlockId() : ids[head + from];
	});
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
