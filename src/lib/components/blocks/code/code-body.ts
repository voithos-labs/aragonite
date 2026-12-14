/**
 * A code block's element drawn in place: the body as runs of lines, each an inline span holding its
 * slice as plain text or colour spans, and the fence lines around it. A repaint rebuilds only the
 * runs whose text, colours or nodes changed and redraws the small nodes around the body, so an edit
 * costs the runs near it, not the whole body. What the browser changed itself is read off mutation
 * records, never off the runs' text, so a run it restyled without changing its text is rebuilt too.
 * Colour spans are drawn only on runs near what the editor shows, and follow it as it scrolls.
 * A body of one run is drawn whole, its text straight in the element as every reader knows it.
 * The element's text is exactly the block's (G1.28).
 */

import { assertInvariant, devChecksOn, devWarn } from '@voithos-labs/aragonite/dev-checks';
import { checkRenderedTextFidelity } from '../../../invariants/render-fidelity';
import type { CodeToken } from '../../../schema/code-highlighter';
import { anchorTrailingNewline } from '../editable/plain-text-backend';
import { drawTokens } from './code-painter';
import { renderFencedSource, type CodeBlockParts } from './code-renderer';

/** The lines one run holds when the body is cut; edits then grow or shrink runs in place. */
export const RUN_LINES = 64;

/** A band of viewport pixels, top above bottom. */
export interface Band {
	top: number;
	bottom: number;
}

export interface CodeViewDeps {
	/** What the editor shows, or null before it lays out; colours are drawn near it. */
	visibleBand(): Band | null;
	/** The selection's ends as offsets into the block's text, read only when a run holding one
	 *  would be redrawn as the view follows a scroll. */
	selectionEnds(): readonly number[];
}

export interface CodeView {
	/** Draws `parts` into `host`, coloured by `tokens` (in drawing order, plain where null) near
	 *  what the editor shows. `edited` says the bytes changed since the last paint, for a dev check. */
	drawCodeBlock(
		host: HTMLElement,
		parts: CodeBlockParts,
		tokens: readonly CodeToken[] | null,
		edited: boolean
	): void;
	/** Colours the runs near what the editor shows, drops colours far from it, and colours a run
	 *  holding a selection end only inside `keep`, which puts the selection back. */
	followViewport(keep: (write: () => void) => void): void;
}

// How far past what the editor shows, in viewport heights, runs are coloured, and kept coloured.
const NEAR = 1;
const KEPT = 3;

interface Run {
	el: HTMLSpanElement;
	text: string;
	/** The colours the run was drawn with, offsets into the run; null when drawn plain. */
	drawn: readonly CodeToken[] | null;
}

