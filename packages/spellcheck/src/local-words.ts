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
	// Each write reads the storage again first, so a word another tab saved meanwhile stays.
	return {
		words,
		onAddWord(word) {
			if (!words.includes(word)) words.push(word);
			const saved = read(key);
			if (!saved.includes(word)) write(key, [...saved, word]);
		},
		onRemoveWord(word) {
			// Every casing goes, as the dictionary accepted them all.
			const kept = (other: string) => wordKey(other) !== wordKey(word);
			for (let i = words.length; i--;) if (!kept(words[i])) words.splice(i, 1);
			write(key, read(key).filter(kept));
		}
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

function write(key: string, words: string[]): void {
	try {
		globalThis.localStorage?.setItem(key, JSON.stringify(words));
	} catch {
		// Full or blocked: the dictionary still holds the change until a reload.
	}
}
