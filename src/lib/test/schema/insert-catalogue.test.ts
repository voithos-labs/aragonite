import { describe, expect, it } from 'vitest';
import { insertRows, rowMarkdown } from '#lib/schema/insert-catalogue.js';
import { everyInstalledPlugin } from '#lib/schema/plugin-activation.js';

const everyone = everyInstalledPlugin;
const ids = () => insertRows(everyone).map((e) => e.id);

const BUILT_IN_IDS = ['bullet', 'numbered', 'todo', 'quote', 'divider', 'code', 'table'];

describe('insertRows', () => {
	it('lists the built-ins in menu order', () => {
		expect(ids()).toEqual(BUILT_IN_IDS);
	});

	it('keeps the built-in bytes the flyout has always inserted', () => {
		const byId = new Map(insertRows(everyone).map((e) => [e.id, rowMarkdown(e)]));
		expect(byId.get('code')).toBe('```\n\n```\n');
		expect(byId.get('divider')).toBe('---\n');
	});

	it('carries the keywords a filter narrows by: `td` for the to-do list, `rule` for the divider', () => {
		const keywords = new Map(insertRows(everyone).map((e) => [e.id, e.keywords]));
		expect(keywords.get('todo')).toContain('td');
		expect(keywords.get('divider')).toContain('rule');
		// An `h` keyword on the divider would put it ahead of the headings when a slash list reads `/h`.
		expect(keywords.get('divider')?.some((k) => k.startsWith('h'))).toBe(false);
	});

	it('hands out frozen entries, so a reader cannot rewrite what the flyout inserts', () => {
		const [first] = insertRows(everyone);
		expect(Object.isFrozen(first)).toBe(true);
		expect(Object.isFrozen(first.keywords)).toBe(true);
	});
});
