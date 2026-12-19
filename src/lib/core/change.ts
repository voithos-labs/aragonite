/** A write's changes as a host reads them from `edit` and hands them to `applyChanges`. */

/** Bytes `from` to `to` of the document before a write gave way to `insert`, cut down to the bytes
 *  that differ. */
export interface Change {
	readonly from: number;
	readonly to: number;
	readonly insert: string;
}
