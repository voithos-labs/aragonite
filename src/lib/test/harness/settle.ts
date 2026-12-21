// Waiting out a gesture and sending a key, the one way every unit suite does both. The wait is the
// browser's own: every microtask a listener queued runs before its next event, in either Svelte mode.

import { renderPending } from '#lib/rendered.js';
import { microtaskCheckpoint } from './microtask-settle';

/** Drains the microtask checkpoint, then fails if an editor step still waits on its render, since
 *  that step would let the next event in. `done` ends nothing early: a checkpoint is one wait. */
export async function settleEditor(_done?: () => boolean): Promise<void> {
	await microtaskCheckpoint();
	if (renderPending()) throw new Error('an editor step outlived the microtask checkpoint');
}

/** A bubbling, cancelable keydown at `el`, as a browser delivers one. Its `defaultPrevented` on
 *  return is what the handler decided before the browser's default action would run. */
export function dispatchKey(el: EventTarget, init: KeyboardEventInit): KeyboardEvent {
	const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
	el.dispatchEvent(event);
	return event;
}

/** Runs `action`, a dispatched `event`'s default action, once the editor has settled from the
 *  event and unless a listener prevented it: a browser drains the microtasks first. */
export async function thenDefaultAction<E extends Event>(
	event: E,
	action: () => unknown
): Promise<E> {
	await settleEditor();
	if (!event.defaultPrevented) await action();
	return event;
}

/** `dispatchKey`, then the wait for whatever the handler started. */
export async function pressKey(el: EventTarget, init: KeyboardEventInit): Promise<KeyboardEvent> {
	const event = dispatchKey(el, init);
	await settleEditor();
	return event;
}
