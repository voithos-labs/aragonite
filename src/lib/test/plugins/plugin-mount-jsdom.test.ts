// @vitest-environment jsdom
// Mounting a plugin through the published API only: the in-repo mount harness is not packaged, so
// an author's recipe has to stand alone, and this file is that recipe.
// Miss-analysis: every mounted-block suite used the internal harness, never the published API.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import type { EditorInstance, PluginsProp } from '#lib';
import { Editor } from '#lib/svelte.js';
import { definePlugin, lineBlock } from '#lib/plugin.js';
import { headless } from '#lib/testing.js';
import { settleEditor } from '#lib/test/harness/settle.js';

const SOURCE = 'intro\n\n@@ marked\n\noutro\n';

const marker = definePlugin({
	name: 'jsdommount',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({
		blocks: [
			lineBlock({
				name: 'marker',
				label: 'Marker',
				match: /^@@ (?<text>.*)$/,
				sample: '@@ x',
				insert: { none: 'a test block type' }
			})
		]
	})
});

let instance: EditorInstance | null = null;
let target: HTMLElement | null = null;

function mountEditor(plugins: PluginsProp): HTMLElement {
	target = document.createElement('div');
	document.body.appendChild(target);
	instance = mount(Editor, {
		target,
		// A short fixture, so it stays under the windowing watermark and every block mounts.
		props: { source: SOURCE, plugins, scrollMode: 'host' as const }
	}) as EditorInstance;
	flushSync();
	return target;
}

beforeEach(() => {
	headless();
});

afterEach(() => {
	if (instance) void unmount(instance);
	target?.remove();
	instance = null;
	target = null;
});

describe('mounting a plugin block type through the published surface', () => {
	it('reads its line as the type and round-trips the document byte for byte', () => {
		mountEditor([marker]);
		expect(instance?.doc.blocks.map((block) => block.type.name)).toContain('jsdommount/marker');
		expect(instance?.doc.text).toBe(SOURCE);
	});

	it('writes what is typed into its line to the source', async () => {
		const root = mountEditor([marker]);
		const line = [...root.querySelectorAll<HTMLElement>('[contenteditable="true"]')].find((el) =>
			el.textContent?.includes('marked')
		)!;
		line.textContent = line.textContent!.replace('marked', 'marked!');
		line.dispatchEvent(new InputEvent('input', { bubbles: true }));
		await settleEditor();
		expect(instance?.doc.text).toBe(SOURCE.replace('marked', 'marked!'));
	});

	// Non-vacuity: without the plugin the same bytes read as a paragraph.
	it('reads the line as a paragraph when the plugin is absent', () => {
		mountEditor([]);
		expect(instance?.doc.blocks.map((block) => block.type.name)).not.toContain('jsdommount/marker');
		expect(instance?.doc.text).toBe(SOURCE);
	});
});

// Miss-analysis: every caller ran in a bare jsdom, so no stub met an API already in place.
describe('headless', () => {
	it('keeps a ResizeObserver the environment already provides', () => {
		class RealResizeObserver {
			observe(): void {}
			unobserve(): void {}
			disconnect(): void {}
		}
		const globals = globalThis as { ResizeObserver?: unknown };
		const previous = globals.ResizeObserver;
		globals.ResizeObserver = RealResizeObserver;
		try {
			headless();
			expect(globals.ResizeObserver).toBe(RealResizeObserver);
		} finally {
			globals.ResizeObserver = previous;
		}
	});

	it('installs the observer jsdom lacks when it is absent', () => {
		const globals = globalThis as { ResizeObserver?: unknown };
		const previous = globals.ResizeObserver;
		delete globals.ResizeObserver;
		try {
			headless();
			expect(typeof globals.ResizeObserver).toBe('function');
		} finally {
			globals.ResizeObserver = previous;
		}
	});

	// The second guard reads a prototype property rather than a global, so it fails on its own.
	it('keeps a scrollIntoView the environment already provides', () => {
		const provided = () => {};
		const previous = Element.prototype.scrollIntoView;
		Element.prototype.scrollIntoView = provided;
		try {
			headless();
			expect(Element.prototype.scrollIntoView).toBe(provided);
		} finally {
			Element.prototype.scrollIntoView = previous;
		}
	});

	it('installs the scroll shim jsdom lacks when it is absent', () => {
		const proto = Element.prototype as { scrollIntoView?: unknown };
		const previous = proto.scrollIntoView;
		delete proto.scrollIntoView;
		try {
			headless();
			expect(typeof proto.scrollIntoView).toBe('function');
		} finally {
			proto.scrollIntoView = previous;
		}
	});
});
