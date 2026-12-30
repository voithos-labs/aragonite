// @vitest-environment jsdom
// A plain arrow at a code chip's hidden edge moves the typing offset across the chip's border, not
// the caret; a mark's edge has no stop. The key wiring is `presentation-live-edge-step.spec.ts`.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hiddenEdges } from '#lib/components/blocks/text/edge-seat.js';
import { createEdgeStep, type EdgeStepDeps } from '#lib/components/blocks/text/edge-step.js';
import { parseInline, readInline } from '#lib/core/inline/index.js';
import { testCaretWriter } from '#lib/test/harness/caret-writer.js';
import { screenVisibility } from '#lib/core/inline/visibility.js';
import type { EdgeAffinity } from '#lib/caret/edge-affinity.js';
import { makeBlockNode } from '#lib/core/nodes.js';
import {
	fixtureReading,
	topLevelStore,
	useFixturePlugins
} from '#lib/test/harness/fixture-grammar.js';
import { versionsPlugin } from '../../../../routes/test/plugins/versions/versions-plugin';
import {
	disablePerfInstruments,
	enablePerfInstruments,
	perfSnapshot,
	resetPerfInstruments
} from '#lib/perf/instruments.js';

const LIVE = screenVisibility('live', { chromePaints: false });

const tree = (source: string) => parseInline(source, 0, source.length);
const edgesOf = (source: string) => hiddenEdges(tree(source), source, LIVE, fixtureReading());

function step(
	source: string,
	caret: number,
	record: EdgeAffinity | null,
	direction: 'backward' | 'forward'
) {
	return edgesOf(source).edgeStep(caret, record, direction);
}

// `via `code` end`: the chip [4,10), `code` [5,9); its closer is [9,10), its opener [4,5).
const CHIP = 'via `code` end';

// A click or an arrival names a side, not an offset; the opener's inside is its far end.
describe('a code chip’s stops, by side', () => {
	it.each([
		['the closer', 9, [9, 10], 9],
		['the closer, from past it', 10, [9, 10], 9],
		['the opener', 4, [4, 5], 5],
		['the opener, from inside it', 5, [4, 5], 5]
	])('at %s', (_name, caret, stops, inside) => {
		expect(edgesOf(CHIP).stopsAt(caret)).toEqual(stops);
		expect(edgesOf(CHIP).clickStop(caret, 'inside')).toBe(inside);
	});

	it('a mark has none', () => {
		const BOLD = 'Some **bold** text';
		expect(edgesOf(BOLD).stopsAt(11)).toBeNull();
		expect(edgesOf(BOLD).clickStop(11, 'inside')).toBeNull();
	});
});

describe('a code chip’s closer', () => {
	it('steps out past the border from inside, then lets the caret move', () => {
		expect(step(CHIP, 9, null, 'forward')).toBe(10);
		expect(step(CHIP, 9, { offset: 10 }, 'forward')).toBeNull();
	});

	it('steps back in from outside, then lets the caret move', () => {
		expect(step(CHIP, 9, { offset: 10 }, 'backward')).toBe(9);
		expect(step(CHIP, 9, null, 'backward')).toBeNull();
	});

	it('writes the next byte where the step put it', () => {
		expect(edgesOf(CHIP).typingOffset(9, { offset: 10 }, ')')).toBe(10);
	});
});

describe('a code chip’s opener', () => {
	// The character before the opener is a space, so with no record the caret means outside.
	it('steps in past the opener, and out again', () => {
		expect(step(CHIP, 4, null, 'forward')).toBe(5);
		expect(step(CHIP, 4, { offset: 5 }, 'backward')).toBe(4);
		expect(step(CHIP, 4, { offset: 5 }, 'forward')).toBeNull();
	});
});

describe('a chip ending its line', () => {
	const END = 'via `scheduled`';

	it('offers the offset past the closing backtick', () => {
		expect(edgesOf(END).stopsAt(14)).toEqual([14, 15]);
		expect(step(END, 14, null, 'forward')).toBe(15);
	});
});

