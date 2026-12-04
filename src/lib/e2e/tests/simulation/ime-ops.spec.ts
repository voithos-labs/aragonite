import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { Gestures } from '../../simulation/gestures';
import { attachErrorCollector } from '../../simulation/error-collector';
import { attachIme } from '../../simulation/ime';
import { makeRng, type Rng } from '../../simulation/rng';
import type { CompositionCase } from '../../simulation/gestures/ime';
import type { BreakFollow } from '../../simulation/gestures/structure';
import { assertCheckpoint } from '../../simulation/invariants';
import { makeSimContext } from './helpers';
import { CARD, clickLink } from '../presentation/link-card-helpers';

// IME composition in a long session, run in the default gate, covering the multibyte insert path;
// the other harnesses check composition on its own. The CDP driver comes in on the SimContext,
// never as a global, and one seeded generator picks the composition from a fixed table.

const IME_DOC =
	'First prose paragraph here.\n\n' +
	'Second prose paragraph here.\n\n' +
	'Third prose paragraph here.\n';

// The candidates shown while composing and the text each commits to: the multibyte content the
// seed picks from. Kept small and fixed so a failure can be replayed.
const COMPOSITIONS: readonly CompositionCase[] = [
	{ updates: ['か', 'かん'], commit: 'かん' },
	{ updates: ['に', 'にほ', 'にほん'], commit: '日本' },
	{ updates: ['あ', 'あい'], commit: '愛' }
];

/** The three routes an insertion can take onto the line Shift+Enter opened; each seed runs one. */
function breakFollows(rng: Rng): BreakFollow[] {
	return [
		{ kind: 'composed', composition: rng.pick(COMPOSITIONS) },
		{ kind: 'key', key: rng.pick(['.', '*', '?']) },
		{ kind: 'paste', text: rng.pick(['pasted', 'see also']) }
	];
}

test.describe('ime-ops simulation', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
	});

	// One test per seed: the seed picks the compositions, so different seeds run different
	// multibyte candidates while every check still has to hold.
	for (const seed of [1, 2, 3]) {
		test(`compose / abort / commit / undo stays corruption-free (seed ${seed})`, async ({
			page
		}) => {
			const errors = attachErrorCollector(page);
			await errors.start();

			await editor.loadContent(IME_DOC);
			await editor.waitForRenderFlush();

			const ime = await attachIme(page);
			const ctx = await makeSimContext(page, editor, 'ime-ops', { errors, ime });
			const rng = makeRng(seed);
			const g = new Gestures(ctx, rng);

			await assertCheckpoint(ctx, 'loaded');

			// ── Compose + commit into the first paragraph ───────────────────────────
			const first = rng.pick(COMPOSITIONS);
			await g.composeCommit(0, first);
			expect(await editor.bridge.getSource()).toContain(first.commit);
			await assertCheckpoint(ctx, 'compose-commit-first');

			// ── An abandoned composition in the second paragraph changes nothing ────
			await g.composeAbort(1, rng.pick(COMPOSITIONS));
			await assertCheckpoint(ctx, 'compose-abort');

			// ── Compose + commit into the third, then undo it in one step ───────────
			const beforeThird = await editor.bridge.getSource();
			await g.composeCommit(2, rng.pick(COMPOSITIONS));
			await assertCheckpoint(ctx, 'compose-commit-third');

			await editor.undo();
			await editor.bridge.waitForSourceEquals(beforeThird);
			ctx.tracker.resync(beforeThird);
			await assertCheckpoint(ctx, 'compose-undo');

			// The undone commit is gone; the first paragraph's commit survives.
			expect(await editor.bridge.getSource()).toContain(first.commit);

			// ── Shift+Enter at the second paragraph's end, then one insertion there ──
			const beforeBreak = await editor.bridge.getSource();
			await g.breakAtEndThen(1, breakFollows(rng)[(seed - 1) % 3]);
			await assertCheckpoint(ctx, 'pending-break');

			// One undo takes back the break and what was inserted after it.
			await editor.undo();
			await editor.bridge.waitForSourceEquals(beforeBreak);
			ctx.tracker.resync(beforeBreak);
			await assertCheckpoint(ctx, 'pending-break-undo');
		});
	}
});

// A composition against an inline widget, with its source hidden in live mode: an image on either
// side, and a link whose card a click opened.
const WIDGET_DOC = 'Lead ![a](/test-fixtures/sample.png) tail\n\nSee [Shown](u) here.\n';
const IMAGE = '.editor img';

test('a composition beside an inline widget lands at the caret and keeps the widget', async ({
	page
}) => {
	const editor = new EditorPage(page);
	await editor.goto();
	await editor.setPresentationMode('live');
	const errors = attachErrorCollector(page);
	await errors.start();
	await editor.loadContent(WIDGET_DOC);
	await editor.waitForRenderFlush();
	const ime = await attachIme(page);
	const ctx = await makeSimContext(page, editor, 'ime-beside-widget', { errors, ime });
	const g = new Gestures(ctx, makeRng(1));

	await g.composeBesideWidget(
		0,
		{ source: '![a](/test-fixtures/sample.png)', side: 'after', selector: IMAGE },
		COMPOSITIONS[0]
	);
	await assertCheckpoint(ctx, 'after-image');
	await g.composeBesideWidget(
		0,
		{ source: '![a](/test-fixtures/sample.png)', side: 'before', selector: IMAGE },
		COMPOSITIONS[1]
	);
	await assertCheckpoint(ctx, 'before-image');

	await clickLink(editor, page, 'Shown');
	await expect(page.locator(CARD)).toBeVisible();
	await g.composeBesideWidget(
		1,
		{ source: '[Shown](u)', side: 'after', selector: CARD },
		COMPOSITIONS[2]
	);
	await assertCheckpoint(ctx, 'after-link');
});
