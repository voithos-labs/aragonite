// What the laws expect, worked out from the source bytes and the host's layout alone, never from the
// package under test: the bytes a copy writes, the bytes a paste at a caret gives, and the bytes a
// new line in a container starts with.

import type { DocumentView, NodeView } from '#lib/core/node-views.js';
import type { Held } from '#lib/range-edit/edit-range.js';
import type { Mode } from '#lib/range-edit/host.js';
import type { LaidBlock, LaidLine, Layout } from '#lib/range-edit/layout.js';
import type { CheckHost } from './test-host';

/** Every line of a container from its first, as the expected answers read them; undefined for a
 *  block with no lines of its own. */
const linesOf = (block: LaidBlock): LaidLine[] | undefined =>
	block.linesIn && [...block.linesIn(block.from)];

export interface Read {
	source: string;
	tree: DocumentView;
	layout: Layout;
	/** Every block, parents before children. */
	blocks: LaidBlock[];
}

export function readOf(host: CheckHost, source: string): Read {
	const tree = host.read(source);
	const layout = host.layout(tree);
	return { source, tree, layout, blocks: [...layout.within(0, Infinity)] };
}

/** The document's line ending: its first. */
export function endingOf(source: string): '\n' | '\r\n' {
	const m = /\r?\n/.exec(source);
	return m ? (m[0] as '\n' | '\r\n') : '\n';
}

export function mixedEndings(source: string): boolean {
	const crlf = (source.match(/\r\n/g) ?? []).length;
	const all = (source.match(/\n/g) ?? []).length;
	return crlf > 0 && crlf < all;
}

export const lf = (text: string) => text.replace(/\r\n/g, '\n');

const MARKED: readonly string[] = ['every-line', 'first-line'];

/** The containers whose own bytes hold `byte`, outermost first; at a container's last byte only
 *  the `end` side counts it. */
export function containersAt(read: Read, byte: number, side: 'start' | 'end'): LaidBlock[] {
	return read.blocks.filter(
		(b) =>
			linesOf(b) !== undefined &&
			(side === 'start' ? b.from <= byte && byte < b.to : b.from < byte && byte <= b.to)
	);
}

/** The containers a caret at `at` sits in: a container's last byte counts when no line ending
 *  closes it there (a document's last line). */
export function containersHolding(read: Read, at: number): LaidBlock[] {
	return read.blocks.filter(
		(b) =>
			linesOf(b) !== undefined &&
			b.from <= at &&
			(at < b.to || (at === b.to && !read.source.slice(b.from, b.to).endsWith('\n')))
	);
}

/** The leaf a caret at `at` sits in, when `at` is inside its text. */
export function leafAt(read: Read, at: number): LaidBlock | null {
	const point = read.layout.pointAt(at);
	const leaf = point && read.blocks.find((b) => b.path.join() === point.path.join());
	if (!leaf?.text || at < leaf.text.from || at > leaf.text.to) return null;
	// Past a text's own last line ending sits the line after it: a code block's closing fence.
	return at === leaf.text.to && read.source[at - 1] === '\n' && at > leaf.text.from ? null : leaf;
}

/** Whether `at` is inside a container's title row. */
export function inTitleRow(read: Read, at: number, host: CheckHost): boolean {
	return read.blocks.some(
		(c) =>
			linesOf(c) &&
			read.blocks.some(
				(row) =>
					row.type === host.facts(c.type).titleRow?.type &&
					row.path.length === c.path.length + 1 &&
					row.from >= c.from &&
					row.to <= c.to &&
					row.from <= at &&
					at <= row.to
			)
	);
}

/** The deepest container both ends sit in; null for the document. */
export function sharedContainer(read: Read, from: number, to: number): LaidBlock | null {
	const ends = new Set(containersAt(read, to, 'end'));
	// A container the range starts at the first byte of keeps its markers in the range's bytes.
	let shared: LaidBlock | null = null;
	for (const b of containersAt(read, from, 'start')) if (ends.has(b) && b.from !== from) shared = b;
	return shared;
}

function lineOf(container: LaidBlock, byte: number): LaidLine {
	return (
		linesOf(container)!.find((l) => l.from <= byte && byte < l.to) ?? linesOf(container)!.at(-1)!
	);
}

const firstBodyLine = (container: LaidBlock) => linesOf(container)!.find((l) => !l.own);

/** The marker `container` writes on `line`, as `source` spells it there. */
const markerOn = (read: Read, line: LaidLine) => read.source.slice(line.from, line.markerTo);

/** What a new line continuing the text at `byte` starts with, through the containers `keep`
 *  allows (the spec's section 5.5). */
export function continuationAt(
	read: Read,
	byte: number,
	host: CheckHost,
	keep: (container: LaidBlock) => boolean = () => true
): string {
	let prefix = '';
	for (const container of containersHolding(read, byte)) {
		if (!keep(container)) break;
		const facts = host.facts(container.type);
		if (!MARKED.includes(facts.lines)) continue;
		const line = lineOf(container, byte);
		// A file's open last line, a marker over an empty block, is a body line all the same.
		const openEnd =
			line.own &&
			byte === read.source.length &&
			read.blocks.some((b) => b.text?.from === byte && b.text.to === byte);
		if (line.own && !openEnd) continue;
		const own = markerOn(read, line) === '' ? markedFor(read, container, line, facts) : line;
		// A later line spelling less than its item's indent (a lazy or short one) takes the first's.
		const body = facts.lines === 'first-line' ? firstBodyLine(container) : undefined;
		const first = body ?? (openEnd && facts.lines === 'first-line' ? line : undefined);
		const short =
			!!first &&
			own === line &&
			own !== first &&
			spanOf(read, own, own.markerTo) < itemIndent(read, first);
		const source = short ? first : own;
		// A blank line's bare `>` is spelled with the space a line with text takes after it.
		const spelled = source ? markerOn(read, source) : '';
		const end = (read.source + '\n').indexOf('\n', source?.markerTo ?? 0);
		const blank = !!source && read.source.slice(source.markerTo, end).trim() === '';
		const bare = facts.lines === 'every-line' && blank && /[^ \t]$/.test(spelled);
		const marker = bare ? spelled + ' ' : spelled;
		if (facts.lines === 'first-line' && source === first) {
			prefix += /^[ \t]*\[\^/.test(marker)
				? '    '
				: marker.replace(
						/(^|[\s>])([-*+]|\d{1,9}[.)])(?:[ \t]+\[[ xX]\])?(?=[ \t])/g,
						(_, lead: string, glyph: string) => lead + ' '.repeat(glyph.length)
					);
		} else prefix += marker;
	}
	return prefix;
}

/** Columns from `line`'s marker start to `to`, a tab to the next stop of four from the line's start. */
function spanOf(read: Read, line: LaidLine, to: number): number {
	const start = read.source.lastIndexOf('\n', line.from - 1) + 1;
	let [col, before] = [0, 0];
	for (let i = start; i < to; i++) {
		if (i === line.from) before = col;
		col = read.source[i] === '\t' ? col + 4 - (col % 4) : col + 1;
	}
	return col - before;
}

/** The columns an item's first line indents its later lines by: its glyph and the spaces after. */
function itemIndent(read: Read, first: LaidLine): number {
	const glyph = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]*/.exec(markerOn(read, first))?.[0] ?? '';
	return spanOf(read, first, first.from + glyph.length);
}

/** A lazy line has no marker, but a new line after it stays in its container: it takes the marker
 *  of the container's nearest marked line. An indented line under a first-line marker isn't lazy. */
function markedFor(
	read: Read,
	container: LaidBlock,
	line: LaidLine,
	facts: { lines: string }
): LaidLine | undefined {
	if (facts.lines === 'first-line' && /^[ \t]/.test(read.source.slice(line.from, line.to)))
		return undefined;
	const lines = linesOf(container)!.filter((l) => !l.own && l.markerTo > l.from);
	return lines.filter((l) => l.from < line.from).at(-1) ?? lines[0];
}

/** The lines a container opens with before its body: a table's header and delimiter, an alert's
 *  title line, a `:::` line, a details opener and its summary. */
function headLines(read: Read, container: LaidBlock, host: CheckHost): LaidLine[] {
	const lines = linesOf(container)!;
	const facts = host.facts(container.type);
	if (facts.lines === 'rows') return lines.slice(0, lines.findIndex((l) => l.own) + 1);
	const title = facts.titleRow;
	const row =
		title &&
		read.blocks.find(
			(b) =>
				b.type === title.type &&
				b.path.length === container.path.length + 1 &&
				b.from >= container.from &&
				b.to <= container.to
		);
	if (row) return lines.filter((l) => l.from <= row.from);
	const first = lines.findIndex((l) => !l.own);
	return first < 0 ? lines : lines.slice(0, first);
}

/** What a copy from `from` inside `container` opens with: its head lines above `from`'s line, each
 *  followed by `outer`, then its marker on `from`'s line (the spec's section 5.1). */
function openingOf(read: Read, container: LaidBlock, from: number, outer: string, host: CheckHost) {
	const head = headLines(read, container, host);
	const lineStart = read.source.lastIndexOf('\n', from - 1) + 1;
	const above = head.filter((line) => line.to <= lineStart);
	const opening = above.map((line) => read.source.slice(line.from, line.to) + outer).join('');
	const facts = host.facts(container.type);
	const line = lineOf(container, from);
	if (facts.lines === 'rows' || line.from >= from) return opening;
	const onHead = head.slice(above.length).some((l) => l.from === line.from);
	if (line.own || onHead || from < line.markerTo)
		return opening + read.source.slice(line.from, from);
	if (facts.lines === 'every-line') return opening + markerOn(read, line);
	if (facts.lines === 'first-line') {
		const first = firstBodyLine(container);
		return opening + (first ? markerOn(read, first) : '');
	}
	return opening;
}

// ── Copy ─────────────────────────────────────────────────────────────────────

