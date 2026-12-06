/**
 * Paint an e2e spec describes over the whole document, each decoration at its block's path and an
 * offset into the block's text, laid through plugin values listed after the route's own, so every
 * spec runs the editor's paint route. Dev and e2e harness only.
 */
import { definePlugin, type Block, type BlockPaint, type Editor, type Paint } from '#lib/plugin.js';
import type { DocumentView } from '#lib/core/node-views.js';
import type { Decoration, DecorationWidgetSpec, MarkDecoration } from '#lib/decorations/types.js';
import type { PluginsProp } from '#lib/schema/plugin-unit.js';

export interface DocPaintSpec {
	/** The plugin's name, unique on the page; a later spec's paint lies over an earlier one's. */
	name: string;
	/** Asked again for each block the editor paints, and again on `repaint`. */
	provide(doc: DocumentView): readonly Decoration[];
}

export interface DocPaints {
	add(spec: DocPaintSpec): void;
	drop(name: string): void;
	repaint(name: string): void;
}

interface PaintedEditor {
	use(plugins: PluginsProp): void;
	readonly __test: { getDocument(): DocumentView };
}

export function createDocPaints(
	editor: PaintedEditor,
	own: () => PluginsProp = () => []
): DocPaints {
	const listed = new Map<string, { plugin: PluginsProp[number]; scoped: Editor | null }>();
	const relist = () => editor.use([...own(), ...[...listed.values()].map((each) => each.plugin)]);

	return {
		add(spec) {
			const entry: { plugin: PluginsProp[number]; scoped: Editor | null } = {
				plugin: null as never,
				scoped: null
			};
			const paint = (block: Block): Paint[] => {
				const path = pathOf(block);
				if (!path) return [];
				const key = path.join();
				return spec
					.provide(editor.__test.getDocument())
					.filter((dec) => dec.path.join() === key)
					.flatMap((dec) => paintOf(dec, block) ?? []);
			};
			entry.plugin = definePlugin({
				name: spec.name,
				version: '1.0.0',
				editor: '*',
				contributes: () => ({
					setup: (scoped) => void (entry.scoped = scoped),
					paint,
					paintContainer: (block) =>
						paint(block).filter((each): each is BlockPaint => each.type === 'block')
				})
			});
			listed.set(spec.name, entry);
			relist();
		},
		drop(name) {
			if (listed.delete(name)) relist();
		},
		repaint(name) {
			listed.get(name)?.scoped?.repaint();
		}
	};
}

// ── Internal ─────────────────────────────────────────────────────────────────

/** The block's path from the document root; null for a title row, which no path names. */
function pathOf(block: Block): number[] | null {
	const path: number[] = [];
	for (let at: Block | null = block; at; at = at.parent) {
		if (at.index < 0) return null;
		path.unshift(at.index);
	}
	return path;
}

function paintOf(dec: Decoration, block: Block): Paint | null {
	const byte = (offset: number) => (offset < block.text.length ? block.byteAt(offset) : block.to);
	const range = (start: number, end: number) => {
		const from = byte(start);
		return { from, to: end > start ? byte(end - 1) + 1 : from };
	};
	switch (dec.type) {
		case 'mark':
			return {
				type: 'mark',
				...range(dec.start, dec.end),
				class: dec.class,
				attrs: dec.attrs,
				...handlers(dec)
			};
		case 'widget':
			return {
				type: 'widget',
				at: byte(dec.offset),
				side: dec.side,
				view: viewOf(dec.widget),
				data: dec
			};
		case 'replace':
			return {
				type: 'replace',
				...range(dec.start, dec.end),
				class: dec.class,
				view: dec.widget && viewOf(dec.widget),
				data: dec
			};
		case 'block':
			return {
				type: 'block',
				class: dec.class,
				attrs: dec.attrs,
				badge: dec.badge && viewOf(dec.badge),
				data: dec
			};
	}
}

/** The mark's own handlers, handed the decoration and the rects the paint route hands them. */
function handlers(dec: MarkDecoration) {
	const on = dec.interactive;
	if (!on) return {};
	return {
		hover:
			on.onHover &&
			((at: { anchor: DOMRect; rects: readonly DOMRect[] } | null) =>
				on.onHover!(dec, at && { anchor: at.anchor, rects: [...at.rects] })),
		activate:
			on.onActivate && ((at: { anchor: DOMRect }) => on.onActivate!(dec, { anchor: at.anchor })),
		click: on.onClick && ((_: unknown, event: MouseEvent) => on.onClick!(dec, event))
	};
}

// One adapter per view, so a widget painted again keeps its view and is told the new decoration.
const adapters = new WeakMap<object, (target: HTMLElement, props: { paint: Paint }) => unknown>();

function viewOf(widget: DecorationWidgetSpec): never {
	let adapter = adapters.get(widget.view);
	if (!adapter) {
		const view = widget.view;
		adapter = (target, { paint }) => {
			const drawn = view(target, { decoration: (paint as { data: Decoration }).data });
			return {
				update: (next: { paint: Paint }) =>
					drawn.update?.({ decoration: (next.paint as { data: Decoration }).data }),
				destroy: () => drawn.destroy?.()
			};
		};
		adapters.set(view, adapter);
	}
	return adapter as never;
}
