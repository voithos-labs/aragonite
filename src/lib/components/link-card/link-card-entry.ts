/**
 * `link.openCard`: the keyboard way to edit what the caret would go to, and the pressed state a
 * toolbar paints for it, from one lookup (`followTargetAt`). On a link or an autolink it enters the
 * card, with focus in the URL field (live mode only: every other mode shows their syntax); beside a
 * widget that goes somewhere it shows the widget's source, in any editable mode.
 */

import { canWrapRangeAsLink } from '../../core/inline/link-source-bytes';
import type { InlineNode } from '../../core/nodes';
import {
	followTargetAtCaret,
	type FollowTarget,
	type LinkPointQuery,
	type LinkTarget
} from '../blocks/text/link-at-point';
import type { LinkCardState } from './link-card-state.svelte';

/** What locating the card's construct takes, whether a click or a pressed-state read asks. */
export interface LinkCardTargetQuery extends LinkPointQuery {
	/** The raw selection within this block; null or an empty range at a collapsed caret. */
	selection: { start: number; end: number } | null;
	/** True while the editor holds a range across blocks: `selection`, measured against this
	 *  block's DOM, reports an endpoint in another block as this block's end. */
	spansBlocks: boolean;
}

export interface LinkCardEntryQuery extends LinkCardTargetQuery {
	card: LinkCardState;
	/** Shows a widget's source with the caret at the edge it touched. */
	enterWidget(widget: InlineNode, fromTrailingEdge: boolean): void;
}

/** What the chord would edit. */
export type EditTarget =
	{ edit: 'card'; target: LinkTarget } | Extract<FollowTarget, { edit: 'source' }>;

/** The construct under the caret or wholly containing the range, or a widget a collapsed caret
 *  touches; null where the chord edits nothing, so the pressed state matches the chord. */
export function editTargetAt(query: LinkCardTargetQuery): EditTarget | null {
	if (query.spansBlocks) return null;
	const hit = followTargetAtCaret(query);
	if (hit === null) return null;
	const range =
		query.selection && query.selection.start < query.selection.end ? query.selection : null;
	if (hit.edit === 'source') return range ? null : hit;
	if (range && (range.start < hit.link.start || range.end > hit.link.end)) return null;
	return { edit: 'card', target: { path: query.path, sourceStart: hit.link.start } };
}

/** What the chord does here: shows a widget's source, edits a link in its card, or creates one over
 *  the range. Null where it does nothing, which a toolbar greys its button for. */
export function linkCardEntryAt(
	query: LinkCardTargetQuery
): EditTarget | { edit: 'create'; start: number; end: number } | null {
	// Command dispatch already refuses a range across blocks; checked again because the offsets
	// here would be made up in that state.
	if (query.spansBlocks) return null;
	// Edit before create, since create refuses a range already inside a construct.
	const target = editTargetAt(query);
	if (target?.edit === 'source') return target;
	if (query.reading.mode() !== 'live') return null;
	if (target) return target;
	const range = query.selection;
	if (range === null || range.start >= range.end) return null;
	// Create refuses a range that crosses another construct's bytes.
	if (!canWrapRangeAsLink(query.block.raw, range.start, range.end, query.reading)) return null;
	return { edit: 'create', start: range.start, end: range.end };
}

/** Runs what {@link linkCardEntryAt} finds. The keymap takes the chord either way. */
export function enterLinkCardAtCaret(query: LinkCardEntryQuery): void {
	const entry = linkCardEntryAt(query);
	if (entry?.edit === 'source') query.enterWidget(entry.widget, entry.atEnd);
	else if (entry?.edit === 'card') query.card.enter(entry.target);
	else if (entry) query.card.enterCreate({ path: query.path, start: entry.start, end: entry.end });
}