describe('where there is no stop', () => {
	it.each([
		['bold', 'Some **bold** text', 11],
		['a bold opener', 'Some **bold** text', 5],
		['abutting closers', 'a ***both***', 9],
		['a link', 'see [here](https://x.example)', 9],
		['plain text', 'Some **bold** text', 2]
	])('%s: the arrow moves the caret', (_name, source, caret) => {
		expect(edgesOf(source).stopsAt(caret)).toBeNull();
		expect(step(source, caret, null, 'forward')).toBeNull();
		expect(step(source, caret, null, 'backward')).toBeNull();
	});

	// A bold abutting the chip adds no stop of its own: only the border's two sides are stops.
	it('a bold beside a chip adds none', () => {
		const MIXED = 'a `c`**b** d';
		expect(edgesOf(MIXED).stopsAt(5)).toEqual([4, 5]);
	});
});

describe('a stop the caret’s position no longer holds', () => {
	it('reads as no record', () => {
		expect(edgesOf(CHIP).typingOffset(4, { offset: 10 })).toBe(4);
	});
});

// Every typed byte asks for its edge, so the block is rendered only where a hidden run is touched.
// Miss-analysis: only the ship-time perf gate bounded what the typing path renders.
describe('what the edge reads off the render', () => {
	beforeEach(() => {
		resetPerfInstruments();
		enablePerfInstruments();
	});
	afterEach(() => disablePerfInstruments());

	it('reads nothing for a caret away from every construct edge', () => {
		const edges = edgesOf(CHIP);
		expect(edges.typingOffset(2, null, 'x')).toBe(2);
		expect(edges.stopsAt(2)).toBeNull();
		expect(perfSnapshot().screenReads).toBe(0);
	});

	it('reads the render at a hidden edge', () => {
		expect(edgesOf(CHIP).stopsAt(9)).toEqual([9, 10]);
		expect(perfSnapshot().screenReads).toBeGreaterThan(0);
	});
});

/** `⟨⟩` as an empty wrap's bytes, and a lone `⟨` as its opening side. */
const bytes = (text: string) =>
	text.replace('⟨⟩', '<alt></alt><!--1 / two -->').replace('⟨', '<alt>');

// Miss-analysis: click rows ran on words, whose two sides are two places in the text.
describe('a click round an empty wrap', () => {
	it.each([
		['after it, mid line', 'An ⟨⟩ end', 'after', 'An ⟨⟩'],
		['before it, mid line', 'An ⟨⟩ end', 'before', 'An '],
		['past the end of a line that ends with it', 'An ⟨⟩', 'fresh', 'An ⟨⟩'],
		['far past one alone in its block', '⟨⟩', 'fresh', '⟨'],
		['after one alone in its block', '⟨⟩', 'after', '⟨'],
		['far past one alone on a middle line', 'a\n⟨⟩\nb', 'fresh', 'a\n⟨'],
		['far past one alone in a bold', '**⟨⟩**', 'fresh', '**⟨']
	] as const)('%s', (_name, line, side, before) => {
		useFixturePlugins([versionsPlugin]);
		const reading = fixtureReading();
		const raw = bytes(line);
		const inlines = readInline(raw, 0, raw.length, undefined, reading.grammar);
		const caret = raw.indexOf('<alt>');
		expect(hiddenEdges(inlines, raw, LIVE, reading).clickStop(caret, side)).toBe(
			bytes(before).length
		);
	});
});

/** The edge step of a live block holding `source`, its caret at `caret`, or nowhere in it. */
function stepOver(
	source: string,
	caret: number | null,
	memory: Partial<EdgeStepDeps['caretMemory']>
) {
	const host = document.createElement('div');
	host.setAttribute('data-presentation', 'live');
	const el = document.createElement('div');
	host.append(el);
	const node = makeBlockNode({ kind: 'paragraph', leadingTrivia: '', raw: source });
	const { grammar } = fixtureReading();
	const inlines = readInline(source, 0, source.length, undefined, grammar);
	return createEdgeStep({
		getEl: () => el,
		getNode: () => node,
		storedAs: () => topLevelStore(node, fixtureReading()),
		writeText: () => {},
		getInlines: () => inlines,
		getCaret: () => caret,
		isReading: () => false,
		reading: fixtureReading(),
		caretMemory: {
			side: () => null,
			sideAtKey: () => null,
			arrivedByKey: () => false,
			pin: () => {},
			pinOnArrival: () => {},
			noteOutside: () => {},
			...memory
		},
		caretWriter: testCaretWriter
	});
}