/** The bytes a copy of `[from, to)` writes (the spec's section 5.1). */
export function expectedCopy(read: Read, from: number, to: number, host: CheckHost): string {
	const shared = sharedContainer(read, from, to);
	const depth = shared ? shared.path.length : 0;
	// Where the markers of the containers below `shared` start on `from`'s line.
	const lineStart = read.source.lastIndexOf('\n', from - 1) + 1;
	const inside = shared ? Math.max(lineStart, lineOf(shared, lineStart).markerTo) : lineStart;
	let opening = '';
	for (const container of containersAt(read, from, 'start')) {
		if (container.from >= from || container.path.length <= depth) continue;
		const outer = read.source.slice(inside, Math.min(lineOf(container, from).from, from));
		opening += openingOf(read, container, from, outer, host);
	}
	// A fenced block the range enters and ends inside before its closing line is closed around just
	// what it covers, so a copy never opens a fence that swallows what follows it where it's pasted.
	let closing = '';
	const closerOf = (b: LaidBlock) => read.source.lastIndexOf('\n', b.to - 2) + 1;
	const literal = read.blocks.find(
		(b) =>
			b.text &&
			host.facts(b.type).body === 'literal' &&
			from < b.from &&
			b.text.from < to &&
			closesItsFence(treeNodeAt(read.tree, b.path)!.raw) &&
			to <= closerOf(b) &&
			copiesItsFence(read, b, to)
	);
	if (literal) {
		const closerFrom = closerOf(literal);
		const start = shared ? Math.max(closerFrom, lineOf(shared, closerFrom).markerTo) : closerFrom;
		closing += endingOf(read.source) + read.source.slice(start, literal.to).replace(/\r?\n$/, '');
	}
	for (const container of containersAt(read, to, 'end').reverse()) {
		if (container.path.length <= depth || host.facts(container.type).lines !== 'fenced') continue;
		const last = linesOf(container)!.at(-1)!;
		if (!last.own || last.from < to) continue;
		const closer = read.source.slice(last.from, last.to).replace(/\r?\n$/, '');
		closing += endingOf(read.source) + closer;
	}
	return opening + withoutSharedMarkers(read, shared, from, to) + closing;
}

/** Law 3's third declared exception: a range starting in a table's rows or a container's title row
 *  copies the lines that block opens with, which the removal keeps, so pasted back they repeat. */
export function copiesLinesBeforeRange(
	read: Read,
	from: number,
	host: Pick<CheckHost, 'facts'>
): boolean {
	return read.blocks.some((b) => {
		if (!linesOf(b) || !(b.from < from && from < b.to)) return false;
		const facts = host.facts(b.type);
		if (facts.lines === 'rows') {
			const delimiter = linesOf(b)!.find((line) => line.own);
			return delimiter !== undefined && from >= delimiter.to;
		}
		const row = read.blocks.find(
			(r) =>
				r.type === facts.titleRow?.type &&
				r.path.length === b.path.length + 1 &&
				r.from >= b.from &&
				r.to <= b.to
		);
		const lineEnd = row && read.source.indexOf('\n', row.from);
		return row !== undefined && row.from <= from && (lineEnd! < 0 || from <= lineEnd!);
	});
}

/** A caret on an alert's `[!NOTE]` line, in its empty body block: the document with the body line
 *  a typed letter there opens, the caret on it, which the laws read a paste there on. */
export function bodyOpenedAt(
	read: Read,
	at: number,
	host: CheckHost
): { source: string; at: number; open: string } | null {
	const leaf = leafAt(read, at);
	if (!leaf || /\S/.test(read.source.slice(leaf.from, leaf.to))) return null;
	const parent = read.blocks.find((b) => b.path.join() === leaf.path.slice(0, -1).join());
	if (!parent || host.facts(parent.type).lines !== 'every-line') return null;
	const marker = /^[ \t>]*/.exec(read.source.slice(parent.from))![0];
	const lineStart = read.source.lastIndexOf('\n', at - 1) + 1;
	// The caret's line is the one the container starts on, holding more than its marker.
	const ownText = read.source.slice(parent.from + marker.length, at);
	if (lineStart > parent.from || !/\S/.test(ownText)) return null;
	const eol = endingOf(read.source);
	const lineEnd = read.source.indexOf('\n', at);
	const end = lineEnd < 0 ? read.source.length : lineContentEnd(read.source, lineEnd + 1);
	const outside = continuationAt(read, at, host, (c) => c.path.join() !== parent.path.join());
	const body = eol + outside + marker.trimEnd();
	// A file's open last line is read closed, as the core reads it, then opened again.
	const open = end === read.source.length ? eol : '';
	const source = read.source.slice(0, end) + body + open + read.source.slice(end);
	return { source, at: end + body.length, open };
}

/** Law 3's first declared exception: a range that takes the line a fenced block opens with (a
 *  table's header) and ends inside it, whose opening a plain-text paste can't rebuild. */
export function opensWithoutClosing(
	read: Read,
	from: number,
	to: number,
	host: CheckHost
): boolean {
	return read.blocks.some((b) => {
		if (!(b.from >= from && b.from < to && to < b.to)) return false;
		const lines = host.facts(b.type).lines;
		const fenced = host.facts(b.type).body === 'literal' && !!fenceOf(read, b, host);
		return fenced || lines === 'fenced' || lines === 'rows';
	});
}

/** The first exception's mirror: a range from a body line of a container closed by a line of its
 *  own out past that line, whose cut writes the line, and a plain-text paste of it nests. */
export function leavesFencedContainer(
	read: Read,
	from: number,
	to: number,
	host: CheckHost
): boolean {
	return read.blocks.some((b) => {
		const lines = host.facts(b.type).lines === 'fenced' ? linesOf(b) : undefined;
		const closing = lines && lines.length > 1 ? lines.at(-1)! : undefined;
		if (!closing?.own || to <= closing.from) return false;
		return lines!.some((l) => !l.own && l.from > b.from && l.from <= from && from < l.to);
	});
}

/** Law 3's second exception: from a code block's text out past or through its closing line, plain
 *  text can't mark that closer. From a fence the mode shows, its first byte holds the block whole. */
export function leavesLiteralBlock(
	read: Read,
	from: number,
	to: number,
	host: CheckHost,
	mode: Mode
): boolean {
	const leaf = leafAt(read, from);
	if (!leaf || host.facts(leaf.type).body !== 'literal') return false;
	const raw = treeNodeAt(read.tree, leaf.path)!.raw;
	const shown = mode === 'source' || host.facts(leaf.type).textPosition !== 'always';
	if (fenceRun(raw) && from === leaf.from && shown) return false;
	const closer = read.source.lastIndexOf('\n', leaf.to - 2) + 1;
	return to > leaf.to || (closesItsFence(raw) && to > closer);
}

/** Whether some block's text, as the mode shows it, lies partly inside `[from, to)`: in live mode a
 *  fenced code block shows its body alone, and a format run's delimiters show nothing. */
