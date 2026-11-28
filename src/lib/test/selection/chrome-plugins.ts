// Registers the title-line plugin kinds (callout, details) for the selection suites.

import { registerCalloutKind } from '../../../routes/test/plugins/callout/callout-kind';
import { testView } from '#lib/test/harness/test-view.js';
import { useFixturePlugins } from '#lib/test/harness/fixture-grammar.js';
import { details } from '#packages/details/src/index.js';

export function registerCalloutForTests(): void {
	registerCalloutKind(testView());
}

export function registerChromePluginsForTests(): void {
	registerCalloutForTests();
	useFixturePlugins([details]);
}
