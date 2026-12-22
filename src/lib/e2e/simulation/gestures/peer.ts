import type { SimContext } from '../invariants';

// A person typing while someone else writes into the same document, as a host relaying a peer's
// changes writes them (`applyChanges`, through the editor route's `peerWrite`).

/** Where the peer's word goes: inside the text being typed, or at the start of the document. */
export type PeerPlace = 'inside' | 'top';

/** Types `words` at the end of block `blockIndex` with real keys, a peer's word landing after the
 *  first; one Ctrl+Z takes back exactly the typed text and one Ctrl+Y puts it back. */
export async function typeBesidePeer(
	ctx: SimContext,
	blockIndex: number,
	words: readonly string[],
	peerWord: string,
	place: PeerPlace
): Promise<void> {
	const { page, editor, tracker } = ctx;
	await editor.endTypingBatch();
	const before = await editor.bridge.getSource();
	await editor.focusBlockEnd(blockIndex);
	await editor.typeSlowly(` ${words[0]}`);
	const typed = await editor.bridge.getSource();
	let start = 0;
	while (typed[start] === before[start]) start++;
	// Inside: between the space and the first typed letter, so the typed text sits on both sides.
	const at = place === 'inside' ? start + 1 : 0;
	await page.evaluate(([byte, word]) => (window as any).__test.peerWrite(byte, byte, word), [
		at,
		peerWord
	] as const);
	for (const word of words.slice(1)) await editor.typeSlowly(` ${word}`);
	await editor.waitForRenderFlush();
	const after = await editor.bridge.getSource();
	const kept =
		place === 'inside'
			? before.slice(0, start) + peerWord + before.slice(start)
			: peerWord + before;
	await editor.undo();
	await editor.bridge.waitForSourceEquals(kept, 3000).catch(async () => {
		throw new Error(
			`[${ctx.label}] undo beside a peer took the wrong text.\n` +
				`EXPECTED: ${JSON.stringify(kept)}\nGOT:      ${JSON.stringify(await editor.bridge.getSource())}`
		);
	});
	await editor.redo();
	await editor.bridge.waitForSourceEquals(after, 3000).catch(async () => {
		throw new Error(
			`[${ctx.label}] redo beside a peer did not put the typing back.\n` +
				`EXPECTED: ${JSON.stringify(after)}\nGOT:      ${JSON.stringify(await editor.bridge.getSource())}`
		);
	});
	tracker.resync(after);
}
