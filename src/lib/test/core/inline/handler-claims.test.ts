/**
 * A plugin inline handler may create a built-in kind over bytes of its own: an `![[cat.png]]`
 * that is an `image` to the whole editor. The editor's writers emit the built-in grammar, so
 * without the claim record a resize re-serializes the embed as GFM. A handler on a character the
 * parse reads itself and one on a character it doesn't each get a case.
 */

import { describe, expect, it } from 'vitest';
import type { InlineNode } from '../../../core/nodes';
import { parseInline } from '../../../core/inline';
import { handlerGrammar, type TestHandler } from '#lib/test/harness/inline-handlers.js';

type Recognizer = TestHandler['recognizer'];

// The same minimal embed stand-in the `!` handler checks use; its extension gate
// is what declines the `![[a]](u)` overlap with the built-in image grammar.
const recognizeEmbed: Recognizer = (raw, pos, end) => {
	if (!raw.startsWith('![[', pos)) return null;
	const close = raw.indexOf(']]', pos + 3);
	if (close < 0 || close + 2 > end) return null;
	if (!/\.(png|jpg|svg)$/.test(raw.slice(pos + 3, close))) return null;
	return { kind: 'wikiEmbed' as InlineNode['kind'], start: pos, end: close + 2 };
};

/** The first node `raw` reads to in an editor with the embed claim. */
function firstWithEmbed(raw: string, recognizer: Recognizer = recognizeEmbed) {
	const grammar = handlerGrammar([{ kind: 'embed', prefix: '![[', recognizer }]);
	return parseInline(raw, 0, raw.length, undefined, grammar)[0];
}

describe('a reserved-trigger prefix inline syntax handler marks what it claims', () => {
	it('marks the built-in kind the inline syntax handler created', () => {
		const image = firstWithEmbed('![[a.png]]', (raw, pos, end) => {
			const embed = recognizeEmbed(raw, pos, end);
			return embed && { ...embed, kind: 'image', alt: 'a.png', url: 'resolved' };
		});
		expect(image.syntaxClaim).toMatchObject({ prefix: '![[' });
	});

	// The editor has no grammar for a plugin's own kind, so nothing outside the
	// plugin can re-serialize one and the claim record would have no reader.
	it('leaves the inline syntax handler’s own kind unstamped', () => {
		const raw = '![[a.png]]';
		expect(firstWithEmbed(raw).syntaxClaim).toBeUndefined();
	});

	// A built-in node inside the claimed range rewrites into the middle of the handler's
	// bytes, so the claim record reaches descendants on the same rule.
	it('marks a built-in node nested inside the inline syntax handler’s own kind', () => {
		const embed = firstWithEmbed('![[a.png]]', (raw, pos, end) => {
			const claimed = recognizeEmbed(raw, pos, end);
			return (
				claimed && {
					...claimed,
					children: [{ kind: 'image', start: pos + 3, end: claimed.end - 2 }]
				}
			);
		});
		expect(embed.syntaxClaim).toBeUndefined();
		expect(embed.children?.[0].syntaxClaim).toMatchObject({ prefix: '![[' });
	});

	// Nothing claimed these bytes, so the GFM write path still owns them: a claim record would
	// freeze a plain image the editor is entitled to rewrite.
	it('leaves an image the inline syntax handler declined unstamped', () => {
		const raw = '![[a]](u)';
		expect(firstWithEmbed(raw).syntaxClaim).toBeUndefined();
	});
});

// The other kind of handler: a bare one on a character the parse does not read itself.
describe('a bare unreserved-trigger inline syntax handler marks what it claims', () => {
	it('marks a built-in kind created from the default branch', () => {
		const recognizer: Recognizer = (raw, pos, end) => {
			const close = raw.indexOf('@', pos + 1);
			if (close < 0 || close + 1 > end) return null;
			return { kind: 'image', start: pos, end: close + 1, alt: 'm', url: 'm.png' };
		};
		const grammar = handlerGrammar([{ kind: 'mention', prefix: '@', recognizer }]);
		expect(parseInline('@m@', 0, 3, undefined, grammar)[0].syntaxClaim).toMatchObject({
			prefix: '@'
		});
	});
});
