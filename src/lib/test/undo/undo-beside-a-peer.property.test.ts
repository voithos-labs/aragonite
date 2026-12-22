// @vitest-environment jsdom
// Two editors kept in step by a host relay, a third person writing into either, and random keys,
// pastes, formats, undos and redos on both: the texts converge, no undo or redo takes a letter
// someone else wrote or brings back one they deleted, and undoing everything leaves the start.
// Each letter is drawn once from its writer's own alphabet, so a letter names who wrote it.
// Miss-analysis: the undo properties ran one editor nobody else wrote to, so no generator could
// put a peer's write inside an entry.

import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import type { EditorInstance } from '#lib/editor-props.js';
import type { Change } from '#lib/core/change.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import {
	deleteBy,
	dispatchPaste,
	insertBy,
	pressHardwareKey
} from '#lib/test/harness/insertion-routes.js';
import { takeDevWarns } from '#lib/test/support/warn-gate.js';
import { freshOrFixedSeed } from '../invariants/arbitraries/property-seed';
import { SYNTAX_PLUGINS } from '../behavior/corpus';

beforeAll(installLayoutStubs);
afterEach(async () => {
	await destroyMountedEditors();
	expect(takeDevWarns()).toEqual([]);
});

const PARAMS = { numRuns: 25, seed: freshOrFixedSeed(20261222) } as const;

/* ---- Letters ---- */

/** One alphabet a writer draws from, a letter at a time, never the same twice. */
function alphabet(from: number): () => string {
	let next = from;
	return () => String.fromCodePoint(next++);
}

const KINDS = { doc: 0x3b1, a: 0x400, b: 0xac00, peer: 0x1f600 } as const;
type Writer = keyof typeof KINDS;

/** Who wrote `letter`, or null for a marker, a digit or a line break. */
function writerOf(letter: string): Writer | null {
	const code = letter.codePointAt(0)!;
	if (code >= 0x1f600 && code < 0x1f650) return 'peer';
	if (code >= 0xac00 && code < 0xd7a4) return 'b';
	if (code >= 0x400 && code < 0x500) return 'a';
	if ((code >= 0x3b1 && code < 0x3ca) || (code >= 0x4e00 && code < 0x4e40)) return 'doc';
	return null;
}

const lettersOf = (text: string) => [...text].filter((ch) => writerOf(ch) !== null);

/* ---- The document ---- */

/** Paragraphs, a bulleted and a numbered list, each line a run of the document's own letters. */
const arbSource = fc
	.array(fc.constantFrom('p', 'p', '-', '1.'), { minLength: 2, maxLength: 4 })
	.chain((kinds) =>
		fc.tuple(
			fc.constant(kinds),
			fc.array(fc.integer({ min: 1, max: 3 }), { minLength: 12, maxLength: 12 })
		)
	)
	.map(([kinds, sizes]) => {
		let next = 0;
		// Greek, then a few CJK ideographs past the Greek run, so the text holds both.
		const letter = () => String.fromCodePoint(next < 20 ? 0x3b1 + next++ : 0x4e00 + next++);
		const line = (i: number) => Array.from({ length: sizes[i % sizes.length] }, letter).join('');
		let at = 0;
		return kinds
			.map((kind) => {
				if (kind === 'p') return line(at++) + '\n';
				const items = [line(at++), line(at++)];
				return items.map((item, i) => (kind === '-' ? '- ' : `${i + 1}. `) + item + '\n').join('');
			})
			.join('\n');
	});

/* ---- Operations ---- */

const side = fc.constantFrom<'a' | 'b'>('a', 'b');
const place = fc.double({ min: 0, max: 0.999, noNaN: true });

type Op =
	| { t: 'type' | 'paste'; on: 'a' | 'b'; at: number; n: number }
	| { t: 'delete'; on: 'a' | 'b'; at: number; n: number; key: 'Backspace' | 'Delete' }
	| { t: 'enter' | 'tab' | 'untab'; on: 'a' | 'b'; at: number }
	| { t: 'over' | 'bold'; on: 'a' | 'b'; at: number; n: number }
	| { t: 'undo' | 'redo' | 'undoRedo'; on: 'a' | 'b' }
	| { t: 'peer'; on: 'a' | 'b'; writes: { at: number; n: number; erase: boolean }[] };

