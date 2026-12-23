/**
 * Tells the overlays and the drawn caret when text inside a block may have moved while the block's
 * box kept its size, which no resize observer sees. Whatever makes such a change reports it here,
 * and each overlay over that text measures once, a render later, against the rendered result.
 */

import { rendered } from '../../rendered';

export interface TextMoves {
	/** Calls `measure` after text inside `host`, or inside a block it holds, may have moved;
	 *  returns the disposer. */
	watch(host: HTMLElement, measure: () => void): () => void;
	/** Text in the block holding `el` may have moved. Blocks inside that one and the containers
	 *  around it measure too, since their overlays cover the same text. */
	movedWithin(el: Element): void;
	/** Text in every block may have moved. */
	movedEverywhere(): void;
	/** Calls `listen` at each report, before its render, for what is drawn over the blocks from
	 *  outside them, which no block holds; returns the disposer. */
	everyMove(listen: () => void): () => void;
	/** Reports the image and font loads under `root`; returns the disposer. */
	install(root: HTMLElement): () => void;
}

interface Watcher {
	host: HTMLElement;
	measure: () => void;
}

export function createTextMoves(): TextMoves {
	const watchers = new Set<Watcher>();
	const due = new Set<Watcher>();
	const listeners = new Set<() => void>();
	let flushQueued = false;

	// After the render, so the measure reads the rendered result and never writes overlay state
	// from inside a teardown (a focusout during a structural commit).
	function queue(watcher: Watcher): void {
		due.add(watcher);
		if (flushQueued) return;
		flushQueued = true;
		void rendered().then(() => {
			flushQueued = false;
			const run = [...due];
			due.clear();
			for (const w of run) if (watchers.has(w)) w.measure();
		});
	}

	function movedWithin(el: Element): void {
		const block = el.closest<HTMLElement>('[data-block-path]') ?? el;
		for (const w of watchers) {
			if (block.contains(w.host) || w.host.contains(block)) queue(w);
		}
		for (const listen of listeners) listen();
	}

	function movedEverywhere(): void {
		for (const w of watchers) queue(w);
		for (const listen of listeners) listen();
	}

	return {
		watch(host, measure) {
			const watcher = { host, measure };
			watchers.add(watcher);
			return () => {
				watchers.delete(watcher);
				due.delete(watcher);
			};
		},
		movedWithin,
		movedEverywhere,
		everyMove(listen) {
			listeners.add(listen);
			return () => void listeners.delete(listen);
		},
		install(root) {
			// Neither event bubbles, so the root listens in the capture phase.
			const onImage = (e: Event) => {
				if (e.target instanceof HTMLImageElement) movedWithin(e.target);
			};
			root.addEventListener('load', onImage, true);
			root.addEventListener('error', onImage, true);
			// jsdom has no font set.
			const fonts = root.ownerDocument.fonts as FontFaceSet | undefined;
			// Not `loadingdone`, which WebKit never fires. A load running since before the install has
			// fired its `loading` already.
			const onLoading = () => void fonts?.ready.then(movedEverywhere);
			fonts?.addEventListener('loading', onLoading);
			if (fonts?.status === 'loading') onLoading();
			return () => {
				root.removeEventListener('load', onImage, true);
				root.removeEventListener('error', onImage, true);
				fonts?.removeEventListener('loading', onLoading);
			};
		}
	};
}
