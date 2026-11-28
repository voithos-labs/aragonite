/**
 * GitHub-alert conversion, and the supported way to rewrite a document: `getSource()` → transform
 * → write the `source` prop back. It reads the text as an editor listing `admonitions` does,
 * whatever else the page lists, so an alert in a code fence, a box or a quote stays, since
 * rewriting one would mean rebuilding what holds it.
 */
import { boxedAlerts } from './admonitions-plugin';
import type { AlertConversion } from './gh-alert';

export function convertGithubAlertsInDocument(source: string): AlertConversion {
	const converted = boxedAlerts(source);
	return { converted, changed: converted !== source };
}

/** The same conversion under the name a text transform reaches for. */
export const convertGithubAlerts = convertGithubAlertsInDocument;
