// @vitest-environment jsdom
// A URL pasted over selected text links that text on every route that runs the paste rewrites, and
// on no route that asks none: a program's own insert writes the URL as it is. The editor's own
// copy of a URL is a mounted row (`e2e/tests/clipboard/url-paste-makes-link.spec.ts`).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SelectionPoint } from '#lib/selection/primitives.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { linkUrlOf } from '#lib/core/url-policy.js';

beforeEach(installLayoutStubs);
afterEach(async () => {
	await destroyMountedEditors();
	document.body.innerHTML = '';
});

const URL = 'https://x.test/a';

async function selected(source: string, anchor: SelectionPoint, focus: SelectionPoint) {
	const editor = mountEditor({ source, presentationMode: 'live' });
	await editor.settle();
	await editor.instance.__test.setPathSelection({ anchor, focus });
	await editor.settle();
	return editor;
}

type Mounted = Awaited<ReturnType<typeof selected>>;

function pasteEvent(text: string): Event {
	const event = new Event('paste', { bubbles: true, cancelable: true });
	Object.defineProperty(event, 'clipboardData', {
		value: {
			types: ['text/plain'],
			getData: (type: string) => (type === 'text/plain' ? text : ''),
			files: [],
			items: []
		}
	});
	return event;
}

const ROUTES: [string, (editor: Mounted, text: string) => Promise<unknown>, boolean][] = [
	[
		'a paste event',
		async (_, text) => document.activeElement!.dispatchEvent(pasteEvent(text)),
		true
	],
	['insertMarkdown', (editor, text) => editor.instance.insertMarkdown(text), true],
	[
		"a draft's insert, which asks no rewrite",
		(editor, text) => editor.instance.edit().insert(text).commit(),
		false
	]
];

describe('a URL pasted over selected text', () => {
	it.each(ROUTES)('by %s', async (_, route, links) => {
		const editor = await selected(
			'hello world\n',
			{ path: [0], offset: 6 },
			{ path: [0], offset: 11 }
		);
		await route(editor, URL);
		await editor.settle();
		expect(editor.source()).toBe(links ? `hello [world](${URL})\n` : `hello ${URL}\n`);
	});

	// The link card wraps text across a soft line break, so the paste does too.
	it.each([
		['a paragraph', 'ab\ncd\n', [0], 4, `a[b\nc](${URL})d\n`],
		['a CRLF paragraph', 'ab\r\ncd\r\n', [0], 5, `a[b\r\nc](${URL})d\r\n`],
		['a quote', '> ab\n> cd\n', [0, 0], 4, `> a[b\n> c](${URL})d\n`],
		['a list item', '- ab\n  cd\n', [0, 0, 0], 4, `- a[b\n  c](${URL})d\n`],
		['a setext title', 'ab\ncd\n===\n', [0], 4, `a[b\nc](${URL})d\n===\n`]
	])('links across a soft line break in %s', async (_, source, path, end, after) => {
		const editor = await selected(source, { path, offset: 1 }, { path, offset: end });
		document.activeElement!.dispatchEvent(pasteEvent(URL));
		await editor.settle();
		expect(editor.source()).toBe(after);
	});
});

// Miss-analysis: every row selected a word exactly, and a Windows double-click selects the space
// after it too.
describe('a URL pasted over a selection with spaces at its edges', () => {
	const SPACED = 'hello world now\n';
	it.each([
		['a trailing space', SPACED, 6, 12, `hello [world](${URL}) now\n`, true],
		['a leading space', SPACED, 5, 11, `hello [world](${URL}) now\n`, false],
		['both', SPACED, 5, 12, `hello [world](${URL}) now\n`, true],
		['a tab', 'hello world\tnow\n', 6, 12, `hello [world](${URL})\tnow\n`, true],
		['spaces only, which declines', SPACED, 5, 6, `hello${URL}world now\n`, false]
	])('links the text alone: %s', async (_, source, start, end, after, pastSpace) => {
		for (const mode of ['live', 'source'] as const) {
			const editor = mountEditor({ source, presentationMode: mode });
			await editor.settle();
			const [anchor, focus] = [start, end].map((offset) => ({ path: [0], offset }));
			await editor.instance.__test.setPathSelection({ anchor, focus });
			await editor.settle();
			document.activeElement!.dispatchEvent(pasteEvent(URL));
			await editor.settle();
			expect(editor.source()).toBe(after);
			// Read in source mode, where no hidden edge moves the caret's raw offset.
			const caret = editor.instance.__test.getPathSelection()?.focus.offset;
			if (mode === 'source' && pastSpace) expect(caret).toBe(after.indexOf('now'));
			await editor.destroy();
		}
	});
});

// A range beside a hidden edge is the card's exact range, and the paste writes the card's bytes.
describe('a URL pasted over text beside another construct', () => {
	it.each([
		['after bold', '**bold**word\n', 8, 12, `**bold**[word](${URL})\n`],
		['after a code span', '`code`word\n', 6, 10, `\`code\`[word](${URL})\n`],
		['after a link', '[a](u)word\n', 6, 10, `[a](u)[word](${URL})\n`],
		['before bold', 'word**bold**\n', 0, 4, `[word](${URL})**bold**\n`]
	])('%s', async (_, source, start, end, after) => {
		const editor = await selected(source, { path: [0], offset: start }, { path: [0], offset: end });
		document.activeElement!.dispatchEvent(pasteEvent(URL));
		await editor.settle();
		expect(editor.source()).toBe(after);
	});
});

describe('linkUrlOf', () => {
	it.each([
		[URL, URL],
		[`  ${URL}\n`, URL],
		['mailto:a@b.test', 'mailto:a@b.test'],
		['javascript:alert(1)', null],
		[`see ${URL}`, null],
		[`${URL} ${URL}`, null],
		['x.test/a', null],
		['', null]
	])('%j is %j', (text, url) => {
		expect(linkUrlOf(text)).toBe(url);
	});
});
