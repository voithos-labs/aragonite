/**
 * A minimal `![[target|width]]` claim that creates built-in `image` nodes: the shape a consumer's
 * Obsidian-style embed takes, and the fixture these suites drive. Listed per test with or without
 * its rewrite hook, since "owned and rewritable" and "owned and not" are the two halves of the
 * contract.
 */

import type { ImageFields, InlineNode } from '../../core/nodes';
import { useFixtureHandlers } from '#lib/test/harness/inline-handlers.js';

const WIKI_EMBED = /^!\[\[([^\]|]+?)(?:\|(\d+))?\]\]/;
// The two grammars overlap (`![[a]](u)` is a built-in image whose alt is `[a]`), and
// this handler, tried first, has to refuse that one itself.
const IMAGE_TARGET = /\.(png|jpg|svg)$/;

export function recognizeWikiImage(raw: string, pos: number, end: number): InlineNode | null {
	const match = WIKI_EMBED.exec(raw.slice(pos, end));
	if (!match || !IMAGE_TARGET.test(match[1])) return null;
	const [claimed, target, width] = match;
	return {
		kind: 'image',
		start: pos,
		end: pos + claimed.length,
		alt: target,
		url: target,
		...(width !== undefined ? { width: Number(width) } : {})
	};
}

/** `![[…]]` holds only a target and a width, so the hook refuses a title, a reference label,
 *  or an alt edited away from the target. */
export function rewriteWikiImage(source: string, fields: ImageFields): string | null {
	if (!source.startsWith('![[')) return null;
	if (fields.title !== undefined || fields.label !== undefined) return null;
	if (fields.alt !== fields.url) return null;
	return `![[${fields.url}${fields.width !== undefined ? `|${fields.width}` : ''}]]`;
}

/** Lists the claim in the fixture editor, its images carrying `rewriteImage` when given. */
export function useWikiRung(rewriteImage?: typeof rewriteWikiImage): void {
	useFixtureHandlers([
		{
			kind: 'wikiEmbed',
			prefix: '![[',
			recognizer: (raw, pos, end) => {
				const image = recognizeWikiImage(raw, pos, end);
				return image && rewriteImage
					? { ...image, syntaxClaim: { prefix: '![[', rewriteImage } }
					: image;
			}
		}
	]);
}
