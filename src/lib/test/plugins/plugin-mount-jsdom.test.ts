// @vitest-environment jsdom
// Mounting a plugin component through the published API only: the in-repo mount harness is not
// packaged, so an author's recipe has to stand alone, and this file is that recipe.
// Miss-analysis: every mounted-block suite used the internal harness, never the published API.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import type { EditorInstance } from '#lib';
import { Editor } from '#lib/svelte.js';
import { textBlockView, OPENER_PRIORITIES, type ParsedLine } from '#lib/plugin.js';
import { definePlugin } from '#lib/schema/plugin-install.js';
import { declarePluginKind } from '#lib/schema/plugin-kind.js';
import { registerBlockKind } from '#lib/schema/block-kind-descriptor.js';
import type { EditorPlugin } from '#lib/schema/plugin-install.js';
import { svelteBlockView } from '#lib/components/svelte-block-view.js';
import { headless } from '#lib/testing.js';
import { READING_WRITE_TAG } from '#lib/editor-actions/commit/reading-write-gate.js';
import type { PresentationMode } from '#lib/presentation-mode.js';
import { settleEditor } from '#lib/test/harness/settle.js';
import { takeDevWarns } from '#lib/test/support/warn-gate.js';
import PlainLeafBlock from './fixtures/PlainLeafBlock.svelte';

const KIND = 'jsdom-mount-leaf';
const MARKER = '@@';
const SOURCE = `intro\n\n${MARKER}\nfirst\nsecond\n${MARKER}\n\noutro\n`;

/** A closed `@@ … @@` block, multi-line on purpose so the block's newlines are observable. */
function markerBlockExtent(lines: readonly ParsedLine[], index: number): number {
	if (lines[index].text !== MARKER) return 0;
	for (let i = index + 1; i < lines.length; i++) {
		if (lines[i].text === MARKER) return i - index + 1;
	}
	return 0;
}

function markerLeafPlugin(view = svelteBlockView(PlainLeafBlock)): EditorPlugin {
	return definePlugin({
		name: 'jsdommountplugin',
		setup: () => {
			const kind = declarePluginKind(KIND);
			registerBlockKind(kind, {
				opener: {
					priority: OPENER_PRIORITIES.thematicBreak - 5,
					interruptsParagraph: false,
					tryOpen: (ctx) => {
						const consumed = markerBlockExtent(ctx.lines, ctx.index);
						if (consumed === 0) return null;
						const raw = ctx.lines
							.slice(ctx.index, ctx.index + consumed)
							.map((l) => l.raw)
							.join('');
						return { node: { kind, raw, leadingTrivia: ctx.leadingTrivia }, consumed };
					}
				},
				view,
				gapEdges: 'none',
				mergeRole: 'not-mergeable',
				editable: true,
				supportsInline: false
			});
		}
	});
}

let instance: EditorInstance | null = null;
let target: HTMLElement | null = null;

function mountEditor(plugins: EditorPlugin[], presentationMode?: PresentationMode): HTMLElement {
	target = document.createElement('div');
	document.body.appendChild(target);
	instance = mount(Editor, {
		target,
		// A short fixture, so it stays under the windowing watermark and every block mounts.
		props: { source: SOURCE, plugins, scrollMode: 'host' as const, presentationMode }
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

describe('mounting a plugin block through the published surface', () => {
	it('renders the plugin leaf as an editable surface holding its raw bytes', () => {
		const root = mountEditor([markerLeafPlugin()]);

		const leaf = root.querySelector<HTMLElement>('.plain-leaf-block');
		expect(leaf, 'the plugin component mounted').not.toBeNull();
		expect(leaf?.getAttribute('contenteditable')).toBe('true');
		// The single-text-node rule: the element's text is the block's raw, newlines included.
		expect(leaf?.textContent).toBe(`${MARKER}\nfirst\nsecond\n${MARKER}`);
		expect(leaf?.childNodes).toHaveLength(1);
	});

	it('round-trips the seeded document byte-for-byte with the plugin installed', () => {
		mountEditor([markerLeafPlugin()]);
		expect(instance?.doc.text).toBe(SOURCE);
	});

	// Non-vacuity: without the plugin the same bytes mount as built-in blocks, so the
	// assertions above are reading the plugin's own component, not a coincidence.
	it('mounts no plugin surface when the plugin is absent', () => {
		const root = mountEditor([]);
		expect(root.querySelector('.plain-leaf-block')).toBeNull();
		expect(instance?.doc.text).toBe(SOURCE);
	});
});

describe('a plugin kind drawn by textBlockView', () => {
	it('mounts the editor text block with its class, and typing into it writes the source', async () => {
		const root = mountEditor([markerLeafPlugin(textBlockView({ blockClass: 'marker-text' }))]);
		const leaf = root.querySelector<HTMLElement>('.text-editable-block.marker-text');
		expect(leaf, 'the text block mounted for the plugin kind').not.toBeNull();
		expect(leaf?.getAttribute('contenteditable')).toBe('true');

		leaf!.textContent = `${MARKER}
first!
second
${MARKER}`;
		leaf!.dispatchEvent(new InputEvent('input', { bubbles: true }));
		await settleEditor();

		expect(instance?.doc.text).toBe(SOURCE.replace('first', 'first!'));
	});
});

// Miss-analysis: no test drove an input into a plain-mode leaf in reading mode.
describe('a plain-mode plugin leaf in reading mode', () => {
	it('is not editable, and an input that reaches it anyway writes nothing', async () => {
		const root = mountEditor([markerLeafPlugin()], 'reading');
		const leaf = root.querySelector<HTMLElement>('.plain-leaf-block')!;
		expect(leaf.getAttribute('contenteditable')).toBe('false');

		leaf.textContent = `${MARKER}\nedited\n${MARKER}`;
		leaf.dispatchEvent(new InputEvent('input', { bubbles: true }));
		await settleEditor();

		expect(instance?.doc.text).toBe(SOURCE);
		expect(takeDevWarns().map((w) => w.tag)).toEqual([READING_WRITE_TAG]);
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
