import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { spellcheck } from '#packages/spellcheck/src/index.js';

const manifest = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as { version: string };

describe('spellcheck', () => {
	it('names its package’s version and the editor it releases with', () => {
		expect(spellcheck.name).toBe('spellcheck');
		expect(spellcheck.version).toBe(manifest('packages/spellcheck/package.json').version);
		expect(spellcheck.editor).toBe(manifest('package.json').version);
	});
});
