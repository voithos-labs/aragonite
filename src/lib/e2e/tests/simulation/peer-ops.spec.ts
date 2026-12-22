import { test } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { Gestures } from '../../simulation/gestures';
import { makeRng } from '../../simulation/rng';
import { assertCheckpoint } from '../../simulation/invariants';
import { makeSimContext } from './helpers';

// Typing beside a peer: a person types into a note while another person's words land in it, and
// each undo and redo must take back only the person's own typing.
// What each run is expected to do: requirements/simulation/peer-ops.md.

const DOC = [
	'# Field notes',
	'',
	'The heron waited by the reeds.',
	'',
	'- first sighting at dawn',
	'- second near the bridge',
	'',
	'1. count the nests',
	'2. log the weather',
	''
].join('\n');

const PROSE = 1;
const LIST = 2;
// The numbered list, once the peer's paragraph above the bulleted one has moved it down one.
const STEPS_AFTER_PEER = 4;

test.describe('note-taking simulation: typing beside a peer', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
	});

	test("undo and redo take back the person's typing and keep the peer's words", async ({
		page
	}) => {
		await editor.loadContent(DOC);
		await editor.waitForRenderFlush();
		const ctx = await makeSimContext(page, editor, 'peer-ops');
		const g = new Gestures(ctx, makeRng(11));
		await assertCheckpoint(ctx, 'loaded');

		await g.typeBesidePeer(PROSE, ['then', 'flew', 'off'], 'Héloïse ', 'inside');
		await assertCheckpoint(ctx, 'peer-inside-prose');

		await g.typeBesidePeer(LIST, ['by', 'the', 'mill'], 'Peer note\n\n', 'top');
		await assertCheckpoint(ctx, 'peer-above-list');

		await g.typeBesidePeer(STEPS_AFTER_PEER, ['twice', '日誌'], '🌧 ', 'inside');
		await assertCheckpoint(ctx, 'peer-inside-numbered-item');
	});
});
