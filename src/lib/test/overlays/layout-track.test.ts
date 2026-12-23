// @vitest-environment jsdom
// Miss-analysis: each thing drawn over the blocks kept a list of what moves them, and each list was
// tested against itself, so what one heard and another missed (a header, a source showing) went by.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditorEvents } from '#lib/editor-events.js';
import { createLayoutTrack } from '#lib/components/overlays/layout-track.js';
import { createTextMoves } from '#lib/components/overlays/text-moves.js';
import { rendered } from '#lib/rendered.js';

const sizes = new Map<Element, () => void>();

beforeEach(() => {
	vi.stubGlobal(
		'ResizeObserver',
		class {
			constructor(private report: () => void) {}
			observe(el: Element) {
				sizes.set(el, this.report);
			}
			disconnect() {
				for (const [el, report] of sizes) if (report === this.report) sizes.delete(el);
			}
		}
	);
	// A size watch starts on the next frame; run it at once so the box can report.
	vi.stubGlobal('requestAnimationFrame', (run: () => void) => (run(), 1));
	vi.stubGlobal('cancelAnimationFrame', () => {});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	sizes.clear();
	document.body.replaceChildren();
});

function parts() {
	const make = (parent: Element) => parent.appendChild(document.createElement('div'));
	const root = make(document.body);
	const [widthProbe, list, layer] = [make(root), make(root), make(root)];
	const block = make(list);
	const events = createEditorEvents();
	const textMoves = createTextMoves();
	const layout = createLayoutTrack({
		root: () => root,
		list: () => list,
		widthProbe: () => widthProbe,
		events,
		textMoves
	});
	return { root, widthProbe, list, layer, block, events, textMoves, layout };
}

/** A mutation is reported in a microtask of its own, ahead of the pass it asks for. */
const settled = async () => {
	await rendered();
	await rendered();
};

describe('what runs a tracked measure again', () => {
	type Parts = ReturnType<typeof parts>;
	const scroll = (el: Element) => el.dispatchEvent(new Event('scroll'));
	const MOVES: Record<string, (p: Parts) => unknown> = {
		'a write': (p) => p.events.emit('edit', { op: 'type' } as never),
		'a document swap': (p) => p.events.emit('sourceSwap', { generation: 1 }),
		'a block mounting': (p) => p.list.append(document.createElement('p')),
		'the block list changing size': (p) => sizes.get(p.list)!(),
		'the editor changing width': (p) => sizes.get(p.widthProbe)!(),
		'text moving in one block': (p) => p.textMoves.movedWithin(p.block),
		'text moving in every block': (p) => p.textMoves.movedEverywhere(),
		'a scroller inside the document': (p) => scroll(p.block),
		'the header changing size': (p) => p.layout.moved()
	};
	it.each(Object.entries(MOVES))('%s', async (_, move) => {
		const p = parts();
		const measure = vi.fn();
		p.layout.track(measure);
		await settled();
		measure.mockClear();
		move(p);
		await settled();
		expect(measure).toHaveBeenCalledTimes(1);
	});

	it.each([
		['the editor’s own scroll', (p: Parts) => scroll(p.root)],
		[
			'a write into the layer beside the blocks',
			(p: Parts) => p.layer.append(document.createElement('i'))
		]
	])('not %s', async (_, move) => {
		const p = parts();
		const measure = vi.fn();
		p.layout.track(measure);
		await settled();
		measure.mockClear();
		move(p);
		await settled();
		expect(measure).not.toHaveBeenCalled();
	});
});

describe('a pass', () => {
	it('is one however many ask, with every read ahead of every write', async () => {
		const p = parts();
		const log: string[] = [];
		for (const name of ['a', 'b'])
			p.layout.track(() => (log.push(`read ${name}`), () => log.push(`write ${name}`)));
		expect(log.splice(0)).toEqual(['read a', 'write a', 'read b', 'write b']);
		p.events.emit('sourceSwap', { generation: 1 });
		p.textMoves.movedWithin(p.block);
		p.list.append(document.createElement('p'));
		await settled();
		expect(log).toEqual(['read a', 'read b', 'write a', 'write b']);
	});

	it('leaves out one stopped before it, and the write of one stopped during it', async () => {
		const p = parts();
		const log: string[] = [];
		const stops: (() => void)[] = [];
		const track = (name: string, write = () => {}) =>
			stops.push(p.layout.track(() => () => (log.push(name), write())));
		track('stops the next', () => stops[1]?.());
		track('stopped in the pass');
		track('stopped before it');
		log.length = 0;
		p.layout.moved();
		stops[2]();
		await settled();
		expect(log).toEqual(['stops the next']);
	});
});

describe('a host’s measure', () => {
	// Miss-analysis: every measure drew over the editor, so none wrote a size the editor watches.
	it('runs a frame after a size report, past the editor’s own, and in the pass after any other move', async () => {
		const frames: (() => void)[] = [];
		const p = parts();
		const log: string[] = [];
		p.layout.track(() => void log.push('own'));
		p.layout.trackHost(() => void log.push('host'));
		vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run));
		log.length = 0;
		sizes.get(p.list)!();
		sizes.get(p.widthProbe)!();
		await settled();
		expect([log.splice(0), frames.length]).toEqual([['own'], 1]);
		frames[0]();
		expect(log.splice(0)).toEqual(['host']);
		p.textMoves.movedEverywhere();
		await settled();
		expect([log, frames.length]).toEqual([['own', 'host'], 1]);
	});

	it('one stopped before that frame comes never runs, and a write in between runs it at once', async () => {
		const frames: (() => void)[] = [];
		const p = parts();
		const measure = vi.fn();
		const stop = p.layout.trackHost(measure);
		vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run));
		measure.mockClear();
		sizes.get(p.list)!();
		await settled();
		expect(measure).not.toHaveBeenCalled();
		p.events.emit('edit', { op: 'type' } as never);
		await settled();
		expect(measure).toHaveBeenCalledTimes(1);
		stop();
		frames.forEach((run) => run());
		expect(measure).toHaveBeenCalledTimes(1);
	});
});

it('watches nothing until something is tracked, and nothing once the last stops', () => {
	const observed = vi.spyOn(MutationObserver.prototype, 'observe');
	const disconnected = vi.spyOn(MutationObserver.prototype, 'disconnect');
	const p = parts();
	const [listened, dropped] = [
		vi.spyOn(p.root, 'addEventListener'),
		vi.spyOn(p.root, 'removeEventListener')
	];
	const counts = () =>
		[observed, disconnected, listened, dropped]
			.map((spy) => spy.mock.calls.length)
			.concat(sizes.size);
	expect(counts()).toEqual([0, 0, 0, 0, 0]);
	const stops = [p.layout.track(() => {}), p.layout.track(() => {})];
	expect(counts()).toEqual([1, 0, 1, 0, 2]);
	stops[0]();
	stops[0]();
	expect(counts()).toEqual([1, 0, 1, 0, 2]);
	stops[1]();
	expect(counts()).toEqual([1, 1, 1, 1, 0]);
});
