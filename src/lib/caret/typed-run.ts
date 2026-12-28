/**
 * The typed run: what was typed so far at one spot, kept while a marker it finished holds the caret
 * past it. A `#` typed in front of ` here` makes a heading and the caret stands before `here`, but
 * the next letter still belongs right after the `#`. Anything but typing there ends it.
 */

import type { InsertionRecord } from './next-insertion';

export interface TypedRun {
	/** The document's bytes without the run, and the byte in them it goes in at. */
	readonly without: string;
	readonly from: number;
	readonly typed: string;
	/** The document's bytes after its last key, and the byte in them that key left the caret at: any
	 *  other write, or a caret moved with nothing telling the memory, leaves the run behind. */
	readonly after: string;
	readonly caret: number;
}

export interface TypedRunRecord extends InsertionRecord {
	kept(): boolean;
	/** The run, for the write that goes on with it, which ends it here. */
	spend(): TypedRun | null;
	keep(run: TypedRun): void;
}

export function createTypedRun(): TypedRunRecord {
	let run: TypedRun | null = null;
	const end = () => {
		const ended = run;
		run = null;
		return ended;
	};
	return {
		kept: () => run !== null,
		spend: end,
		keep: (next) => void (run = next),
		// Not keyed by block, since the marker also replaced the block it was typed in.
		take: () =>
			run && {
				at: null,
				// Left for the content write, which knows the document's bytes.
				apply: (before, edit) => (edit.text.length > before.length ? { ...edit, kept() {} } : null),
				release: (waiting) => void (waiting || end())
			},
		end: () => end() !== null
	};
}
