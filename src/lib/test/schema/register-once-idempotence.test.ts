import { describe, expect, it } from 'vitest';
import { declarePluginKind } from '#lib/schema/plugin-kind.js';
import {
	registerInlineSyntax,
	type InlineSyntaxRecognizer
} from '#lib/core/inline/scan/plugin-syntax.js';

const recognizer = (): InlineSyntaxRecognizer => () => null;

// registry-conflict.test.ts covers the block registries; this suite covers inline syntax and kind
// declaring.
describe('register-once still throws on duplicate under test', () => {
	it('registerInlineSyntax throws on a duplicate trigger', () => {
		registerInlineSyntax('¬', recognizer());
		expect(() => registerInlineSyntax('¬', recognizer())).toThrow(/already registered/i);
	});

	it('declarePluginKind throws on a duplicate name', () => {
		declarePluginKind('dup-under-test');
		expect(() => declarePluginKind('dup-under-test')).toThrow(/already declared/i);
	});
});
