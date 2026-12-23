/**
 * An undo entry's trail read as one write: its parts composed in turn, and whether that write would
 * change a byte of the text it applies to.
 */

import { composeChanges, trimmedChange } from '../tree-operations/byte-changes';
import type { Change } from '../core/change';
import type { Trail } from './types';

/** The trail's parts as one write on the text the newest applies to. */
export const composedRevert = (trail: Trail): Change[] =>
	trail.revert.reduce<Change[]>((made, part) => composeChanges(made, part), []);

/** Whether undoing the trail would change `text`. */
export const revertsAByte = (trail: Trail, text: string): boolean =>
	composedRevert(trail).some((change) => trimmedChange(text, change, null).length > 0);
