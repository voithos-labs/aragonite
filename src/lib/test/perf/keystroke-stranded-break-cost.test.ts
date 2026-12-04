// A keystroke written in place asks no stranded-break question: it keeps its block whole, and the
// write of its text already drops a break whose line it empties.
// Miss-analysis: the keystroke cost rows count parses, sibling reads and joins of other blocks; the
// fix-up joining the written block's own bytes on every key passed them all.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { defaultGrammarView } from '#lib/schema/editor-grammar.js';
import { configureEditorEnv, resetEditorEnv } from '@voithos-labs/aragonite/dev-checks';
import { docPathFrom } from '#lib/core/coordinate-spaces.js';
import { createUndoController } from '#lib/editor-actions/commit/undo-controller.js';
import { legalizeWrite } from '#lib/tree-operations/content-write.js';
import { documentBody } from '#lib/tree-operations/node-primitives.js';
import { makeEditorActionsDeps } from '#lib/test/harness/editor-actions.js';

const asked = vi.hoisted(() => ({ count: 0 }));

vi.mock('#lib/tree-operations/stranded-breaks.js', async (original) => {
	const actual = await original<typeof import('#lib/tree-operations/stranded-breaks.js')>();
	const strandedBreaks: typeof actual.strandedBreaks = (before, after) => {
		asked.count++;
		return actual.strandedBreaks(before, after);
	};
	return { ...actual, strandedBreaks };
});

beforeEach(() => configureEditorEnv({ isDev: false }));
afterEach(() => resetEditorEnv());

describe('a keystroke in a paragraph holding a hard break', () => {
	it('asks no stranded-break question', () => {
		const { deps } = makeEditorActionsDeps('ab\\\ncd\n');
		const controller = createUndoController(deps);
		const text = deps.doc.children[0].raw.replace('cd', 'cdQ');
		const write = legalizeWrite(documentBody(deps.doc), 0, text, 'authored', defaultGrammarView);
		asked.count = 0;
		expect(controller.typeLeaf(docPathFrom([0]), write, 0).wrote).toBe(true);
		expect(deps.doc.children[0].raw).toBe('ab\\\ncdQ\n');
		expect(asked.count).toBe(0);
	});
});
