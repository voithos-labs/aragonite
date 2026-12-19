/**
 * A draft: an edit held outside the document until it commits, a plugin's or a host's write, a
 * shown source, a diagram's edit box. Its positions are byte offsets into the document's text as it
 * stood when the draft opened, and its commit lands as one undo step or is refused with a reason.
 */

import type { Block } from './doc-view';

/** What a draft's commit came to: landed, or refused with the reason. A commit from inside a
 *  callback the editor is asking for an answer (`when`, `accepts`, `rows`, `capture`, a paste
 *  rewrite) is refused as `busy`, as `run`, `select`, `openMenu` and `openRows` refuse there. */
export type DraftResult =
	| { readonly ok: true }
	| {
			readonly ok: false;
			readonly reason:
				| 'moved'
				| 'unloaded'
				| 'off'
				| 'reading'
				| 'overlap'
				| 'illegal'
				| 'busy'
				| 'empty'
				| 'closed';
			readonly message: string;
	  };

/** An edit against the document as it stood when opened, committed as one undo step or refused. */
export interface Draft {
	/** True once a write elsewhere touched bytes it holds (its block's, for a block's draft), or
	 *  another document replaced the one it opened on. */
	readonly stale: boolean;
	/** Replace bytes `from` to `to` with `text`, a new line inside a container carrying its marker;
	 *  an opener written above a block that would close it gets its closing line from the editor. */
	replace(range: { readonly from: number; readonly to: number }, text: string): this;
	/** Insert Markdown at the caret once the replacements land, its last line ending dropped. It
	 *  lands where a paste would and goes in as written: no paste rewrite reads it. */
	insert(markdown: string): this;
	/** Set a block's data, rewriting only the bytes that carry it; refused as `moved` once they
	 *  change and as `illegal` on a built-in. A block not narrowed to a type with data takes none. */
	data<D>(block: Block<D>, data: unknown extends D ? never : D): this;
	/** Set a block's `body` to `text` in its own line endings, a fence grown past a line that would
	 *  close it; refused as `moved` once the block changes, `illegal` where it takes no such body. */
	body(block: Block<unknown>, text: string): this;
	/** Insert Markdown as a block of its own (`insertMarkdown`'s `placement: 'below'`), as written:
	 *  no paste rewrite reads it. */
	insertBelow(markdown: string): this;
	/** Write it all as one undo step, the caret at byte `caret` of the text as written (past any
	 *  closing line the editor added above it) or left where it is; its replacements carry `origin`. */
	commit(options?: { caret?: number; origin?: unknown }): Promise<DraftResult>;
	/** Drop it, writing nothing: a closed edit box, a wait given up on. */
	end(): void;
}

/** Why the editor closes its drafts: a `source` swap or a plugin list change drops them; a mode
 *  change, or an undo or redo about to replace the document, can still save them. */
export type DraftCloseCause = 'mode-change' | 'undo' | 'document-swap';

/** A block's draft, closed by the editor when it swaps the document, switches modes or undoes. */
export interface DraftSpec {
	/** At a swap it must write nothing. */
	close(cause: DraftCloseCause): void;
}
