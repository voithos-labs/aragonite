import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { edgeKey } from '../../platform-keys';
import { asLf } from '../../test-content';

// Live mode: Home on a heading whose text opens with hidden markers, then Enter or a line-led
// paste. Requirements: `marked-heading-start.md`.

test.describe('text editing: a cut at a marked heading’s start', () => {
	let editor: EditorPage;

	test.beforeEach(async ({ page }) => {
		editor = new EditorPage(page);
		await editor.goto();
		await editor.setPresentationMode('live');
	});

	/** `source` loaded, the caret put on its first line by End then Home. */
	async function homeOn(source: string): Promise<void> {
		await editor.loadContent(source);
		await editor.focusBlockAtPath([0], source.indexOf('\n'));
		await editor.page.keyboard.press(edgeKey('lineEnd'));
		await editor.page.keyboard.press(edgeKey('lineStart'));
	}

	/** One Ctrl+Z gives `source` back, and a render later it still reads so. */
	async function undoneInOne(source: string): Promise<void> {
		await editor.undo();
		await editor.bridge.waitForSource((now) => asLf(now) === source);
		await editor.waitForRenderFlush();
		expect(asLf(await editor.bridge.getSource())).toBe(source);
	}

	const HEADINGS = [
		'# **Bold** title',
		'## `code` title',
		'## [link](u) title',
		'# *it* title',
		'# \\*esc title'
	];
	for (const heading of HEADINGS)
		for (const key of ['Enter', 'Shift+Enter'])
			test(`${key} on ${heading} moves the heading down whole, in one undo step`, async () => {
				const source = `${heading}\n\nbody\n`;
				await homeOn(source);
				await editor.page.keyboard.press(key);
				await editor.bridge.waitForSourceEquals(`\n${source}`);
				expect(await editor.parseConverged()).toBe(true);

				await editor.typeSlowly('x');
				const marker = heading.slice(0, heading.indexOf(' ') + 1);
				await editor.bridge.waitForSourceEquals(`\n${marker}x${source.slice(marker.length)}`);
				await editor.undo();
				await undoneInOne(source);
			});

	test('Enter on a setext title moves it down with its underline', async () => {
		const source = '**Bold** title\n---\n\nbody\n';
		await homeOn(source);
		await editor.page.keyboard.press('Enter');
		await editor.bridge.waitForSourceEquals(`\n${source}`);
		await undoneInOne(source);
	});

	const PASTES: Array<[clip: string, after: string]> = [
		['\n', '\n# **Bold** title\n\nbody\n'],
		['\npara one', '\n# para one**Bold** title\n\nbody\n'],
		['para one\n\npara two', '# **para one**\n\n**para twoBold** title\n\nbody\n']
	];
	for (const [clip, after] of PASTES)
		test(`a paste of ${JSON.stringify(clip)} there, in one undo step`, async () => {
			const source = '# **Bold** title\n\nbody\n';
			await homeOn(source);
			await editor.seedClipboard(clip);
			await editor.paste();
			await editor.bridge.waitForSourceEquals(after);
			expect(await editor.parseConverged()).toBe(true);
			await undoneInOne(source);
		});
});
