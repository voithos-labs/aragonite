/** The spell check as a plugin value: list it in an editor's `plugins`. */

import { definePlugin, type Editor } from '@voithos-labs/aragonite/plugin';
import type { Dictionary } from './dictionary';
import { englishDictionary, type EnglishDictionaryOptions } from './english/english-dictionary';
import { createHoverCard, type HoverCard } from './hover-card';
import { checksIn, spellingAction } from './spelling-action';
import { createTypingWord, followTyping } from './typing-word';
import { createVerdicts } from './verdicts';
import { paintWaves, type WaveHandlers } from './waves';
import './spellcheck.css';

export interface SpellcheckOptions extends EnglishDictionaryOptions {
	/** The dictionary to ask. Absent, each editor makes its own English one from `words` and
	 *  `onAddWord`; pass one to share it between editors, or to reach it from your own menu. */
	dictionary?: Dictionary;
	/** Milliseconds the pointer rests on a misspelled word before its card opens. Default 400. */
	hoverOpenDelay?: number;
	/** Milliseconds the card stays once the pointer leaves it or its word. Default 300. */
	hoverCloseDelay?: number;
}

export const spellcheck = definePlugin<SpellcheckOptions>({
	name: 'spellcheck',
	version: '0.12.0',
	editor: '0.12.0',
	contributes(options) {
		const { words, onAddWord, hoverOpenDelay: openDelay, hoverCloseDelay: closeDelay } = options;
		const typing = createTypingWord();
		// Set in the same mount pass as the first paint, before any answer can come back.
		let editor: Editor | null = null;
		let card: HoverCard | null = null;
		const verdicts = createVerdicts({
			dictionary: options.dictionary ?? englishDictionary({ words, onAddWord }),
			changed: () => editor?.repaint(),
			onError: (error) => (globalThis.reportError ?? console.error)(error)
		});
		const action = spellingAction(verdicts);
		const handlers: WaveHandlers = {
			hover: (at) => card?.hover(at),
			activate: (at) => card?.activate(at)
		};
		return {
			checksSpelling: true,
			selectionActions: [action],
			paint: (block) =>
				editor && !checksIn(editor) ? [] : paintWaves(block, verdicts, typing, handlers),
			setup(mounted) {
				editor = mounted;
				card = createHoverCard(mounted, action, { openDelay, closeDelay });
				followTyping(mounted, typing);
				let checking = checksIn(mounted);
				// The first paint can run before setup, when the mode is not known yet.
				if (!checking) mounted.repaint();
				mounted.on('mode', () => {
					if (checksIn(mounted) === checking) return;
					checking = !checking;
					mounted.repaint();
				});
				return () => {
					card?.dispose();
					editor = card = null;
					verdicts.dispose();
				};
			}
		};
	}
});