// Miss-analysis: every arrival row came from inside the block, where the press itself is read.
describe('the caret brought in from another block', () => {
	const pinned = (source: string, offset: number, byKey: boolean) => {
		const pins: number[] = [];
		const memory = { arrivedByKey: () => byKey, pin: (at: number) => void pins.push(at) };
		stepOver(source, source.length, memory).cameIn(offset);
		return pins;
	};

	it.each([
		['a key, to the end of a text ending in a chip', 'It `ends`', Infinity, true, [9]],
		['a join there, which follows the character before it', 'It `ends`', 9, false, []],
		['a key, short of the end', 'It `ends`', 2, true, []],
		['a key, where a mark ends the text', 'It **ends**', Infinity, true, []]
	])('%s', (_name, source, offset, byKey, pins) => {
		expect(pinned(source, offset, byKey)).toEqual(pins);
	});

	// Miss-analysis: every row above ends in a construct with text, so nothing held either answer.
	it.each([
		['a key, to a line ending in it', 'An ⟨⟩', Infinity, true, 'An ⟨⟩'],
		['a join behind it', 'An ⟨⟩Next', 'An ⟨⟩', false, 'An ⟨⟩'],
		['a key, to a line showing it alone', '⟨⟩', Infinity, true, '⟨'],
		['a key, to a last line showing it alone', 'a\n⟨⟩', Infinity, true, 'a\n⟨']
	] as const)('an empty wrap: %s', (_name, line, at, byKey, before) => {
		useFixturePlugins([versionsPlugin]);
		const offset = typeof at === 'string' ? bytes(at).length : at;
		expect(pinned(bytes(line), offset, byKey)).toEqual([bytes(before).length]);
	});
});

// An arrow press asks the edge several questions; the hidden runs behind them are read once.
// Miss-analysis: only the ship-time perf gate saw a press reading them four to seven times.
describe('what an arrow press reads of the hidden runs', () => {
	beforeEach(() => {
		resetPerfInstruments();
		enablePerfInstruments();
	});
	afterEach(() => disablePerfInstruments());

	function pressAt(
		caret: number,
		key: 'ArrowRight' | 'ArrowLeft' | 'x',
		record: EdgeAffinity | null = null
	): number {
		const edge = stepOver(CHIP, caret, { side: () => record });
		edge.step(new KeyboardEvent('keydown', { key }));
		return perfSnapshot().markerRunReads;
	}

	it('ArrowRight stepping out of a chip', () => {
		expect(pressAt(9, 'ArrowRight')).toBe(1);
	});

	it('ArrowLeft arriving at a chip from the text after it', () => {
		expect(pressAt(11, 'ArrowLeft')).toBe(1);
	});

	it('a typed key reads none', () => {
		expect(pressAt(9, 'x')).toBe(0);
	});

	// The press finds no stop on its own side, then asks again where the caret lands.
	it('ArrowLeft leaving a chip’s inside stop', () => {
		expect(pressAt(10, 'ArrowLeft', { offset: 9 })).toBe(1);
	});

	// Every mounted block hears the caret move. Miss-analysis: these rows counted a press, in a block
	// with no wrap, and no row counted the look, which each block with one draws.
	it('a wrap’s look reads none in a block the caret isn’t in', () => {
		useFixturePlugins([versionsPlugin]);
		const wraps = stepOver('a <alt>b</alt><!--1 / two --> c', null, {}).wraps();
		expect(wraps).toBeDefined();
		wraps!.show();
		expect(perfSnapshot().markerRunReads).toBe(0);
	});
});
