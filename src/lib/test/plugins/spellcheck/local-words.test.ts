// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { localStorageWords } from '#packages/spellcheck/src/local-words.js';
import { spellcheck } from '#packages/spellcheck/src/index.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled
} from '#lib/test/harness/mount-editor.svelte.js';
import { paintedMarks } from '#lib/test/harness/painted-marks.js';

const KEY = 'test:spelling';

beforeAll(() => installLayoutStubs());

afterEach(async () => {
	await destroyMountedEditors();
	vi.restoreAllMocks();
	localStorage.clear();
});

describe('localStorageWords', () => {
	it('writes nothing until a word is added', () => {
		const setItem = vi.spyOn(Storage.prototype, 'setItem');
		localStorageWords(KEY);
		expect(setItem).not.toHaveBeenCalled();
	});

	it('hands back the saved words, and keeps an added one beside what another tab saved', () => {
		localStorage.setItem(KEY, JSON.stringify(['aragonite']));
		const kept = localStorageWords(KEY);
		expect(kept.words).toEqual(['aragonite']);
		localStorage.setItem(KEY, JSON.stringify(['aragonite', 'limestone']));
		kept.onAddWord('voithos');
		expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual(['aragonite', 'limestone', 'voithos']);
		kept.onAddWord('voithos');
		expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual(['aragonite', 'limestone', 'voithos']);
	});

	it('reads anything but a list of words as no words', () => {
		localStorage.setItem(KEY, '{not json');
		expect(localStorageWords(KEY).words).toEqual([]);
		localStorage.setItem(KEY, JSON.stringify({ words: ['x'] }));
		expect(localStorageWords(KEY).words).toEqual([]);
		localStorage.setItem(KEY, JSON.stringify(['ok', 3, null]));
		expect(localStorageWords(KEY).words).toEqual(['ok']);
	});

	it('never throws when the storage refuses, reading or writing', () => {
		vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
			throw new Error('blocked');
		});
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new Error('quota');
		});
		const kept = localStorageWords(KEY);
		expect(kept.words).toEqual([]);
		expect(() => kept.onAddWord('catt')).not.toThrow();
	});

	it('forgets a removed word in every casing, from storage and the live list, beside another tab', () => {
		localStorage.setItem(KEY, JSON.stringify(['Tset', 'aragonite']));
		const kept = localStorageWords(KEY);
		const live = kept.words;
		localStorage.setItem(KEY, JSON.stringify(['Tset', 'aragonite', 'limestone']));
		kept.onRemoveWord('tset');
		expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual(['aragonite', 'limestone']);
		expect(live).toEqual(['aragonite']);
		expect(localStorageWords(KEY).words).toEqual(['aragonite', 'limestone']);
	});

	it('forgets a removed word for the page when the storage refuses', () => {
		localStorage.setItem(KEY, JSON.stringify(['catt']));
		const kept = localStorageWords(KEY);
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new Error('quota');
		});
		expect(() => kept.onRemoveWord('catt')).not.toThrow();
		expect(kept.words).toEqual([]);
	});

	// Missed because every row read the words once, at the call; none read them again the way a
	// remounted editor does, so the snapshot never showed.
	it('hands a later reader the words added since', () => {
		const kept = localStorageWords(KEY);
		kept.onAddWord('voithos');
		kept.onAddWord('voithos');
		expect(kept.words).toEqual(['voithos']);
	});

	it('keeps an added word accepted in an editor mounted after it', async () => {
		const kept = localStorageWords(KEY);
		const plugins = [spellcheck(kept)];
		const source = 'A teh and a wrod.\n';
		const first = await mountSettled({ source, plugins });
		// The word list loads on the first check, so the first waves land late.
		await vi.waitFor(
			async () => {
				await first.settle();
				expect(paintedMarks(first, [0], 'spell-overlay')).toEqual(['teh', 'wrod']);
			},
			{ timeout: 20_000 }
		);
		kept.onAddWord('teh');
		await first.destroy();
		const second = await mountSettled({ source, plugins });
		await second.settle();
		expect(paintedMarks(second, [0], 'spell-overlay')).toEqual(['wrod']);
	}, 30_000);
});
