/**
 * The built-in English dictionary: SCOWL en_US, loaded on the first check so an editor that never
 * checks a word never fetches it. Each call makes its own dictionary with its own added words;
 * pass one to two editors and they share them.
 */

import type { Dictionary } from '../dictionary';

export interface EnglishDictionaryOptions {
	/** Words accepted beyond the dictionary, as the host saved them. */
	words?: Iterable<string>;
	/** Called with each word added through "Add to dictionary", as the user wrote it; the host keeps
	 *  it. Absent, the menus offer no "Add to dictionary", since nothing would keep the word. */
	onAddWord?: (word: string) => void | Promise<void>;
	/** Called with each word taken back through "Remove from dictionary", as the user wrote it (case
	 *  and accents may differ from the kept word); the host forgets it. Absent, no menu offers it. */
	onRemoveWord?: (word: string) => void | Promise<void>;
}

export function englishDictionary(options: EnglishDictionaryOptions = {}): Dictionary {
	// Lower-cased, so a word added at a sentence start is accepted mid-sentence too.
	const added = new Set<string>();
	for (const word of options.words ?? []) added.add(wordKey(word));
	const watchers = new Set<() => void>();

	const isKnown = ({ words, knownForm }: WordListModule, word: string): boolean =>
		added.has(wordKey(word)) || knownForm(words, normalize(word)) !== null;
	const suggestions = ({ words, suggestFor }: WordListModule, word: string): string[] =>
		suggestFor(words, normalize(word));

	const dictionary: Dictionary = {
		check(word) {
			if (!isEnglishShaped(word)) return true;
			return loaded ? isKnown(loaded, word) : loadWords().then((list) => isKnown(list, word));
		},
		suggest(word) {
			if (!isEnglishShaped(word)) return [];
			return loaded
				? suggestions(loaded, word)
				: loadWords().then((list) => suggestions(list, word));
		},
		watch(changed) {
			watchers.add(changed);
			return () => void watchers.delete(changed);
		}
	};
	const { onAddWord, onRemoveWord } = options;
	const tell = () => {
		for (const changed of [...watchers]) changed();
	};
	if (onAddWord) {
		dictionary.add = (word) => {
			added.add(wordKey(word));
			tell();
			return onAddWord(word);
		};
	}
	if (onRemoveWord) {
		dictionary.added = (word) => added.has(wordKey(word));
		dictionary.remove = (word) => {
			added.delete(wordKey(word));
			tell();
			return onRemoveWord(word);
		};
	}
	return dictionary;
}

// ── The word list ────────────────────────────────────────────────────────────

type WordListModule = typeof import('./word-list');

// Immutable once read, so every English dictionary on the page shares one load.
let loaded: WordListModule | null = null;
let loading: Promise<WordListModule> | null = null;

function loadWords(): Promise<WordListModule> {
	loading ??= import('./word-list').then((list) => (loaded = list));
	return loading;
}

// ── Words ────────────────────────────────────────────────────────────────────

const LATIN = /\p{Script=Latin}/u;

/** A word with no Latin letter (Chinese, Cyrillic, Greek) is outside English: never flagged. */
function isEnglishShaped(word: string): boolean {
	return LATIN.test(word);
}

/** The word as the list spells it: accents stripped (the list has `cafe`, not `café`), and the
 *  typographic apostrophe read as the plain one. */
function normalize(word: string): string {
	return word.normalize('NFD').replace(/\p{M}/gu, '').replace(/’/g, "'");
}

/** What makes two spellings one added word; `localStorageWords` forgets a removed word by it. */
export const wordKey = (word: string): string => normalize(word).toLowerCase();
