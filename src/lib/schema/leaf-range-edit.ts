/** What a range edit of one leaf gives back: the bytes it leaves, and where each old offset lands. */

export interface LeafRangeEdit {
	/** The leaf's bytes after the edit, trailing line ending included. */
	raw: string;
	caret: number;
	/** The range replaced: a drawn one cut back to the painted text, and off any surrogate pair. */
	range: { start: number; end: number };
	/** Where the leaf's bytes past the range start in `raw`: after the typed text, and after any
	 *  closer or opener the join wrote there. */
	afterRange: number;
	/** Where an offset of the leaf's bytes before the edit lands in `raw`: one inside the range
	 *  lands at its start, the range's end at `afterRange`, one past it after the typed text. */
	mapOffset(offset: number): number;
}
