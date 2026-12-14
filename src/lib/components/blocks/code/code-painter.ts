/**
 * Paints a code body through the editor's highlighters: the code block's body and every plugin
 * source view (`renderSource`'s `paint`) come here. A language no highlighter lists paints plain.
 * An answer that arrives later is drawn only while the surface still shows the body and language
 * it was asked for.
 */

import { devWarn } from '@voithos-labs/aragonite/dev-checks';
import { nestedTokens, type CodePainter, type CodeToken } from '../../../schema/code-highlighter';
import type { PluginActivation } from '../../../schema/plugin-activation';
import { isThenable } from '../../../schema/editor-contributions';
import { languageOwner } from './code-languages';

/** A painter for one surface; `repaint` draws the surface again once a waited answer arrives. */
export function createCodePainter(
	activation: () => PluginActivation,
	repaint: () => void
): CodePainter {
	const source = createTokenSource(activation, repaint);
	return {
		code(body, language) {
			const tokens = source.tokens(body, language);
			return tokens ? drawTokens(body, tokens) : document.createTextNode(body);
		}
	};
}

/** The highlighters' answer for one surface, for a surface that draws the tokens itself. */
export interface TokenSource {
	/** `body`'s tokens in `language`, or null to draw it plain: no highlighter, or one still
	 *  answering, whose answer then calls the source's `repaint`. */
	tokens(body: string, language: string): readonly CodeToken[] | null;
}

export function createTokenSource(
	activation: () => PluginActivation,
	repaint: () => void
): TokenSource {
	let asked: string | null = null;
	let arrived: { key: string; tokens: readonly CodeToken[] } | null = null;
	return {
		tokens(body, language) {
			const key = `${language}\n${body}`;
			asked = key;
			if (arrived?.key === key) return arrived.tokens;
			const owner = languageOwner(language, activation());
			const answer = !owner || body === '' ? null : owner.highlight(body);
			if (!isThenable(answer)) return answer;
			void answer.then((tokens) => {
				if (asked !== key || !tokens) return;
				arrived = { key, tokens };
				repaint();
			});
			return null;
		}
	};
}

/** `tokens` as `body` draws them, in drawing order; each one dropped gets a dev warning. */
export function drawableTokens(length: number, tokens: readonly CodeToken[]): CodeToken[] {
	const { kept, dropped } = nestedTokens(length, tokens);
	for (const token of dropped) {
		devWarn('code-token-order', `dropped the token at ${token.from}..${token.to}: out of order`);
	}
	return kept;
}

/** Each token as a span around its slice of `body`, nested as the tokens nest; every character of
 *  `body` is drawn once, so a token `nestedTokens` drops is dropped here with a dev warning. */
export function drawTokens(body: string, tokens: readonly CodeToken[]): DocumentFragment {
	const frag = document.createDocumentFragment();
	const open: { el: ParentNode; to: number }[] = [{ el: frag, to: body.length }];
	let at = 0;
	// Text up to the innermost open run's end goes inside it; then that run closes.
	const close = () => {
		const { el, to } = open.pop()!;
		if (to > at) el.appendChild(document.createTextNode(body.slice(at, to)));
		at = Math.max(at, to);
	};
	const textTo = (end: number) => {
		if (end > at)
			open[open.length - 1].el.appendChild(document.createTextNode(body.slice(at, end)));
		at = Math.max(at, end);
	};
	for (const token of drawableTokens(body.length, tokens)) {
		while (open.length > 1 && open[open.length - 1].to <= token.from) close();
		textTo(token.from);
		const span = document.createElement('span');
		span.className = token.class;
		open[open.length - 1].el.appendChild(span);
		open.push({ el: span, to: token.to });
	}
	while (open.length > 0) close();
	return frag;
}
