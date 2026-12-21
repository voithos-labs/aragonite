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

// The held batch also writes the text the edit handler writes, so the editor's next batch joins it.
function entangle() {
	host.text = host.text + '\n';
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
				const write = () => {
					host.text = doc.text;
					host.blocks = doc.blocks.length;
				};
				// A deferring host writes a microtask later, after Svelte's own flush of the edit.
				if (/** @type {any} */ (window).__host.defer) queueMicrotask(write);
				else write();
			}
		);
	});
}

if (typeof window !== 'undefined')
	/** @type {any} */ (window).__host = {
		hold,
		resolve,
		entangle,
		host,
		editor: null,
		defer: false
	};
