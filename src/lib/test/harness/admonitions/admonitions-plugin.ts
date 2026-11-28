/** The admonitions package's old `setup` plugin: the `:::note` directive container and native
 *  GitHub alerts, both drawn by one component. */

import { definePlugin, type EditorPlugin } from '#lib/plugin.js';
import { svelteBlockView } from '#lib/components/svelte-block-view.js';
import { registerAdmonitions } from './admonition-kind';
import AdmonitionBlock from './AdmonitionBlock.svelte';

export function admonitionsPlugin(): EditorPlugin {
	return definePlugin({
		name: 'admonitions',
		setup() {
			registerAdmonitions(svelteBlockView(AdmonitionBlock));
		}
	});
}
