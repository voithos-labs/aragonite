import { describe, it, expect } from 'vitest';
import { matchDirectiveOpener, isDirectiveCloser } from '#lib/core/directive/grammar.js';

describe('matchDirectiveOpener', () => {
	it('parses a container opener with name and no info', () => {
		expect(matchDirectiveOpener(':::note')).toEqual({
			tier: 'container',
			colonCount: 3,
			name: 'note',
			info: ''
		});
	});
	it('captures info verbatim including the leading separator', () => {
		expect(matchDirectiveOpener(':::note  My Title ')).toEqual({
			tier: 'container',
			colonCount: 3,
			name: 'note',
			info: '  My Title '
		});
	});
	it('distinguishes leaf (exactly 2 colons) from container (≥3)', () => {
		expect(matchDirectiveOpener('::toc')?.tier).toBe('leaf');
		expect(matchDirectiveOpener('::::deep')).toEqual({
			tier: 'container',
			colonCount: 4,
			name: 'deep',
			info: ''
		});
	});
	it('declines a single colon and a nameless fence', () => {
		expect(matchDirectiveOpener(':x')).toBeNull();
		expect(matchDirectiveOpener(':::')).toBeNull();
	});
	it('admits hyphens and digits in a name after a letter start', () => {
		expect(matchDirectiveOpener(':::call-out')).toEqual({
			tier: 'container',
			colonCount: 3,
			name: 'call-out',
			info: ''
		});
		expect(matchDirectiveOpener(':::note-2 x')).toEqual({
			tier: 'container',
			colonCount: 3,
			name: 'note-2',
			info: ' x'
		});
	});
	it('ends the name at an underscore and requires a leading letter', () => {
		expect(matchDirectiveOpener(':::a_b')).toEqual({
			tier: 'container',
			colonCount: 3,
			name: 'a',
			info: '_b'
		});
		expect(matchDirectiveOpener(':::1x')).toBeNull();
	});
	// Miss-analysis: every info string was ASCII, so none held a line separator inside a line.
	it('reads the info string to the end of the line, whatever it holds', () => {
		expect(matchDirectiveOpener(':::tip\u2028Title')?.info).toBe('\u2028Title');
		expect(matchDirectiveOpener(':::tip a\u2029b')?.info).toBe(' a\u2029b');
		expect(matchDirectiveOpener(':::tip Title\r')?.info).toBe(' Title\r');
	});
});

describe('isDirectiveCloser', () => {
	it('matches a colon run ≥ the opener count', () => {
		expect(isDirectiveCloser(':::', 3)).toBe(true);
		expect(isDirectiveCloser('::::', 3)).toBe(true);
		expect(isDirectiveCloser('::', 3)).toBe(false);
		expect(isDirectiveCloser('::: x', 3)).toBe(false);
	});
});
