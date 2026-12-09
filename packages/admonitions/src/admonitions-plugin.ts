/**
 * Callouts: a `:::note` box, one type over five names whose opening line is its title row, and
 * GitHub's `> [!NOTE]` alert, kept as GitHub bytes. One component draws both. With
 * `convertAlertsOnPaste`, an alert a paste brings lands as the `:::` box instead.
 */

import {
	builtin,
	colonLines,
	command,
	container,
	definePlugin,
	grammar,
	pasteRewrite,
	QUOTE_LINES,
	type Block,
	type Doc
} from '@voithos-labs/aragonite/plugin';
import { svelteBlock } from '@voithos-labs/aragonite/svelte';
import AdmonitionBlock from './AdmonitionBlock.svelte';
import { convertAlertBlockquoteRaw } from './gh-alert';
import {
	ADMONITION_KINDS,
	coerceAdmonitionName,
	type AdmonitionData,
	type AlertData
} from './kinds';

export interface AdmonitionsOptions {
	/** Rewrite a pasted GitHub alert to `:::name` source (default false); off, it stays an alert. */
	convertAlertsOnPaste?: boolean;
}

const cycle = (id: string, title: string, step: number) =>
	command<Block<AdmonitionData>>({
		id,
		title,
		run(editor, block) {
			const count = ADMONITION_KINDS.length;
			const at = ADMONITION_KINDS.indexOf(coerceAdmonitionName(block.data.name));
			const name = ADMONITION_KINDS[(at + step + count) % count];
			void editor
				.edit()
				.data(block, { ...block.data, name })
				.commit();
		}
	});

// Each step is one undo step, the last name wrapping round to the first.
const nextKind = cycle('next-kind', 'Next kind', 1);
const previousKind = cycle('previous-kind', 'Previous kind', -1);

const admonition = container<AdmonitionData>({
	name: 'admonition',
	label: 'Admonition',
	role: 'prose',
	lines: colonLines({ names: ADMONITION_KINDS }),
	chords: { 'Mod+7': nextKind },
	// No key of its own: a host binds `admonitions/previous-kind` or runs it.
	commands: [previousKind],
	sample: ':::note Heads up\n\nbody\n\n:::\n',
	insert: {
		label: 'Note',
		icon: 'info',
		keywords: ['note', 'admonition', 'callout'],
		insert: ':::note\n\n:::\n'
	},
	draw: svelteBlock(AdmonitionBlock)
});

const HEAD = new RegExp(`^[ \\t]*\\[!(${ADMONITION_KINDS.join('|')})\\][ \\t]*$`, 'i');

const alert = container<AlertData>({
	name: 'alert',
	label: 'Alert',
	// Ahead of the quote, which would take the alert as a plain one.
	before: builtin.blocks.blockquote,
	interrupts: true,
	merges: { key: 'alertType' },
	lines: {
		...QUOTE_LINES,
		head: {
			match: HEAD,
			data: (match) => ({ alertType: match[1] }),
			write: (data) => `[!${data.alertType}]`
		}
	},
	sample: '> [!NOTE]\n> Heads up.\n',
	insert: { none: 'the note row inserts the box spelling of the same callout' },
	draw: svelteBlock(AdmonitionBlock)
});

/** `doc`'s text with each top-level alert written as its `:::` box, or null with none; an alert
 *  inside another block stays, since writing it would mean rewriting what holds it. */
export function alertsAsBoxes(doc: Doc): string | null {
	let out = '';
	let at = 0;
	for (const block of doc.blocks) {
		const box = block.is(alert)
			? convertAlertBlockquoteRaw(block.text, doc.eol, boxedAlerts)
			: null;
		if (box === null) continue;
		out += doc.text.slice(at, block.from) + box;
		at = block.to;
	}
	return at === 0 ? null : out + doc.text.slice(at);
}

/** `text` with each top-level alert written as its `:::` box, read as an editor listing
 *  `admonitions` reads it. */
export const boxedAlerts = (text: string): string =>
	alertsAsBoxes(grammar([admonitions]).parse(text)) ?? text;

// The whole paste as the editor reads it, so one alert line pasted into a paragraph converts too.
const alertsToBoxes = pasteRewrite({
	name: 'github-alerts',
	sample: '> [!NOTE]\n> Heads up.\n',
	into: (pasted) => alertsAsBoxes(pasted)
});

/** Callouts and GitHub alerts: list `admonitions`, or `admonitions({ convertAlertsOnPaste })`. */
export const admonitions = definePlugin<AdmonitionsOptions>({
	name: 'admonitions',
	version: '0.12.0',
	editor: '0.12.0',
	defaults: { convertAlertsOnPaste: false },
	contributes: ({ convertAlertsOnPaste }) => ({
		blocks: [admonition, alert],
		pasteRewrites: convertAlertsOnPaste ? [alertsToBoxes] : []
	})
});
