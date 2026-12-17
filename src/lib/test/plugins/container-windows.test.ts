// @vitest-environment jsdom
// A container type with `windows: false` mounts every child, where one without the field mounts a slice.
// Miss-analysis: every plugin container windowed its children, and no test held a type that lays them out sideways.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { EditorInstance } from '#lib';
import { Editor } from '#lib/svelte.js';
import { colonLines, container, definePlugin } from '#lib/plugin.js';
import { headless } from '#lib/testing.js';

type ColonData = { name: string };

const boxes = definePlugin({
	name: 'boxes',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({
		blocks: [
			container<ColonData>({
				name: 'row',
				label: 'Row',
				lines: colonLines({ names: ['row'] }),
				sample: ':::row\n\none\n\n:::\n',
				insert: { none: 'a test block type' },
				windows: false,
				height: (_block, metrics) => metrics.lineHeight * 8
			}),
			container<ColonData>({
				name: 'shelf',
				label: 'Shelf',
				lines: colonLines({ names: ['shelf', 'shelf-shut'] }),
				closable: {
					closed: (d) => d.name === 'shelf-shut',
					set: (d, closed) => ({ ...d, name: closed ? 'shelf-shut' : 'shelf' })
				},
				sample: ':::shelf\n\none\n\n:::\n',
				insert: { none: 'a test block type' },
				windows: false,
				height: (_block, metrics) => metrics.lineHeight * 8
			}),
			container<ColonData>({
				name: 'stack',
				label: 'Stack',
				lines: colonLines({ names: ['stack'] }),
				sample: ':::stack\n\none\n\n:::\n',
				insert: { none: 'a test block type' }
			})
		]
	})
});

// Never called: the type alone must refuse a box that leaves its height to its children.
export const heightless = () =>
	// @ts-expect-error `windows: false` needs `height`
	container<ColonData>({
		name: 'heightless',
		label: 'Heightless',
		lines: colonLines({ names: ['heightless'] }),
		sample: ':::heightless\n\none\n\n:::\n',
		insert: { none: 'a test block type' },
		windows: false
	});

// Long enough children that thirty of them pass the windowing budget on their estimates alone.
const childText = (i: number) => `Child ${i} ` + 'words '.repeat(800);

let instance: EditorInstance | null = null;
let target: HTMLElement | null = null;

beforeEach(() => headless());
afterEach(() => {
	if (instance) void unmount(instance);
	target?.remove();
	instance = null;
	target = null;
});

function mountBox(name: string): Element {
	const children = Array.from({ length: 30 }, (_, i) => childText(i));
	const source = ['before', `:::${name} T`, ...children, ':::', 'after'].join('\n\n') + '\n';
	target = document.createElement('div');
	document.body.appendChild(target);
	instance = mount(Editor, {
		target,
		props: { source, plugins: [boxes], scrollMode: 'host' as const }
	}) as EditorInstance;
	flushSync();
	return target.querySelector("[data-block-path='[1]'] .block-list")!;
}

const hosts = (list: Element) => list.querySelectorAll(':scope > .block-host').length;
const spacers = (list: Element) => list.querySelectorAll(':scope > .vr-spacer').length;

describe('a container type that keeps its children mounted', () => {
	it('mounts its title row and all thirty children, with no spacer', () => {
		const list = mountBox('row');
		expect(hosts(list)).toBe(31);
		expect(spacers(list)).toBe(0);
	});

	it('mounts only its title row while closed, and every child while open', () => {
		expect(hosts(mountBox('shelf-shut'))).toBe(1);
		void unmount(instance!);
		target!.remove();
		expect(hosts(mountBox('shelf'))).toBe(31);
	});

	// Non-vacuity: the same children window in a type without the field.
	it('mounts a slice of the same children in a type that windows them', () => {
		const list = mountBox('stack');
		expect(hosts(list)).toBeLessThan(31);
		expect(spacers(list)).toBeGreaterThan(0);
	});
});
