// Lists the title-line plugin values (callout, details) on the fixture editor for the selection suites.

import { calloutPlugin } from '../../../routes/test/plugins/callout/callout-plugin';
import { useFixturePlugins } from '#lib/test/harness/fixture-grammar.js';
import { details } from '#packages/details/src/index.js';

export function registerCalloutForTests(): void {
	useFixturePlugins([calloutPlugin]);
}

export function registerChromePluginsForTests(): void {
	useFixturePlugins([calloutPlugin, details]);
}
