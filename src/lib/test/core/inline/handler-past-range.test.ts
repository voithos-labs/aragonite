/**
 * A plugin inline handler may not claim past the range it was given. The scan range is not
 * always a block's whole raw (a heading's excludes its closing `#` run, a table cell's the `|`),
 * so a recognizer searching the whole string swallows bytes the block still needs, and the
 * overrun leaves no trace, since the parse then stops as if it had finished.
 */

import { describe, expect, it } from 'vitest';
import type { InlineNode } from '../../../core/nodes';
import { handlerGrammar, type TestHandler } from '#lib/test/harness/inline-handlers.js';
import { parsed } from './scan/scan-test-helpers';

const parsedWith = (handler: TestHandler, raw: string, end: number) =>
	parsed(raw, 0, end, undefined, handlerGrammar([handler]));

const RAW = '@tag@ trailing';
const SHORT_END = 5; // `@tag@` — the block offers only this much

describe('an inline syntax handler may not claim past the scan range', () => {
	// The unbounded terminator search: a real closer, found by reading the whole
	// string rather than the range the block offered.
	it('throws naming the inline syntax handler, the claimed end and the range end', () => {
		const handler: TestHandler = {
			kind: 'tag',
			prefix: '@',
			recognizer: (raw, pos) => {
				const close = raw.indexOf('g', pos + 1);
				return close < 0 ? null : { kind: 'text', start: pos, end: close + 6, text: 'x' };
			}
		};
		expect(() => parsedWith(handler, RAW, SHORT_END)).toThrow(
			/inline-syntax "@" claimed \[0, 9\), past the scan range end 5/
		);
	});

	// Half-open `[start, end)`: `end` is where the parse continues, so a claim ending exactly
	// at the range end is the ordinary full-range case, not an overrun.
	it('accepts a claim ending exactly at the range end', () => {
		const handler: TestHandler = {
			kind: 'tag',
			prefix: '@',
			recognizer: (raw, pos, end) => ({ kind: 'text', start: pos, end, text: raw.slice(pos, end) })
		};
		expect(parsedWith(handler, RAW, SHORT_END)).toMatchObject([
			{ kind: 'text', start: 0, end: 5, text: '@tag@' }
		]);
	});

	// A handler that honours its range is unaffected by bytes past `end` whatever they spell:
	// declining a claim that would exceed the range is the contract.
	it('leaves an inline syntax handler that honours the range alone', () => {
		const handler: TestHandler = {
			kind: 'tag',
			prefix: '@',
			recognizer: (raw, pos, end) => {
				const close = raw.indexOf('@', pos + 1);
				return close < 0 || close + 1 > end
					? null
					: { kind: 'text', start: pos, end: close + 1, text: 'ok' };
			}
		};
		expect(parsedWith(handler, RAW, SHORT_END)[0]).toMatchObject({ start: 0, end: 5 });
	});

	// A prefix handler on a character the parse reads itself and a bare handler on another
	// character each get the check.
	it('guards a prefix handler on a built-in character too', () => {
		const handler: TestHandler = {
			kind: 'embed',
			prefix: '![[',
			recognizer: (raw, pos): InlineNode => ({
				kind: 'text',
				start: pos,
				end: raw.length,
				text: 'x'
			})
		};
		expect(() => parsedWith(handler, '![[a]] trailing', 6)).toThrow(
			/inline-syntax "!\[\[" claimed \[0, 15\), past the scan range end 6/
		);
	});
});

describe('a claim that breaks the contract fails the parse', () => {
	it.each([
		['starts off the trigger', (pos: number) => ({ start: pos + 1, end: pos + 2 })],
		['does not advance', (pos: number) => ({ start: pos, end: pos })],
		['ends past the range', (pos: number) => ({ start: pos, end: pos + 5 })]
	])('a node that %s throws', (_name, span) => {
		const handler: TestHandler = {
			kind: 'cash',
			prefix: '$',
			recognizer: (_raw, pos) => ({ kind: 'text', text: '', ...span(pos) })
		};
		expect(() => parsedWith(handler, 'a$bc', 4)).toThrow(/"\$"/);
	});
});
