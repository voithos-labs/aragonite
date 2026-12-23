import { actThenResync, settleTypedSource, type SimContext } from '../invariants';
import { textRunCenter, textRunEnd } from '../../text-runs';
import { clickModeToggle } from '../../mode-switch';
import { edgeKey } from '../../platform-keys';

/**
 * Live-mode editing gestures. Each switches into live mode through the header toggle, drives one
 * live-only rule with real keys, and undoes it, so the bytes end up as they were and a note can run
 * it mid-session. Live mode shows no delimiters, so the source is the one witness that the rule
 * fired.
 */

const CARD = '[data-link-card]';

export type LiveFormat = 'strong' | 'strikethrough' | 'inlineCode';

const FORMAT_CHORD: Record<LiveFormat, string> = {
	strong: 'ControlOrMeta+b',
	strikethrough: 'ControlOrMeta+Shift+X',
	inlineCode: 'ControlOrMeta+e'
};

const FORMAT_DELIMITER: Record<LiveFormat, string> = {
	strong: '**',
	strikethrough: '~~',
	inlineCode: '`'
};

// ── The mode envelope ───────────────────────────────────────────────────────

/** Switch into live mode, run, switch back. The toggle is a real click both ways, and the source
 *  must come back byte for byte the same, whatever the rule in between did. */
async function inLiveMode(ctx: SimContext, run: () => Promise<void>): Promise<void> {
	const { page, editor, tracker } = ctx;
	// Gives this gesture's edit its own undo entry, so the single undo it closes with reverses
	// exactly that rather than reaching back into whatever was typed before.
	await editor.endTypingBatch();
	const before = await editor.bridge.getSource();
	await clickModeToggle(page, 'live');
	try {
		await run();
	} finally {
		await clickModeToggle(page, 'live');
	}
	await editor.bridge.waitForSourceEquals(before, 3000);
	tracker.resync(before);
}

// ── Gestures ────────────────────────────────────────────────────────────────

/** Select `word` and toggle a mark over it: the bytes are written at once, as their own undo
 *  entry. The same shortcut with no selection waits instead and writes nothing. */
export async function liveToggleFormat(
	ctx: SimContext,
	blockIndex: number,
	word: string,
	format: LiveFormat
): Promise<void> {
	await inLiveMode(ctx, async () => {
		const before = await ctx.editor.bridge.getSource();
		await selectWord(ctx, blockIndex, word);
		await ctx.page.keyboard.press(FORMAT_CHORD[format]);
		await ctx.editor.bridge.waitForSourceWith((s, prev) => s !== prev, before);

		const fence = FORMAT_DELIMITER[format];
		const wrapped = `${fence}${word}${fence}`;
		const after = await ctx.editor.bridge.getSource();
		if (!after.includes(wrapped)) {
			throw new Error(
				`[${ctx.label}] live ${format} toggle did not wrap the selection.\n` +
					`EXPECTED to contain: ${JSON.stringify(wrapped)}\nACTUAL: ${JSON.stringify(after)}`
			);
		}
		await undoOnceTo(ctx, before, `live ${format} toggle`);
	});
}

/** Backspace at the end of a construct's text takes the character the user sees, never the
 *  delimiter behind it, which is the byte the browser's own editing would have taken. */
export async function liveEdgeBackspace(
	ctx: SimContext,
	blockIndex: number,
	content: string
): Promise<void> {
	await inLiveMode(ctx, async () => {
		const before = await ctx.editor.bridge.getSource();
		const raw = await blockRaw(ctx, blockIndex);
		await seatCaret(ctx, blockIndex, indexOfIn(ctx, raw, content) + content.length);
		await ctx.page.keyboard.press('Backspace');
		await ctx.editor.bridge.waitForSourceWith((s, prev) => s !== prev, before);

		const shortened = content.slice(0, -1);
		const after = await ctx.editor.bridge.getSource();
		if (!after.includes(shortened) || after.includes(content)) {
			throw new Error(
				`[${ctx.label}] live edge Backspace did not take the last content character.
` +
					`EXPECTED ${JSON.stringify(content)} to become ${JSON.stringify(shortened)}
` +
					`ACTUAL: ${JSON.stringify(after)}`
			);
		}
		await undoOnceTo(ctx, before, 'live edge Backspace');
	});
}

