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
import { observeResize } from '../../windowing/observe-resize';
import type { TextMoves } from './text-moves';

/** Reads where something goes; the call it returns writes it there. */
export type Measure = () => (() => void) | void;

export interface LayoutTrack {
	/** Runs `measure` now, and again after each move; returns the call that stops it. */
	track(measure: Measure): () => void;
	/** The blocks may have moved. */
	moved(): void;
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
	const tracked = new Set<{ measure: Measure }>();
	let unwatch: (() => void) | null = null;
	let pending = false;

	function moved(): void {
		if (pending || tracked.size === 0) return;
		pending = true;
		void rendered().then(() => {
			pending = false;
			const pass = [...tracked].map((each) => ({ each, write: each.measure() }));
			// An earlier write may have stopped a later one.
			for (const { each, write } of pass) if (tracked.has(each)) write?.();
		});
	}

	function watch(): () => void {
		const root = deps.root();
		const list = deps.list();
		const stops = [
			deps.events.on('edit', moved),
			deps.events.on('sourceSwap', moved),
			deps.textMoves.everyMove(moved)
		];
		for (const box of [list, deps.widthProbe()]) if (box) stops.push(observeResize(box, moved));
		if (list) {
			// The list, not the root: a host's own write in the overlay layer moves no block.
			const mounts = new MutationObserver(moved);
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

	return {
		track(measure) {
			const each = { measure };
			tracked.add(each);
			unwatch ??= watch();
			// Untracked, since the pass is what follows the document, never the caller's effect.
			untrack(() => measure()?.());
			return () => {
				if (!tracked.delete(each) || tracked.size > 0) return;
				unwatch?.();
				unwatch = null;
			};
		},
		moved
	};
}
