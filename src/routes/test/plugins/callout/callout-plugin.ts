/**
 * `:::callout` boxes, a plugin value on `colonLines` drawn by a Svelte component. Two names, one
 * block type: Mod+7 and Mod+8 write `callout` or `aside` into the opening line, which is the box's
 * title row. Dev and e2e harness only; the unit suites list it through `useFixturePlugins`.
 */
import { colonLines, command, container, definePlugin, type Block } from '#lib/plugin.js';
import { svelteBlock } from '#lib/svelte.js';
import CalloutBlock from './CalloutBlock.svelte';

/** The name on the opening line. */
export interface CalloutData {
	name: string;
}

export const CALLOUT_KIND = 'callout/callout';

const setName = (id: string, name: string) =>
	command<Block<CalloutData>>({
		id,
		title: `Make ${name}`,
		run(editor, block) {
			void editor.edit().data(block, { name }).commit();
		}
	});

export const calloutType = container<CalloutData>({
	name: 'callout',
	label: 'Callout',
	lines: colonLines({ names: ['callout', 'aside'] }),
	// Not Mod+Shift+digit: the browser turns a Shift-held digit into its layout's symbol, so the
	// chord would never match. Mod+0 to Mod+6 belong to heading.cycle.
	chords: {
		'Mod+7': setName('make-callout', 'callout'),
		'Mod+8': setName('make-aside', 'aside')
	},
	sample: ':::callout My Title\n\nbody\n\n:::\n',
	insert: { none: 'a harness block type' },
	draw: svelteBlock(CalloutBlock)
});

export const calloutPlugin = definePlugin({
	name: 'callout',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({ blocks: [calloutType] })
});
