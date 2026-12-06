/**
 * Editor-root chord routing for keystrokes no mounted block handled. Search and Escape run
 * first: the global-chord branch returns early on its focus check, which would swallow a Mod+F
 * pressed inside a block (`test/editor-root/keydown.test.ts` pins the order).
 */

import { neverACommand } from '../../browser/composition';
import type { SearchState } from '../../search/search-state.svelte';
import type { CrossBlockHandlers } from '../../selection/cross-block/dispatch';
import type { CommandDispatchContext } from '../../schema/block-commands';
import { isReservedUiChord, runGlobalChord } from '../../schema/commands';
import { eventToChord } from '../../schema/keybindings';
import { shownSelectionText } from '../../browser/selection-read';
import {
	chromeHoldsFocus,
	keyTargetOf,
	keepsPageOnBackspace,
	ownsWindowedOutCaret,
	searchChordsReach,
	type KeyFocusDeps
} from './key-focus';

export interface EditorRootKeydownDeps extends KeyFocusDeps {
	/** Getters, never values: capturing them would freeze the flags at construction time. */
	get searchBarEnabled(): boolean;
	/** One predicate, so the root Mod+H and the bar's chevron cannot diverge on when
	 *  the replace row may open. */
	get canReplace(): boolean;
	get ownsRange(): boolean;
	search: SearchState;
	/** The editor's command dispatch, which takes only this instance's plugins' chords. */
	commands: CommandDispatchContext;
	crossBlock: Pick<CrossBlockHandlers, 'handleKeyDown'>;
	/** Snapshot the pre-search selection; the bar's close handler restores it. */
	saveSearchCaret(): void;
	setReplaceExpanded(expanded: boolean): void;
	/** Runs the chords of the containers holding a key at a control or field in a block, the one
	 *  place inside a block no block's own keydown reaches. */
	takeContainerChord(event: KeyboardEvent): void;
}

export interface EditorRootKeydown {
	/** `root` is the element the installing effect captured, not a live binding: a
	 *  teardown that nulled the component's reference must not reach here. */
	handleKeyDown(event: KeyboardEvent, root: HTMLElement): void;
	/** A key let go ends the plain-paste chord, whether or not a paste came of it. */
	handleKeyUp(): void;
	/** Whether the paste event arriving now is the plain-paste chord's, which the event can't say. */
	plainPaste(): boolean;
}

export function createEditorRootKeydown(deps: EditorRootKeydownDeps): EditorRootKeydown {
	/** Search and Escape, with focus in this editor or a search chord this instance holds; a text
	 *  field outside every editor keeps page-wide Find while the user types in it. */
	function handleSearchChords(
		event: KeyboardEvent,
		root: HTMLElement,
		chord: string | null,
		active: Element | null
	): boolean {
		if (!searchChordsReach(root, active, deps)) return false;

		if (deps.searchBarEnabled && chord && isReservedUiChord(chord)) {
			event.preventDefault();
			// Read before open(), whose focus collapses the selection; the !isOpen check keeps a
			// repeat Mod+F from overwriting the saved caret.
			const selected = shownSelectionText();
			if (!deps.search.isOpen) deps.saveSearchCaret();
			deps.setReplaceExpanded(chord === 'Mod+H' && deps.canReplace);
			deps.search.open();
			if (selected) deps.search.setQuery(selected);
			return true;
		}

		if (event.key === 'Escape' && deps.search.isOpen) {
			event.preventDefault();
			deps.search.close();
			return true;
		}
		return false;
	}

	// The last keydown was Mod+Shift+V and no key has come up since: the browser sends that chord's
	// paste event the text alone, with nothing to tell it from Mod+V's.
	let plainChord = false;

	return {
		handleKeyUp: () => void (plainChord = false),
		plainPaste: () => plainChord,
		handleKeyDown(event, root) {
			plainChord = false;
			if (neverACommand(event)) return;
			// Normalizes the key (CapsLock uppercases e.key without Shift), matching
			// every other chord-dispatch site.
			const chord = eventToChord(event);
			plainChord = chord === 'Mod+Shift+V';
			// Where the key was pressed, not where focus went meanwhile: a target the key's own handler
			// removed (the find bar it closed, a block it redrew) answers for itself.
			const target = event.target;
			const active =
				target instanceof Element && !target.isConnected ? target : keyTargetOf(event, root, deps);

			// The host's header owns its keystrokes; `isForeignTextEntry` cannot tell, since the
			// header is inside the editor.
			if (deps.isHostChrome(active)) return;
			if (event.key === 'Backspace' && keepsPageOnBackspace(root, active, deps)) {
				event.preventDefault();
			}

			if (handleSearchChords(event, root, chord, active)) return;
			deps.takeContainerChord(event);
			const ownsCaret = ownsWindowedOutCaret(root, active, deps);
			// A block that took the key ran it; at chrome the editor's global chords answer.
			const atChrome = !event.defaultPrevented && chromeHoldsFocus(root, active, deps);
			if (!ownsCaret && !atChrome) return;

			// No block is focused here, so resolve globally, overrides included, or a consumer's
			// global rebind would be dead in this one place. Prevented, so no engine runs its own undo.
			if (chord && runGlobalChord(chord, deps.commands)) {
				event.preventDefault();
				return;
			}

			if (!ownsCaret || !deps.ownsRange) return;
			void deps.crossBlock.handleKeyDown(event);
		}
	};
}