/** A letter at the end of a construct's text types inside it; one ArrowRight moves the caret past
 *  the next visible character, and a letter there lands outside the hidden `closer`. */
export async function liveRichTextEdge(
	ctx: SimContext,
	blockIndex: number,
	content: string,
	closer: string
): Promise<void> {
	await inLiveMode(ctx, async () => {
		const { page, editor } = ctx;
		const before = await editor.bridge.getSource();
		const end = await textRunEnd(page, content);
		const typeQ = async (want: string, where: string) => {
			await editor.typeSlowly('Q');
			try {
				await editor.bridge.waitForSourceContains(want);
			} catch {
				throw new Error(
					`[${ctx.label}] the letter ${where} did not land where the edge rule puts it.
` +
						`EXPECTED block ${blockIndex} to contain: ${JSON.stringify(want)}
` +
						`ACTUAL: ${JSON.stringify(await blockRaw(ctx, blockIndex))}`
				);
			}
		};

		await page.mouse.click(end.x, end.y);
		await editor.waitForRenderFlush();
		await typeQ(`${content}Q${closer}`, 'at the end of the construct');
		await undoOnceTo(ctx, before, 'live rich-text edge, inside');

		await page.mouse.click(end.x, end.y);
		await editor.waitForRenderFlush();
		const at = await caretOffset(ctx);
		await page.keyboard.press('ArrowRight');
		await editor.waitForRenderFlush();
		if ((await caretOffset(ctx)) === at) {
			throw new Error(`[${ctx.label}] ArrowRight at the construct's end left the caret at ${at}`);
		}
		const raw = await blockRaw(ctx, blockIndex);
		const next = raw[indexOfIn(ctx, raw, `${content}${closer}`) + content.length + closer.length];
		await typeQ(`${content}${closer}${next}Q`, 'after one ArrowRight');
		await undoOnceTo(ctx, before, 'live rich-text edge, outside');
	});
}

/** Backspace at the start of a heading's text drops the `# ` prefix, which live mode does not
 *  show, before merging anything: demoting comes first, and only where the prefix is hidden. */
export async function liveDemoteHeading(ctx: SimContext, blockIndex: number): Promise<void> {
	await inLiveMode(ctx, async () => {
		const before = await ctx.editor.bridge.getSource();
		const raw = await blockRaw(ctx, blockIndex);
		if (!raw.startsWith('#')) {
			throw new Error(`[${ctx.label}] block ${blockIndex} is not an ATX heading: ${raw}`);
		}
		await ctx.editor.clickBlock(blockIndex);
		await ctx.page.keyboard.press(edgeKey('lineStart'));
		await ctx.editor.waitForRenderFlush();
		await ctx.page.keyboard.press('Backspace');
		await ctx.editor.bridge.waitForSourceWith((s, prev) => s !== prev, before);

		const demoted = await blockRaw(ctx, blockIndex);
		if (demoted.startsWith('#')) {
			throw new Error(
				`[${ctx.label}] the first Backspace did not demote the heading: ${JSON.stringify(demoted)}`
			);
		}
		await undoOnceTo(ctx, before, 'live heading demote');
	});
}

/** Enter where Home leaves the caret on a heading whose text opens with hidden markers moves the
 *  whole heading down, markers and all, as on a plain heading. */
