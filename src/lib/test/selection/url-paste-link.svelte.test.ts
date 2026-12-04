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
	const editor = mountEditor({ source });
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
		['a paragraph', 'ab\ncd\n', [0], `a[b\nc](${URL})d\n`],
		['a quote', '> ab\n> cd\n', [0, 0], `> a[b\n> c](${URL})d\n`]
	])('links across a soft line break in %s', async (_, source, path, after) => {
		const editor = await selected(source, { path, offset: 1 }, { path, offset: 4 });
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
