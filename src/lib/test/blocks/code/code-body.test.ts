// @vitest-environment jsdom
// A code block's body redrawn in place: an edit rebuilds the runs it reaches and keeps every other
// run's node, and whatever the browser changed itself is drawn back from the bytes.
import { describe, it, expect } from 'vitest';
import { createCodeView, RUN_LINES } from '#lib/components/blocks/code/code-body.js';
import { codeBlockParts } from '#lib/components/blocks/code/code-renderer.js';
import { trimTrailingLineEnding } from '#lib/core/lines.js';
import type { CodeToken } from '#lib/schema/code-highlighter.js';
import { takeDevWarnsOf } from '#lib/test/support/warn-gate.js';
import { fencedCode } from './fenced-code-fixture';

const LINES = RUN_LINES * 3 + 10;
const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}`);
const fence = (body: string[], info = 'js') =>
	fencedCode(`\`\`\`${info}\n${body.join('\n')}\n\`\`\`\n`, info);

/** A host painted with `body`, and a repaint to new body lines that returns the runs after it. */
function mounted(body: string[], tokens: (text: string) => CodeToken[] | null = () => null) {
	const host = document.createElement('div');
	// Without layout every run counts as shown, so every row here colours the whole body.
	const view = createCodeView({ visibleBand: () => null, selectionEnds: () => [] });
	const paint = (next: string[], info = 'js', edited = true) => {
		const node = fence(next, info);
		const parts = codeBlockParts(node);
		view.drawCodeBlock(host, parts, tokens(parts.body), edited);
		expect(host.textContent).toBe(trimTrailingLineEnding(node.raw));
		return runsOf(host);
	};
	return { host, runs: paint(body, 'js', false), paint };
}

/** The body's run spans: the host's one span that isn't a fence line. */
function bodyOf(host: HTMLElement): HTMLElement | undefined {
	return [...host.children].find((c) => c.tagName === 'SPAN' && c.className === '') as
		HTMLElement | undefined;
}
/** The run spans, none for a body drawn whole. */
const runsOf = (host: HTMLElement) => [...(bodyOf(host)?.children ?? [])] as HTMLElement[];

/** Which of `before`'s run nodes `after` still holds, by index into `before`. */
const kept = (before: HTMLElement[], after: HTMLElement[]) =>
	before.map((run) => after.includes(run));

describe('code body: a body of one run', () => {
	// Miss-analysis: no row pinned a small body's nodes, and the placeholder spec reading them as
	// the element's own text was outside the specs the lane ran.
	it('draws its text straight in the element, as a small block always drew it', () => {
		const { host } = mounted(['']);
		expect([...host.childNodes].map((n) => n.nodeType)).toEqual([
			Node.ELEMENT_NODE,
			Node.TEXT_NODE,
			Node.ELEMENT_NODE
		]);
	});

	it('is cut into runs once it grows past one, and drawn whole again once it shrinks back', () => {
		const { host, paint } = mounted(lines(3));
		expect(paint(lines(LINES))).toHaveLength(4);
		paint(lines(3));
		expect(host.querySelector(':scope > span:not([class])')).toBeNull();
		expect(paint(lines(LINES))).toHaveLength(4);
	});
});

describe('code body: an edit rebuilds the runs it reaches', () => {
	it('cuts the body into runs of whole lines', () => {
		const { runs } = mounted(lines(LINES));
		expect(runs).toHaveLength(4);
		expect(runs[0].textContent).toBe(lines(RUN_LINES).join('\n') + '\n');
	});

	it('a letter in one run rebuilds that run alone', () => {
		const body = lines(LINES);
		const { runs, paint } = mounted(body);
		body[RUN_LINES * 2 + 3] += 'x';
		expect(kept(runs, paint(body))).toEqual([true, true, false, true]);
	});

	it('a line added at the top rebuilds the first run alone, since runs match by their text', () => {
		const body = lines(LINES);
		const { runs, paint } = mounted(body);
		expect(kept(runs, paint(['new', ...body]))).toEqual([false, true, true, true]);
	});

	it('a line break taken out at a run boundary rebuilds the run before it', () => {
		const body = lines(LINES);
		const { runs, paint } = mounted(body);
		const joined = [
			...body.slice(0, RUN_LINES - 1),
			body[RUN_LINES - 1] + body[RUN_LINES],
			...body.slice(RUN_LINES + 1)
		];
		expect(kept(runs, paint(joined))).toEqual([false, true, true, true]);
	});

	it('a paste of many lines is cut into runs no longer than a run', () => {
		const body = lines(LINES);
		const { paint } = mounted(body);
		const after = paint([...body.slice(0, 5), ...lines(500), ...body.slice(5)]);
		for (const run of after) {
			expect(run.textContent!.split('\n').length - 1).toBeLessThanOrEqual(RUN_LINES);
		}
	});

	it('text landing between two runs joins a neighbour, so the run count holds', () => {
		const body = lines(LINES);
		const { host, runs, paint } = mounted(body);
		// The browser's own insertion, between the second and third run.
		runs[2].before(document.createTextNode('x'));
		body[RUN_LINES * 2] = 'x' + body[RUN_LINES * 2];
		const after = paint(body);
		expect(after).toHaveLength(runs.length);
		expect(bodyOf(host)!.childNodes).toHaveLength(runs.length);
	});
});

