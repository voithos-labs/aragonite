/**
 * Keeps "Add to dictionary" words in the browser's localStorage under `key`, and forgets the ones
 * "Remove from dictionary" takes back, for a host with nowhere else to keep them; spread the result
 * into the dictionary's options. Nothing is stored unless a host calls this, and a storage that
 * refuses costs only the change after a reload.
 */

import { wordKey } from './english/english-dictionary';

export function localStorageWords(key: string): {
	words: string[];
	onAddWord: (word: string) => void;
	onRemoveWord: (word: string) => void;
} {
	// One list for the result's life, changed in place, so an editor mounted later starts from it.
	const words = read(key);
	// Storage is read again first, so a word another tab saved meanwhile stays.
	function change(word: string, add: boolean): void {
		const saved = read(key);
		for (const list of [words, saved]) {
			// Every casing goes, as the dictionary accepts them all as one word.
			for (let i = list.length; i--;) if (wordKey(list[i]) === wordKey(word)) list.splice(i, 1);
			if (add) list.push(word);
		}
		try {
			globalThis.localStorage?.setItem(key, JSON.stringify(saved));
		} catch {
			// Full or blocked: the dictionary still holds the change until a reload.
		}
	}
	return {
		words,
		onAddWord: (word) => change(word, true),
		onRemoveWord: (word) => change(word, false)
	};
}

function read(key: string): string[] {
	try {
		const saved: unknown = JSON.parse(globalThis.localStorage?.getItem(key) ?? '[]');
		return Array.isArray(saved) ? saved.filter((word) => typeof word === 'string') : [];
	} catch {
		return [];
	}
}