export async function liveEnterAtMarkedHeading(ctx: SimContext, blockIndex: number): Promise<void> {
	await inLiveMode(ctx, async () => {
		const before = await ctx.editor.bridge.getSource();
		const raw = await blockRaw(ctx, blockIndex);
		if (!/^#+ [*_`~[]/.test(raw)) {
			throw new Error(
				`[${ctx.label}] block ${blockIndex} is no heading opening with markers: ${raw}`
			);
		}
		await ctx.editor.clickBlock(blockIndex);
		await ctx.page.keyboard.press(edgeKey('lineStart'));
		await ctx.editor.waitForRenderFlush();
		await ctx.page.keyboard.press('Enter');
		await ctx.editor.bridge.waitForSourceWith((s, prev) => s !== prev, before);

		const moved = await blockRaw(ctx, blockIndex + 1);
		if (moved !== raw) {
			throw new Error(
				`[${ctx.label}] Enter at the heading's start did not move it down whole.\n` +
					`EXPECTED block ${blockIndex + 1}: ${JSON.stringify(raw)}\nACTUAL: ${JSON.stringify(moved)}`
			);
		}
		await undoOnceTo(ctx, before, 'live Enter at a marked heading');
	});
}

/** Enter inside the `**` pair that `content` sits in closes it and opens it again, so both
 *  halves are balanced; the other modes split the line byte for byte instead. */
export async function liveSplitInsideConstruct(
	ctx: SimContext,
	blockIndex: number,
	content: string
): Promise<void> {
	await inLiveMode(ctx, async () => {
		const { page, editor } = ctx;
		const before = await editor.bridge.getSource();
		const raw = await blockRaw(ctx, blockIndex);
		// Cut inside the first word: a half that starts or ends with a space is not emphasis, so the
		// editor would move the space out and write different halves than the ones checked below.
		const cut = 2;
		if (content.length < 4 || /\s/.test(content.slice(0, cut + 1))) {
			throw new Error(`[${ctx.label}] split content must open with a word of 3+ characters`);
		}
		await seatCaret(ctx, blockIndex, indexOfIn(ctx, raw, content) + cut);

		const hostsBefore = await page.evaluate(() => document.querySelectorAll('.block-host').length);
		await page.keyboard.press('Enter');
		await editor.waitForBlockHostCount(hostsBefore + 1);

		const after = await editor.bridge.getSource();
		const opener = `**${content.slice(0, cut)}**`;
		const closer = `**${content.slice(cut)}**`;
		if (!after.includes(opener) || !after.includes(closer)) {
			throw new Error(
				`[${ctx.label}] the live split left an unbalanced construct.\n` +
					`EXPECTED both ${JSON.stringify(opener)} and ${JSON.stringify(closer)}\n` +
					`ACTUAL: ${JSON.stringify(after)}`
			);
		}
		await undoOnceTo(ctx, before, 'live split inside a construct');
	});
}

/**
 * The `#` creates a marker and changes the block's kind, so that keystroke resyncs; the text
 * after it is appended and predicted byte for byte.
 */
export async function liveTypeHeadingOpener(
	ctx: SimContext,
	blockIndex: number,
	text: string
): Promise<void> {
	await typedOpener(ctx, blockIndex, async () => {
		await mintOpener(ctx, '#', 'heading');
		for (const ch of ` ${text}`) {
			await ctx.editor.typeSlowly(ch);
			await settleTypedSource(ctx, ctx.tracker.appendChar(ch));
		}
	});
}

/**
 * Creating the fence puts the caret before the closing line it opens, which the expected answer
 * cannot predict, so the info string waits for its line and resyncs.
 */
export async function liveTypeFenceOpener(
	ctx: SimContext,
	blockIndex: number,
	info: string
): Promise<void> {
	await typedOpener(ctx, blockIndex, async () => {
		await actThenResync(ctx, () => ctx.editor.typeSlowly('```'));
		// The completed fence opens its language picker, which keeps the keys until Enter writes
		// the info string and puts the caret back in the body.
		await ctx.page.locator('.code-lang-picker input').waitFor({ state: 'visible' });
		await ctx.page.keyboard.type(info);
		await ctx.page.keyboard.press('Enter');
		await ctx.editor.bridge.waitForSourceContains('```' + info);
		await settleMint(ctx, 'fencedCode', 'typing "```"');
		ctx.tracker.resync(await ctx.editor.bridge.getSource());
	});
}

