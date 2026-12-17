/**
 * The rows every spelling menu shows, whichever place shows them (the right-click menu, the hover
 * card, the selection toolbar's flyout): over a misspelled word its suggestions, then "Add to
 * dictionary" where the dictionary keeps words; over a word a user added, the row that takes it
 * back.
 */

const MAX_SUGGESTION_ROWS = 5;

/** What a picked row does: a rewrite, a change to the dictionary, or null for the dimmed "No
 *  suggestions". */
export type SpellingPick = { replace: string } | 'add' | 'remove' | null;

export interface SpellingRow {
	label: string;
	pick: SpellingPick;
}

export function spellingRows(suggestions: readonly string[], canAdd: boolean): SpellingRow[] {
	const rows: SpellingRow[] =
		suggestions.length === 0
			? [{ label: 'No suggestions', pick: null }]
			: suggestions
					.slice(0, MAX_SUGGESTION_ROWS)
					.map((word) => ({ label: word, pick: { replace: word } }));
	if (canAdd) rows.push({ label: 'Add to dictionary', pick: 'add' });
	return rows;
}

/** The one row over a word a user added. */
export const REMOVE_ROW: SpellingRow = { label: 'Remove from dictionary', pick: 'remove' };
