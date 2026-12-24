/**
 * When the spelling menu a hover opens shows and hides: the pointer rests on a misspelled word a
 * while before it opens, so passing over prose opens nothing, and a hover ending starts a short
 * grace, so the pointer can travel from the word onto the menu. The keyboard route opens at once.
 */

import type { MarkAt } from '@voithos-labs/aragonite/plugin';
import type { Misspelling } from './words';

/** How long the pointer rests on a word before its menu opens, unless the plugin is told. */
export const HOVER_OPEN_MS = 400;
/** How long the menu outlives the hover that opened it, for the pointer to reach it. */
export const HOVER_GRACE_MS = 300;

/** The two waits in milliseconds; one left out, or not a count of time, keeps its default. */
export interface SpellHoverTiming {
	openDelay?: number;
	closeDelay?: number;
}

/** The spelling menu once opened; `isOpen` goes false when any other route closes it. */
export interface SpellMenuHandle {
	isOpen(): boolean;
	close(): void;
	/** Hands the menu the caret's arrows and Enter, which a hover's menu leaves to the caret. */
	takeKeys(): void;
}

export interface SpellHoverDeps {
	/** `at` is the mark handler's own, which tells the editor how the menu was asked for. */
	open(misspelling: Misspelling, at: MarkAt): SpellMenuHandle | null;
	/** Whether another menu is showing, which a hover never replaces. */
	menusOpen(): boolean;
	/** Whether a range is selected, where the selection toolbar is the spelling's home. */
	rangeSelected(): boolean;
	/** Whether the pointer rests on the open menu now. */
	pointerOnMenu(): boolean;
}

export interface SpellHover {
	/** The pointer came onto a misspelled word, handed `at`. */
	hover(misspelling: Misspelling, at: MarkAt): void;
	/** The pointer left the word. */
	left(): void;
	/** The keyboard asked for the word's menu: a hover's menu showing there takes its keys. */
	activate(misspelling: Misspelling, at: MarkAt): void;
	/** The pointer left the open menu: it closes after the grace, unless a hover takes it back. */
	menuLeft(): void;
	/** Another menu opened, which ends the rest: that menu closing opens nothing. */
	menuOpened(): void;
	dispose(): void;
}

type Timer = ReturnType<typeof setTimeout>;

export function createSpellHover(deps: SpellHoverDeps, timing: SpellHoverTiming = {}): SpellHover {
	const openMs = wait(timing.openDelay, HOVER_OPEN_MS);
	const graceMs = wait(timing.closeDelay, HOVER_GRACE_MS);
	let menu: SpellMenuHandle | null = null;
	let shown: Misspelling | null = null;
	let opening: Timer | null = null;
	let closing: Timer | null = null;

	function cancelOpen(): void {
		if (opening !== null) clearTimeout(opening);
		opening = null;
	}

	function cancelClose(): void {
		if (closing !== null) clearTimeout(closing);
		closing = null;
	}

	const showing = (misspelling: Misspelling): boolean =>
		!!menu?.isOpen() && !!shown && sameWord(shown, misspelling);

	function open(misspelling: Misspelling, at: MarkAt): void {
		cancelOpen();
		cancelClose();
		// Back onto the word whose menu is showing (from the menu, say): nothing to reopen.
		if (showing(misspelling)) return;
		if (deps.menusOpen() && !menu?.isOpen()) return;
		menu?.close();
		menu = deps.open(misspelling, at);
		shown = menu ? misspelling : null;
	}

	// Both timers are wall-clock, allowed by the timer scan: how long the pointer rests, and how
	// long its travel from the word to the menu takes.
	function openAfterRest(misspelling: Misspelling, at: MarkAt): void {
		cancelClose();
		if (showing(misspelling)) return;
		cancelOpen();
		opening = setTimeout(() => {
			opening = null;
			if (deps.rangeSelected()) return;
			open(misspelling, at);
		}, openMs);
	}

	function closeAfterGrace(): void {
		cancelClose();
		closing = setTimeout(() => {
			closing = null;
			if (deps.pointerOnMenu()) return;
			menu?.close();
			menu = null;
		}, graceMs);
	}

	return {
		hover: openAfterRest,
		left() {
			cancelOpen();
			if (menu?.isOpen()) closeAfterGrace();
		},
		activate(misspelling, at) {
			open(misspelling, at);
			if (showing(misspelling)) menu!.takeKeys();
		},
		menuLeft() {
			if (menu?.isOpen()) closeAfterGrace();
		},
		menuOpened: cancelOpen,
		dispose() {
			cancelOpen();
			cancelClose();
			menu?.close();
			menu = null;
		}
	};
}

const sameWord = (a: Misspelling, b: Misspelling): boolean => a.from === b.from && a.to === b.to;

const wait = (given: number | undefined, standing: number): number =>
	given !== undefined && Number.isFinite(given) && given >= 0 ? given : standing;