export function createCodeView(deps: CodeViewDeps): CodeView {
	// Made on the first paint, so the module loads without a DOM.
	let body: HTMLSpanElement | null = null;
	let runs: Run[] = [];
	// Each run's share of the tokens, for the runs as they stand; null draws the body plain.
	let shares: CodeToken[][] | null = null;
	let bodyStart = 0;
	let frame: string | null = null;
	// The nodes the last paint drew beside the body, for the dev warning.
	let around: Node[] = [];
	let observer: MutationObserver | null = null;
	// What the browser changed since the last paint, delivered or still queued.
	let unread: MutationRecord[] = [];

	function drawCodeBlock(
		host: HTMLElement,
		parts: CodeBlockParts,
		tokens: readonly CodeToken[] | null,
		edited: boolean
	): void {
		if (!observer) {
			observer = new MutationObserver((records) => (unread = unread.concat(records)));
			observer.observe(host, { subtree: true, childList: true, characterData: true });
		}
		const records = unread.concat(observer.takeRecords());
		unread = [];
		if (pastOneRun(parts.body)) drawRuns(host, parts, tokens, edited, records);
		else {
			host.replaceChildren(renderFencedSource(parts.source, (text) => drawn(text, tokens)));
			anchorTrailingNewline(host);
			runs = [];
			shares = null;
			frame = null;
			around = [];
		}
		assertInvariant('rendered-text-fidelity', () =>
			checkRenderedTextFidelity(
				host.textContent ?? '',
				parts.source.opener + parts.source.body + parts.source.closer
			)
		);
		// The paint's own writes are not the browser's.
		observer.takeRecords();
	}

	function drawRuns(
		host: HTMLElement,
		parts: CodeBlockParts,
		tokens: readonly CodeToken[] | null,
		edited: boolean,
		records: MutationRecord[]
	): void {
		body ??= document.createElement('span');
		const outside = records.some((r) => r.target !== body && !body!.contains(r.target));
		const mounted = body.parentNode === host;
		// A rewrite of the whole element (a script, a select-all) draws whole as it must; a body lost
		// beside fence lines that survived is a browser's edit escaping the body.
		if (devChecksOn && !mounted && edited && frame !== null && parts.frame === frame) {
			if (around.some((node) => node.parentNode === host)) {
				devWarn('code-body-dropped', 'the browser took the code body out; the block drew whole');
			}
		}
		bodyStart = parts.source.opener.length;
		showBody(body, parts.body, tokens, touchedRuns(body, records));
		if (!mounted) {
			host.replaceChildren(renderFencedSource(parts.source, () => body!));
			anchorTrailingNewline(host);
		} else if (outside || parts.frame !== frame) {
			drawAround(host, body, parts);
		}
		colourRuns(null);
		frame = parts.frame;
		if (devChecksOn) around = [...host.childNodes].filter((node) => node !== body);
	}

	/** The runs a record touched, by index; a run out of the body counts too. Strays go. */
	function touchedRuns(el: HTMLSpanElement, records: MutationRecord[]): Set<number> {
		const touched = new Set<number>();
		for (const record of records) {
			let node: Node | null = record.target;
			while (node && node.parentNode !== el) node = node.parentNode;
			const at = node ? runs.findIndex((run) => run.el === node) : -1;
			if (at >= 0) touched.add(at);
		}
		runs.forEach((run, i) => {
			if (run.el.parentNode !== el) touched.add(i);
		});
		for (const child of [...el.childNodes]) {
			if (!runs.some((run) => run.el === child)) child.remove();
		}
		return touched;
	}

	function showBody(
		el: HTMLSpanElement,
		text: string,
		tokens: readonly CodeToken[] | null,
		touched: Set<number>
	): void {
		const fits = (i: number, at: number, fromEnd: boolean) =>
			!touched.has(i) &&
			(fromEnd ? text.endsWith(runs[i].text, at) : text.startsWith(runs[i].text, at));
		let lo = 0;
		let at = 0;
		while (lo < runs.length && fits(lo, at, false)) at += runs[lo++].text.length;
		let hi = runs.length;
		let end = text.length;
		while (hi > lo && end - runs[hi - 1].text.length >= at && fits(hi - 1, end, true)) {
			end -= runs[--hi].text.length;
		}
		// Text landing between two kept runs joins a neighbour, so typing there grows no run of its own.
		if (lo === hi && at < end) {
			if (hi < runs.length) end += runs[hi++].text.length;
			else if (lo > 0) at -= runs[--lo].text.length;
		}
		const fresh = cutRuns(text.slice(at, end)).map((slice): Run => {
			const el = document.createElement('span');
			el.append(slice);
			return { el, text: slice, drawn: null };
		});
		for (const run of runs.slice(lo, hi)) run.el.remove();
		const before = runs[hi]?.el ?? null;
		for (const run of fresh) el.insertBefore(run.el, before);
		runs = [...runs.slice(0, lo), ...fresh, ...runs.slice(hi)];

		shares = tokens ? tokensByRun(tokens, runs) : null;
	}

	/** Each run drawn with its share where it is near what the editor shows, plain where it is far.
	 *  A body of one run is coloured whole. Every rect is read before any run is written. */
	function colourRuns(keep: ((write: () => void) => void) | null): void {
		const band = runs.length > 1 ? deps.visibleBand() : null;
		const near = band && indexRange(runs, widen(band, NEAR));
		const kept = band && indexRange(runs, widen(band, KEPT));
		const holdsEnd = keep ? endsIn() : () => false;
		const free: (() => void)[] = [];
		const held: (() => void)[] = [];
		runs.forEach((run, i) => {
			const share = shares ? shares[i] : null;
			const isNear = !near || (i >= near.lo && i < near.hi);
			const isKept = !kept || (i >= kept.lo && i < kept.hi);
			const want = isNear || (isKept && sameTokens(run.drawn, share)) ? share : null;
			if (sameTokens(run.drawn, want)) return;
			const write = () => draw(run, want);
			if (!holdsEnd(i)) free.push(write);
			else if (want !== null) held.push(write);
		});
		for (const write of free) write();
		if (held.length > 0) keep!(() => held.forEach((write) => write()));
	}

	/** Whether run `i` holds an end of the selection; a caret on a boundary is in both runs. */
	function endsIn(): (i: number) => boolean {
		let starts: number[] | null = null;
		let ends: number[] | null = null;
		return (i) => {
			starts ??= startsOf(runs);
			ends ??= deps.selectionEnds().map((end) => end - bodyStart);
			const from = starts[i];
			const to = from + runs[i].text.length;
			return ends.some((end) => end >= from && end <= to);
		};
	}

	function followViewport(keep: (write: () => void) => void): void {
		if (!shares || runs.length < 2) return;
		colourRuns(keep);
	}

	return { drawCodeBlock, followViewport };
}

