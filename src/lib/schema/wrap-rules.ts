/**
 * What an edit does around a wrap, two hidden sides with ordinary text between them. The maker
 * (`components/blocks/wrap/wrap-maker.ts`) puts these rules on its construct's policy row and the
 * core calls them from there, so an app that lists no wrap never loads them.
 */

import type { ContentRange } from '../core/inline';
import type { JoinEndpoint } from '../core/inline/live-edit/live-join';
import type { NodeView } from '../core/node-views';
import type { LeafRangeEdit } from './leaf-range-edit';
import type { Reading } from './reading';
import type { StoredAs } from './stored-as';

/** Which wraps a range takes whole. `beyond`: a range drawn over one block, where it covers a wrap's
 *  text and shows more. `covered`: one running on into another block, where it covers the text.
 *  `never`: a delete key's, which takes no text the reader can't see. */
export type WrapTaking = 'beyond' | 'covered' | 'never';

/** The rules a wrap's row carries; each reads a block that holds one. */
export interface WrapRules {
	/** `range` of `node` replaced by `typed`, a wrap it leaves keeping both its sides. */
	replace(
		node: NodeView,
		range: ContentRange,
		typed: string,
		store: StoredAs,
		taking: WrapTaking
	): LeafRangeEdit;
	/** Whether `range` takes everything `node` shows, though it stops short of a hidden side. */
	coversShown(node: NodeView, range: ContentRange, reading: Reading): boolean;
	/** `node` and `range` as a copy or a cut carries them off: less every hidden side it leaves behind. */
	leaving(
		node: NodeView,
		range: ContentRange,
		reading: Reading,
		alone: boolean
	): { node: NodeView; range: ContentRange };
	/** One end of a range across blocks, moved out of a wrap whose text it cuts through. */
	endpoint(end: JoinEndpoint, reading: Reading, side: 'head' | 'tail'): JoinEndpoint;
}
