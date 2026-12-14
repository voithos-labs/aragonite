/**
 * A code block's element drawn in place: the body as runs of lines, each an inline span holding its
 * slice as plain text or colour spans, and the fence lines around it. A repaint rebuilds only the
 * runs whose text, colours or nodes changed and redraws the small nodes around the body, so an edit
 * costs the runs near it, not the whole body. What the browser changed itself is read off mutation
 * records, never off the runs' text, so a run it restyled without changing its text is rebuilt too.
 * The element's text is exactly the block's (G1.28).
 */

import { assertInvariant, devWarn } from '@voithos-labs/aragonite/dev-checks';
import { checkRenderedTextFidelity } from '../../../invariants/render-fidelity';
import type { CodeToken } from '../../../schema/code-highlighter';
import { anchorTrailingNewline } from '../editable/plain-text-backend';
import { drawableTokens, drawTokens } from './code-painter';
import { renderFencedSource, type CodeBlockParts } from './code-renderer';

/** The lines one run holds when the body is cut; edits then grow or shrink runs in place. */
export const RUN_LINES = 64;

export interface CodeView {
	/** Draws `parts` into `host`, coloured by `tokens` (plain where null). `edited` says the block's
	 *  bytes changed since the last paint, which a dev check reads. */
	drawCodeBlock(
		host: HTMLElement,
		parts: CodeBlockParts,
		tokens: readonly CodeToken[] | null,
		edited: boolean
	): void;
}

interface Run {
	el: HTMLSpanElement;
	text: string;
	/** The colours the run was drawn with, offsets into the run; null when drawn plain. */
	drawn: readonly CodeToken[] | null;
}

export function createCodeView(): CodeView {
	// Made on the first paint, so the module loads without a DOM.
	let body: HTMLSpanElement | null = null;
	let runs: Run[] = [];
	let frame: string | null = null;
	// The nodes the last paint drew beside the body.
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
		body ??= document.createElement('span');
		if (!observer) {
			observer = new MutationObserver((records) => (unread = unread.concat(records)));
			observer.observe(host, { subtree: true, childList: true, characterData: true });
		}
		const records = unread.concat(observer.takeRecords());
		unread = [];
		const outside = records.some((r) => r.target !== body && !body!.contains(r.target));
		const mounted = body.parentNode === host;
		// A rewrite of the whole element (a script, a select-all) draws whole as it must; a body lost
		// beside fence lines that survived is a browser's edit escaping the body.
		const escaped = !mounted && around.some((node) => node.parentNode === host);
		if (escaped && edited && frame !== null && parts.frame === frame) {
			devWarn('code-body-dropped', 'the browser took the code body out; the block drew whole');
		}
		showBody(body, parts.body, tokens, touchedRuns(body, records));
		if (!mounted) {
			host.replaceChildren(renderFencedSource(parts.source, () => body!));
			anchorTrailingNewline(host);
		} else if (outside || parts.frame !== frame) {
			drawAround(host, body, parts);
		}
		frame = parts.frame;
		around = [...host.childNodes].filter((node) => node !== body);
		assertInvariant('rendered-text-fidelity', () =>
			checkRenderedTextFidelity(
				host.textContent ?? '',
				parts.source.opener + parts.source.body + parts.source.closer
			)
		);
		// The paint's own writes are not the browser's.
		observer.takeRecords();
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
		const fresh = cutRuns(text.slice(at, end)).map((slice): Run => ({
			el: document.createElement('span'),
			text: slice,
			drawn: null
		}));
		for (const run of runs.slice(lo, hi)) run.el.remove();
		const before = runs[hi]?.el ?? null;
		for (const run of fresh) el.insertBefore(run.el, before);
		runs = [...runs.slice(0, lo), ...fresh, ...runs.slice(hi)];

		const colours = tokens ? tokensByRun(drawableTokens(text.length, tokens), runs) : null;
		runs.forEach((run, i) => {
			const colour = colours ? colours[i] : null;
			// A fresh run holds no node yet, so it draws even when plain.
			if (run.el.firstChild && sameTokens(run.drawn, colour)) return;
			run.drawn = colour;
			run.el.replaceChildren(
				colour && colour.length > 0
					? drawTokens(run.text, colour)
					: document.createTextNode(run.text)
			);
		});
	}

	return { drawCodeBlock };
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
	const starts: number[] = [];
	let at = 0;
	for (const run of runs) {
		starts.push(at);
		at += run.text.length;
	}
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

function sameTokens(a: readonly CodeToken[] | null, b: readonly CodeToken[] | null): boolean {
	if (a === b) return true;
	if (!a || !b || a.length !== b.length) return false;
	return a.every((t, i) => t.from === b[i].from && t.to === b[i].to && t.class === b[i].class);
}
