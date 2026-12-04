/**
 * The top-level BlockEditActions: the shared `block-edit-core` against a top-level
 * `CommitScope`, with the edge guards the root adds.
 */

import type { BlockEditActions } from '../action-contracts';
import { documentLineEnding, isBlankText } from '../core/lines';
import type { EditorActionsDeps, UndoController } from './deps';
import { createTopLevelScope } from './block-edit-scope';
import { contentUpdate, createBlockEditCore } from './block-edit-core';
import { withEnterCompletion } from './enter-completion';
import { isMergeEligible } from '../schema/merge-rules';

export function createBlockEditActions(
	deps: EditorActionsDeps,
	controller: UndoController
): BlockEditActions {
	const scope = createTopLevelScope(deps, controller);
	const core = createBlockEditCore(scope);

	const actions: Omit<BlockEditActions, 'completeLineOnType'> = {
		// ── Structural split / merge / delete (shared core) ───────────────────

		splitBlock: (blockIndex, offset) => core.split(blockIndex, offset),
		descendToBody: (blockIndex) => core.descendToBody(blockIndex),
		insertParagraph: (boundaryIndex, text) => core.insertParagraph(boundaryIndex, text),

		async mergeWithPrevious(blockIndex) {
			deps.caretMemory.forget();
			if (blockIndex !== 0) return blockIndex > 0 && core.mergeWithPreviousInterior(blockIndex);
			// An empty first line goes, as Delete would take it; the document's only block stays.
			const [first, next] = deps.doc.children;
			if (!next || first?.kind !== 'paragraph' || !isBlankText(first.raw)) return false;
			if (isMergeEligible(first.kind, next.kind)) return core.mergeWithNextInterior(0);
			return core.deleteInterior(0, 'Delete');
		},

		async mergeWithNext(blockIndex) {
			deps.caretMemory.forget();
			if (blockIndex >= deps.doc.children.length - 1) return false;
			return core.mergeWithNextInterior(blockIndex);
		},

		deleteBlock: (blockIndex, gesture) => core.deleteInterior(blockIndex, gesture),
		updateBlockMetadata: (blockIndex, metadata, options) =>
			core.updateBlockMetadata(blockIndex, metadata, options),
		replaceRaw: (blockIndex, raw, caret) => core.replaceRaw(blockIndex, raw, caret),
		replaceBlock: async (blockIndex, replacement, focus, options) =>
			(await core.replaceBlock(blockIndex, replacement, focus, options)) !== null,

		updateBlockContent: contentUpdate(scope),
		// The document root has no container whose marker a block could finish.
		completeMarker: async () => false
	};

	return withEnterCompletion(
		actions,
		(blockIndex) => scope.children()[blockIndex],
		deps.reading.grammar,
		() => documentLineEnding(deps.doc)
	);
}
