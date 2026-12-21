import { describe, it, expect } from 'vitest';
import { rendered } from '#lib/rendered.js';
import { makeEditorActionsDeps } from '#lib/test/harness/editor-actions.js';
import { createBlockEditActions } from '#lib/editor-actions/block-edit.js';
import { createUndoController } from '#lib/editor-actions/commit/undo-controller.js';
import { parse } from '#lib/core/parser.js';
import { serialize } from '#lib/core/serializer.js';
import { asDocPath } from '#lib/core/coordinate-spaces.js';

// An open undo step ends at the author's next input, so a pick whose onCommit awaits something
// slow cannot fold the author's typing into its entry.
// Miss-analysis: step cases only wrote from inside the run, never while a run was held open.

function makeEditor(source: string) {
	const { deps } = makeEditorActionsDeps(parse(source).children);
	const controller = createUndoController(deps);
	return { deps, controller, blockEdit: createBlockEditActions(deps, controller) };
}

const SEED = { path: asDocPath([0]), offset: 0 };

function deferred(): { promise: Promise<void>; resolve: () => void } {
	let resolve!: () => void;
	const promise = new Promise<void>((r) => (resolve = r));
	return { promise, resolve };
}

describe('an undo step ends at the author’s next input', () => {
	it('a run that never resolves: two writes after the input open their own entries', async () => {
		const { deps, controller, blockEdit } = makeEditor('a\n');
		void controller.undoStep(SEED, async () => {
			await blockEdit.insertParagraph(1, 'b');
			await new Promise(() => {});
		});
		await rendered();

		controller.endUndoStep();
		await blockEdit.insertParagraph(2, 'c');
		await blockEdit.insertParagraph(3, 'd');

		expect(deps.undoManager.getStacks().undo).toHaveLength(3);
	});

	it('the run’s own late write opens its entry, not folding under the author’s', async () => {
		const { deps, controller, blockEdit } = makeEditor('a\n');
		const hold = deferred();
		const run = controller.undoStep(SEED, async () => {
			await blockEdit.insertParagraph(1, 'b');
			await hold.promise;
			await blockEdit.insertParagraph(3, 'late');
		});
		await rendered();

		controller.endUndoStep();
		await blockEdit.insertParagraph(2, 'typed');
		hold.resolve();
		await run;

		const undo = deps.undoManager.getStacks().undo;
		expect(undo.map((entry) => serialize(entry.snapshot))).toEqual([
			'a\n',
			'a\n\nb\n',
			'a\n\nb\n\ntyped\n'
		]);
	});

	it('a step opened after the input groups its own writes again', async () => {
		const { deps, controller, blockEdit } = makeEditor('a\n');
		void controller.undoStep(SEED, async () => {
			await blockEdit.insertParagraph(1, 'b');
			await new Promise(() => {});
		});
		await rendered();
		controller.endUndoStep();

		await controller.undoStep(SEED, async () => {
			await blockEdit.insertParagraph(2, 'c');
			await blockEdit.insertParagraph(3, 'd');
		});

		expect(deps.undoManager.getStacks().undo).toHaveLength(2);
	});

	it('an input with no step open changes nothing', async () => {
		const { deps, controller, blockEdit } = makeEditor('a\n');
		controller.endUndoStep();

		await controller.undoStep(SEED, async () => {
			await blockEdit.insertParagraph(1, 'b');
			await blockEdit.insertParagraph(2, 'c');
		});

		expect(deps.undoManager.getStacks().undo).toHaveLength(1);
	});
});
