/**
 * Where the blocks of a parsed document sit in its bytes: each block's span, a text block's text
 * inside its own markers, each container line's marker, and the two-way map between a byte and a
 * text position. Read off the document's byte map (`tree-operations/container-offsets.ts`), one
 * block at a time as a gesture asks, so a range edit's work stays near its range.
 */

import type { NodeView } from '../core/node-views';
import { getContentRange } from '../core/inline';
import { blockNodeAt } from '../tree-operations/node-primitives';
import {
	childTriviaStart,
	documentByteMap,
	type ContainerLine,
	type LineBytes
} from '../tree-operations/container-offsets';
import type { Measured } from '../tree-operations/top-level-starts';

export type LaidLine = LineBytes;

export interface LaidBlock {
	path: number[];
	type: string;
	/** Where its leading blank lines start. */
	start: number;
	/** Its own bytes, through its last line's ending. */
	from: number;
	to: number;
	/** A block without children: where its text sits, inside its own markers. */
	text?: { from: number; to: number };
	/** A container whose children sit on lines of its own; each of its lines is laid out when asked. */
	container: boolean;
	/** The container's line holding `byte`, or its last for a byte past them: one line, laid out
	 *  once and the same object at each ask. */
	lineAt?(byte: number): LaidLine;
	/** The container's lines from the one holding `from` through the one holding `to`, which is its
	 *  end unless given. */
	linesIn?(from: number, to?: number): Iterable<LaidLine>;
}

export interface Layout {
	/** The block at `path`; undefined for the document itself or a path that names nothing. */
	block(path: readonly number[]): LaidBlock | undefined;
	/** The byte offset `offset` of the raw of any block at `path` sits at, read without laying the
	 *  block out (offset 0 is its `block(path).from`); undefined where `block` has none. */
	rawByteOf(path: readonly number[], offset: number): number | undefined;
	/** Every block whose bytes reach `[from, to]`, ends included, parents before children. */
	within(from: number, to: number): Iterable<LaidBlock>;
	/** The byte offset `offset` of the text block at `path` sits at; null for any other path. */
	byteOf(path: readonly number[], offset: number): number | null;
	/** The text position at `byte`, or null where the byte belongs to no text (a marker, a closer). */
	pointAt(byte: number): { path: number[]; offset: number } | null;
	/** The leaf the byte map reads `byte` in, a marker's or a closing line's byte too, as the editor's
	 *  caret placement reads it; null past every leaf. */
	leafAt(byte: number): { path: number[]; offset: number } | null;
}

/** Reads nothing until asked, so a layout made ahead of its first question costs nothing. */
export function documentLayout(measured: Measured): Layout {
	const { doc, starts } = measured;
	const map = documentByteMap(measured);
	const laid = new Map<string, LaidBlock>();
	const leaf = (path: readonly number[]): NodeView | null => {
		const node = blockNodeAt(doc, path);
		return node && childless(node) ? node : null;
	};

	function block(path: readonly number[]): LaidBlock | undefined {
		const key = path.join();
		const known = laid.get(key);
		if (known || path.length === 0) return known;
		const node = blockNodeAt(doc, path);
		if (!node) return undefined;
		const parentPath = path.slice(0, -1);
		const parent = parentPath.length > 0 ? blockNodeAt(doc, parentPath) : null;
		const parentMap = parent && map.containerMap(parent);
		const index = path[path.length - 1];
		const start = !parent
			? starts.start(index)
			: parentMap
				? map.byteOf(parentPath, childTriviaStart(parentMap, parent, index))!
				: 0;
		const own = map.containerMap(node);
		const laidBlock: LaidBlock = {
			path: path.slice(),
			type: node.kind,
			start,
			from: map.byteOf(path, 0)!,
			to: map.endOf(path, node.raw.length)!,
			container: own?.lineAt !== undefined
		};
		if (childless(node)) {
			const text = getContentRange(node);
			laidBlock.text = { from: map.byteOf(path, text.start)!, to: map.byteOf(path, text.end)! };
		} else if (own?.lineAt) {
			const lineAt = own.lineAt;
			const lines = new Map<number, LaidLine>();
			// Keyed by the line's first byte in the container's raw, so a line asked twice is one object.
			const laidLine = (line: ContainerLine): LaidLine => {
				let made = lines.get(line.start);
				if (!made) lines.set(line.start, (made = map.lineBytes(path, line)));
				return made;
			};
			laidBlock.lineAt = (byte) => laidLine(lineAt(map.offsetIn(path, byte)));
			laidBlock.linesIn = function* (from, to = laidBlock.to) {
				const length = node.raw.length;
				for (let line = lineAt(map.offsetIn(path, from)); ; line = lineAt(line.end)) {
					const made = laidLine(line);
					if (made.from > to) return;
					yield made;
					if (line.end >= length) return;
				}
			};
		}
		laid.set(key, laidBlock);
		return laidBlock;
	}

	/** Children `[first, count)` of the block at `path`, those reaching `[from, to]`, in order. */
	function* reaching(
		path: number[],
		count: number,
		from: number,
		to: number
	): Generator<LaidBlock> {
		const at = (i: number) => block([...path, i])!;
		// The first child whose bytes run to `from`; children lie in order, so the rest follow it.
		let lo = 0;
		let hi = count;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (at(mid).to < from) lo = mid + 1;
			else hi = mid;
		}
		for (let i = lo; i < count; i++) {
			const child = at(i);
			if (child.from > to) return;
			yield child;
			const children = blockNodeAt(doc, child.path)!.children;
			if (children) yield* reaching(child.path, children.length, from, to);
		}
	}

	return {
		block,
		rawByteOf: (path, offset) =>
			path.length > 0 ? (map.byteOf(path, offset) ?? undefined) : undefined,
		within: (from, to) => reaching([], doc.children.length, from, to),
		byteOf(path, offset) {
			const node = leaf(path);
			return node && offset >= 0 && offset <= node.raw.length ? map.byteOf(path, offset) : null;
		},
		pointAt(byte) {
			const point = map.leafAt(byte);
			return point && leaf(point.path) && map.byteOf(point.path, point.offset) === byte
				? point
				: null;
		},
		leafAt: (byte) => map.leafAt(byte)
	};
}

// A diagram's parse gives it an empty children array; the byte map reads it as text all the same.
const childless = (node: NodeView) => !node.children?.length;
