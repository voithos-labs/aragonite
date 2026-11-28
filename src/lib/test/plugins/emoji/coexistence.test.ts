// Emoji and the directive text level both read at `:` in an editor listing both: emoji's shortcode
// is a listed construct, so it is asked first, and the text directive takes what it declines.
import { describe, expect, it } from 'vitest';
import { directives, grammar, type Piece } from '#lib/plugin.js';
import { DIRECTIVE_TEXT } from '#lib/core/directive/kinds.js';
import { emoji } from '#packages/emoji/src/index.js';

const EMOJI = 'emoji/emoji';

const piecesOf = (source: string): readonly Piece[] =>
	grammar([emoji, directives]).parse(`${source}\n`).blocks[0].pieces;
const kindsIn = (source: string) => piecesOf(source).map((piece) => piece.kind);

describe('emoji and the directive text level coexist on `:`', () => {
	it('a bare :smile: is an emoji; the directive inline syntax handler declined it', () => {
		const glyph = piecesOf(':smile:').find((piece) => piece.kind === EMOJI);
		expect(glyph).toMatchObject({ from: 0, to: 7, data: '😄' });
	});

	it(':name[label]{.cls} stays a directive; emoji never sees a closing colon', () => {
		expect(kindsIn(':name[label]{.cls}')[0]).toBe(DIRECTIVE_TEXT);
		expect(kindsIn(':name[label]{.cls}')).not.toContain(EMOJI);
	});

	it('a bare :name is literal; neither inline syntax handler claims it', () => {
		expect(kindsIn(':name')).toEqual(['text']);
	});

	it('an unknown :notaname: stays literal after both inline syntax handlers decline', () => {
		expect(kindsIn(':notaname:')).toEqual(['text']);
	});

	it('reads the same whichever of the two the list names first', () => {
		const first = grammar([directives, emoji]);
		expect(first.parse(':name[label]\n').blocks[0].pieces[0].kind).toBe(DIRECTIVE_TEXT);
		expect(first.parse(':smile:\n').blocks[0].pieces.map((piece) => piece.kind)).toEqual([EMOJI]);
	});
});
