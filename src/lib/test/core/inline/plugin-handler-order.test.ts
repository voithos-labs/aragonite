// Which claim takes a trigger two of them match, read through the parse: the longer prefix first, a
// declining claim handing the trigger on, and a claim on a character the parse reads itself.
// Miss-analysis: the order was pinned only on the registry's internal sorted list, so a parse that
// consulted handlers in another order passed every test reaching the published entries.
import { describe, expect, it } from 'vitest';
import type { InlineNode } from '#lib';
import { handlerGrammar, type TestHandler } from '#lib/test/harness/inline-handlers.js';
import { parsed } from './scan/scan-test-helpers';

/** A claim on its own prefix, as a node of kind `name`. */
function claiming(name: string, prefix: string): TestHandler {
	return {
		kind: name,
		prefix,
		recognizer: (raw, pos, end) =>
			raw.startsWith(prefix, pos) && pos + prefix.length <= end
				? { kind: name as InlineNode['kind'], start: pos, end: pos + prefix.length }
				: null
	};
}

const declining = (name: string, prefix: string): TestHandler => ({
	kind: name,
	prefix,
	recognizer: () => null
});

/** The kinds `raw` parses to with `handlers` listed in the given order. */
function kindsWith(raw: string, handlers: TestHandler[]): string[] {
	return parsed(raw, 0, raw.length, undefined, handlerGrammar(handlers)).map((node) => node.kind);
}

const ORDERS = [
	['in list order', (h: TestHandler[]) => h],
	['in reverse list order', (h: TestHandler[]) => [...h].reverse()]
] as const;

describe.each(ORDERS)('two handlers matching one trigger, %s', (_name, order) => {
	it('the longer prefix claims', () => {
		const handlers = [claiming('single', ':'), claiming('pair', '::')];
		expect(kindsWith('::x', order(handlers))).toEqual(['pair', 'text']);
	});

	it('a declining handler hands the trigger to the next one in order', () => {
		const handlers = [declining('pair', '::'), claiming('single', ':')];
		expect(kindsWith('::x', order(handlers))).toEqual(['single', 'single', 'text']);
	});

	it('every handler declining leaves the trigger as text', () => {
		const handlers = [declining('pair', '::'), declining('single', ':')];
		expect(kindsWith('::x', order(handlers))).toEqual(['text']);
	});
});

describe('a claiming handler and the bare urls around it', () => {
	it.each([
		['a www link', 'w', 'go www.a.co', ['text', 'mark', 'mark', 'mark', 'text']],
		['an email', '@', 'me@a.co', ['text', 'mark', 'text']]
	])('takes the bytes %s would have linked', (_name, trigger, raw, kinds) => {
		expect(kindsWith(raw, [claiming('mark', trigger)])).toEqual(kinds);
	});

	it('leaves a bare url outside its claim linked', () => {
		expect(kindsWith('$ www.a.co', [claiming('mark', '$')])).toEqual(['mark', 'text', 'autolink']);
	});
});

describe('a handler on a character the editor parses itself', () => {
	it('claims ahead of the built-in reading when its prefix matches', () => {
		expect(kindsWith('[^x](u)', [claiming('note', '[^')])).toEqual(['note', 'text']);
	});

	it('leaves the built-in reading whole when it declines', () => {
		const raw = '[^x](u)';
		const builtIn = parsed(raw, 0, raw.length);
		const grammar = handlerGrammar([declining('note', '[^')]);
		expect(parsed(raw, 0, raw.length, undefined, grammar)).toEqual(builtIn);
		expect(builtIn.map((node) => node.kind)).toEqual(['link']);
	});
});
