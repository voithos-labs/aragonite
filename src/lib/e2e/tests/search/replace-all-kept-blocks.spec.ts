import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { EditorPage } from '../../editor-page';
import { PluginsPage } from '../plugins/helpers';
import { clickInPlace } from '../../click-in-place';
import { findInput, replaceInput } from './helpers';
import { blockDifferences, renderedBlocks } from '../../page-probes';

// Replace All inside a container keeps each rewritten child's id, so the child's component takes
// the new bytes in place instead of mounting again; these rows hold that it shows them.

const WAVE = '.spell-overlay';

interface Row {
	route: '/test/plugins' | '/test/editor?spell=on';
	source: string;
	replace: string;
	/** Spelling waves before and after, where the row paints them. */
	waves?: [number, number];
}

const ROWS: Record<string, Row> = {
	'math blocks inside list items': {
		route: '/test/plugins',
		source: '- foo one\n\n  $$\n  foo^2\n  $$\n- foo two\n\n  $$\n  foo^3\n  $$\n\ntail\n',
		replace: 'bar'
	},
	'admonitions inside a quote': {
		route: '/test/plugins',
		source: '> :::note\n> foo one\n> :::\n>\n> :::note\n> foo two\n> :::\n\ntail\n',
		replace: 'bar'
	},
	'spelling marks in a nested list': {
		route: '/test/editor?spell=on',
		source: '- o\n  - foo tset a\n  - foo tset b\n  - foo tset c\n\ntail\n',
		replace: 'speling',
		waves: [3, 6]
	}
};

async function open(page: Page, route: Row['route'], source: string): Promise<EditorPage> {
	const editor = route === '/test/plugins' ? new PluginsPage(page) : new EditorPage(page);
	if (editor instanceof PluginsPage) await editor.gotoPlugins();
	else await editor.goto('?spell=on');
	await editor.loadContent(source);
	return editor;
}

for (const [name, row] of Object.entries(ROWS)) {
	test(`Replace All over ${name} shows the new bytes, and undo and redo show theirs`, async ({
		page
	}) => {
		const after = row.source.replaceAll('foo', row.replace);
		const editor = await open(page, row.route, row.source);
		// A second editor loads each document fresh, which is what the rewritten blocks must match.
		const fresh = await open(await page.context().newPage(), row.route, after);
		const waves = page.locator(WAVE);
		if (row.waves) await expect(waves).toHaveCount(row.waves[0]);
		const before = await renderedBlocks(page);

		await editor.clickBlockAtPath([1], 0);
		await page.keyboard.press('ControlOrMeta+h');
		await clickInPlace(findInput(page));
		await page.keyboard.type('foo');
		await expect(page.locator('.search-count')).toHaveText(/1\s+of\s+\d+/);
		await replaceInput(page).fill(row.replace);
		await clickInPlace(page.getByRole('button', { name: 'All', exact: true }));
		await editor.bridge.waitForSourceNotContains('foo');

		expect(await editor.bridge.getSource()).toBe(after);
		await expect
			.poll(async () =>
				blockDifferences(await renderedBlocks(page), await renderedBlocks(fresh.page))
			)
			.toEqual([]);
		if (row.waves) await expect(waves).toHaveCount(row.waves[1]);
		const replaced = await renderedBlocks(page);

		await page.keyboard.press('Escape');
		await editor.undo();
		await editor.bridge.waitForSourceContains('foo');
		expect(await editor.bridge.getSource()).toBe(row.source);
		await expect.poll(() => renderedBlocks(page)).toEqual(before);
		if (row.waves) await expect(waves).toHaveCount(row.waves[0]);

		await editor.redo();
		await editor.bridge.waitForSourceNotContains('foo');
		expect(await editor.bridge.getSource()).toBe(after);
		await expect.poll(() => renderedBlocks(page)).toEqual(replaced);
		if (row.waves) await expect(waves).toHaveCount(row.waves[1]);
	});
}