/**
 * A table header row typed onto a new line, completed by Enter. No keystroke in the row creates
 * anything, so every byte of it is predicted; the Enter builds the table, and is the one resync.
 */
export async function liveTypeTableOpener(
	ctx: SimContext,
	blockIndex: number,
	cells: string[]
): Promise<void> {
	await typedOpener(ctx, blockIndex, async () => {
		for (const ch of `| ${cells.join(' | ')} |`) {
			await ctx.editor.typeSlowly(ch);
			await settleTypedSource(ctx, ctx.tracker.appendChar(ch));
		}
		await actThenResync(ctx, () => ctx.page.keyboard.press('Enter'));
		await settleMint(ctx, 'table', 'completing a header row');
	});
}

/** Backspace at a block's start puts the caret at the join, where the next typed byte lands
 *  (G2.12); `seamBefore` and `seamAfter` are the bytes the caller knows sit on either side. */
export async function liveMergeLanding(
	ctx: SimContext,
	blockIndex: number,
	seamBefore: string,
	seamAfter: string
): Promise<void> {
	await inLiveMode(ctx, async () => {
		const { page, editor } = ctx;
		const before = await editor.bridge.getSource();
		await seatCaret(ctx, blockIndex, 0);
		const hostsBefore = await page.evaluate(() => document.querySelectorAll('.block-host').length);
		await page.keyboard.press('Backspace');
		await editor.waitForBlockHostCount(hostsBefore - 1);
		const merged = await editor.bridge.getSource();

		await editor.typeSlowly('Q');
		const probe = `${seamBefore}Q${seamAfter}`;
		await editor.bridge.waitForSourceContains(probe);

		await editor.undo();
		await editor.bridge.waitForSourceEquals(merged, 3000);
		await editor.undo();
		await editor.bridge.waitForSourceEquals(before, 3000);
	});
}

/** Home in a list item goes through the editor's own caret placement, landing at the item's first
 *  allowed offset. `itemText` must be the start of the item's content. */
export async function liveListHomeSeat(ctx: SimContext, itemText: string): Promise<void> {
	await inLiveMode(ctx, async () => {
		const { page, editor } = ctx;
		const before = await editor.bridge.getSource();
		await clickText(ctx, itemText.split(' ')[0]);
		await page.keyboard.press(edgeKey('lineEnd'));
		await editor.waitForRenderFlush();
		await page.keyboard.press(edgeKey('lineStart'));
		await editor.waitForRenderFlush();
		const at = await caretOffset(ctx);
		if (at !== 0) {
			throw new Error(`[${ctx.label}] Home in the list item placed at ${at}, not the start`);
		}

		await editor.typeSlowly('Q');
		await editor.bridge.waitForSourceContains(`Q${itemText}`);
		await undoOnceTo(ctx, before, 'live list-item Home seat');
	});
}

/** Extending a selection into a table opens the cell it ends in and puts the caret there (G2.12);
 *  the extend and its collapse move no bytes. */
export async function liveExtendIntoTablePark(ctx: SimContext): Promise<void> {
	await inLiveMode(ctx, async () => {
		const { page, editor } = ctx;
		const before = await editor.bridge.getSource();
		const { proseIndex, tableIndex } = await proseAboveTable(ctx);
		await editor.clickBlock(proseIndex);
		await page.keyboard.press(edgeKey('lineEnd'));
		await editor.waitForRenderFlush();

		let entered = false;
		for (let i = 0; i < 3 && !entered; i++) {
			await page.keyboard.press('Shift+ArrowDown');
			await editor.waitForRenderFlush();
			entered = (await editor.bridge.getSelectionPaths())?.focus.path[0] === tableIndex;
		}
		if (!entered || !(await editor.bridge.ownsRange())) {
			throw new Error(`[${ctx.label}] the extend never reached the table's cell endpoint`);
		}

		await page.keyboard.press('Escape');
		await editor.waitForRenderFlush();
		const after = await editor.bridge.getSource();
		if (after !== before) {
			throw new Error(
				`[${ctx.label}] the extend-and-collapse moved bytes.\n` +
					`BEFORE: ${JSON.stringify(before)}\nAFTER:  ${JSON.stringify(after)}`
			);
		}
	});
}

