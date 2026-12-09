// A plugin whose `%%…%%` inline draws as a widget, for suites about how the editor mounts, clicks
// and walks one. A suite picks the widget's editing and its drawing; the kind is `PERCENT_WIDGET`.
import { definePlugin, inline, type Plugin, type PluginView } from '#lib/plugin.js';
import type { Widget, WidgetProps } from '#lib/schema/inline-type.js';

export const PERCENT_WIDGET = 'percent/widget';

export interface PercentWidgetOptions {
	widget?: Widget;
	draw?: PluginView<WidgetProps<string>>;
	follow?: (data: string) => void;
}

export function percentWidget(options: PercentWidgetOptions = {}): Plugin {
	const widget: Widget = options.widget ?? { delete: 'whole', arrows: 'into', click: 'source' };
	const construct = inline<string>({
		name: 'widget',
		label: 'Widget',
		prefix: '%%',
		match: /%%([^%\n]*)%%/,
		read: (m: RegExpExecArray) => m[1],
		sample: '%%w%%',
		widget,
		draw: options.draw ?? (() => ({})),
		...(options.follow && { follow: options.follow })
	} as never);
	return definePlugin({
		name: 'percent',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({ inlines: [construct] })
	});
}
