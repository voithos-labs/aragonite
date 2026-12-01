import { describe, expect, it } from 'vitest';
import type { InlineNode } from '#lib/core/nodes.js';
import { handlerGrammar, type TestHandler } from '#lib/test/harness/inline-handlers.js';
import { parsed } from './scan/scan-test-helpers';

type Recognizer = TestHandler['recognizer'];

// The label-less `{…}` form holds nothing the parse reads by itself (`{`, `}`, `=`), so only
// the claim's trigger can make it look. A `[label]` form would be read for its `[`.
const recognizer =
	(trigger: string): Recognizer =>
	(raw, pos, end) => {
		if (raw[pos] !== trigger) return null;
		const close = raw.indexOf('}', pos);
		if (close < 0 || close >= end) return null;
		return { kind: 'directiveText' as InlineNode['kind'], start: pos, end: close + 1 };
	};
const recognizeColon = recognizer(':');
const wGrammar = () => handlerGrammar([{ kind: 'w', prefix: 'w', recognizer: recognizer('w') }]);
const bangGrammar = () =>
	handlerGrammar([{ kind: 'bang', prefix: '!{', recognizer: recognizer('!') }]);

// `:` matters to the parse only before `//`, so plain prose may skip it until a handler is on it.
describe('a claim on ":" is asked in prose', () => {
	it('no claim: ":x" stays one byte-identical text node', () => {
		expect(parsed(':x', 0, 2)).toEqual([{ kind: 'text', start: 0, end: 2, text: ':x' }]);
	});

	it('a claim on ":" is consulted; ":x{k=v}" is not skipped as text', () => {
		const grammar = handlerGrammar([{ kind: 'colon', prefix: ':', recognizer: recognizeColon }]);
		const nodes = parsed(':x{k=v}', 0, 7, undefined, grammar);
		expect(nodes).not.toEqual([{ kind: 'text', start: 0, end: 7, text: ':x{k=v}' }]);
		expect(nodes.some((n) => n.kind === 'directiveText')).toBe(true);
	});
});

// `w` matters to the parse only before `ww.`, the same case as `:` above.
describe('a claim on "w" is asked in prose', () => {
	it('no claim: "wx" stays one byte-identical text node', () => {
		expect(parsed('wx', 0, 2)).toEqual([{ kind: 'text', start: 0, end: 2, text: 'wx' }]);
	});

	it('a claim on "w" is consulted: "w{k=v}" is not skipped as text', () => {
		const nodes = parsed('w{k=v}', 0, 6, undefined, wGrammar());
		expect(nodes).not.toEqual([{ kind: 'text', start: 0, end: 6, text: 'w{k=v}' }]);
		expect(nodes.some((n) => n.kind === 'directiveText')).toBe(true);
	});

	it('a claim on "w" that declines leaves www. links alone', () => {
		const raw = 'see www.example.com now';
		const nodes = parsed(raw, 0, raw.length, undefined, wGrammar());
		expect(nodes.some((n) => n.kind === 'autolink')).toBe(true);
	});
});

// `!` is built in but matters only before `[`, so a prefix handler on it needs a check of its
// own: `!{k=v}` carries no `[`.
describe('a claim on "!" is asked in prose', () => {
	it('no claim: "!{k=v}" stays one byte-identical text node', () => {
		expect(parsed('!{k=v}', 0, 6)).toEqual([{ kind: 'text', start: 0, end: 6, text: '!{k=v}' }]);
	});

	it('a claim on "!{" is consulted: "!{k=v}" does not fast-bail to text', () => {
		const nodes = parsed('!{k=v}', 0, 6, undefined, bangGrammar());
		expect(nodes).toEqual([{ kind: 'directiveText', start: 0, end: 6 }]);
	});

	it('a claim on "!" leaves prose exclamation marks alone', () => {
		const raw = 'wow! really';
		expect(parsed(raw, 0, raw.length, undefined, bangGrammar())).toEqual([
			{ kind: 'text', start: 0, end: raw.length, text: raw }
		]);
	});
});
