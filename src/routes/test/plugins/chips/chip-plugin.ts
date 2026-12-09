/**
 * `{{name}}` chips: an `inline()` widget that is drawn and never shows its source, so the caret
 * selects it whole, and that follows on the click the host picked, so Mod+K beside it reaches the
 * widget too.
 */
import { definePlugin, inline } from '#lib/plugin.js';
import { svelteView } from '#lib/svelte.js';
import Chip from './Chip.svelte';

const chip = inline({
	name: 'chip',
	label: 'Chip',
	prefix: '{{',
	match: /\{\{([^}\n]+)\}\}/,
	read: ([, name]) => ({ name }),
	sample: '{{chip}}',
	widget: { delete: 'select-first', arrows: 'select', click: 'follow' },
	draw: svelteView(Chip),
	// The host's link click lands on the chip, which has nowhere to go.
	follow() {}
});

export const chipsPlugin = definePlugin({
	name: 'harness-chips',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({ inlines: [chip] })
});