export function holdsShownText(
	read: Read,
	from: number,
	to: number,
	host: CheckHost,
	mode: Mode
): boolean {
	return read.blocks.some((b) => {
		if (!b.text) return false;
		let { from: start, to: end } = b.text;
		const raw = treeNodeAt(read.tree, b.path)!.raw;
		const facts = host.facts(b.type);
		if (mode === 'live' && facts.body === 'literal' && facts.textPosition === 'always') {
			if (fenceRun(raw)) start = read.source.indexOf('\n', b.from) + 1;
			if (closesItsFence(raw)) {
				const closer = read.source.lastIndexOf('\n', b.to - 2);
				end = read.source[closer - 1] === '\r' ? closer - 1 : closer;
			}
		}
		const held = read.source.slice(Math.max(start, from), Math.min(end, to));
		return (mode === 'live' ? held.replace(/[*_~`]/g, '') : held) !== '';
	});
}

/** The run a block's first line opens a fence with (a code, math or diagram fence), read here by
 *  the syntax alone, apart from the host. */
const fenceRun = (raw: string) => /^ {0,3}(`{3,}|~{3,}|\${2,})/.exec(raw)?.[1];

/** Whether a range ending at `to` copies the fence run `b` opens with: a part of the run opens nothing. */
function copiesItsFence(read: Read, b: LaidBlock, to: number): boolean {
	const lineEnd = read.source.indexOf('\n', b.from);
	return (lineEnd >= 0 && to > lineEnd) || !!fenceRun(read.source.slice(b.from, to));
}

/** The closer of the one-line fence whose body holds `at`, which a removal from there keeps on its
 *  line; null anywhere else. */
export function oneLineCloserAt(read: Read, host: CheckHost, at: number): string | null {
	const leaf = leafAt(read, at);
	if (!leaf || host.facts(leaf.type).body !== 'literal') return null;
	const raw = treeNodeAt(read.tree, leaf.path)!.raw;
	const body = oneLineBody(raw);
	const offset = at - leaf.from;
	if (!body || offset < body.start || offset > body.end) return null;
	return raw.replace(/\r?\n$/, '').slice(body.end);
}

/** The body of a fence on one line (`$$x^2$$`), its closer the run it opens with, by the syntax
 *  alone; null for any other block. */
function oneLineBody(raw: string): { start: number; end: number } | null {
	const line = raw.replace(/\r?\n$/, '');
	const run = fenceRun(line);
	const start = run ? line.indexOf(run) + run.length : 0;
	if (!run || /[\r\n]/.test(line) || !line.endsWith(run) || line.length - run.length <= start)
		return null;
	return { start, end: line.length - run.length };
}

/** Whether a block's own bytes, its container's markers off, close the fence they open. */
function closesItsFence(raw: string): boolean {
	const lines = raw.replace(/\r?\n$/, '').split(/\r?\n/);
	const run = fenceRun(raw);
	return !!run && lines.length > 1 && lines.at(-1)!.trim().startsWith(run);
}

/** `[from, to)` with the markers of `shared` and every container around it taken off each line
 *  after the first. */
function withoutSharedMarkers(
	read: Read,
	shared: LaidBlock | null,
	from: number,
	to: number
): string {
	if (!shared) return read.source.slice(from, to);
	let out = '';
	let at = from;
	for (const line of linesOf(shared)!) {
		if (line.to <= from || line.from >= to) continue;
		if (line.from > from) at = Math.max(at, Math.min(line.markerTo, to));
		// A nested container's line runs on to the next line's outer markers; those stay behind.
		const ending = read.source.indexOf('\n', line.from);
		const end = Math.min(ending >= 0 && ending < line.to ? ending + 1 : line.to, to);
		if (end > at) out += read.source.slice(at, end);
		at = end;
	}
	return out;
}

// ── Law 3's comparison ───────────────────────────────────────────────────────

/** Whether `back` is `source` with only the covered lines' marker spellings changed: the bytes
 *  around those lines exact, and the same blocks, text and container title lines between. */
export function sameDocument(
	host: CheckHost,
	source: string,
	back: string,
	from: number,
	to: number
): boolean {
	const head = source.slice(0, source.lastIndexOf('\n', from - 1) + 1);
	const breakAt = source.indexOf('\n', to);
	const tail = breakAt < 0 ? '' : source.slice(breakAt + 1);
	if (!back.startsWith(head) || !back.endsWith(tail) || back.length < head.length + tail.length)
		return false;
	return sameBlocks(host, source, back);
}

/** Whether two sources read as the same blocks holding the same text, spellings aside. */
export function sameBlocks(host: CheckHost, a: string, b: string): boolean {
	return shapeOf(host, a) === shapeOf(host, b);
}

function shapeOf(host: CheckHost, source: string): string {
	type Node = NodeView;
	// Strings in a node's metadata spell its markers; its flags (ordered, checked, open) are its own.
	const flags = (n: Node) => Object.values(n.metadata ?? {}).filter((v) => typeof v === 'boolean');
	const trimmed = (text: string) =>
		lf(text)
			.split('\n')
			.map((l) => l.trim())
			.join('\n')
			.trimEnd();
	const shape = (n: Node): unknown =>
		n.children?.length
			? [n.kind, flags(n), n.children.map(shape)]
			: [n.kind, flags(n), trimmed(n.raw)];
	const read = readOf(host, source);
	// A container's own lines (`:::note Title`, `> [!NOTE]`, a summary) name it.
	const titles = read.blocks.flatMap((b) =>
		(linesOf(b) ?? []).filter((l) => l.own).map((l) => trimmed(source.slice(l.from, l.to)))
	);
	const blocks = read.tree.children.filter((n) => !(n.kind === 'paragraph' && n.raw.trim() === ''));
	return JSON.stringify([blocks.map(shape), titles]);
}

/** In live mode, whether an end of the range falls inside a format run, which the carried bytes
 *  close on both sides, so a paste back can't give the bytes back. */
export function liveSplitsRun(read: Read, from: number, to: number, host: CheckHost): boolean {
	return [from, to].some((byte) => {
		const point = read.layout.pointAt(byte);
		const leaf = point && read.blocks.find((b) => b.path.join() === point.path.join());
		if (!point || !leaf?.text) return false;
		const end = read.layout.pointAt(leaf.text.to);
		if (!end || end.path.join() !== point.path.join()) return false;
		const plain = (a: number, b: number) =>
			read.source.slice(read.layout.byteOf(point.path, a)!, read.layout.byteOf(point.path, b)!);
		const carried = (a: number, b: number) =>
			host.leaf.carried(read.tree, point.path, a, b, 'live', false);
		return (
			carried(0, point.offset) !== plain(0, point.offset) ||
			carried(point.offset, end.offset) !== plain(point.offset, end.offset)
		);
	});
}

// ── Paste at a caret ─────────────────────────────────────────────────────────

/** Which rule a clipboard lands by at a caret: one paragraph of text; blocks joined to the text
 *  either side; a leading container taken in by one the caret sits in; a leading list splitting the
 *  list of another kind it leaves; a leading block of its own kind splitting a paragraph; or a
 *  shape the rows hold. */
export type PasteShape =
	| 'text'
	| 'blocks'
	| 'absorbed'
	| 'broken out'
	| 'split'
	/** At a place in no block's text: blocks of their own between the blocks there. */
	| 'apart'
	/** On an empty line no block holds, a heading's that gave way too: blocks of their own there. */
	| 'on a line'
	| 'other';

/** `text` as a paste at `at` takes it: a trailing line of only spaces or tabs is a line ending,
 *  save in literal text that keeps its lines. */
export function blankTail(read: Read, at: number, text: string, host: CheckHost): string {
	const target = leafAt(read, at);
	const facts = target && host.facts(target.type);
	if (facts?.body === 'literal' && facts.holdsLines) return text;
	return text.replace(/(?:\r?\n[ \t]*)+$/, (tail) => tail.replace(/[ \t]/g, ''));
}

/** The source a paste of `text` at `at`, a caret holding what `held` says, may give, with the rule
 *  that gives it. With `to`, a list that breaks out lands over `[at, to)` of the caret's text. */
export function expectedPaste(
	read: Read,
	at: number,
	text: string,
	host: CheckHost,
	held: Held,
	to = at
): { shape: PasteShape; bytes: string[] } {
	text = blankTail(read, at, text, host);
	// Where a block starts and the caret is in no text, the clipboard lands above it all the same.
	const rest = read.source.slice(at, (read.source + '\n').indexOf('\n', at));
	const onSyntax =
		!leafAt(read, at) && rest.trim() !== '' && read.blocks.some((b) => b.from === at);
	// On an empty line no block holds it lands as blocks of its own, apart where two read as one.
	const head = read.source.slice(read.source.lastIndexOf('\n', at - 1) + 1, at);
	const onEmptyLine = !leafAt(read, at) && rest.trim() === '' && /^[ \t>]*$/.test(head);
	if (held.holds !== 'text' || onSyntax || onEmptyLine) {
		const bytes =
			held.holds === 'text'
				? landedApart(read, at, lf(text), host)
				: landedInGap(read, at, held.parent, lf(text), host);
		const shape = held.holds === 'text' && !onSyntax ? 'on a line' : 'apart';
		return bytes === null ? { shape: 'other', bytes: [] } : { shape, bytes: bytes.map(ended) };
	}
	// In an item's own text a clipboard's leading line endings are Enter there, and the rest lands
	// where the last Enter left the caret (rulings 34 and 79).
	const led = at === to && itemTextAt(read, at, host) ? /^\n+(?=[^]*\S)/.exec(lf(text)) : null;
	if (led) {
		const entered = itemEntered(read, at, led[0].length, host);
		// An Enter no bytes are spelled for here: `paste-leading-enter.test.ts` holds those.
		if (!entered) return { shape: 'other', bytes: [] };
		const rest = lf(text).slice(led[0].length);
		return expectedPaste(readOf(host, entered.source), entered.at, rest, host, held);
	}
	// A top-level heading with no text gives way to blocks that join none of it: they land on its
	// line as on an empty one.
	const leaf = leafAt(read, at);
	const firstPasted = readOf(host, lf(text)).blocks.find(
		(b) => b.path.length === 1 && lf(text).slice(b.from, b.to).trim() !== ''
	);
	const emptied =
		at === to &&
		leaf?.path.length === 1 &&
		leaf.from < leaf.text!.from &&
		leaf.text!.from === leaf.text!.to &&
		!!firstPasted &&
		firstPasted.type !== 'paragraph' &&
		!lf(text).startsWith('\n');
	if (emptied) {
		const end = lineContentEnd(read.source, leaf.to);
		const bare = readOf(host, read.source.slice(0, leaf.from) + read.source.slice(end));
		const landed = expectedPaste(bare, leaf.from, text, host, held);
		// A heading that ended the file with no line break: the line break left over it is no last
		// one, so the blocks on its line end the file as it did.
		const open = !/\n$/.test(read.source) && end === read.source.length && !/\n$/.test(text);
		return open ? { ...landed, bytes: landed.bytes.map((b) => b.replace(/\r?\n$/, '')) } : landed;
	}
	const want = structuredPaste(read, at, to, text, host);
	const last = host
		.read(lf(text))
		.children.filter((b) => b.raw.trim() !== '')
		.at(-1);
	// A container the caret's container took in left its last block that container's own.
	const container = !!last?.children?.length && want.shape !== 'absorbed';
	const apart = (bytes: string) => apartBelow(read, at, bytes, host, container);
	const joined = (bytes: string) => joinedLists(read, at, bytes, readOf(host, lf(text)), host);
	const back = (bytes: string) => separatorBack(read, at, bytes, lf(text), host);
	const spaced = (bytes: string) => markerSpacedAt(read, at, bytes, host);
	return { ...want, bytes: want.bytes.flatMap(apart).map(joined).map(spaced).map(back).map(ended) };

	/** `bytes` with the line ending the document's last line had, which a paste keeps. */
	function ended(bytes: string): string {
		const ending = /\r?\n$/.exec(read.source)?.[0];
		return !ending || bytes === '' || bytes.endsWith('\n') ? bytes : bytes + ending;
	}
}

/** The list item whose own block holds `at` in text that isn't literal, where Enter opens an item. */
export function itemTextAt(read: Read, at: number, host: CheckHost): LaidBlock | null {
	const leaf = leafAt(read, at);
	if (!leaf || host.facts(leaf.type).body === 'literal') return null;
	const above = (b: LaidBlock) =>
		read.blocks.find((p) => p.path.join() === b.path.slice(0, -1).join());
	const item = leaf.path.length > 1 ? above(leaf) : undefined;
	const list = item && item.path.length > 1 ? above(item) : undefined;
	return list && host.facts(list.type).lines === 'items' ? item! : null;
}

/** `count` Enters at `at`, after text on the one line of a paragraph an item holds alone: the bytes,
 *  spelled from that line's marker, and the caret; null for any other place or count. */
function itemEntered(read: Read, at: number, count: number, host: CheckHost) {
	const { source } = read;
	const leaf = leafAt(read, at)!;
	const item = itemTextAt(read, at, host)!;
	const list = read.blocks.find((b) => b.path.join() === item.path.slice(0, -1).join())!;
	const alone = read.blocks.every(
		(b) => b === leaf || b.path.length <= item.path.length || !within(item.path, b.path)
	);
	const line = lineStartOf(source, at);
	const marker = /^([ \t>]*)(?:([-*+])|(\d{1,8})([.)]))([ \t]+)(?:\[[ xX]\]([ \t]+))?$/.exec(
		source.slice(line, leaf.text!.from)
	);
	const text = source.slice(leaf.text!.from, leaf.text!.to).replace(/\r?\n$/, '');
	const rest = source.slice(at, leaf.text!.from + text.length);
	if (leaf.type !== 'paragraph' || !alone || !marker || text.includes('\n')) return null;
	// The text start, a rest behind spaces and a cut inside a construct each go another way.
	if (source.slice(leaf.text!.from, at).trim() === '' || /^[ \t]/.test(rest)) return null;
	if (inConstructAt(read, at, host) || (rest === '' && count > 1)) return null;
	const [, lead, glyph, number, delimiter, pad, boxPad] = marker;
	const opens = (nth: number) =>
		lead + (glyph ?? `${Number(number) + nth}${delimiter}`) + pad + (boxPad ? `[ ]${boxPad}` : '');
	const eol = endingOf(source);
	// The first Enter splits the item at the caret; each later one opens an empty item over the rest.
	let head = source.slice(0, at);
	for (let nth = 1; nth <= count; nth++) head += eol + opens(nth);
	const entered = readOf(host, head + source.slice(at));
	// The items under the last one opened number on from it.
	const opened = leafAt(entered, head.length);
	return opened && { source: numberedOn(host, entered.source, list, opened), at: head.length };
}

/** Whether the block at `path` is the one at `around` or sits inside it. */
const within = (around: readonly number[], path: readonly number[]) =>
	around.every((step, i) => path[i] === step);

/** A block of lines that is no text, pasted at a to-do's text start, lands as at the bare bullet (a
 *  box stands before text alone): that source and caret, or null for any other paste. */
export function unboxedAt(
	read: Read,
	at: number,
	text: string,
	host: CheckHost
): { source: string; at: number } | null {
	const leaf = leafAt(read, at);
	if (!leaf?.text || leaf.text.from !== at || leaf.path.at(-1) !== 0) return null;
	const item = read.blocks.find((b) => b.path.join() === leaf.path.slice(0, -1).join());
	const meta = item && treeNodeAt(read.tree, item.path)?.metadata;
	const box = (meta as { taskMarker?: string | null } | undefined)?.taskMarker;
	if (!box || read.source.slice(at - box.length, at) !== box) return null;
	const clip = readOf(host, lf(text));
	const first = clip.blocks.find(
		(b) => b.path.length === 1 && clip.source.slice(b.from, b.to).trim() !== ''
	);
	if (!first || clip.source.startsWith('\n') || host.facts(first.type).joins === 'text')
		return null;
	if (!clip.source.slice(first.from, lineContentEnd(clip.source, first.to)).includes('\n'))
		return null;
	// A list the to-do's list takes in or breaks out of, or a container around it takes, lands so.
	if (takerOf(read, at, clip, first, host) || listLeft(read, at, clip, first, leaf, host))
		return null;
	return {
		source: read.source.slice(0, at - box.length) + read.source.slice(at),
		at: at - box.length
	};
}

/** `want`, blocks pasted at `at` with a last line ending and text after the caret: a blank line over
 *  that text where the last pasted block, a paragraph aside, would read it in. */
function restKept(
	read: Read,
	at: number,
	text: string,
	host: CheckHost,
	want: { shape: PasteShape; bytes: string[] }
): { shape: PasteShape; bytes: string[] } {
	const clip = readOf(host, lf(text));
	const last = clip.blocks
		.filter((b) => b.path.length === 1 && clip.source.slice(b.from, b.to).trim() !== '')
		.at(-1);
	if (want.shape !== 'blocks' && want.shape !== 'split') return want;
	if (!clip.source.endsWith('\n') || nothingVisibleAfter(read.source, at)) return want;
	if (!last || last.type === 'paragraph' || host.facts(last.type).joins === 'never') return want;
	const kept = (bytes: string) => {
		const rest = bytes.length - (read.source.length - at);
		const line = bytes.lastIndexOf('\n', rest - 1) + 1;
		if (bytes.slice(line, rest).replace(/^[ \t>]*/, '') !== '') return bytes;
		const end = (bytes + '\n').indexOf('\n', rest);
		const after = readOf(host, bytes);
		if (after.blocks.some((b) => b.text && b.from >= line && b.from < end)) return bytes;
		const blank = continuationAt(read, at, host).trimEnd() + endingOf(read.source);
		return bytes.slice(0, line) + blank + bytes.slice(line);
	};
	return { ...want, bytes: want.bytes.map(kept) };
}

/** Whether `byte` is where a later line of `leaf`'s own bytes starts: a paste's cut there ends the
 *  first half before the line break above, as a split does. */
export function startsLaterLine(read: Read, leaf: LaidBlock, byte: number): boolean {
	const offset = read.layout.pointAt(byte)?.offset ?? 0;
	return byte > leaf.text!.from && treeNodeAt(read.tree, leaf.path)?.raw[offset - 1] === '\n';
}

/** `source` up to the line break over the line holding `byte`, that break left out. */
export const aboveLine = (source: string, byte: number) =>
	source.slice(0, source.lastIndexOf('\n', byte - 1) + 1).replace(/\r?\n$/, '');

/** The bytes a paste over `block` keeps above it: up to its line's start, where a blank line may
 *  go in, or to the end of the list above where a pasted list of its own type joins that list. */
export function overEmptied(read: Read, block: LaidBlock, text: string, host: CheckHost): string {
	const clip = readOf(host, lf(text));
	const first = clip.blocks.find(
		(b) => b.path.length === 1 && clip.source.slice(b.from, b.to).trim() !== ''
	);
	const over = [...block.path.slice(0, -1), block.path.at(-1)! - 1].join();
	const upper = read.blocks.find((b) => b.path.join() === over);
	const joins = sameList(read, upper, clip, first, true, host);
	const line = read.source.lastIndexOf('\n', block.from - 1) + 1;
	return read.source.slice(0, joins ? upper!.to : line);
}

/** What keeps two lists apart: an item's bullet character, or its ordered delimiter. */
function markerFamily(read: Read, list: LaidBlock | undefined, last: boolean): string | null {
	const items = read.blocks.filter(
		(b) =>
			b.path.length === list!.path.length + 1 && b.path.slice(0, -1).join() === list!.path.join()
	);
	const item = last ? items.at(-1) : items[0];
	const marker = item && /^[ \t>]*(?:([-+*])|\d+([.)]))/.exec(read.source.slice(item.from));
	return marker ? (marker[1] ?? marker[2]) : null;
}

/** Whether a list `text` brings lands in or beside a list of its own type, ordered or bullet, that is
 *  written with another glyph, which the pasted items then take (`paste-list-glyph.test.ts`). */
export function takesOtherGlyph(read: Read, at: number, text: string, host: CheckHost): boolean {
	const clip = readOf(host, lf(text));
	const kind = (glyph: string | null) => glyph && ('.)'.includes(glyph) ? 'ordered' : 'bullet');
	const brought = clip.blocks
		.filter((b) => b.path.length === 1 && host.facts(b.type).lines === 'items')
		.map((list) => markerFamily(clip, list, false));
	const { source } = read;
	const up = (byte: number) => Math.max(0, source.lastIndexOf('\n', byte - 1));
	const down = (byte: number) => (source.indexOf('\n', byte) + 1 || source.length + 1) - 1;
	const [from, to] = [up(up(up(at))), down(down(at) + 1)];
	return read.blocks.some((list) => {
		if (host.facts(list.type).lines !== 'items' || list.to < from || list.from > to) return false;
		const own = markerFamily(read, list, false);
		return brought.some((glyph) => glyph !== own && kind(glyph) === kind(own));
	});
}

/** Whether `pasted`, a block of `clip`, is a list of the type of `list` beside it in `read`, so the
 *  two join as items: `under` where the pasted one is the lower. */
function sameList(
	read: Read,
	list: LaidBlock | undefined,
	clip: Read,
	pasted: LaidBlock | undefined,
	under: boolean,
	host: CheckHost
): boolean {
	if (!list || pasted?.type !== list.type || host.facts(list.type).lines !== 'items') return false;
	// A glyph names no list type: two bullets join, and two ordered lists, whatever each writes.
	const ordered = (glyph: string | null) => glyph !== null && '.)'.includes(glyph);
	const [own, brought] = [markerFamily(read, list, under), markerFamily(clip, pasted, !under)];
	return own !== null && brought !== null && ordered(own) === ordered(brought);
}

/** `bytes`, a paste of `clip` at `at`, with a pasted list joined to a list of its own type flush
 *  under the caret's line, or over an empty paragraph: no blank line stands between items. */
/** Which lists beside the caret's text block the clipboard `clip` joins: its last list the one flush
 *  under the caret's line, and from an empty paragraph its first list the one above. */
function listsJoined(read: Read, at: number, clip: Read, host: CheckHost) {
	const target = leafAt(read, at);
	if (!target || host.facts(target.type).body === 'literal' || inTitleRow(read, at, host))
		return null;
	const empty = /^\r?\n?$/.test(treeNodeAt(read.tree, target.path)?.raw ?? '-');
	const tops = clip.blocks.filter(
		(b) => b.path.length === 1 && clip.source.slice(b.from, b.to).trim() !== ''
	);
	const beside = (step: number) =>
		read.blocks.find(
			(b) => b.path.join() === [...target.path.slice(0, -1), target.path.at(-1)! + step].join()
		);
	const joins = (list: LaidBlock | undefined, pasted: LaidBlock | undefined, under: boolean) =>
		sameList(read, list, clip, pasted, under, host);
	const [upper, lower] = [beside(-1), beside(1)];
	const flush = !!lower && lineStartOf(read.source, lower.from) === target.to;
	return {
		target,
		upper,
		below: flush && joins(lower, tops.at(-1), false),
		above: target.type === 'paragraph' && empty && joins(upper, tops[0], true),
		alone: tops.length === 1
	};
}

const lineStartOf = (source: string, byte: number) => source.lastIndexOf('\n', byte - 1) + 1;

/** Whether a paste of `text` at `at` ends in a list beside the caret's block that it joins, where a
 *  last line ending is Enter in that list. */
export function endsInListBeside(read: Read, at: number, text: string, host: CheckHost): boolean {
	const joined = listsJoined(read, at, readOf(host, lf(text)), host);
	return !!joined && (joined.below || (joined.above && joined.alone));
}

/** `bytes` with the pasted lists joined to the lists beside the caret's block they join. */
function joinedLists(read: Read, at: number, bytes: string, clip: Read, host: CheckHost): string {
	const joined = listsJoined(read, at, clip, host);
	if (!joined) return bytes;
	const { target, upper } = joined;
	let out = bytes;
	if (joined.below) {
		const line = target.to + bytes.length - read.source.length;
		const above = lineStartOf(out, line - 1);
		if (/^[ \t>]*\r?\n$/.test(out.slice(above, line))) out = out.slice(0, above) + out.slice(line);
	}
	if (joined.above)
		out = out.slice(0, upper!.to) + out.slice(lineStartOf(read.source, target.from));
	return out;
}

/** `bytes`, a paste into an empty paragraph on a bare `>` line, with the space a line with text
 *  takes after that marker where the paste put text on the line. */
function markerSpacedAt(read: Read, at: number, bytes: string, host: CheckHost) {
	const target = leafAt(read, at);
	if (!target || !/^\r?\n?$/.test(treeNodeAt(read.tree, target.path)!.raw)) return bytes;
	const head = read.source.slice(lineStartOf(read.source, target.from), target.from);
	const spelled = continuationAt(read, at, host);
	if (spelled === head || spelled.trimEnd() !== head) return bytes;
	const line = (bytes + '\n').slice(target.from, (bytes + '\n').indexOf('\n', target.from));
	if (line.trim() === '') return bytes;
	return bytes.slice(0, target.from) + spelled.slice(head.length) + bytes.slice(target.from);
}

/** `bytes`, a paste of `clip` into an empty paragraph with a block flush under it, with a blank line
 *  over that block where the paste gave the paragraph's line text: the empty line was its separator. */
function separatorBack(read: Read, at: number, bytes: string, clip: string, host: CheckHost) {
	const target = leafAt(read, at);
	const blank = (b: LaidBlock | null | undefined) =>
		b?.type === 'paragraph' && treeNodeAt(read.tree, b.path)!.raw.trim() === '';
	const empty = target && /^\r?\n?$/.test(treeNodeAt(read.tree, target.path)!.raw);
	if (!target || !empty || !blank(target) || inTitleRow(read, at, host)) return bytes;
	const next = [...target.path.slice(0, -1), target.path.at(-1)! + 1].join();
	const below = read.blocks.find((b) => b.path.join() === next);
	if (!below || lineStartOf(read.source, below.from) !== target.to) return bytes;
	const own = (source: string) =>
		(source + '\n').slice(target.from, (source + '\n').indexOf('\n', target.from));
	if (own(bytes).trim() === '') return bytes;
	const pasted = readOf(host, clip);
	const last = pasted.blocks
		.filter((b) => b.path.length === 1 && clip.slice(b.from, b.to).trim() !== '')
		.at(-1);
	// An open fence takes the block into its body; a list of its type takes the pasted list in.
	const fence = last && clip.slice(last.from);
	if (fence && fenceRun(fence) && !closesItsFence(fence)) return bytes;
	if (listsJoined(read, at, pasted, host)?.below) return bytes;
	const line = target.to + bytes.length - read.source.length;
	// A block that is no empty row stays right under its item's first line, where it still starts
	// its line.
	const item = target.path.at(-1) === 0 && itemTextAt(read, at, host);
	if (item && !blank(below)) {
		const starts = readOf(host, bytes).blocks.some(
			(b) => b.type === below.type && lineStartOf(bytes, b.from) === line
		);
		const marks = read.source.slice(target.to, below.from).trimEnd() + endingOf(read.source);
		return starts ? bytes : bytes.slice(0, line) + marks + bytes.slice(line);
	}
	const above = bytes.slice(lineStartOf(bytes, line - 1), line);
	// Over an empty row the line a last line ending opens after text is a row of its own.
	const textEnds = clip.endsWith('\n') && (!last || host.facts(last.type).joins === 'text');
	const opened = blank(below) && textEnds;
	if (/^[ \t>]*\r?\n$/.test(above) && !opened) return bytes;
	const marks = continuationAt(read, at, host);
	return (
		bytes.slice(0, line) + (marks.trimEnd() || marks) + endingOf(read.source) + bytes.slice(line)
	);
}

/** Whether `block` is a paragraph of only spaces right over literal text that holds lines: over
 *  code such a line is an empty line too. */
export function spacesOverCode(read: Read, block: LaidBlock, host: CheckHost): boolean {
	if (/\S/.test(read.source.slice(block.from, block.to))) return false;
	const sibling = [...block.path.slice(0, -1), block.path.at(-1)! + 1].join();
	const next = read.blocks.find((b) => b.path.join() === sibling);
	return !!next && host.facts(next.type).body === 'literal' && host.facts(next.type).holdsLines;
}

/** `bytes`, or `bytes` with a blank line over the code flush under a paragraph of only spaces the
 *  paste landed in: required where only that keeps the code starting its line. */
export function apartBelow(
	read: Read,
	at: number,
	bytes: string,
	host: CheckHost,
	pastedContainer = false
): string[] {
	const target = leafAt(read, at);
	if (target?.type !== 'paragraph' || inTitleRow(read, at, host)) return [bytes];
	// A pasted container that stands as a block of its own is set apart from nothing.
	if (pastedContainer) return [bytes];
	const lineEnd = read.source.indexOf('\n', target.to);
	const lineBelow = read.source.slice(target.to, lineEnd < 0 ? undefined : lineEnd);
	if (/^[ \t>]*\r?$/.test(lineBelow)) return [bytes];
	const textStart = target.to + /^[ \t>]*/.exec(lineBelow)![0].length;
	const sibling = [...target.path.slice(0, -1), target.path.at(-1)! + 1].join();
	const next = read.blocks.find((b) => b.path.join() === sibling && b.from <= textStart);
	if (!next || !spacesOverCode(read, target, host)) return [bytes];
	const shift = bytes.length - read.source.length;
	const line = target.to + shift;
	const marks = read.source.slice(target.to, next.from).trimEnd() + endingOf(read.source);
	const apart = bytes.slice(0, line) + marks + bytes.slice(line);
	// The block starts on the line of `from`: spaces before it there may be its own or the line's.
	const lineOf = (source: string, byte: number) => source.lastIndexOf('\n', byte - 1);
	const starts = (source: string, from: number) =>
		readOf(host, source).blocks.some(
			(b) => b.type === next.type && lineOf(source, b.from) === lineOf(source, from)
		);
	if (starts(bytes, next.from + shift)) return [bytes, apart];
	return starts(apart, next.from + shift + marks.length) ? [apart] : [bytes];
}

/** `clip` between the children of the block at `parent`, on lines of its own, a blank line between
 *  it and the block either side; past the last child the place is the parent's end. */
function landedInGap(
	read: Read,
	at: number,
	parent: readonly number[],
	clip: string,
	host: CheckHost
): string[] | null {
	const { source } = read;
	const eol = endingOf(source);
	if (readOf(host, clip).blocks.every((b) => clip.slice(b.from, b.to).trim() === '')) return null;
	const holder = read.blocks.find((b) => parent.length > 0 && b.path.join() === parent.join());
	if (parent.length > 0 && !(holder && linesOf(holder))) return null;
	// Among a table's rows no block stands, and between a list's items the rows hold what lands.
	const shape = holder ? host.facts(holder.type).lines : 'none';
	if (shape === 'rows' || shape === 'items') return null;
	const closer = (holder && linesOf(holder))?.at(-1);
	const closed = shape === 'fenced' && linesOf(holder!)!.length > 1 && closer!.own;
	const end = !holder ? source.length : closed ? closer!.from : holder.to;
	const past = at >= end;
	const place = past ? end : at;
	const inside = (c: LaidBlock) =>
		c.path.length <= parent.length && c.path.every((p, i) => p === parent[i]);
	const prefix = continuationAt(read, past ? Math.max(place - 1, 0) : place, host, inside);
	const lineStart = (bytes: string, byte: number) => bytes.lastIndexOf('\n', byte - 1) + 1;
	const head = source.slice(lineStart(source, place), place);
	const marked = /^[ \t>]*$/.test(head);
	// The first line takes the markers its line lacks; after a last line with no ending, a new line.
	const reached = prefix.startsWith(head) ? prefix.slice(head.length) : '';
	const lead = marked ? reached : past ? eol + prefix : '';
	const follows = past ? place < source.length : !nothingVisibleAfter(source, place);
	const lines = (follows ? clip.replace(/\n$/, '') : clip).split('\n');
	const pasted = lead + join(lines, prefix, eol, follows && !past);
	const under = past ? (marked ? head : '') : prefix;
	let out = source.slice(0, place) + pasted + (follows ? eol + under : '') + source.slice(place);
	const blank = (bytes: string, line: number) =>
		/^[ \t>]*\r?$/.test(bytes.slice(line, (bytes + '\n').indexOf('\n', line)));
	// Under it: whatever line follows, save one that closes a container.
	const stop = place + pasted.length;
	const below = out.indexOf('\n', stop) + 1;
	const next = follows ? place : source.indexOf('\n', place) + 1;
	const closes = read.blocks.some((c) => {
		const last = linesOf(c)?.at(-1);
		const text = next + /^[ \t>]*/.exec(source.slice(next))![0].length;
		return !!last && linesOf(c)!.length > 1 && last.own && last.from <= text && text < last.to;
	});
	// Over it: the child of the parent that ends where the place's line starts, a title row aside.
	const title = holder && host.facts(holder.type).titleRow?.type;
	// A box holding nothing has no spacing of its own: what lands stands off both of its lines.
	const empty =
		!!closer?.own &&
		linesOf(holder!)!.length > 1 &&
		read.blocks.every(
			(b) =>
				b.path.length !== parent.length + 1 ||
				b.path.slice(0, -1).join() !== parent.join() ||
				b.type === title ||
				source.slice(b.from, b.to).trim() === ''
		);
	if (below > 0 && !blank(out, below) && !blank(out, lineStart(out, stop)) && (!closes || empty))
		out = out.slice(0, below) + under.trimEnd() + eol + out.slice(below);
	const over = read.blocks.findLast(
		(b) =>
			b.path.length === parent.length + 1 &&
			b.path.slice(0, -1).join() === parent.join() &&
			b.to <= place &&
			b.type !== title
	);
	const first = lineStart(out, place + lead.length);
	const apart = first === 0 || blank(out, lineStart(out, first - 1)) || blank(out, first);
	const flush = (!!over && over.to >= lineStart(source, place)) || empty;
	if (!flush || !(marked || past) || apart) return [out];
	const marks = out.slice(first, place + lead.length).trimEnd();
	return [out.slice(0, first) + marks + eol + out.slice(first)];
}

/** `clip` at `at`, a place in no block's text, on lines of its own above what follows `at` on its
 *  line: a blank line either side only where a block there reads as its own with it and not without. */
function landedApart(read: Read, at: number, clip: string, host: CheckHost): string[] | null {
	const { source } = read;
	const eol = endingOf(source);
	const tops = readOf(host, clip).blocks.filter(
		(b) => b.path.length === 1 && clip.slice(b.from, b.to).trim() !== ''
	);
	if (tops.length === 0) return null;
	// A container holds the place once its marker on the place's line has ended.
	const holds = (c: LaidBlock) => c.from < at && lineOf(c, at).markerTo <= at;
	const around = containersHolding(read, at).filter(holds);
	// Among a table's rows no block stands, and between a list's items the rows hold what lands.
	const parts = around.at(-1) && host.facts(around.at(-1)!.type).lines;
	if (parts === 'rows' || parts === 'items') return null;
	const depth = (around.at(-1)?.path.length ?? 0) + 1;
	const prefix = continuationAt(read, at, host, holds);
	const follows = !nothingVisibleAfter(source, at);
	// The line break that sets what follows on its own line stands for the clipboard's last one.
	const lines = (follows ? clip.replace(/\n$/, '') : clip).split('\n');
	const pasted = join(lines, prefix, eol, follows);
	const out = source.slice(0, at) + pasted + (follows ? eol + prefix : '') + source.slice(at);
	const lineStart = (bytes: string, byte: number) => bytes.lastIndexOf('\n', byte - 1) + 1;
	// A block starts on the line of `byte`: spaces before it there may be its own or the line's.
	const starts = (bytes: string, type: string, byte: number) =>
		readOf(host, bytes).blocks.some(
			(b) =>
				b.type === type &&
				b.path.length === depth &&
				lineStart(bytes, b.from) === lineStart(bytes, byte)
		);
	// `bytes`, or `bytes` with a blank line behind `marks` over the line of `byte`: the one where a
	// block of `type` starts there, or either where both do, as the core asks of the two blocks alone.
	const parted = (bytes: string, byte: number, type: string, marks: string) => {
		const line = lineStart(bytes, byte);
		const above = bytes.slice(lineStart(bytes, line - 1), line);
		if (line === 0 || /^[ \t>]*\r?\n$/.test(above)) return [bytes];
		const blank = marks.trimEnd() + eol;
		const apart = bytes.slice(0, line) + blank + bytes.slice(line);
		const [flush, set] = [starts(bytes, type, byte), starts(apart, type, byte + blank.length)];
		return flush && set ? [bytes, apart] : set ? [apart] : [bytes];
	};
	// The blocks either side: children of the container around the place, a title row left out.
	const holder = around.at(-1);
	const beside = read.blocks.filter(
		(b) =>
			b.path.length === depth &&
			source.slice(b.from, b.to).trim() !== '' &&
			(!holder || (b.from >= holder.from && b.to <= holder.to))
	);
	// A pasted list joins a list of its own type either side as items, no blank line between.
	const clipRead = readOf(host, clip);
	const under = beside.find((b) => b.from >= at);
	const below =
		under && !sameList(read, under, clipRead, tops.at(-1), false, host)
			? parted(out, under.from + out.length - source.length, under.type, prefix)
			: [out];
	// Past where its line's text starts, the place is on a line of the block above, never under it.
	const head = lineStart(source, at);
	const textStart = holder ? lineOf(holder, at).markerTo : head;
	const over = beside.find((b) => b.to >= head && b.to <= at && !inTitleRow(read, b.from, host));
	if (!over || at !== textStart || sameList(read, over, clipRead, tops[0], true, host))
		return below;
	return below.flatMap((bytes) => parted(bytes, at, tops[0].type, source.slice(head, at)));
}

const lineContentEnd = (source: string, to: number) =>
	to - (source.slice(to - 2, to) === '\r\n' ? 2 : source[to - 1] === '\n' ? 1 : 0);

/** `landedPaste` in a block with structure past its text (an underline, a closing `#` run): the
 *  paste lands as without it, and the structure ends the block still starting where the caret's did. */
function structuredPaste(
	read: Read,
	at: number,
	to: number,
	text: string,
	host: CheckHost
): { shape: PasteShape; bytes: string[] } {
	const landed = (over: Read, eol?: '\n' | '\r\n') =>
		restKept(over, at, text, host, landedPaste(over, at, to, text, host, eol));
	const leaf = leafAt(read, at);
	const end = leaf ? lineContentEnd(read.source, leaf.to) : 0;
	if (!leaf?.text || leaf.text.to >= end) return landed(read);
	const other = { shape: 'other' as const, bytes: [] };
	const structure = read.source.slice(leaf.text.to, end);
	if (structure.trim() === '') return landed(read);
	const bare = readOf(host, read.source.slice(0, leaf.text.to) + read.source.slice(end));
	const same = bare.blocks.find((b) => b.from === leaf.from && b.text?.to === leaf.text!.to);
	if (!same) return other;
	const want = landed(bare, endingOf(read.source));
	const bytes: string[] = [];
	for (const landed of want.bytes) {
		const head = readOf(host, landed).blocks.find((b) => b.from === leaf.from && b.text);
		if (!head) return other;
		const stop = lineContentEnd(landed, head.to);
		// A line the structure takes ends as it did, or as the document's new lines do.
		const moved = structure.replace(/^\r?\n/, endingOf(read.source));
		for (const written of new Set([structure, moved]))
			bytes.push(landed.slice(0, stop) + written + landed.slice(stop));
	}
	return { shape: want.shape, bytes };
}

/** Whether the caret at `at` is in a table cell's text. */
export function cellAt(read: Read, at: number, host: CheckHost): boolean {
	const leaf = leafAt(read, at);
	const row = leaf && read.blocks.find((b) => b.path.join() === leaf.path.slice(0, -1).join());
	return !!row && host.facts(row.type).lines === 'cells';
}

/** `CheckHost.liveCut` for the caret at `at`: what a live split does with the constructs it
 *  sits in. */
export function liveCutAt(read: Read, at: number, host: CheckHost): 'whole' | 'literal' | null {
	const around = markdownTextAt(read, at, host);
	return around && host.liveCut(around.text, around.offset);
}

/** The Markdown text of the block the caret at `at` is in, and the caret's offset in it. */
function markdownTextAt(read: Read, at: number, host: CheckHost) {
	const point = read.layout.pointAt(at);
	const leaf = point && read.blocks.find((b) => b.path.join() === point.path.join());
	if (!point || !leaf?.text || host.facts(leaf.type).body !== 'markdown') return null;
	const start = read.layout.pointAt(leaf.text.from)!.offset;
	const end = read.layout.pointAt(leaf.text.to)!.offset;
	const raw = treeNodeAt(read.tree, leaf.path)!.raw;
	return { text: raw.slice(start, end), offset: point.offset - start };
}

/** Whether the caret at `at` stands inside an inline construct of a Markdown text block. */
export function inConstructAt(read: Read, at: number, host: CheckHost): boolean {
	const around = markdownTextAt(read, at, host);
	return !!around && host.heldAt(around.text, around.offset);
}

/** Whether no marker opens the half a live cut at `at` leaves behind `lead`, a pasted line ending
 *  on a letter: the half starts on punctuation, or its run sits in a run of its own kind. */
export function reopensNowhere(read: Read, at: number, lead: string, host: CheckHost): boolean {
	const around = markdownTextAt(read, at, host);
	if (!around || !/[\p{L}\p{N}]$/u.test(lead)) return false;
	const runs = host.runsAt(around.text, around.offset);
	const onPunctuation = /^[^\p{L}\p{N}\s]/u.test(around.text.slice(around.offset));
	return runs.length > 0 && (onPunctuation || new Set(runs).size < runs.length);
}

/** How many format delimiters the Markdown text blocks of `source` show in live mode: a run left
 *  open shows its own, a closed run hides them. */
export function shownDelimiters(host: CheckHost, source: string): number {
	const read = readOf(host, source);
	let shown = 0;
	for (const block of read.blocks) {
		if (!block.text || host.facts(block.type).body !== 'markdown') continue;
		const [from, to] = [read.layout.pointAt(block.text.from), read.layout.pointAt(block.text.to)];
		const raw = treeNodeAt(read.tree, block.path)?.raw;
		if (!from || !to || raw === undefined) continue;
		const text = host.shows(raw.slice(from.offset, to.offset), 'live');
		shown += text.match(/[*_~`[\]]/g)?.length ?? 0;
	}
	return shown;
}

/** Whether `block`'s last line holds no Markdown text that text after a caret could join; an empty
 *  container still takes text. */
function endsWithoutText(read: Read, block: LaidBlock, host: CheckHost): boolean {
	if (block.text) return host.facts(block.type).body !== 'markdown';
	const { lines } = host.facts(block.type);
	if ((lines === 'fenced' && linesOf(block)?.at(-1)?.own) || lines === 'rows') return true;
	const parent = block.path.join();
	const last = read.blocks
		.filter((b) => b.path.slice(0, -1).join() === parent && b.path.length === block.path.length + 1)
		.filter((b) => /\S/.test(read.source.slice(b.from, b.to)))
		.at(-1);
	return !!last && endsWithoutText(read, last, host);
}

function landedPaste(
	read: Read,
	at: number,
	to: number,
	text: string,
	host: CheckHost,
	eol = endingOf(read.source)
): { shape: PasteShape; bytes: string[] } {
	const clip = readOf(host, lf(text));
	const tops = clip.blocks.filter(
		(b) =>
			b.path.length === 1 &&
			!(b.type === 'paragraph' && clip.source.slice(b.from, b.to).trim() === '')
	);
	const first = tops[0];
	const last = tops.at(-1);
	const lastJoins = !last || host.facts(last.type).joins !== 'never';
	const after = !nothingVisibleAfter(read.source, at);
	// A last line with no text (a closing line, a code block or a table, at any depth) takes none:
	// the text after the caret goes under it.
	const closed = !!last && after && lastJoins && endsWithoutText(clip, last, host);
	const lines = [...clip.source.split('\n'), ...(closed ? [''] : [])];
	const variants = (write: (ls: string[]) => string) => [write(lines)];
	const splice = (prefix: string, head: string) => (ls: string[]) =>
		read.source.slice(0, at) + head + join(ls, prefix, eol, after) + read.source.slice(at);

	const target = leafAt(read, at);
	if (!target || host.facts(target.type).textPosition === 'never')
		return { shape: 'other', bytes: [] };
	const targetFacts = host.facts(target.type);
	const title = titleLine(read, at, target, lf(text), host);
	if (title !== null)
		return { shape: 'text', bytes: [read.source.slice(0, at) + title + read.source.slice(at)] };
	// Literal text (code) takes the paste as written, whatever it would read as elsewhere.
	if (targetFacts.body === 'literal') {
		// A link definition holds no pasted line: lines land under it, as the rows hold.
		if (!targetFacts.holdsLines && text.includes('\n')) return { shape: 'other', bytes: [] };
		const prefix = literalPrefix(read, at, target, lf(text), host);
		if (prefix === null) return { shape: 'other', bytes: [] };
		return { shape: 'text', bytes: variants(splice(prefix, '')) };
	}
	// A clipboard opening with a line break at a heading's text start: the heading moves with its
	// text as a split moves it, bytes the rows hold.
	if (lines[0] === '' && at === target.text!.from && target.from < at)
		return { shape: 'other', bytes: [] };
	// One line after text on the caret's line goes in as text, whatever it reads as alone.
	const rowFrom = Math.max(read.source.lastIndexOf('\n', at - 1) + 1, target.text!.from);
	const textBefore = read.source.slice(rowFrom, at).replace(/^[ \t>]*/, '') !== '';
	const oneLine = !clip.source.includes('\n') && textBefore;
	if (!first || oneLine || (tops.length === 1 && first.type === 'paragraph')) {
		return { shape: 'text', bytes: variants(splice(continuationAt(read, at, host), '')) };
	}
	if (first.type === 'paragraph' && lastJoins) {
		return { shape: 'blocks', bytes: variants(splice(continuationAt(read, at, host), '')) };
	}
	const left = listLeft(read, at, clip, first, target, host);
	if (left) {
		const outside = continuationAt(read, at, host, (c) => c !== left);
		const out = brokenOut(read, at, to, left, target, clip.source, eol, outside, host);
		return out === null ? { shape: 'other', bytes: [] } : { shape: 'broken out', bytes: [out] };
	}
	const taker = takerOf(read, at, clip, first, host);
	if (taker && lastJoins) {
		const outside = continuationAt(read, at, host, (c) => c !== taker);
		// The block's own opening (its marker, a title line) is the taker's already; at the caret's
		// text start the first block under the levels taken keeps its own syntax unless a paragraph.
		const holding = containersHolding(read, at);
		const levels = holding.length - holding.indexOf(taker);
		const atStart = !/[^ \t>\r\n]/.test(read.source.slice(target.text!.from, at));
		const own = atStart ? openingUnder(clip, first, levels, host) : undefined;
		const ownFrom = own && own.type !== 'paragraph' ? own.from : undefined;
		const firstText =
			ownFrom ?? clip.blocks.find((b) => b.text && b.from >= first.from)?.text?.from;
		const rest = clip.source.slice(firstText ?? first.from).split('\n');
		// One container's last line ending is the taker's own line break: what follows the caret stays
		// in the taker, on a line behind its markers, as after the same text pasted with that ending.
		const endings = /\n*$/.exec(clip.source)![0].length;
		const kept =
			last === first &&
			(endings === 1 || (endings > 1 && after)) &&
			host.facts(taker.type).lines !== 'items';
		const inside = continuationAt(read, at, host);
		const blank = inside.trimEnd() + eol;
		const ending =
			eol + blank.repeat(Math.max(endings - 1, 0)) + (after ? inside : blank.trimEnd());
		const landed = kept
			? join(rest.slice(0, rest.length - endings), outside, eol, false) + ending
			: join(rest, outside, eol, after);
		const bytes = read.source.slice(0, at) + landed + read.source.slice(at);
		return { shape: 'absorbed', bytes: [numberedOn(host, bytes, taker, target)] };
	}
	const point = read.layout.pointAt(at);
	const leaf = point && read.blocks.find((b) => b.path.join() === point.path.join());
	if (leaf?.type === 'paragraph' && leaf.text && at > leaf.text.from && lastJoins) {
		const prefix = continuationAt(read, at, host);
		// A blank line before the pasted block, or one line break where that alone reads it apart.
		const line = splice(prefix, eol + prefix)(lines);
		const startsAt = at + eol.length + prefix.length;
		const own = readOf(host, line).blocks.some((b) => b.type === first.type && b.from === startsAt);
		// A clipboard that opens with its own line break already stands for that separation, and a
		// caret line holding only spaces is a blank line already (§ 5.4 rule 6, ruled 2026-11-06).
		if (lines[0] === '') return { shape: 'split', bytes: [splice(prefix, '')(lines)] };
		if (read.source.slice(leaf.text.from, at).trim() === '')
			return { shape: 'split', bytes: [line] };
		// At a later line's start the line break above ends the first half, as a split leaves it:
		// one blank line under it, then the pasted block behind the markers a new line takes there.
		if (startsLaterLine(read, leaf, at)) {
			const head = aboveLine(read.source, at) + eol + prefix.trimEnd() + eol + prefix;
			return {
				shape: 'split',
				bytes: [head + join(lines, prefix, eol, after) + read.source.slice(at)]
			};
		}
		const blank = splice(prefix, eol + prefix.trimEnd() + eol + prefix)(lines);
		return { shape: 'split', bytes: own ? [blank, line] : [blank] };
	}
	return { shape: 'other', bytes: [] };
}

/** The fence around `leaf`'s text, by the host's grammar; null for a block with none. */
export const fenceOf = (read: Read, leaf: LaidBlock, host: CheckHost) =>
	host.fence(treeNodeAt(read.tree, leaf.path)!);

/** What a later line pasted into literal text at `at` starts with; null where the block's write rule
 *  takes it (the closing line, a line left that could close the fence), which the rows hold. */
function literalPrefix(
	read: Read,
	at: number,
	leaf: LaidBlock,
	text: string,
	host: CheckHost
): string | null {
	const raw = treeNodeAt(read.tree, leaf.path)!.raw;
	const fence = fenceOf(read, leaf, host);
	const offset = read.layout.pointAt(at)!.offset;
	// A fence character pasted on the opening fence line re-reads the block's own syntax, which its
	// write rule settles.
	if (fence && offset < fence.body && /[`~$]/.test(text)) return null;
	if (fence && fence.closer !== null && offset >= fence.closer) return null;
	// A one-line fence given a line break takes fence lines of its own, as a typed break does.
	if (fence?.oneLine && text.includes('\n')) return null;
	const lines = (raw.slice(0, offset) + text + raw.slice(offset)).slice(fence?.body).split('\n');
	const body = fence?.closer === null ? lines : lines.slice(0, -2);
	if (fence && body.some((line) => fence.mayClose(line.replace(/\r$/, '')))) return null;
	const line = raw.slice(raw.lastIndexOf('\n', offset - 1) + 1, offset);
	return continuationAt(read, at, host) + (fence ? '' : /^[ \t]*/.exec(line)![0]);
}

const oneLine = (text: string) => text.replace(/\n+$/, '').replace(/\n+/g, ' ');

/** A paste of `text` into title row `row` at `at`, as the one line it holds: a run of line breaks
 *  is one space, and at the end of the row's name a space sets the title off. Null off a title row. */
function titleLine(
	read: Read,
	at: number,
	row: LaidBlock,
	text: string,
	host: CheckHost
): string | null {
	const owner = read.blocks.findLast(
		(b) =>
			linesOf(b) &&
			host.facts(b.type).titleRow?.type === row.type &&
			b.from <= row.from &&
			row.to <= b.to
	);
	if (!owner) return null;
	const flat = oneLine(text);
	const atName =
		host.facts(owner.type).titleRow!.nameNeverEntered &&
		at === row.text!.from &&
		/\S/.test(read.source[at - 1] ?? ' ');
	// A section with no summary holds its empty title at its tag line's end, and takes the line.
	const tag = /<details(?: open)?>$/.exec(read.source.slice(owner.from, at));
	if (tag?.index === 0 && flat !== '' && row.text!.from === row.text!.to)
		return `${endingOf(read.source)}${continuationAt(read, at, host)}<summary>${flat}</summary>`;
	return atName && flat !== '' ? ' ' + flat : flat;
}

/** The outermost container at `at` a pasted leading block of its type merges into, where the clipboard
 *  opens with the containers from there down to the place's own: none of another type between. */
function takerOf(
	read: Read,
	at: number,
	pasted: Read,
	first: LaidBlock,
	host: CheckHost
): LaidBlock | null {
	const opening = [first];
	for (let b = first; ;) {
		const child = pasted.blocks.find((c) => c.path.join() === [...b.path, 0].join());
		if (!child || linesOf(child) === undefined) break;
		opening.push((b = child));
	}
	// An item has no marker on a blank line of its own under its first to stand for a pasted one's.
	const inner = containersHolding(read, at).at(-1);
	const start = read.source.lastIndexOf('\n', at - 1) + 1;
	const end = read.source.indexOf('\n', at);
	const blank = /^[ \t>]*\r?$/.test(read.source.slice(start, end < 0 ? undefined : end));
	const marked = (c: LaidBlock) =>
		host.facts(c.type).lines !== 'first-line' ||
		c.path.join() !== inner?.path.join() ||
		!blank ||
		c.from >= start;
	const takes = (c: LaidBlock, i: number) => {
		const { into, key } = host.facts(opening[i].type).merges;
		// Each level merges by its own type's rule; an item goes where its list went.
		const item = i > 0 && host.facts(opening[i - 1].type).lines === 'items';
		const kind = item ? c.type === opening[i].type : into.includes(c.type);
		return kind && sharedBy(read, c, key) === sharedBy(pasted, opening[i], key) && marked(c);
	};
	const around = containersHolding(read, at);
	for (let k = 0; k < around.length; k++) {
		const down = around.slice(k);
		if (down.length <= opening.length && down.every(takes)) return around[k];
	}
	return null;
}

/** The first block under `levels` of `first` and its first containers, a title row aside. */
function openingUnder(pasted: Read, first: LaidBlock, levels: number, host: CheckHost) {
	const child = (b: LaidBlock, i: number) =>
		pasted.blocks.find((c) => c.path.join() === [...b.path, i].join());
	let inner: LaidBlock | undefined = first;
	for (let i = 1; i < levels && inner; i++) inner = child(inner, 0);
	const title = inner && host.facts(inner.type).titleRow?.type;
	for (let i = 0; inner; i++) {
		const b = child(inner, i);
		if (!b || (b.type !== title && /\S/.test(pasted.source.slice(b.from, b.to)))) return b;
	}
	return undefined;
}

/** What two containers of a type must share to merge, as `block` holds it. */
const sharedBy = (read: Read, block: LaidBlock, key: string | undefined) =>
	key
		? (treeNodeAt(read.tree, block.path)?.metadata as Record<string, unknown> | undefined)?.[key]
		: undefined;

/** The list a pasted leading list of the other kind breaks out of (C8): the nearest of its type at
 *  `at`, with the caret's block `target` an item's own and not nested deeper. */
function listLeft(
	read: Read,
	at: number,
	pasted: Read,
	first: LaidBlock,
	target: LaidBlock,
	host: CheckHost
): LaidBlock | null {
	const { into, key, onMismatch } = host.facts(first.type).merges;
	const nearest = containersHolding(read, at)
		.filter((c) => into.includes(c.type))
		.at(-1);
	if (!nearest || onMismatch !== 'break-out' || target.path.length !== nearest.path.length + 2)
		return null;
	return sharedBy(read, nearest, key) === sharedBy(pasted, first, key) ? null : nearest;
}

/** The bytes `clip` lands as in the column of `list`, between its halves split at `at`, the second
 *  from `to` on and numbered on; null where a number would change width, which the rows hold. */
function brokenOut(
	read: Read,
	at: number,
	to: number,
	list: LaidBlock,
	target: LaidBlock,
	clip: string,
	eol: string,
	outside: string,
	host: CheckHost
): string | null {
	const { source } = read;
	const itemOf = (path: readonly number[]) =>
		read.blocks.find((b) => b.path.join() === path.join());
	const item = itemOf(target.path.slice(0, -1))!;
	const first = linesOf(item)![0];
	const whole = at === target.text!.from && target.path.at(-1) === 0;
	const spaces = (line: string) => line.search(/[^ ]|$/);
	const written = clip.replace(/\n$/, '').split('\n');
	const brought = spaces(written.find((line) => line !== '')!);
	const lines = written.map((line) => line.slice(Math.min(brought, spaces(line))));
	const indent = /^[ \t]*/.exec(source.slice(first.from, at))![0];
	const pasted =
		(lines[0] === '' ? '' : indent) +
		join(lines, outside + indent, eol, !nothingVisibleAfter(source, to));
	// At a later line's start the first half ends before the line break above, as a split's does.
	const upTo = startsLaterLine(read, target, at) ? aboveLine(source, at) : source.slice(0, at);
	const head = whole ? source.slice(0, first.from) + pasted : upTo + eol + outside + pasted;
	// A side with no text makes no item: an item emptied both sides gives way, the rest numbered on.
	const held = source.slice(to, item.to).trim() !== '';
	const tail = !whole && held;
	const gone = whole && !held;
	const digits = /^([ \t]*)(\d+)/.exec(source.slice(first.from, first.markerTo));
	let rest = source.slice(to);
	const index = item.path.at(-1)!;
	const count = treeNodeAt(read.tree, list.path)!.children!.length;
	for (let i = count - 1; digits && (!whole || gone) && i > index; i--) {
		const line = linesOf(itemOf([...list.path, i])!)![0];
		const own = /^([ \t]*)(\d+)/.exec(source.slice(line.from, line.markerTo));
		const want = String(Number(digits[2]) + i - index + (tail ? 1 : 0) - (gone ? 1 : 0));
		if (!own) continue;
		if (own[2].length !== want.length) return null;
		const from = line.from + own[1].length - to;
		rest = rest.slice(0, from) + want + rest.slice(from + own[2].length);
	}
	let marker = whole ? source.slice(first.from, at) : source.slice(first.from, first.markerTo);
	if (digits && tail) {
		const want = String(Number(digits[2]) + 1);
		if (want.length !== digits[2].length) return null;
		marker = digits[1] + want + marker.slice(digits[0].length);
	}
	const second = held ? eol + outside + marker : '';
	const flush = head + second + rest;
	const under = flush.indexOf('\n', head.length) + 1;
	if (under === 0 || (source.slice(to).trim() === '' && !whole)) return flush;
	// A blank line under the pasted blocks, or one they end on, parts them already.
	const lineEnd = flush.indexOf('\n', under);
	const stop = lineEnd < 0 ? flush.length : lineEnd;
	const above = flush.slice(flush.lastIndexOf('\n', under - 2) + 1, under);
	if (/^[ \t>]*\r?$/.test(flush.slice(under, stop)) || /^[ \t>]*\r?\n$/.test(above)) return flush;
	// Under them stands the list's second half, a list of its own; or, where no item is left to be
	// one, the block that stood under the list, which still starts its line outside the pasted ones.
	const last = !held && index === count - 1;
	const starts = readOf(host, flush).blocks.some((b) =>
		last
			? b.path.length <= list.path.length && b.from >= under && b.from < stop
			: b.type === list.type &&
				b.path.length === list.path.length &&
				b.from === under + outside.length
	);
	return starts ? flush : flush.slice(0, under) + outside.trimEnd() + eol + flush.slice(under);
}

/** `bytes`, where an ordered `list` took pasted items in after the item holding `leaf`, with every
 *  item after that one numbered on from its number. */
function numberedOn(host: CheckHost, bytes: string, list: LaidBlock, leaf: LaidBlock): string {
	const read = readOf(host, bytes);
	const ordered = treeNodeAt(read.tree, list.path)?.metadata as { ordered?: boolean } | undefined;
	if (!ordered?.ordered) return bytes;
	const depth = list.path.length;
	const items = read.blocks.filter(
		(b) => b.path.length === depth + 1 && b.path.slice(0, depth).join() === list.path.join()
	);
	const own = leaf.path[depth];
	let out = bytes;
	let next = Number(/\d+/.exec(bytes.slice(items[own].lineAt!(items[own].from).from))![0]) + 1;
	// Last first, so each rewrite leaves the bytes of the items before it where they were.
	const later = items.slice(own + 1).map((item) => ({ item, number: next++ }));
	for (const { item, number } of later.reverse()) {
		const line = item.lineAt!(item.from);
		const digits = /^([ \t]*)(\d+)/.exec(out.slice(line.from, line.markerTo));
		if (!digits) continue;
		const from = line.from + digits[1].length;
		out = out.slice(0, from) + number + out.slice(from + digits[2].length);
	}
	return out;
}

function treeNodeAt(tree: DocumentView, path: readonly number[]) {
	let nodes = tree.children;
	let node: NodeView | undefined;
	for (const i of path) {
		node = nodes[i];
		if (!node) return undefined;
		nodes = node.children ?? [];
	}
	return node;
}

/** The lines joined, each after the first behind `prefix`; a blank one takes the prefix without its
 *  trailing spaces unless the caret's own text follows it. */
function join(lines: string[], prefix: string, eol: string, after: boolean): string {
	return lines
		.map((line, i) => {
			if (i === 0) return line;
			const blank = line === '' && !(i === lines.length - 1 && after);
			return (blank ? prefix.trimEnd() : prefix) + line;
		})
		.join(eol);
}

function nothingVisibleAfter(source: string, byte: number): boolean {
	const end = source.indexOf('\n', byte);
	return source.slice(byte, end < 0 ? undefined : end).trim() === '';
}

// ── Paste as plain text at a caret ───────────────────────────────────────────

/** Whether a plain paste at `at` changed bytes only there and put `text` in as the block shows it
 *  (as written, where the block's text is literal), a blank line over the block below aside. */
export function plainPasteHolds(
	read: Read,
	at: number,
	text: string,
	got: string,
	host: CheckHost,
	mode: Mode
): boolean {
	// A line that could close the fence around literal text grows the fence, which the rows hold.
	const target = leafAt(read, at);
	if (target && host.facts(target.type).body === 'literal') {
		if (literalPrefix(read, at, target, lf(text), host) === null) return true;
	}
	if (insertedOnly(read, at, text, got, host, mode)) return true;
	const below = got.length - (read.source.length - (leafAt(read, at)?.to ?? at));
	const blank = /(?:^|\n)([ \t>]*\r?\n)$/.exec(got.slice(0, below))?.[1];
	const bare = blank ? got.slice(0, below - blank.length) + got.slice(below) : got;
	const apart = [
		...apartBelow(read, at, bare, host),
		separatorBack(read, at, bare, lf(text), host)
	];
	return bare !== got && insertedOnly(read, at, text, bare, host, mode) && apart.includes(got);
}

function insertedOnly(
	read: Read,
	at: number,
	text: string,
	got: string,
	host: CheckHost,
	mode: Mode
): boolean {
	const grown = got.length - read.source.length;
	if (
		grown < 0 ||
		!got.startsWith(read.source.slice(0, at)) ||
		!got.endsWith(read.source.slice(at))
	)
		return false;
	const inserted = got.slice(at, at + grown);
	const point = read.layout.pointAt(at);
	const leaf = point && read.blocks.find((b) => b.path.join() === point.path.join());
	const literal = leaf ? host.facts(leaf.type).body === 'literal' : false;
	const title = leaf?.text ? titleLine(read, at, leaf, lf(text), host) : null;
	if (title !== null) {
		if (literal) return inserted === title;
		const lead = title.length - oneLine(lf(text)).length;
		return (
			inserted.startsWith(' '.repeat(lead)) &&
			host.shows(inserted.slice(lead), mode) === title.slice(lead)
		);
	}
	const bare = (t: string) => t.replace(/\n$/, '');
	if (literal && leaf) {
		const prefix = literalPrefix(read, at, leaf, lf(text), host);
		const after = !nothingVisibleAfter(read.source, at);
		const lines = (t: string) => join(t.split('\n'), prefix ?? '', '\n', after);
		return [lf(text), bare(lf(text))].some((t) => lines(t) === lf(inserted));
	}
	const unprefixed = lf(inserted).replace(/\n[ \t>]*/g, '\n');
	return bare(host.shows(unprefixed, mode)) === bare(lf(text));
}