function draw(run: Run, colour: readonly CodeToken[] | null): void {
	run.drawn = colour;
	run.el.replaceChildren(drawn(run.text, colour));
}

const drawn = (text: string, colour: readonly CodeToken[] | null): Node =>
	colour && colour.length > 0 ? drawTokens(text, colour) : document.createTextNode(text);

/** Whether `text` is cut into more than one run. */
export function pastOneRun(text: string): boolean {
	let at = 0;
	for (let n = 0; n < RUN_LINES; n++) {
		at = text.indexOf('\n', at) + 1;
		if (at === 0) return false;
	}
	return text.includes('\n', at);
}

const widen = (band: Band, by: number): Band => {
	const height = band.bottom - band.top;
	return { top: band.top - by * height, bottom: band.bottom + by * height };
};

/** The runs whose boxes meet `band`, found by halving over their rects; every run when they have
 *  no layout. */
function indexRange(runs: readonly Run[], band: Band): { lo: number; hi: number } {
	const first = runs[0].el.getBoundingClientRect();
	if (first.width === 0 && first.height === 0) return { lo: 0, hi: runs.length };
	const firstPast = (past: (rect: DOMRect) => boolean) => {
		let lo = 0;
		let hi = runs.length;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (past(runs[mid].el.getBoundingClientRect())) hi = mid;
			else lo = mid + 1;
		}
		return lo;
	};
	return {
		lo: firstPast((rect) => rect.bottom > band.top),
		hi: firstPast((rect) => rect.top >= band.bottom)
	};
}

function startsOf(runs: readonly { text: string }[]): number[] {
	const starts: number[] = [];
	let at = 0;
	for (const run of runs) {
		starts.push(at);
		at += run.text.length;
	}
	return starts;
}

/** The fence lines and caret anchors drawn again around `body`, which stays where it is: moving it
 *  would lay the whole body out again. */
function drawAround(host: HTMLElement, body: HTMLSpanElement, parts: CodeBlockParts): void {
	const marker = document.createComment('');
	const frag = renderFencedSource(parts.source, () => marker);
	for (const child of [...host.childNodes]) if (child !== body) child.remove();
	while (frag.firstChild && frag.firstChild !== marker) host.insertBefore(frag.firstChild, body);
	marker.remove();
	host.append(frag);
	anchorTrailingNewline(host);
}

/** `text` cut into runs of whole lines; a last line with no break stays on the run before it. */
function cutRuns(text: string): string[] {
	const out: string[] = [];
	let from = 0;
	while (from < text.length) {
		let to = from;
		for (let n = 0; n < RUN_LINES && to < text.length; n++) {
			const nl = text.indexOf('\n', to);
			to = nl === -1 ? text.length : nl + 1;
		}
		if (text.indexOf('\n', to) === -1) to = text.length;
		out.push(text.slice(from, to));
		from = to;
	}
	return out;
}

/** Each run's share of `tokens` (in drawing order), cut at the run's ends, in offsets into the run. */
export function tokensByRun(
	tokens: readonly CodeToken[],
	runs: readonly { text: string }[]
): CodeToken[][] {
	const starts = startsOf(runs);
	const out: CodeToken[][] = runs.map(() => []);
	for (const token of tokens) {
		for (let i = runAt(starts, token.from); i < runs.length && starts[i] < token.to; i++) {
			const from = Math.max(token.from, starts[i]);
			const to = Math.min(token.to, starts[i] + runs[i].text.length);
			if (to > from)
				out[i].push({ from: from - starts[i], to: to - starts[i], class: token.class });
		}
	}
	return out;
}

/** The index of the last run starting at or before `offset`. */
function runAt(starts: readonly number[], offset: number): number {
	let lo = 0;
	let hi = starts.length - 1;
	while (lo < hi) {
		const mid = (lo + hi + 1) >> 1;
		if (starts[mid] <= offset) lo = mid;
		else hi = mid - 1;
	}
	return lo;
}

/** Whether two drawings match; no colours and no tokens both draw plain text. */
function sameTokens(a: readonly CodeToken[] | null, b: readonly CodeToken[] | null): boolean {
	if (!a?.length || !b?.length) return !a?.length && !b?.length;
	if (a.length !== b.length) return false;
	return a.every((t, i) => t.from === b[i].from && t.to === b[i].to && t.class === b[i].class);
}