describe('code body: what the browser changed is drawn back from the bytes', () => {
	it('a run the browser restyled, its text unchanged, is rebuilt', () => {
		const body = lines(LINES);
		const { runs, paint } = mounted(body);
		const text = runs[1].firstChild as Text;
		const bold = document.createElement('b');
		text.replaceWith(bold);
		bold.append(text);
		const after = paint(body, 'js', false);
		expect(kept(runs, after)).toEqual([true, false, true, true]);
		expect(after[1].querySelector('b')).toBeNull();
	});

	it('a node the browser put beside the fence lines goes, and the body stays where it is', () => {
		const body = lines(LINES);
		const { host, paint } = mounted(body);
		const before = bodyOf(host);
		host.append(document.createTextNode('stray'));
		paint(body, 'js', false);
		expect(bodyOf(host)).toBe(before);
	});

	it('a body edit that took the body out beside the fence lines warns, since it drew whole', () => {
		const body = lines(LINES);
		const { host, paint } = mounted(body);
		bodyOf(host)!.replaceWith(document.createTextNode(body.join('\n') + 'x'));
		paint([...body.slice(0, -1), body[body.length - 1] + 'x']);
		expect(takeDevWarnsOf('code-body-dropped')).toHaveLength(1);
	});

	it('a rewrite of the whole element draws whole without a warning', () => {
		const body = lines(LINES);
		const { host, paint } = mounted(body);
		host.textContent = '```js\n' + body.join('\n') + 'x\n```';
		paint([...body.slice(0, -1), body[body.length - 1] + 'x']);
		expect(takeDevWarnsOf('code-body-dropped')).toHaveLength(0);
	});

	it('a new info string draws the fence lines again and keeps the body node', () => {
		const body = lines(LINES);
		const { host, runs, paint } = mounted(body);
		const before = bodyOf(host);
		const after = paint(body, 'ts');
		expect(bodyOf(host)).toBe(before);
		expect(kept(runs, after)).toEqual([true, true, true, true]);
	});
});

describe('code body: colours', () => {
	it('a token spanning a run boundary is drawn in both runs, cut at the boundary', () => {
		const body = lines(LINES);
		const boundary = body.slice(0, RUN_LINES).join('\n').length + 1;
		const comment: CodeToken = { from: boundary - 4, to: boundary + 3, class: 'code-tok-comment' };
		const { runs } = mounted(body, () => [comment]);
		const last = runs[0].querySelector('.code-tok-comment');
		const first = runs[1].querySelector('.code-tok-comment');
		expect(last?.textContent).toBe(body[RUN_LINES - 1].slice(-3) + '\n');
		expect(first?.textContent).toBe(body[RUN_LINES].slice(0, 3));
	});

	it('new colours redraw only the runs whose colours changed', () => {
		const body = lines(LINES);
		let tokens: CodeToken[] = [{ from: 0, to: 4, class: 'code-tok-keyword' }];
		const { runs, paint } = mounted(body, () => tokens);
		const drawn = runs.map((run) => run.firstChild);
		const start = body.slice(0, RUN_LINES * 3).join('\n').length + 1;
		tokens = [...tokens, { from: start, to: start + 4, class: 'code-tok-keyword' }];
		const after = paint(body, 'js', false);
		expect(after.map((run, i) => run.firstChild === drawn[i])).toEqual([true, true, true, false]);
	});
});
