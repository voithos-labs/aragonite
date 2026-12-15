// Miss-analysis: every surface-write test stubbed a document that held nothing, so no row could
// tell a write over the block's own node from one over whatever stood at its old place.
import { describe, expect, it, vi } from 'vitest';
import type { BlockEditActions } from '#lib/action-contracts.js';
import type { NodeView } from '#lib/core/node-views.js';
import type { Document } from '#lib/core/nodes.js';
import { parse } from '#lib/core/parser.js';
import {
	createSurfaceWrite,
	type TextWrite,
	type WriteIntent
} from '#lib/components/blocks/editable/surface-write.js';
import { withStoredCaret } from '#lib/editor-actions/stored-caret.js';
import { stubBlockEdit } from '#lib/testing/headless-actions.js';
import { createInsertionRecords } from '#lib/caret/next-insertion.js';
import { documentOf, fixtureReading } from '../../harness/fixture-grammar';
import { takeDevWarnsOf } from '../../support/warn-gate';

const paragraph = (raw: string): NodeView => ({ kind: 'paragraph', leadingTrivia: '', raw });
const NEIGHBOUR = paragraph('Next paragraph here.\n');
const EMPTY: Document = { kind: 'document', prefix: '', children: [], suffix: '' };

/** A heading's write at path `[0]`, over a document that holds `doc()` there. */
function headingWriter(doc: (own: NodeView) => Document) {
	const node: NodeView = parse('#\n').children[0];
	const blockEdit: BlockEditActions = {
		...stubBlockEdit(),
		updateBlockContent: vi.fn((_index, _text, _mode, pre) =>
			withStoredCaret(Promise.resolve(true), pre)
		),
		completeLineOnType: vi.fn(stubBlockEdit().completeLineOnType)
	};
	const writeText = createSurfaceWrite({
		reading: fixtureReading(),
		getNode: () => node,
		getIndex: () => 0,
		getPath: () => [0],
		getDoc: () => doc(node),
		blockEdit,
		kindCue: { afterTypedWrite: async () => {}, labelAt: () => undefined, dismiss: () => {} },
		getPreEditOffset: () => 0,
		requestCaret: () => {},
		holdInsertion: () => createInsertionRecords([]).hold({}, null)
	});
	const write = (intent: WriteIntent): ReturnType<typeof writeText> =>
		writeText({
			text: '',
			caretAfter: 0,
			intent,
			history: 'join-typing',
			mode: 'literal',
			source: intent
		} satisfies TextWrite);
	const reached = () =>
		vi.mocked(blockEdit.updateBlockContent).mock.calls.length +
		vi.mocked(blockEdit.completeLineOnType).mock.calls.length;
	return { write, reached };
}

describe('a write from a block the tree no longer holds at its path', () => {
	for (const [where, doc] of [
		['another block stands there', () => documentOf(NEIGHBOUR)],
		['nothing stands there', () => EMPTY]
	] as const) {
		for (const intent of ['repair', 'command'] as const) {
			it(`writes nothing as a ${intent} when ${where}`, async () => {
				const { write, reached } = headingWriter(doc);
				const written = write(intent);
				expect(written.admitted).toBe(false);
				expect(await written).toBe(false);
				expect(reached()).toBe(0);
				takeDevWarnsOf('invariant:stale-block-write');
			});
		}
	}

	// A repair is what a torn-down block's blur makes; a command runs from a live block's gesture.
	it('names a refused command, and lets a refused repair pass quietly', () => {
		const { write } = headingWriter(() => documentOf(NEIGHBOUR));
		void write('repair');
		expect(takeDevWarnsOf('invariant:stale-block-write')).toEqual([]);
		void write('command');
		expect(takeDevWarnsOf('invariant:stale-block-write').map((fire) => fire.message)).toEqual([
			'a command (command) came from a block the tree does not hold at [0]'
		]);
	});

	it('lands where the tree holds the block', () => {
		const { write, reached } = headingWriter(documentOf);
		expect(write('repair').admitted).toBe(true);
		expect(reached()).toBe(1);
	});

	// A key reaches only a live block, so a keystroke reads nothing of the tree to check it.
	it('lets a typed write through unread', () => {
		const read = vi.fn(() => EMPTY);
		const { write, reached } = headingWriter(read);
		void write('typed');
		expect(read).not.toHaveBeenCalled();
		expect(reached()).toBeGreaterThan(0);
	});
});
