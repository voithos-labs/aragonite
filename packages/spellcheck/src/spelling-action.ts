/**
 * The Spelling rows as a selection action: over the misspelled or user-added word at a
 * right-click's caret, or a selection of exactly that word, leading the right-click menu and giving
 * the toolbar its row.
 */

import type { ActionRow, Captured, Editor, SelectionAction } from '@voithos-labs/aragonite/plugin';
import { writeWord } from './misspelling';
import { addedWordRows, spellingRows, type SpellingRow } from './rows';
import type { Verdicts } from './verdicts';
import { spanAt, wordSpans } from './words';

// Lucide's spell-check glyph, stroked like the editor's own menu icons.
const ICON = {
	svg: '<svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m6 16 6-12 6 12M8 12h8M16 20l2 2 4-4"/></svg>'
};

/** Whether the spell check shows anything: waves and spelling rows only where a word can be rewritten. */
export const checksIn = (editor: Pick<Editor, 'mode'>): boolean => editor.mode.editable;

export function spellingAction(verdicts: Verdicts): SelectionAction {
	function asRow(row: SpellingRow, captured: Captured): ActionRow {
		const { pick } = row;
		return {
			label: row.label,
			disabled: pick === null,
			run(draft) {
				if (!pick) return;
				if ('replace' in pick) return writeWord(draft, captured.range, pick.replace);
				// Not awaited, so the menu closes now; the dictionary holds the change meanwhile.
				void verdicts['add' in pick ? 'add' : 'remove'](captured.text);
			}
		};
	}
	const asRows = (rows: SpellingRow[], captured: Captured): ActionRow[] =>
		rows.map((row) => asRow(row, captured));
	const rowsFor = (suggestions: readonly string[], captured: Captured): ActionRow[] =>
		asRows(spellingRows(suggestions, verdicts.canAdd), captured);

	return {
		label: 'Spelling',
		icon: ICON,
		lead: true,
		pending: 'Finding suggestions…',
		capture(editor, { from, to }) {
			if (!checksIn(editor)) return null;
			const block = editor.blockAt(from);
			const start = block?.offsetAt(from);
			const end = block?.offsetAt(to);
			// The toolbar asks at every selection change; a range holding a space is no one word.
			if (!block || start == null || end == null || /\s/.test(block.text.slice(start, end)))
				return null;
			const word = spanAt(wordSpans(block), from);
			if (!word || (from !== to && (word.from !== from || word.to !== to))) return null;
			verdicts.ask([word.word]);
			return verdicts.misspelled(word.word) || verdicts.added(word.word)
				? { from: word.from, to: word.to }
				: null;
		},
		rows(captured) {
			if (verdicts.added(captured.text)) return asRows(addedWordRows(), captured);
			const held = verdicts.peekSuggestions(captured.text);
			return held
				? rowsFor(held, captured)
				: verdicts.suggestions(captured.text).then((list) => rowsFor(list, captured));
		}
	};
}
