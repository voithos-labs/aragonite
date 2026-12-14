/**
 * Which colours a code block draws on a repaint. The highlighter's exact answer, while working it
 * out fits a frame; past that, a key typed in a burst draws the last answer moved with its
 * edit, and the block draws the exact one once the burst ends. How long an answer takes is
 * measured on each one the block asks for, the first held to a looser budget since it runs cold.
 * A body of one run always gets the exact answer.
 */

import type { CodeToken } from '../../../schema/code-highlighter';
import { drawableTokens, type TokenSource } from './code-painter';
import { pastOneRun } from './code-body';
import { writtenSpan } from '../../../core/written-span';

/** A frame: an answer predicted to take longer waits for the burst to end. */
export const COLOUR_BUDGET_MS = 16;

// A block's first answer is cold (the engine compiling its grammar, many times a warm one), so it
// rules the next key out only when it took more than four frames.
const COLD_BUDGET_MS = COLOUR_BUDGET_MS * 4;

export interface CodeColoursDeps {
	tokens: TokenSource;
	/** Whether a typing burst is open, so the write being drawn is a key that can wait. */
	inBurst(): boolean;
	now(): number;
}

export interface CodeColours {
	/** The colours `body` is drawn with now, in drawing order. */
	colours(body: string, language: string): readonly CodeToken[] | null;
	/** Whether the last colours drawn were moved ones, the exact ones still to come. */
	stale(): boolean;
}

export function createCodeColours(deps: CodeColoursDeps): CodeColours {
	let last: { body: string; language: string; tokens: readonly CodeToken[] | null } | null = null;
	let msPerChar = 0;
	let answers = 0;
	let moved = false;

	function exact(body: string, language: string): readonly CodeToken[] | null {
		const start = deps.now();
		const answer = deps.tokens.tokens(body, language);
		const tokens = answer && drawableTokens(body.length, answer);
		if (body.length > 0) msPerChar = (deps.now() - start) / body.length;
		answers++;
		last = { body, language, tokens };
		moved = false;
		return tokens;
	}

	return {
		colours(body, language) {
			const moves =
				last?.tokens &&
				last.language === language &&
				deps.inBurst() &&
				msPerChar * body.length > (answers > 1 ? COLOUR_BUDGET_MS : COLD_BUDGET_MS) &&
				pastOneRun(body);
			if (!moves) return exact(body, language);
			if (last!.body !== body) {
				last = { body, language, tokens: moveTokens(last!.tokens!, last!.body, body) };
			}
			moved = true;
			return last!.tokens;
		},
		stale: () => moved
	};
}

/** `tokens` of `before` moved onto `after`, which differs from it in one span: tokens before the
 *  span stay, tokens after it shift, a token ending where text is inserted takes the insertion. */
export function moveTokens(
	tokens: readonly CodeToken[],
	before: string,
	after: string
): CodeToken[] {
	const { start: head, end: insertedEnd, removedEnd } = writtenSpan(before, after);
	const move = (at: number, isStart: boolean): number => {
		if (at < head) return at;
		if (at > removedEnd || (at === removedEnd && head === removedEnd)) {
			return at + insertedEnd - removedEnd;
		}
		if (at === head) return head;
		// Inside the removed span: a start moves past the insertion, an end back to its start.
		return isStart ? insertedEnd : head;
	};
	const moved: CodeToken[] = [];
	for (const token of tokens) {
		const from = move(token.from, true);
		const to = move(token.to, false);
		if (to > from) moved.push({ from, to, class: token.class });
	}
	return moved;
}
