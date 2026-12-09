// Each place the editor mounts a plugin view, driven through a real editor: set up with a view,
// then the gesture that hands the view new props and the one that drops it.
import type { PluginView } from '#lib/plugin-view.js';
import type { EditorError } from '#lib/editor-events.js';
import type { WidgetProps } from '#lib/schema/inline-type.js';
import type { PluginsProp } from '#lib/schema/plugin-unit.js';
import { percentWidget } from '#lib/test/harness/percent-widget.js';
import { definePlugin, type Editor } from '#lib/plugin.js';
import type { BlockPaint, Paint, WidgetPaint } from '#lib/decorations/paint.js';
import type { InlineMenuRowProps } from '#lib/inline-menu/types.js';
import { tagsMenu } from '#lib/test/harness/tags-menu.js';
import {
	blockHostAt,
	mountEditor,
	placeCaret,
	surfaceAt,
	typeInto,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { pressKey } from '#lib/test/harness/settle.js';
import { PROBE_CLASS } from './probe-view';

export interface SlotRun {
	errors: EditorError[];
	/** Where the view drew, or null where the slot shows its fallback. */
	drawn(): Element | null;
	/** Whether the slot's fallback is on screen in the view's place. */
	fellBack(): boolean;
	/** The gesture that hands every mounted view its next props. */
	update(): Promise<void>;
	/** The gesture that drops the view. */
	remove(): Promise<void>;
}

export interface Slot<P> {
	name: string;
	/** The dev warnings a failed mount adds beside its report: a decoration widget left out says so. */
	mountFailureWarns: string[];
	run(view: PluginView<P>): Promise<SlotRun>;
}

async function editorWith(
	source: string,
	plugins?: PluginsProp
): Promise<{ m: MountedEditor; errors: EditorError[] }> {
	// Listening before the document loads, since a widget mounts with the first render.
	const m = mountEditor({ source: '', presentationMode: 'live', plugins });
	const errors: EditorError[] = [];
	m.instance.__test.getEventChannel().on('error', (error) => errors.push(error));
	m.props.source = source;
	await m.settle();
	return { m, errors };
}

const probeIn = (root: Element) => root.querySelector(`.${PROBE_CLASS}`);

export const inlineWidgetSlot: Slot<WidgetProps<string>> = {
	name: 'an inline widget',
	mountFailureWarns: [],
	async run(view) {
		const { m, errors } = await editorWith('a %%w%% b\n', [percentWidget({ draw: view })]);
		const surface = () => surfaceAt(m, [0]);
		let typed = '';
		return {
			errors,
			drawn: () => probeIn(surface()),
			fellBack: () =>
				surface().querySelector('[data-inline-widget]') === null &&
				surface().textContent!.includes('%%w%%'),
			// Typing before the widget moves it, which is the one prop a pooled widget sees change.
			async update() {
				typed += 'x';
				typeInto(surface(), `${typed}a %%w%% b`);
				await m.settle();
			},
			async remove() {
				typeInto(surface(), 'xa b');
				await m.settle();
			}
		};
	}
};

/** A plugin's paint on the first block, whose repaint hands back fresh objects at the same place. */
async function painted(
	source: string,
	paint: (from: number) => Paint[]
): Promise<{ m: MountedEditor; errors: EditorError[]; repaint(): void }> {
	let editor: Editor | undefined;
	const painter = definePlugin({
		name: 'painter',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({
			setup: (e) => void (editor = e),
			// The empty document the editor mounts with first paints nothing.
			paint: (block) => (block.index === 0 && block.text.trim() ? paint(block.from) : [])
		})
	});
	const { m, errors } = await editorWith(source, [painter]);
	return { m, errors, repaint: () => editor!.repaint() };
}

export const islandSlot: Slot<{ paint: WidgetPaint }> = {
	name: 'a decoration widget',
	mountFailureWarns: ['decorations'],
	async run(view) {
		const { m, errors, repaint } = await painted('hello world\n', (from) => [
			{ type: 'widget', at: from + 5, view }
		]);
		const island = () => surfaceAt(m, [0]).querySelector('[data-decoration-island]');
		return {
			errors,
			drawn: () => probeIn(surfaceAt(m, [0])),
			fellBack: () => island() === null || island()!.childElementCount === 0,
			async update() {
				repaint();
				await m.settle();
			},
			async remove() {
				m.instance.use([]);
				await m.settle();
			}
		};
	}
};

export const badgeSlot: Slot<{ paint: BlockPaint }> = {
	name: 'a block badge',
	mountFailureWarns: [],
	async run(view) {
		const { m, errors, repaint } = await painted('# Title\n', () => [
			{ type: 'block', badge: view }
		]);
		return {
			errors,
			drawn: () => probeIn(blockHostAt(m, [0])),
			fellBack: () => blockHostAt(m, [0]).querySelector('.decoration-badge') === null,
			async update() {
				repaint();
				await m.settle();
			},
			async remove() {
				m.instance.use([]);
				await m.settle();
			}
		};
	}
};

export const menuRowSlot: Slot<InlineMenuRowProps> = {
	name: 'an inline menu row',
	mountFailureWarns: [],
	async run(view) {
		const tags = tagsMenu(['a', 'b'], view);
		const { m, errors } = await editorWith('see\n', [tags.plugin]);
		placeCaret(surfaceAt(m, [0]), 3);
		m.instance.openMenu(tags.menu);
		await m.settle();
		const firstRow = () => m.target.ownerDocument.querySelector<HTMLElement>('[role="option"]');
		return {
			errors,
			drawn: () => (firstRow() ? probeIn(firstRow()!) : null),
			fellBack: () => firstRow()?.querySelector('.inline-menu-label')?.textContent === 'a',
			// Moving the active row changes the props of the two rows it leaves and lands on.
			async update() {
				await pressKey(surfaceAt(m, [0]), { key: 'ArrowDown' });
				await m.settle();
			},
			async remove() {
				await pressKey(surfaceAt(m, [0]), { key: 'Escape' });
				await m.settle();
			}
		};
	}
};

export const SLOTS = [inlineWidgetSlot, islandSlot, badgeSlot, menuRowSlot] as Slot<never>[];
