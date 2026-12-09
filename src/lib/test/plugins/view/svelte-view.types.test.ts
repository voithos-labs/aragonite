/**
 * Type pins: `svelteView` fits a component to any slot whose props cover the ones it declares, and
 * a component asking for a prop the slot never passes doesn't type-check.
 */
import { it, expect } from 'vitest';
import type { Component } from 'svelte';
import { type DecorationWidgetSpec, type Decoration } from '#lib/decorations/types.js';
import { type InlineMenuSource, type InlineMenuRowProps } from '#lib/inline-menu/types.js';
import type { PluginView } from '#lib/plugin.js';
import type { WidgetProps } from '#lib/schema/inline-type.js';
import { svelteView } from '#lib/svelte.js';

const sourceOnly = null as unknown as Component<{ source: string }>;
const fullWidget = null as unknown as Component<WidgetProps<number>>;
const overAsking = null as unknown as Component<WidgetProps<number> & { extra: string }>;
const decorationWidget = null as unknown as Component<{ decoration: Decoration }>;
const row = null as unknown as Component<InlineMenuRowProps>;

export const subsetWidget: PluginView<WidgetProps<number>> = svelteView(sourceOnly);

export const widget: PluginView<WidgetProps<number>> = svelteView(fullWidget);

// @ts-expect-error the slot never passes `extra`
export const overAskingWidget: PluginView<WidgetProps<number>> = svelteView(overAsking);

export const decoration: DecorationWidgetSpec = { view: svelteView(decorationWidget) };

// @ts-expect-error a decoration widget gets `{ decoration }`, not an inline widget's props
export const wrongSlot: DecorationWidgetSpec = { view: svelteView(fullWidget) };

export const menuRow: InlineMenuSource['row'] = svelteView(row);

it('makes a view function from a component', () => {
	expect(typeof svelteView(sourceOnly)).toBe('function');
});
