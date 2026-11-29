/**
 * What the `plugins` prop takes, and the scope the editor's own registrations run in: an entry made
 * inside `registerAsCore` is the editor's, kept by the test reset and replaced by a dev server's
 * re-evaluation, and every other registration in a dev build outside a test run throws.
 */
import { devChecksOn, isTestProcess } from '@voithos-labs/aragonite/dev-checks';
import type { PluginList } from './plugin-unit';

/** What the `plugins` prop and `use` take: plugin values, in list order. */
export type PluginsProp = PluginList;

let coreDepth = 0;

/** Always null: no plugin registers into the process registries. */
export function currentInstallingPlugin(): string | null {
	return null;
}

/** Runs the editor's own registrations, owned by no plugin, so the test reset keeps them. */
export function registerAsCore(register: () => void): void {
	coreDepth++;
	try {
		register();
	} finally {
		coreDepth--;
	}
}

/** Throws in dev for a registration outside the editor's own bootstraps. A test run is exempt. */
export function rejectRegistrationOutsideSetup(entry: string): void {
	if (coreDepth > 0 || !devChecksOn || isTestProcess) return;
	throw new Error(
		`${entry}: called outside the editor's own registrations. A plugin is a value: list it in ` +
			"the editor's `plugins` prop. A test runner other than Vitest calls " +
			'configureEditorEnv({ isTest: true }) from `@voithos-labs/aragonite/testing` first.'
	);
}

/** Whether the editor's own registrations are running, the one caller a dev server's
 *  re-evaluation may replace an entry for. */
export function isRegisteringAsCore(): boolean {
	return coreDepth > 0;
}
