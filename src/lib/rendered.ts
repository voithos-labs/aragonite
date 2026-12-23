// The editor's one wait for its own render, and the one home of a Svelte flush (rule 3 in
// `docs/contributing/rules.md`).

import { flushSync } from 'svelte';
import { devChecksOn } from '@voithos-labs/aragonite/dev-checks';

// Counted in a dev build only, so nothing of it ships.
let inFlight = 0;

/** Resolves once every state write made before the call is in the DOM, in either Svelte mode,
 *  without handing the browser a turn, so no input event lands before the step that awaits it. */
export async function rendered(): Promise<void> {
	if (devChecksOn) inFlight++;
	try {
		await Promise.resolve();
		// From the wait's own microtask, never on an update's stack, where Svelte would refuse it.
		flushSync();
	} finally {
		if (devChecksOn) inFlight--;
	}
}

/** Whether a `rendered()` wait has yet to resolve: the unit harness reads it as a step in flight. */
export const renderPending = (): boolean => inFlight > 0;
