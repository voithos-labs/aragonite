/**
 * The page's caret for a range the editor holds is parked in one place (G4.431):
 * `native-bridge.ts :: parkRangeCaret`, which puts it in an end that holds text or hands focus to
 * the element given for none. A route that focuses the editor root for itself leaves a phone's
 * keyboard down, as the drag and the restore once did.
 */

import { collectEditorSources } from './scan-source';
import { describeFileRules, type FileRule } from './file-rule';
import { SOURCE, SOURCE_DIR } from './source-paths';

const PROBE = `${SOURCE_DIR.selection}probe.ts`;

const RULES: FileRule[] = [
	{
		id: 'G4.431 only the native bridge focuses the editor root',
		matches: /\b(?:editorRoot|root|editorEl|getEditorRoot\(\))\??\.focus\(/,
		allowed: {
			[SOURCE.nativeBridge]: '`parkFocusOnEditorRoot`, for a focused block the window unmounts'
		},
		reason:
			'park a held range’s caret through `parkRangeCaret`, which takes the element for a range with no text as `withoutCaret`',
		reaches: [SOURCE.nativeBridge],
		hits: [
			{ relPath: PROBE, code: 'ctx.editorRoot.focus({ preventScroll: true });' },
			{ relPath: PROBE, code: 'root?.focus({ preventScroll: true });' },
			{ relPath: PROBE, code: 'ctx.getEditorRoot()?.focus();' }
		],
		misses: [
			{ relPath: PROBE, code: 'host?.focus({ preventScroll: true });' },
			{ relPath: PROBE, code: 'blockEl.focus({ preventScroll: true });' }
		]
	}
];

describeFileRules(RULES, collectEditorSources());
