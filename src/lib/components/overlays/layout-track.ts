/**
 * Keeps what the editor draws over its blocks from outside them (a plugin's overlay, the link card,
 * a picture's ring) on what it marks. Each one tracks a measure, run again whenever something may
 * have moved the blocks under it: a write, a mount, a size, moved text, a scroller inside the
 * document. The editor's own scroll moves the two together, so it isn't heard. However many ask
 * between two renders, one pass runs after the next, every read ahead of every write, so it lays
 * the page out once. Nothing is watched while nothing is tracked.
 */

import { untrack } from 'svelte';
import type { EditorEvents } from '../../editor-events';
import { rendered } from '../../rendered';
import { afterReports, observeResize } from '../../windowing/observe-resize';
import type { TextMoves } from './text-moves';

/** Reads where something goes; the call it returns writes it there. */
export type Measure = () => (() => void) | void;

export interface LayoutTrack {
	/** Runs `measure` now, and again after each move; returns the call that stops it. */
	track(measure: Measure): () => void;
	/** `track` for a host's own measure, whose write may resize the editor: after a size report it
	 *  runs a frame later than the editor's own. */
	trackHost(measure: Measure): () => void;
	/** The editor's element is up: watches it for what was tracked ahead of it, and measures again. */
	begin(): void;
	/** The blocks may have moved; `'resize'` from inside a size report. */
	moved(by?: 'resize'): void;
}

export function createLayoutTrack(deps: {
	root(): HTMLElement | null;
	/** The block list, where blocks mount and whose size a loading picture changes. */
	list(): Element | null;
	/** An element as wide as the root, whose width can change while the list's stays. */
	widthProbe(): Element | null;
	events: Pick<EditorEvents, 'on'>;
	textMoves: Pick<TextMoves, 'everyMove'>;
}): LayoutTrack {
	const tracked = new Set<Tracked>();
	let unwatch: (() => void) | null = null;
	let pending = false;
	let inReport = false;
	let hostsDue = false;

	function pass(each: (one: Tracked) => boolean): void {
		const reads = [...tracked].filter(each).map((one) => ({ one, write: one.measure() }));
		// An earlier write may have stopped a later one.
		for (const { one, write } of reads) if (tracked.has(one)) write?.();
	}

	function moved(by?: 'resize'): void {
		if (tracked.size === 0) return;
		inReport ||= by === 'resize';
		if (pending) return;
		pending = true;
		void rendered().then(() => {
			const reported = inReport;
			pending = inReport = false;
			pass((one) => !reported || !one.host);
			if (!reported || hostsDue || ![...tracked].some((one) => one.host)) return;
			hostsDue = true;
			afterReports(() => {
				hostsDue = false;
				pass((one) => one.host);
			});
		});
	}

	function watch(): () => void {
		const root = deps.root();
		const list = deps.list();
		const stops = [
			deps.events.on('edit', () => moved()),
			deps.events.on('sourceSwap', () => moved()),
			deps.textMoves.everyMove(() => moved())
		];
		for (const box of [list, deps.widthProbe()])
			if (box) stops.push(observeResize(box, () => moved('resize')));
		if (list) {
			// The list, not the root: a host's own write in the overlay layer moves no block.
			const mounts = new MutationObserver(() => moved());
			mounts.observe(list, { childList: true, subtree: true });
			stops.push(() => mounts.disconnect());
		}
		if (root) {
			// Scroll doesn't bubble, so the capture phase is what hears a scroller inside the root.
			const onScroll = (e: Event) => void (e.target !== root && moved());
			root.addEventListener('scroll', onScroll, { capture: true, passive: true });
			stops.push(() => root.removeEventListener('scroll', onScroll, { capture: true }));
		}
		return () => stops.forEach((stop) => stop());
	}

	function add(one: Tracked): () => void {
		tracked.add(one);
		unwatch ??= watch();
		// Untracked, since the pass is what follows the document, never the caller's effect.
		untrack(() => one.measure()?.());
		return () => {
			if (!tracked.delete(one) || tracked.size > 0) return;
			unwatch?.();
			unwatch = null;
		};
	}

	return {
		track: (measure) => add({ measure, host: false }),
		trackHost: (measure) => add({ measure, host: true }),
		begin() {
			if (!unwatch) return;
			unwatch();
			unwatch = watch();
			moved();
		},
		moved
	};
}

interface Tracked {
	measure: Measure;
	host: boolean;
}
