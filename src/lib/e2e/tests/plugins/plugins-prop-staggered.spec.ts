import { test, expect } from '../../fixtures';
import { type Page } from '@playwright/test';
import { gotoReady } from '../../goto-ready';

// `/test/plugins/staggered` mounts editor 1 with the callout value at load and, on a click, editor 2
// adding the memo value, read through `__test` and `__test2`.

interface BlockInfo {
	kind: string;
	child0: string | null;
}

async function readKinds(page: Page, handle: '__test' | '__test2'): Promise<BlockInfo[]> {
	return page.evaluate((h) => {
		const doc = (window as unknown as Record<string, { getDocument(): unknown }>)[h].getDocument();
		const children = (doc as { children: { kind: string; children?: { kind: string }[] }[] })
			.children;
		return children.map((c) => ({ kind: c.kind, child0: c.children?.[0]?.kind ?? null }));
	}, handle);
}

const kindsOf = (blocks: BlockInfo[]): string[] => blocks.map((b) => b.kind);
const blockOfKind = (blocks: BlockInfo[], kind: string): BlockInfo | undefined =>
	blocks.find((b) => b.kind === kind);

test.describe('plugins prop: staggered second-editor mount', () => {
	let editorOne: BlockInfo[];
	let editorTwo: BlockInfo[];

	test.beforeEach(async ({ page }) => {
		await gotoReady(page, '/test/plugins/staggered');
		editorOne = await readKinds(page, '__test'); // editor 1 has already parsed

		await page.getByTestId('mount-second').click();
		await page.waitForFunction(
			() => (window as unknown as { __test2?: unknown }).__test2 !== undefined,
			null,
			{ timeout: 10_000 }
		);
		editorTwo = await readKinds(page, '__test2');
	});

	test('the late mount reads its own plugin on its first parse', () => {
		expect(kindsOf(editorTwo)).toEqual(['callout/callout', 'memo/memo']);
	});

	// The fixture fails the run on any invariant message, so none fired.
	test("a later editor's plugin never reaches the editor that doesn't list it", async ({
		page
	}) => {
		expect(kindsOf(editorOne)).toEqual(['callout/callout', 'paragraph']);
		expect(kindsOf(await readKinds(page, '__test'))).toEqual(['callout/callout', 'paragraph']);
	});

	test('the shared callout plugin resolves the callout in both editors', () => {
		const noteOne = blockOfKind(editorOne, 'callout/callout');
		const noteTwo = blockOfKind(editorTwo, 'callout/callout');
		expect(noteOne?.child0).toBe('directiveOpenerLine');
		expect(noteTwo?.child0).toBe('directiveOpenerLine');
	});
});
