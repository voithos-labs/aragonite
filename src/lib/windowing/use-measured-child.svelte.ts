/**
 * A windowed child's height reaches its own block list's height table: in the list's batched
 * pass at mount, again after an edit, and again on a resize. Call during component init, and
 * before the component provides a block list of its own, since it reads its list's channel.
 */
import { getContext, untrack } from 'svelte';
import { CHILD_MEASURE_KEY, type ChildMeasureChannel } from '../editor-keys';
import { laidOutBox } from './observe-resize';
import { noteChildEl } from './child-ids';

export interface MeasuredChildOpts {
	getId: () => string;
	/** The child's own path; its last index is its position in the list. */
	getPath: () => readonly number[];
	/** The element whose laid-out box is the child's height. */
	getEl: () => HTMLElement | null;
	/** Read reactively: a change re-measures, except at mount, which the batched pass owns. */
	getRaw: () => string;
	/** The element holding all of the child, where that isn't the measured one (a table row's
	 *  cells), so focus anywhere inside reads back to this child. */
	getHolderEl?: () => Element | null;
}

export function useMeasuredChild(opts: MeasuredChildOpts): void {
	const channel = getContext<ChildMeasureChannel | undefined>(CHILD_MEASURE_KEY);
	// Absent in a bare test mount, and under a container whose children all stay mounted.
	if (!channel) return;

	const readHeight = () => {
		const el = opts.getEl();
		return el ? laidOutBox(el).height : 0;
	};
	// A primitive, so a fresh path array for the same position doesn't register the child again.
	const registration = $derived(`${opts.getPath().join()}|${opts.getId()}`);
	$effect(() => {
		void registration;
		return untrack(() => channel.register(opts.getPath(), opts.getId(), readHeight));
	});

	let firstRun = true;
	$effect(() => {
		void opts.getRaw();
		if (firstRun) {
			firstRun = false;
			return;
		}
		untrack(() => channel.measureNow(opts.getId()));
	});

	$effect(() => {
		const el = (opts.getHolderEl ?? opts.getEl)();
		if (el) noteChildEl(el, opts.getId());
	});

	// Growth with no edit (an image decoding, a formula showing its source) would slide the page.
	$effect(() => {
		const el = opts.getEl();
		if (!el) return;
		return channel.watchSize(el, (height) => channel.measureOnResize(opts.getId(), height));
	});
}
