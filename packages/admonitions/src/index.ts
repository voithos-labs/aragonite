// Callouts: `:::note` boxes and native GitHub alerts (`> [!NOTE]`), drawn by one component.
export { admonitions } from './admonitions-plugin';
export type { AdmonitionsOptions } from './admonitions-plugin';

// Both converters read the text through the parser, so an alert in a code fence stays; `hasGithubAlert`
// is a cheap line scan before one.
export { hasGithubAlert } from './gh-alert';
export type { AlertConversion } from './gh-alert';
export { convertGithubAlerts, convertGithubAlertsInDocument } from './convert-document';
export {
	ADMONITION_KINDS,
	type AdmonitionData,
	type AdmonitionName,
	type AlertData
} from './kinds';