/** The first table and the prose block directly above it, or a loud failure. */
async function proseAboveTable(
	ctx: SimContext
): Promise<{ proseIndex: number; tableIndex: number }> {
	const found = await ctx.page.evaluate(() => {
		const children = (window as any).__test.getDocument().children as { kind: string }[];
		const tableIndex = children.findIndex((c) => c.kind === 'table');
		const above = children[tableIndex - 1]?.kind;
		return { tableIndex, above };
	});
	if (found.tableIndex < 1 || !['paragraph', 'heading'].includes(found.above ?? '')) {
		throw new Error(`[${ctx.label}] no prose leaf directly above a table to extend from`);
	}
	return { proseIndex: found.tableIndex - 1, tableIndex: found.tableIndex };
}

/** A click on a rendered link opens its card, the only way live mode shows a destination, and
 *  Enter in the field rewrites those bytes as one undo entry. */
export async function liveLinkCardEdit(
	ctx: SimContext,
	linkText: string,
	url: string
): Promise<void> {
	await inLiveMode(ctx, async () => {
		const { page, editor } = ctx;
		const before = await editor.bridge.getSource();

		await clickText(ctx, linkText);
		await page.locator(CARD).waitFor({ state: 'visible', timeout: 5000 });
		const field = page.locator(`${CARD} input[aria-label="Link URL"]`);
		await field.click();
		await page.keyboard.press('ControlOrMeta+a');
		await page.keyboard.type(url);
		await page.keyboard.press('Enter');
		await editor.bridge.waitForSourceContains(url);

		await undoOnceTo(ctx, before, 'live link-card commit');
	});
}

/** A click on a rendered link opens its card, and Enter in the Text field gives the link a new
 *  text, spaces and all, keeping its destination, as one undo entry. */
export async function liveLinkRetitle(
	ctx: SimContext,
	linkText: string,
	text: string
): Promise<void> {
	await inLiveMode(ctx, async () => {
		const { page, editor } = ctx;
		const before = await editor.bridge.getSource();

		await clickText(ctx, linkText);
		await page.locator(CARD).waitFor({ state: 'visible', timeout: 5000 });
		const field = page.locator(`${CARD} input[aria-label="Link text"]`);
		await field.click();
		await page.keyboard.press('ControlOrMeta+a');
		await page.keyboard.type(text);
		await page.keyboard.press('Enter');
		await editor.bridge.waitForSourceContains(`[${text}](`);

		await undoOnceTo(ctx, before, 'live link retitle');
	});
}

// ── Internal ────────────────────────────────────────────────────────────────

/**
 * Typing batches on elapsed time, so the number of undo entries the typing spent is measured
 * rather than assumed.
 */
async function typedOpener(
	ctx: SimContext,
	blockIndex: number,
	run: () => Promise<void>
): Promise<void> {
	await inLiveMode(ctx, async () => {
		const { page, editor, tracker } = ctx;
		const depth = await ctx.editor.bridge.getUndoDepth();
		const before = await editor.bridge.getSource();
		await editor.clickBlock(blockIndex);
		await page.keyboard.press(edgeKey('lineEnd'));
		await editor.waitForRenderFlush();
		const hosts = await page.evaluate(() => document.querySelectorAll('.block-host').length);
		await page.keyboard.press('Enter');
		await editor.waitForBlockHostCount(hosts + 1);
		tracker.resync(await editor.bridge.getSource());

		await run();

		// An entry the typing left with no net change is no undo step, so the bytes can come back early.
		let spent = (await ctx.editor.bridge.getUndoDepth()) - depth;
		for (; spent > 0 && (await editor.bridge.getSource()) !== before; spent--) {
			await editor.undo();
			await editor.waitForRenderFlush();
		}
	});
}

/** The keystrokes that create a block's own markers. */
async function mintOpener(ctx: SimContext, opener: string, kind: string): Promise<void> {
	await actThenResync(ctx, () => ctx.editor.typeSlowly(opener));
	await settleMint(ctx, kind, `typing ${JSON.stringify(opener)}`);
}

