/**
 * The dependencies `createSearchState` needs, built once; whatever a suite does differently (a
 * generation getter that counts, a swapped document, an executor held open, a real replace)
 * comes in as an option.
 */

import { createDecorationEngine } from '../../decorations/decoration-state.svelte';
import { createSearchState } from '../../search/search-state.svelte';
import type { RunFollower } from '../../search/match-index';
import type { RegexExecutor } from '../../search/regex-executor';
import type { Match } from '../../search/document-scan';
import type { Document } from '../../core/nodes';
import { parseFixture as parse } from '#lib/test/harness/fixture-grammar.js';

export interface ReplaceStub {
	replaceOne(m: Match, text: string): Promise<number>;
	replaceAll(ms: Match[], text: string): Promise<number>;
}

export const stubReplace: ReplaceStub = { replaceOne: async () => 0, replaceAll: async () => 0 };

export interface SearchHarnessOptions {
	replace?: ReplaceStub | undefined;
	regexExecutor?: RegexExecutor | undefined;
	/** A live document to use instead, for the swap suites; defaults to the parsed `source`. */
	getDoc?: (() => Document) | undefined;
	getDocumentGeneration?: (() => number) | undefined;
	onClose?: (() => void) | undefined;
}

export function makeSearchHarness(source: string, opts: SearchHarnessOptions = {}) {
	const doc = parse(source);
	const getDoc = opts.getDoc ?? (() => doc);
	const followers = new Set<RunFollower>();
	const state = createSearchState({
		getDoc,
		getDocumentGeneration: opts.getDocumentGeneration ?? (() => 0),
		follow(follower) {
			followers.add(follower);
			return () => void followers.delete(follower);
		},
		replace: opts.replace ?? stubReplace,
		reveal: async () => null,
		...(opts.regexExecutor ? { regexExecutor: opts.regexExecutor } : {}),
		onClose: opts.onClose ?? (() => {})
	});
	// The editor reads the highlights the same way, while the bar is open.
	const engine = createDecorationEngine({
		getDoc,
		blockSources: () => (state.highlights ? [state.highlights] : [])
	});
	/** A change made to the tree by hand, told as a write that can't say which blocks it changed. */
	const wrote = () => {
		for (const follower of followers) follower.heard({ runs: null });
	};
	/** `wrote`, then announced as the editor announces any change once its flush is done. */
	const edited = () => {
		wrote();
		state.documentChanged();
	};
	return { doc, engine, state, wrote, edited };
}
