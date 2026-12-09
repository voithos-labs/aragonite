import { test, expect } from '../../fixtures';
import { PluginsPage } from '../plugins/helpers';
import { settleDiagrams } from '../plugins/mermaid-helpers';
import { Gestures } from '../../simulation/gestures';
import { attachErrorCollector } from '../../simulation/error-collector';
import { makeRng } from '../../simulation/rng';
import { assertCheckpoint } from '../../simulation/invariants';
import { makeSimContext } from './helpers';
import { attachIme } from '../../simulation/ime';

// Math, run in the default gate: an inline widget with real text inside it (KaTeX renders
// characters) and a block that shows a render rather than its source, so these checks watch their
// bytes as they mount and unmount. The ```math fence is a third session, another kind on the same
// component, moved and deleted across.

const MATH_DOC =
	'Alpha lead paragraph.\n\n' + 'Beta middle paragraph.\n\n' + 'Gamma tail paragraph.\n';

// A mermaid diagram with prose on both sides, so the whole-block focus gestures have an editable
// neighbour either way; its SVG comes through a dynamic import, so the wait is generous.
const MERMAID_DOC =
	'Above text\n\n```mermaid\ngraph TD\n\tA[Start] --> B[Finish]\n```\n\ntail text\n';

// A ```math fence with prose on both sides: the structural gestures work from a neighbour, so a
// move and a range delete reach the fence's bytes without focusing it.
const MATH_FENCE_DOC = 'Above the fence\n\n```math\nx^2\n```\n\nBelow the fence\n';

test.describe('math-ops simulation', () => {
	let editor: PluginsPage;

	test.beforeEach(async ({ page }) => {
		editor = new PluginsPage(page);
		await editor.gotoPlugins();
	});

	test('insert / reveal-edit-commit / delete of inline + block math stays corruption-free', async ({
		page
	}) => {
		const errors = attachErrorCollector(page);
		await errors.start();

		await editor.loadContent(MATH_DOC);
		await editor.waitForRenderFlush();

		const ctx = await makeSimContext(page, editor, 'math-ops', { errors });
		const g = new Gestures(ctx, makeRng(1));

		await assertCheckpoint(ctx, 'loaded');

		// ── Inline: insert at the end of a prose block, edit it, delete it ───────
		await editor.focusBlockEnd(0);
		await page.keyboard.type(' ');
		await g.insertInlineMath('x^2');
		await assertCheckpoint(ctx, 'inline-inserted');

		await g.editInlineMath('y');
		await assertCheckpoint(ctx, 'inline-edited');

		// Arrow through the widget and back out, changing no bytes, then Backspace into it, type inside
		// the formula and commit by moving the caret out past its end.
		await g.walkThroughInlineMath(0);
		await expect(page.locator('.math-inline-widget')).toHaveCount(1);
		await assertCheckpoint(ctx, 'inline-walk-through');

		await g.backspaceRevealEditInlineMath(0, 'z');
		// The insert landed inside the fence, not as loose text after the widget.
		expect(await editor.bridge.getSource()).toContain('$x^2yz$');
		await assertCheckpoint(ctx, 'inline-reveal-commit');

		// Delete text on either side of the widget, which must survive the edit, then the
		// widget itself.
		await g.deleteAroundInlineMath(0);
		await expect(page.locator('.math-inline-widget')).toHaveCount(1);
		await assertCheckpoint(ctx, 'inline-deleted-around');

		await g.deleteInlineMathWidget(0);
		await assertCheckpoint(ctx, 'inline-deleted');

		// ── Block: turn a new line into math, then edit it through its source ────
		await editor.focusBlockEnd(1);
		await g.pressEnter();
		await g.insertBlockMath('a+b', 1);
		await assertCheckpoint(ctx, 'block-inserted');

		await g.editBlockMath('c', 0);
		await assertCheckpoint(ctx, 'block-edited');

		// ── Undo across the commit and the change of kind ────────────────────────
		await g.pause();
		await g.undo();
		await assertCheckpoint(ctx, 'block-edit-undo');

		await g.undo();
		await assertCheckpoint(ctx, 'block-insert-undo');
	});

	// A composition on either side of rendered inline math lands at the caret and keeps the widget.
	test('a composition beside inline math stays corruption-free', async ({ page }) => {
		const errors = attachErrorCollector(page);
		await errors.start();
		await editor.loadContent('One $x^2$ two\n');
		await editor.waitForRenderFlush();
		const ime = await attachIme(page);
		const ctx = await makeSimContext(page, editor, 'math-compose', { errors, ime });
		const g = new Gestures(ctx, makeRng(1));
		const math = { source: '$x^2$', selector: '.math-inline-widget' };

		await g.composeBesideWidget(0, { ...math, side: 'after' }, { updates: ['か'], commit: 'か' });
		await assertCheckpoint(ctx, 'after-math');
		await g.composeBesideWidget(0, { ...math, side: 'before' }, { updates: ['に'], commit: '日' });
		await assertCheckpoint(ctx, 'before-math');
	});

	test('mermaid whole-block focus, two-step delete, and Enter-below stay corruption-free', async ({
		page
	}) => {
		const errors = attachErrorCollector(page);
		await errors.start();

		await editor.loadContent(MERMAID_DOC);
		await editor.waitForRenderFlush();
		// The diagram renders through a large module the page fetches on first use, so
		// wait for the SVG before driving the focus gestures.
		await settleDiagrams(page);

		const ctx = await makeSimContext(page, editor, 'mermaid-focus', { errors });
		const g = new Gestures(ctx, makeRng(1));

		await assertCheckpoint(ctx, 'loaded');

		// Diagram sits at [1]; the prose below it is [2].
		await g.arrowFocusMermaid(2);
		await assertCheckpoint(ctx, 'arrow-focus');

		await g.enterBelowUndoMermaid();
		await assertCheckpoint(ctx, 'enter-below-undo');

		await g.backspaceTwoStepDeleteUndoMermaid(2);
		await assertCheckpoint(ctx, 'two-step-delete-undo');
	});

	test('a ```math fence survives a sibling reorder and a range delete that spans it', async ({
		page
	}) => {
		const errors = attachErrorCollector(page);
		await errors.start();

		await editor.loadContent(MATH_FENCE_DOC);
		await editor.waitForRenderFlush();
		await expect(page.locator('.math-block-render')).toHaveCount(1);
		expect(await editor.bridge.getBlockKind(1)).toBe('latex/block');

		const ctx = await makeSimContext(page, editor, 'math-fence', { errors });
		const g = new Gestures(ctx, makeRng(1));

		await assertCheckpoint(ctx, 'loaded');

		// Moves the prose above the fence down past it and back; the fence never takes focus, and its
		// raw text and kind must come back untouched, which the gesture checks halfway through.
		await g.reorderPastMathFence(0, 1);
		expect(await editor.bridge.getBlockKind(1)).toBe('latex/block');
		await assertCheckpoint(ctx, 'reordered-past');

		// Delete a range covering the whole fence, then undo. The gesture checks that no byte of
		// the fence survived and that the undo restored the document exactly.
		await g.deleteAcrossMathFence(1);
		expect(await editor.bridge.getBlockKind(1)).toBe('latex/block');
		await assertCheckpoint(ctx, 'deleted-across-undone');
	});
});
