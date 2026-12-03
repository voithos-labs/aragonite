/**
 * Tags inside the text, limestone's own integration reproduced here as an `inline()` widget: a bare
 * `#` claim whose widget paints the tag, shows its source when the caret arrows in, and follows on
 * the click the host picked. The harness records each follow, so a spec can check the gesture
 * reached the widget.
 */
import { definePlugin, inline } from '#lib/plugin.js';
import { svelteView } from '#lib/svelte.js';
import BodyTag from './BodyTag.svelte';
import { recognizeTag } from '../../../../../examples/showcase/tag-scan';
import { tagMenu } from '../../../../../examples/showcase/tag-marks';

export const BODY_TAG_KIND = 'harness-tags/tag';

const tag = inline({
	name: 'tag',
	label: 'Tag',
	prefix: '#',
	match: (text, at, end) => recognizeTag(text, at, end)?.end ?? -1,
	read: (claim) => ({ name: claim.slice(1) }),
	sample: '#tag',
	widget: { delete: 'select-first', arrows: 'into', click: 'follow' },
	draw: svelteView(BodyTag),
	follow(data) {
		const probe = window as Window & { __tagActivations?: string[] };
		(probe.__tagActivations ??= []).push(data.name);
	}
});

export const tagsPlugin = definePlugin({
	name: 'harness-tags',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({ inlines: [tag] })
});

/** The showcase's `#` menu alone, listed beside the tags. */
export const tagMenuPlugin = definePlugin({
	name: 'harness-tag-menu',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({ menus: [tagMenu] })
});
