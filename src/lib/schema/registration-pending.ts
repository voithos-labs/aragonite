/**
 * The registrations waiting to be checked by `./registration-checks`. This module imports no
 * registry on purpose: the registries that add to it register built-ins while their own module is
 * still evaluating, so importing them back would run this module's code before its state exists.
 */
import type { AnyBlockKind } from '../core/nodes';
import { enrollTestReset } from './registry-reset';

const pendingKinds = new Set<AnyBlockKind>();
let didFirstFlush = false;

/** Nothing queues before the first check, which covers the whole startup batch. */
export function enqueueRegistrationCheck(kind: AnyBlockKind): void {
	if (!didFirstFlush) return;
	pendingKinds.add(kind);
}

export function hasPendingRegistrationChecks(): boolean {
	return pendingKinds.size > 0;
}

export interface RegistrationFlushWork {
	firstFlush: boolean;
	kinds: AnyBlockKind[];
}

/**
 * Take the outstanding work and clear it before any check runs: clearing first is what keeps a
 * check that re-reads the grammar from starting another round of checks.
 */
export function takeRegistrationFlushWork(): RegistrationFlushWork | null {
	if (didFirstFlush && pendingKinds.size === 0) return null;
	const work = { firstFlush: !didFirstFlush, kinds: [...pendingKinds] };
	didFirstFlush = true;
	pendingKinds.clear();
	return work;
}

function __resetRegistrationChecksForTests(): void {
	pendingKinds.clear();
	didFirstFlush = false;
}
// A flag left behind by a cleared registry would make the next registrations look late.
enrollTestReset(__resetRegistrationChecksForTests);
