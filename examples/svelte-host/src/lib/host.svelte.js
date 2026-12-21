// The probe host's own state: two promises the test holds and releases by hand while the person
// types, and what the editor's `edit` event last reported. The test drives it through `window.__host`.

import { untrack } from 'svelte';

export const SOURCE = [
	'A claim[^1] and another[^two].',
	'',
	'Alpha beta gamma delta.',
	'',
	'Last line here.',
	'',
	'[^1]: The first note.',
	'[^two]: The second note.',
	''
].join('\n');

export const host = $state({
	layout: Promise.resolve('layout ready'),
	page: Promise.resolve('page ready'),
	text: SOURCE,
	blocks: 0,
	base: 0,
	insert: '',
	control: 0
});

/** @type {Record<string, (value: string) => void>} */
const release = {};

/** @param {'layout' | 'page'} name */
function hold(name) {
	host[name] = new Promise((resolve) => (release[name] = resolve));
}

/** @param {'layout' | 'page'} name @param {string} value */
function resolve(name, value) {
	release[name]?.(value);
}

/** @param {{ doc: { text: string, blocks: unknown[] } }} editor */
export function attach(editor) {
	// Untracked, so the effect that attaches never re-runs on an edit and moves the base.
	return untrack(() => {
		host.text = editor.doc.text;
		host.blocks = host.base = editor.doc.blocks.length;
		/** @type {any} */ (window).__host.editor = editor;
		return /** @type {any} */ (editor).on(
			'edit',
			(/** @type {{ doc: { text: string, blocks: unknown[] } }} */ { doc }) => {
				host.text = doc.text;
				host.blocks = doc.blocks.length;
			}
		);
	});
}

if (typeof window !== 'undefined')
	/** @type {any} */ (window).__host = { hold, resolve, host, editor: null };
