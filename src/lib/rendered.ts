/**
 * The editor's one wait for its own render: a microtask, then Svelte's flush, so every state write
 * made before it is in the DOM. It means the same in Svelte's sync and async modes, and never hands
 * the browser a turn, so no input event lands between an edit and the step that awaits it.
 */
import { flushSync } from 'svelte';

/** Resolves once every pending state write is in the DOM; the flush runs outside any update. */
export async function rendered(): Promise<void> {
	await Promise.resolve();
	flushSync();
}
