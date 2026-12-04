import { type SimContext } from '../invariants';

// A composition writes to the DOM but not to the source until it commits, so `compose` waits on
// the DOM text and the commit on the source. The driver comes in on `ctx.ime`, made once per
// session; the gestures throw if it is absent.

export interface CompositionCase {
	/** The candidate strings shown while composing, applied in order. */
	readonly updates: readonly string[];
	/** The committed text (a converted candidate, e.g. かん → 日本). */
	readonly commit: string;
}

function requireIme(ctx: SimContext): NonNullable<SimContext['ime']> {
	const ime = ctx.ime;
	if (!ime) throw new Error(`[${ctx.label}] IME gesture ran without a threaded CDP driver`);
	return ime;
}

/**
 * The source must hold byte for byte through every composition update; focusing at the block's
 * end makes the commit append rather than land mid-word.
 */
export async function composeCommit(
	ctx: SimContext,
	blockIndex: number,
	composition: CompositionCase
): Promise<void> {
	const { editor, tracker } = ctx;
	const ime = requireIme(ctx);
	await editor.focusBlockEnd(blockIndex);
	const before = await editor.bridge.getSource();

	for (const update of composition.updates) {
		await ime.compose(update);
		if ((await editor.bridge.getSource()) !== before) {
			throw new Error(
				`[${ctx.label}] the source changed mid-composition: the compose window must stay ` +
					`DOM-only until commit.
BEFORE: ${JSON.stringify(before)}`
			);
		}
	}

	await ime.commit(composition.commit);
	await editor.bridge.waitForSourceContains(composition.commit);
	await editor.waitForRenderFlush();
	tracker.resync(await editor.bridge.getSource());
}

/**
 * An empty insert ends the composition without writing anything, so the source must be
 * identical before and after: an abandoned composition commits nothing.
 */
export async function composeAbort(
	ctx: SimContext,
	blockIndex: number,
	composition: CompositionCase
): Promise<void> {
	const { editor, tracker } = ctx;
	const ime = requireIme(ctx);
	await editor.focusBlockEnd(blockIndex);
	const before = await editor.bridge.getSource();

	for (const update of composition.updates) await ime.compose(update);
	await ime.abort();
	// Composition is driven over CDP, not by keys, so the abort fires no keydown for the editor
	// to record a decision about.
	await editor.waitForNoSourceMutation();
	if ((await editor.bridge.getSource()) !== before) {
		throw new Error(
			`[${ctx.label}] an aborted composition changed the source.\n` +
				`BEFORE: ${JSON.stringify(before)}\nAFTER: ${JSON.stringify(await editor.bridge.getSource())}`
		);
	}
	tracker.resync(before);
}

/** An inline widget a composition runs against: its source bytes, unique in the document, which
 *  side of them the caret takes, and what draws it on screen. */
export interface WidgetBeside {
	readonly source: string;
	readonly side: 'before' | 'after';
	readonly selector: string;
}

/**
 * A composition with the caret against an inline widget: the source holds through every update,
 * the commit lands at the caret's byte beside the widget's source, and the widget still draws.
 */
export async function composeBesideWidget(
	ctx: SimContext,
	blockIndex: number,
	widget: WidgetBeside,
	composition: CompositionCase
): Promise<void> {
	const { editor, tracker, page } = ctx;
	const ime = requireIme(ctx);
	const before = await editor.bridge.getSource();
	const raw = await page.evaluate(
		(i) => ((window as any).__test.getDocument().children[i]?.raw ?? '') as string,
		blockIndex
	);
	const inBlock = raw.indexOf(widget.source);
	const inDoc = before.indexOf(widget.source);
	if (inBlock < 0 || inDoc < 0) {
		throw new Error(`[${ctx.label}] no ${JSON.stringify(widget.source)} to compose beside`);
	}
	const past = widget.side === 'after' ? widget.source.length : 0;
	await editor.focusBlock(blockIndex, inBlock + past);
	const drawn = await page.locator(widget.selector).count();
	if (drawn === 0) throw new Error(`[${ctx.label}] no ${widget.selector} draws to compose beside`);

	for (const update of composition.updates) {
		await ime.compose(update);
		if ((await editor.bridge.getSource()) !== before) {
			throw new Error(`[${ctx.label}] the source changed mid-composition beside a widget`);
		}
	}
	await ime.commit(composition.commit);
	const at = inDoc + past;
	const expected = before.slice(0, at) + composition.commit + before.slice(at);
	await editor.bridge.waitForSourceEquals(expected);
	await editor.waitForRenderFlush();
	const after = await page.locator(widget.selector).count();
	if (after !== drawn) {
		throw new Error(`[${ctx.label}] ${drawn} widgets drew before the composition, ${after} after`);
	}
	tracker.resync(expected);
}
