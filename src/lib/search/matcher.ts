export interface MatcherOptions {
	caseSensitive: boolean;
	wholeWord: boolean;
	regex: boolean;
}
export interface RawRange {
	start: number;
	end: number;
	groups?: string[];
}
export interface CompiledMatcher {
	findAll(text: string): RawRange[];
}
export type CompileResult = { ok: true; matcher: CompiledMatcher } | { ok: false; error: string };

/** What a regex-mode query compiles to. The off-thread executor searches the same
 *  language as the synchronous matcher because both build the spec here. */
export interface RegexSpec {
	pattern: string;
	flags: string;
}

export function buildRegexSpec(query: string, opts: MatcherOptions): RegexSpec {
	return {
		pattern: opts.wholeWord ? `\\b(?:${query})\\b` : query,
		// no 's'/'m': . excludes newline, ^/$ stay per-block
		flags: opts.caseSensitive ? 'g' : 'gi'
	};
}

/** Every match of an already-compiled global regex. The scan worker ships as source text
 *  and cannot import, so it carries its own copy, pinned to this one by a parity test. */
export function execAll(re: RegExp, text: string): RawRange[] {
	const out: RawRange[] = [];
	re.lastIndex = 0;
	let m: RegExpExecArray | null;
	while ((m = re.exec(text)) !== null) {
		out.push({ start: m.index, end: m.index + m[0].length, groups: [...m] });
		if (m.index === re.lastIndex) re.lastIndex++; // zero-width guard
	}
	return out;
}

const isWordChar = (ch: string | undefined) => !!ch && /\w/.test(ch);

export function compileMatcher(query: string, opts: MatcherOptions): CompileResult {
	if (query === '') return { ok: true, matcher: { findAll: () => [] } };

	if (opts.regex) {
		const { pattern, flags } = buildRegexSpec(query, opts);
		let re: RegExp;
		try {
			re = new RegExp(pattern, flags);
		} catch (e) {
			return { ok: false, error: e instanceof Error ? e.message : 'invalid pattern' };
		}
		return { ok: true, matcher: { findAll: (text) => execAll(re, text) } };
	}

	const literal = literalMatcher(query, opts);
	return {
		ok: true,
		matcher: {
			findAll(text) {
				const pairs: number[] = [];
				literal(text, opts.caseSensitive ? text : foldCase(text), pairs);
				const out: RawRange[] = [];
				for (let i = 0; i < pairs.length; i += 2) out.push({ start: pairs[i], end: pairs[i + 1] });
				return out;
			}
		}
	};
}

/** `text` lowercased, or null where lowercasing changes its length ('İ' is two code units then),
 *  which would move a match's offsets off the text. */
export function foldCase(text: string): string | null {
	const folded = text.toLowerCase();
	return folded.length === text.length ? folded : null;
}

/** A literal query, matched over `hay` (the text itself when case counts, else `foldCase`'s
 *  answer) and written to `out` as start and end pairs in `text`. */
export function literalMatcher(
	query: string,
	opts: MatcherOptions
): (text: string, hay: string | null, out: number[]) => void {
	const needle = opts.caseSensitive ? query : query.toLowerCase();
	return (text, hay, out) => {
		if (query === '') return;
		if (hay === null) {
			for (const r of foldSafeFindAll(text, query, opts.wholeWord)) out.push(r.start, r.end);
			return;
		}
		let from = 0;
		let at: number;
		while ((at = hay.indexOf(needle, from)) !== -1) {
			const end = at + needle.length;
			if (!opts.wholeWord || (!isWordChar(text[at - 1]) && !isWordChar(text[end])))
				out.push(at, end);
			from = end;
		}
	};
}

function foldSafeFindAll(text: string, query: string, wholeWord: boolean): RawRange[] {
	const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const re = new RegExp(wholeWord ? `\\b(?:${escaped})\\b` : escaped, 'gi');
	const out: RawRange[] = [];
	let m: RegExpExecArray | null;
	while ((m = re.exec(text)) !== null) {
		out.push({ start: m.index, end: m.index + m[0].length });
	}
	return out;
}