const arbOp: fc.Arbitrary<Op> = fc.oneof(
	fc.record({
		t: fc.constantFrom('type', 'paste'),
		on: side,
		at: place,
		n: fc.integer({ min: 1, max: 3 })
	}),
	fc.record({
		t: fc.constant('delete'),
		on: side,
		at: place,
		n: fc.integer({ min: 1, max: 3 }),
		key: fc.constantFrom('Backspace', 'Delete')
	}),
	fc.record({ t: fc.constantFrom('enter', 'tab', 'untab'), on: side, at: place }),
	fc.record({
		t: fc.constantFrom('over', 'bold'),
		on: side,
		at: place,
		n: fc.integer({ min: 1, max: 2 })
	}),
	fc.record({ t: fc.constantFrom('undo', 'undo', 'undo', 'redo', 'redo', 'undoRedo'), on: side }),
	fc.record({
		t: fc.constant('peer'),
		on: side,
		writes: fc.array(
			fc.record({ at: place, n: fc.integer({ min: 1, max: 2 }), erase: fc.boolean() }),
			{
				minLength: 1,
				maxLength: 3
			}
		)
	})
) as fc.Arbitrary<Op>;

/* ---- The page ---- */

const RELAY = { relay: true };
const PEER = { peer: true };

interface Side {
	name: 'a' | 'b';
	editor: MountedEditor<EditorTestSurface>;
	handle: EditorInstance;
	next: () => string;
}

async function mounted(source: string, name: 'a' | 'b'): Promise<Side> {
	const editor = await mountSettled<EditorTestSurface>({ source, plugins: SYNTAX_PLUGINS });
	const handle = editor.instance as unknown as EditorInstance;
	return { name, editor, handle, next: alphabet(KINDS[name]) };
}

/** Two editors relayed as `/test/collab` relays them. */
async function pair(source: string) {
	const a = await mounted(source, 'a');
	const b = await mounted(source, 'b');
	a.handle.on(
		'edit',
		(e) => void (e.origin !== RELAY && b.handle.applyChanges(e.changes, { origin: RELAY }))
	);
	b.handle.on(
		'edit',
		(e) => void (e.origin !== RELAY && a.handle.applyChanges(e.changes, { origin: RELAY }))
	);
	return { a, b };
}

const settle = async (...sides: Side[]) => {
	for (const s of sides) await s.editor.settle();
};

/** The bytes beside a letter `who` may take, as caret places: before it and after it. */
function places(text: string, may: (w: Writer | null) => boolean): number[] {
	const out: number[] = [];
	let at = 0;
	for (const ch of text) {
		if (may(writerOf(ch))) out.push(at, at + ch.length);
		at += ch.length;
	}
	return out;
}

const pick = <T>(list: readonly T[], at: number): T | undefined =>
	list[Math.floor(at * list.length)];

/** The run of `n` letters `may` allows from byte `at`, forward or back, as a range; null when none. */
function run(
	text: string,
	at: number,
	n: number,
	back: boolean,
	may: (w: Writer | null) => boolean
) {
	const letters = back ? [...text.slice(0, at)].reverse() : [...text.slice(at)];
	let bytes = 0;
	for (const ch of letters.slice(0, n)) {
		if (!may(writerOf(ch))) break;
		bytes += ch.length;
	}
	if (bytes === 0) return null;
	return back ? { from: at - bytes, to: at } : { from: at, to: at + bytes };
}

async function caretAt(s: Side, from: number, to = from): Promise<HTMLElement | null> {
	// jsdom has no layout to scroll the selection into view, so the answer is false even when it lands.
	await s.handle.select({ anchor: from, head: to });
	await settle(s);
	const el = document.activeElement;
	return el instanceof HTMLElement && s.editor.target.contains(el) ? el : null;
}

/** Runs `op` on side `s`, writing letters from its alphabet; the peer writes into `s` as a host
 *  would hand it another person's changes. */
