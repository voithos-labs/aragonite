/**
 * G1.284: the matches the find bar keeps across writes equal a fresh scan of the document. The
 * bar reads again only the top-level blocks a write's runs replaced, so a difference means a write
 * under-reported what it changed, or the kept blocks moved wrong past a run.
 */

import { type InvariantViolation } from '@voithos-labs/aragonite/dev-checks';

/** A match as the find bar reports it: a leaf's path and raw offsets in it. */
interface KeptMatch {
	readonly path: readonly number[];
	readonly start: number;
	readonly end: number;
}

export function checkSearchIndex(
	kept: readonly KeptMatch[],
	fresh: readonly KeptMatch[]
): InvariantViolation | null {
	const at = fresh.findIndex((match, i) => !sameMatch(match, kept[i]));
	if (at < 0 && kept.length === fresh.length) return null;
	const i = at < 0 ? fresh.length : at;
	return {
		code: 'search-index-current',
		message:
			`match ${i} is ${describe(fresh[i])} in the document, kept as ${describe(kept[i])}: ` +
			'a write changed a block unsaid, or the kept blocks moved wrong past its runs'
	};
}

function sameMatch(a: KeptMatch, b: KeptMatch | undefined): boolean {
	return (
		!!b &&
		a.start === b.start &&
		a.end === b.end &&
		a.path.length === b.path.length &&
		a.path.every((step, i) => step === b.path[i])
	);
}

function describe(match: KeptMatch | undefined): string {
	return match ? `[${match.path.join(',')}] ${match.start}-${match.end}` : 'none';
}
