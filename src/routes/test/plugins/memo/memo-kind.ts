/**
 * A harness block that exercises the plain editable leaf. What it recognizes is deliberately
 * trivial: the kind exists to drive `createEditableLeaf({ mode: 'plain' })` through the public
 * factory, not to be a useful block. Dev and e2e harness only.
 */

import {
	declarePluginKind,
	registerBlockKind,
	setPluginMetadata,
	type BlockView,
	type CstNode
} from '#lib/plugin.js';

export const MEMO_BLOCK = 'memo';
// A memo whose line opens with this prefix is tagged; its metadata says so.
const TAGGED = '%%!';

export function registerMemoBlock(view: BlockView): void {
	const memo = declarePluginKind(MEMO_BLOCK);

	registerBlockKind(memo, {
		view,
		opener: {
			priority: 27,
			interruptsParagraph: (text) => isMemoLine(text),
			tryOpen(ctx) {
				if (!isMemoLine(ctx.line.text)) return null;
				const node: CstNode = { kind: memo, leadingTrivia: ctx.leadingTrivia, raw: ctx.line.raw };
				if (ctx.line.text.startsWith(TAGGED)) setPluginMetadata(node, { memoTagged: true });
				return { node, consumed: 1 };
			}
		},
		gapEdges: 'none',
		mergeRole: 'not-mergeable',
		editable: true,
		supportsInline: false,
		samples: ['%%a memo\n']
	});
}

// The bundled parrot's `%%parrot` lines are its own: a plugin's block type sorts after every
// opener registered by hand, so the memo declines them.
function isMemoLine(text: string): boolean {
	return text.startsWith('%%') && !text.startsWith('%%parrot');
}