/** The change of kind is the editor's own, so this waits for it, checks the keystroke caused it,
 *  and resyncs instead of predicting. */
async function settleMint(ctx: SimContext, kind: string, what: string): Promise<void> {
	const { editor, tracker } = ctx;
	await editor.waitForRenderFlush();
	const at = (await editor.bridge.getSelectionPaths())?.focus.path[0] ?? -1;
	const minted = at < 0 ? null : await editor.bridge.getBlockKind(at);
	if (minted !== kind) {
		throw new Error(
			`[${ctx.label}] ${what} created ${minted}, not ${kind}.
` + `SOURCE: ${JSON.stringify(await editor.bridge.getSource())}`
		);
	}
	tracker.resync(await editor.bridge.getSource());
}

/** The rule wrote one undo entry (`docs/design/live-mode.md` § 5. What does not change), so one
 *  undo both checks that and puts the bytes back. */
async function undoOnceTo(ctx: SimContext, before: string, what: string): Promise<void> {
	await ctx.editor.undo();
	try {
		await ctx.editor.bridge.waitForSourceEquals(before, 3000);
	} catch {
		throw new Error(
			`[${ctx.label}] ${what}: one undo did not restore the bytes.\n` +
				`EXPECTED: ${JSON.stringify(before)}\n` +
				`ACTUAL:   ${JSON.stringify(await ctx.editor.bridge.getSource())}`
		);
	}
}

async function blockRaw(ctx: SimContext, blockIndex: number): Promise<string> {
	const raw = await ctx.page.evaluate(
		(i) => (window as any).__test.getDocument().children[i]?.raw ?? null,
		blockIndex
	);
	if (typeof raw !== 'string') throw new Error(`[${ctx.label}] no block at index ${blockIndex}`);
	return raw;
}

function indexOfIn(ctx: SimContext, raw: string, needle: string): number {
	const at = raw.indexOf(needle);
	if (at < 0) throw new Error(`[${ctx.label}] ${JSON.stringify(needle)} not in ${raw}`);
	return at;
}

async function caretOffset(ctx: SimContext): Promise<number> {
	return (await ctx.editor.bridge.getSelectionPaths())?.focus.offset ?? -1;
}

/**
 * A click lands near the target and arrow keys walk the caret exactly onto it: a hidden run has
 * no box on screen, so a pixel maps to an offset only approximately.
 */
async function seatCaret(ctx: SimContext, blockIndex: number, offset: number): Promise<void> {
	await ctx.editor.clickBlockAtPath([blockIndex], offset);
	for (let i = 0; i < 24; i++) {
		const at = await caretOffset(ctx);
		if (at === offset) return;
		await ctx.page.keyboard.press(at < offset ? 'ArrowRight' : 'ArrowLeft');
		await ctx.editor.waitForRenderFlush();
	}
	throw new Error(
		`[${ctx.label}] could not put the caret at ${offset} in block ${blockIndex} ` +
			`(stopped at ${await caretOffset(ctx)})`
	);
}

/** Every byte of a plain word is on screen, so one Shift+ArrowRight per character is exact. */
async function selectWord(ctx: SimContext, blockIndex: number, word: string): Promise<void> {
	const raw = await blockRaw(ctx, blockIndex);
	await seatCaret(ctx, blockIndex, indexOfIn(ctx, raw, word));
	for (let i = 0; i < word.length; i++) await ctx.page.keyboard.press('Shift+ArrowRight');
	await ctx.editor.waitForRenderFlush();
}

/** Click the middle of a painted phrase, found in the text the mode shows rather than worked out
 *  from a raw offset: a hidden run of text measures to nothing, so that pixel would miss. */
async function clickText(ctx: SimContext, phrase: string): Promise<void> {
	const point = await textRunCenter(ctx.page, phrase);
	await ctx.page.mouse.click(point.x, point.y);
	await ctx.editor.waitForRenderFlush();
}