async function perform(op: Op, s: Side, peer: () => string): Promise<void> {
	const text = s.editor.source();
	const own = (w: Writer | null) => w === 'doc' || w === s.name;
	switch (op.t) {
		case 'type':
		case 'paste': {
			const el = await caretAt(
				s,
				pick(
					places(text, (w) => w !== null),
					op.at
				) ?? 0
			);
			if (!el) return;
			const letters = Array.from({ length: op.n }, s.next).join('');
			if (op.t === 'type') await insertBy('soft key', el, letters);
			else dispatchPaste(el, letters);
			return;
		}
		case 'delete': {
			const at = pick(places(text, own), op.at);
			const range = at === undefined ? null : run(text, at, op.n, op.key === 'Backspace', own);
			if (!range) return;
			const el = await caretAt(s, op.key === 'Backspace' ? range.to : range.from);
			for (let i = 0; el && i < [...text.slice(range.from, range.to)].length; i++)
				await deleteBy(el, op.key);
			return;
		}
		case 'enter':
		case 'tab':
		case 'untab': {
			// Shift+Tab beside an empty item breaks the list with no peer at all, so it isn't pressed there.
			if (op.t !== 'enter' && /^ *(?:-|\d+\.) *$/m.test(text)) return;
			const el = await caretAt(
				s,
				pick(
					places(text, (w) => w !== null),
					op.at
				) ?? 0
			);
			if (!el) return;
			const key = op.t === 'enter' ? 'Enter' : 'Tab';
			await pressHardwareKey(el, { key, shiftKey: op.t === 'untab' });
			return;
		}
		case 'over':
		case 'bold': {
			const at = pick(places(text, own), op.at);
			const range = at === undefined ? null : run(text, at, op.n, false, own);
			if (!range) return;
			const el = await caretAt(s, range.from, range.to);
			if (!el) return;
			if (op.t === 'over') await insertBy('soft key', el, s.next());
			// Taking part of a bold run back out moves markers past letters, which the pinned row in
			// `undo-beside-a-peer.svelte.test.ts` holds, so the property bolds plain text only.
			else if (!/\*/.test(text.slice(Math.max(0, range.from - 2), range.to + 2)))
				s.handle.run('format.toggleStrong');
			return;
		}
		case 'undo':
		case 'redo':
			s.handle.run(op.t === 'undo' ? 'history.undo' : 'history.redo');
			return;
		case 'undoRedo':
			return;
		case 'peer': {
			const changes: Change[] = [];
			let end = 0;
			for (const write of op.writes) {
				const at = pick(
					places(text, (w) => w !== null),
					write.at
				);
				if (at === undefined || at < end) continue;
				const range = write.erase ? run(text, at, write.n, false, (w) => w !== null) : null;
				if (write.erase && !range) continue;
				changes.push(range ? { ...range, insert: '' } : { from: at, to: at, insert: peer() });
				end = range ? range.to : at;
			}
			if (changes.length > 0) s.handle.applyChanges(changes, { origin: PEER });
		}
	}
}

/* ---- The laws ---- */

