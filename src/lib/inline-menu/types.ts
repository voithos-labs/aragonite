/**
 * The shapes the inline menu runs on: a list the editor opens under the caret while the author
 * types after a trigger, `#` for a tag or `[[` for a link. Each source is a plugin's caret menu
 * (`schema/caret-menu.ts`), read into these shapes by the menu's state.
 */

import type { PluginView } from '../plugin-view';
import type { MenuIconName } from '../menu-icons';

export interface InlineMenuItem {
	/** The row's key, unique within one result list. Where two rows share one, the first is kept
	 *  and the rest are dropped and reported on the `error` event. */
	id: string;
	label: string;
	/** Secondary text painted dim beside the label: a path, a count. */
	detail?: string;
	/** A menu glyph drawn before the label by the default row. */
	icon?: MenuIconName;
}

export interface InlineMenuQuery {
	/** What the author typed after the trigger, up to the caret. */
	query: string;
	/** The leaf the session lives in. */
	path: readonly number[];
	/** The raw range a pick replaces: the trigger's first byte to the caret. */
	start: number;
	end: number;
	/** Aborted once a later keystroke supersedes this read, or the menu closes. */
	signal: AbortSignal;
}

export interface InlineMenuRowProps {
	item: InlineMenuItem;
	active: boolean;
	query: string;
}

export interface InlineMenuSource {
	/** Unique per editor: the plugin's name, then `name:1` for its second menu. */
	name: string;
	/** What a screen reader calls the list; without it, "Suggestions". */
	label?: string;
	/** The typed opener, one line and never empty. Where two sources' triggers both end at the
	 *  caret, the longer wins. */
	trigger: string;
	/** Whether a trigger whose first byte is `raw[pos]` opens (absent: anywhere), so a tag can
	 *  decline mid-word and `C#` stays text. Opening by value never asks. */
	opensAt?(raw: string, pos: number): boolean;
	/** Whether the session outlives this query. Absent means any query without a line break. */
	accepts?(query: string): boolean;
	/** The list for a query. An empty list hides the menu and releases the keys but keeps the
	 *  session; a rejected promise reads as empty and is reported on the `error` event. */
	items(query: InlineMenuQuery): InlineMenuItem[] | Promise<InlineMenuItem[]>;
	/** Paints a row in place of the default label and detail, updated as it turns active or the
	 *  query changes. A row whose view throws shows the default, and the throw goes to `error`. */
	row?: PluginView<InlineMenuRowProps>;
}
