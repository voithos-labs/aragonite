// @vitest-environment jsdom
// A pin before a letter stays before it while the letter lives, through random keys, pastes,
// Enters, deletes, undos, redos and a peer's writes. Every letter is drawn once, so one names its
// place; a deleted letter's pin is let go, since an undo brings the letter back without it.
// Miss-analysis: the pin rows are one write each, so none put two kinds of write in a row.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import type { EditorInstance } from '#lib/editor-props.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled
} from '#lib/test/harness/mount-editor.svelte.js';
import {
	deleteBy,
	dispatchPaste,
	insertBy,
	pressHardwareKey
} from '#lib/test/harness/insertion-routes.js';
import { drawEveryCharacter, pinnedAt } from '#lib/test/harness/pinned-place.js';
import { freshOrFixedSeed } from '../../invariants/arbitraries/property-seed';

beforeAll(installLayoutStubs);
beforeEach(drawEveryCharacter);
afterEach(async () => {
	await destroyMountedEditors();
	vi.restoreAllMocks();
});

const PARAMS = { numRuns: 25, seed: freshOrFixedSeed(20261223) } as const;

// Greek letters and emoji, so a letter is one UTF-16 unit or two.
const SOURCE = 'αβγ δε\n\n- ζη\n- θικ\n\n1. λ😀μ\n2. νξ\n\nοπρ\n';
const LETTERS = [...SOURCE].filter((ch) => /[\p{L}\p{Extended_Pictographic}]/u.test(ch));

const where = fc.double({ min: 0, max: 0.999, noNaN: true });
const OPS = [
	'type',
	'paste',
	'enter',
	'backspace',
	'delete',
	'undo',
	'redo',
	'peer',
	'erase'
] as const;
const arbOps = fc.array(fc.record({ t: fc.constantFrom(...OPS), at: where }), {
	minLength: 1,
	maxLength: 8
});

it('stays before its letter while the letter lives', async () => {
	await fc.assert(
		fc.asyncProperty(arbOps, async (ops) => {
			const m = await mountSettled({ source: SOURCE });
			const handle = m.instance as unknown as EditorInstance;
			const pins = new Map(
				LETTERS.map((letter) => {
					const el = document.createElement('i');
					handle.view.pin(el, SOURCE.indexOf(letter));
					return [letter, el] as const;
				})
			);
			let next = 0x4e00;
			const fresh = () => String.fromCodePoint(next++);
			for (const { t, at } of ops) {
				const text = handle.doc.text;
				// A place beside a letter, never between an emoji's two halves.
				const beside = [...text.matchAll(/[\p{L}\p{Extended_Pictographic}]/gu)].flatMap(
					({ index, 0: letter }) => [index, index + letter.length]
				);
				const byte = beside[Math.floor(at * beside.length)] ?? 0;
				if (t === 'undo' || t === 'redo') handle.run(`history.${t}`);
				else if (t === 'peer') handle.applyChanges([{ from: byte, to: byte, insert: fresh() }]);
				else if (t === 'erase') {
					const [letter = ''] = text.slice(byte);
					if (letter.trim()) {
						const to = byte + letter.length;
						handle.applyChanges([{ from: byte, to, insert: '' }]);
					}
				} else {
					await handle.select(byte);
					await m.settle();
					const el = document.activeElement as HTMLElement;
					if (t === 'type') await insertBy('soft key', el, fresh());
					else if (t === 'paste') dispatchPaste(el, fresh() + fresh());
					else if (t === 'enter') await pressHardwareKey(el, { key: 'Enter' });
					else await deleteBy(el, t === 'backspace' ? 'Backspace' : 'Delete');
				}
				await m.settle();
				const now = handle.doc.text;
				for (const [letter, el] of pins) {
					if (!now.includes(letter)) pins.delete(letter);
					else
						expect([letter, pinnedAt(handle, el)]).toEqual([
							letter,
							expect.arrayContaining([now.indexOf(letter)])
						]);
				}
			}
			await m.destroy();
		}),
		PARAMS
	);
}, 60_000);