describe('undo beside a peer, two editors and a third writer', () => {
	it('converges, never takes or revives another writer’s letter, and undoes back to the start', async () => {
		await fc.assert(
			fc.asyncProperty(
				arbSource,
				fc.array(arbOp, { minLength: 6, maxLength: 20 }),
				async (source, ops) => {
					const { a, b } = await pair(source);
					const peer = alphabet(KINDS.peer);
					// Who took out each letter that's gone now, and every letter each writer ever took.
					const takenBy = new Map<string, Writer>();
					const everTook: Record<Writer, Set<string>> = {
						a: new Set(),
						b: new Set(),
						peer: new Set(),
						doc: new Set()
					};
					/** Books what one step did to the letters `s` shows, `before` being its letters before. */
					const book = (who: Writer, s: Side, before: string[], undoing: boolean) => {
						const now = lettersOf(s.editor.source());
						const gone = before.filter((ch) => !now.includes(ch));
						const back = now.filter((ch) => !before.includes(ch));
						if (undoing) {
							const mine = (ch: string) => writerOf(ch) === who || writerOf(ch) === 'doc';
							expect(
								gone.filter((ch) => !mine(ch)),
								'peer safe: took another writer’s letter'
							).toEqual([]);
							expect(
								back.filter((ch) => !mine(ch) || takenBy.get(ch) !== who),
								'peer safe: revived a letter someone else deleted'
							).toEqual([]);
						}
						for (const ch of back) takenBy.delete(ch);
						for (const ch of gone) {
							takenBy.set(ch, who);
							everTook[who].add(ch);
						}
					};
					for (const op of ops) {
						const s = op.on === 'a' ? a : b;
						const before = lettersOf(s.editor.source());
						if (op.t === 'undoRedo') {
							// Only the editor that has focus holds a selection to put back, and the law is the trail's: an
							// entry no peer's write moved installs its snapshot as it always has.
							const focused =
								s.editor.target.contains(document.activeElement) &&
								!!s.editor.instance.__test.getUndoStack().undo.at(-1)?.trail?.moved;
							const selection = s.editor.instance.__test.getPathSelection();
							const was = s.editor.source();
							s.handle.run('history.undo');
							await settle(a, b);
							// With nothing to undo there's nothing for the redo to take back.
							if (s.editor.source() === was) continue;
							s.handle.run('history.redo');
							await settle(a, b);
							expect(lettersOf(s.editor.source()), 'redo inverse').toEqual(before);
							if (focused)
								expect(
									s.editor.instance.__test.getPathSelection(),
									'redo inverse: selection'
								).toEqual(selection);
							continue;
						}
						await perform(op, s, peer);
						await settle(a, b, a);
						expect(takeDevWarns(), `${op.t} left a dev warning`).toEqual([]);
						expect(b.editor.source(), 'converge').toBe(a.editor.source());
						book(op.t === 'peer' ? 'peer' : op.on, s, before, op.t === 'undo' || op.t === 'redo');
					}
					for (const s of [a, b]) {
						for (let i = 0; i < 60 && s.handle.can('history.undo'); i++) {
							const before = lettersOf(s.editor.source());
							s.handle.run('history.undo');
							await settle(a, b);
							book(s.name, s, before, true);
						}
						const { name } = s;
						const left = lettersOf(s.editor.source());
						expect(
							left.filter((ch) => writerOf(ch) === name),
							`own restore: ${name}'s letters left`
						).toEqual([]);
						const lost = [...takenBy].filter(([ch, who]) => who === name && writerOf(ch) === 'doc');
						expect(lost, `own restore: ${name} didn't bring back what it deleted`).toEqual([]);
						// A letter someone else took out and put back is their text where it now stands.
						const others = (ch: string) =>
							(['a', 'b', 'peer'] as const).some((who) => who !== name && everTook[who].has(ch));
						const docLetters = left.filter((ch) => writerOf(ch) === 'doc' && !others(ch));
						expect(docLetters, 'own restore: the document’s letters keep their order').toEqual(
							lettersOf(source).filter((ch) => docLetters.includes(ch))
						);
					}
					await destroyMountedEditors();
				}
			),
			PARAMS
		);
	}, 600_000);
});

/* ---- The solo differential ---- */

/** A peer's letter written right after a letter of a top-level block the caret isn't in, then
 *  taken out again: the text and the blocks are as they were, but every entry has now been moved. */
async function nullPeerWrite(s: Side): Promise<void> {
	const doc = s.editor.instance.__test.getDocument();
	const caretTop = s.editor.instance.__test.getPathSelection()?.focus.path[0] ?? -1;
	let start = doc.prefix.length;
	for (let i = 0; i < doc.children.length; i++) {
		const text = doc.children[i].leadingTrivia + doc.children[i].raw;
		const letter = [...text].find((ch) => writerOf(ch) !== null);
		if (i !== caretTop && letter) {
			const at = start + text.indexOf(letter) + letter.length;
			s.handle.applyChanges([{ from: at, to: at, insert: '😀' }], { origin: PEER });
			s.handle.applyChanges([{ from: at, to: at + 2, insert: '' }], { origin: PEER });
			await settle(s);
			return;
		}
		start += text.length;
	}
}

const arbSoloOp = arbOp.filter((op) => op.t !== 'peer' && op.t !== 'undoRedo');

describe('undo beside a peer, solo', () => {
	it('takes a moved entry back to the bytes and caret its snapshot would give', async () => {
		await fc.assert(
			fc.asyncProperty(
				arbSource,
				fc.array(arbSoloOp, { minLength: 4, maxLength: 16 }),
				async (source, ops) => {
					const solo = await mounted(source, 'a');
					const moved = await mounted(source, 'a');
					const peer = alphabet(KINDS.peer);
					for (const op of ops) {
						const seen = [];
						for (const s of [solo, moved]) {
							const was = s.editor.source();
							await perform(op, s, peer);
							await settle(s);
							// An undo that installed something puts its caret down; a refused one leaves focus be.
							const installed = (op.t === 'undo' || op.t === 'redo') && s.editor.source() !== was;
							seen.push({
								text: s.editor.source(),
								selection: installed ? s.editor.instance.__test.getPathSelection() : null
							});
							if (s === moved) await nullPeerWrite(s);
						}
						expect(seen[1], `${op.t} with every entry moved`).toEqual(seen[0]);
					}
					await destroyMountedEditors();
				}
			),
			PARAMS
		);
	}, 600_000);
});
