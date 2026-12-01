import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { PluginsPage } from './helpers';
import { gotoReady } from '../../goto-ready';
import { edgeKey } from '../../platform-keys';

// The doc-stats plugin writes one record per live editor to `window.__docStats`, which every test
// here reads (requirements/plugins/doc-stats-context.md). Single-editor cases run on
// `/test/plugins?seed=docstats`, labeled 'default'; two-editor cases on `/test/plugins/multi`.

interface StatsRecord {
	label: string;
	blocks: number;
	edits: number;
}
type StatsMap = Record<string, StatsRecord>;

function readStats(page: Page): Promise<StatsMap> {
	return page.evaluate(() => (window.__docStats ?? {}) as StatsMap);
}

// The predicate is serialized into the page (the waitForDoc pattern in ./helpers),
// so it must be closure-free: reference only its `s` parameter.
async function waitForStats(
	page: Page,
	predicate: (stats: StatsMap) => boolean,
	timeout = 5000
): Promise<StatsMap> {
	await page.waitForFunction(
		(predSrc) => {
			const stats = window.__docStats;
			if (!stats) return false;
			return new Function('s', `return (${predSrc})(s);`)(stats) === true;
		},
		predicate.toString(),
		{ timeout, polling: 16 }
	);
	return readStats(page);
}

const soleRecord = (stats: StatsMap): StatsRecord => Object.values(stats)[0];

// ── Single instance: /test/plugins?seed=docstats (two paragraphs) ───────────

test.describe('doc-stats context chain: single instance', () => {
	let editor: PluginsPage;

	test.beforeEach(async ({ page }) => {
		editor = new PluginsPage(page);
		await editor.gotoPlugins('docstats');
		await waitForStats(page, (s) => Object.keys(s).length === 1);
	});

	test('setup runs once per editor with a live document: the stats match the seeded content', async ({
		page
	}) => {
		const stats = await readStats(page);
		expect(Object.values(stats)).toEqual([{ label: 'default', blocks: 2, edits: 0 }]);
	});

	test('an edit event recomputes stats: typing updates the edit count', async ({ page }) => {
		await editor.clickBlock(0);
		await editor.typeSlowly(' plus');
		// The `input` edit event flushes after the typing pause; the poll waits for it.
		await waitForStats(
			page,
			(s) => (Object.values(s)[0]?.edits ?? 0) >= 1 && Object.values(s)[0]?.blocks === 2
		);
	});
});

// ── The attach survives a structural edit ───────────────────────────────────
// Attaching inside a tracking effect would re-run on the first `children` change, resetting the
// edit count and dropping the record; a split, an undo and an input rule that out.

test.describe('doc-stats context chain: attach survives a structural edit', () => {
	test('Enter split + undo leave the subscription live', async ({ page }) => {
		const editor = new PluginsPage(page);
		await editor.gotoPlugins('docstats');
		await waitForStats(page, (s) => Object.values(s)[0]?.blocks === 2);

		await editor.clickBlock(0);
		await page.keyboard.press(edgeKey('lineEnd'));
		await page.keyboard.press('Enter');
		// `blocks` reads the live document, so the split's momentary empty paragraph counts.
		const afterSplit = await waitForStats(page, (s) => Object.values(s)[0]?.blocks === 3);
		const editsAfterSplit = soleRecord(afterSplit).edits;
		expect(editsAfterSplit).toBeGreaterThanOrEqual(1);

		await page.keyboard.press('ControlOrMeta+z');
		const afterUndo = await waitForStats(page, (s) => Object.values(s)[0]?.blocks === 2);
		expect(soleRecord(afterUndo).edits).toBeGreaterThan(editsAfterSplit);

		await editor.typeSlowly('x');
		const afterType = await waitForStats(page, (s) => (Object.values(s)[0]?.edits ?? 0) >= 3);
		expect(soleRecord(afterType).blocks).toBe(2);
	});
});

// ── Two editors: /test/plugins/multi (left: 1 block, right: 2 blocks) ───────

test.describe('doc-stats context chain: two editors', () => {
	test.beforeEach(async ({ page }) => {
		await gotoReady(page, '/test/plugins/multi');
		await waitForStats(page, (s) => Object.keys(s).length === 2);
	});

	test('per-instance options and identity: distinct labels, editorIds, block counts', async ({
		page
	}) => {
		const stats = await readStats(page);
		// Two keys in the registry are the proof that the editor ids differ: a shared id would
		// collapse the second set() into the first and leave one record.
		expect(Object.keys(stats)).toHaveLength(2);
		const byLabel = Object.fromEntries(Object.values(stats).map((r) => [r.label, r]));
		expect(byLabel['left']).toMatchObject({ blocks: 1, edits: 0 });
		expect(byLabel['right']).toMatchObject({ blocks: 2, edits: 0 });
	});

	test('unmounting an editor runs the disposer: its record leaves the registry', async ({
		page
	}) => {
		await page.getByTestId('toggle-right').click();
		const stats = await waitForStats(page, (s) => Object.keys(s).length === 1);
		expect(soleRecord(stats).label).toBe('left');
	});
});
