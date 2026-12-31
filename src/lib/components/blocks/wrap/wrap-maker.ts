/**
 * `wrap`: an opening and a closing side with ordinary text between them, in one block, read as one
 * construct that holds the text. The editor finds the closing side; the text edits as text, bold
 * and links in it included, and the sides hide where markers hide.
 */
import { checkLocalName } from '../../../schema/block-shapes';
import type { InlineConstructPolicy } from '../../../schema/inline-construct-policy';
import { checkPrefix, claimReader } from '../../../schema/inline-maker';
import {
	madeInline,
	type FunctionMatcher,
	type Inline,
	type MarkerSide,
	type RegexMatcher
} from '../../../schema/inline-type';
import type { WrapCopy } from '../../../schema/wrap-rules';
import { wrapCopy } from './wrap-copy';
import { wrapEdge } from './wrap-edge';
import { wrapRanges } from './wrap-ranges';
import { readWrap, type WrapSide } from './wrap-reader';

/** What a wrap's piece carries as `data`: what each side's `read` returned. */
export interface WrapData<O, C> {
	readonly open: O;
	readonly close: C;
}

/** What `wrap` takes. `O` and `C` are what each side's `read` returns. */
export interface WrapSpec<O, C> {
	/** Lowercase letters, digits and hyphens. */
	name: string;
	label: string;
	open: MarkerSide<O>;
	/** Looked for from the opening side on; an opening side with none after it in its block, or with
	 *  another opening side first, stays text. */
	close: MarkerSide<C>;
	/** Styles the element the text is drawn in. */
	class?: string;
	/** What a copy hands other apps: `'whole'`, the default, its bytes with both sides, or `'content'`,
	 *  the text alone, everywhere but source mode. The editor keeps both sides either way. */
	copy?: 'whole' | 'content';
	/** Bytes the wrap reads, for the published checks. */
	sample: string | readonly string[];
}

type Sides<O, C> = Omit<WrapSpec<unknown, unknown>, 'open' | 'close'> & {
	open: { prefix: string } & O;
	close: { prefix: string } & C;
};
type R<D> = RegexMatcher<D>;
type F<D> = FunctionMatcher<D>;

/** Makes a wrap; `piece.content` says where its text is, and is empty when the text is. */
export function wrap<O, C>(spec: Sides<R<O>, R<C>>): Inline<WrapData<O, C>>;
export function wrap<O, C>(spec: Sides<R<O>, F<C>>): Inline<WrapData<O, C>>;
export function wrap<O, C>(spec: Sides<F<O>, R<C>>): Inline<WrapData<O, C>>;
export function wrap<O, C>(spec: Sides<F<O>, F<C>>): Inline<WrapData<O, C>>;
export function wrap<O, C>(spec: WrapSpec<O, C>): Inline<WrapData<O, C>>;
export function wrap<O, C>(spec: WrapSpec<O, C>): Inline<WrapData<O, C>> {
	checkLocalName('wrap', spec.name);
	const refuse = (why: string): never => {
		throw new Error(`wrap '${spec.name}': ${why}`);
	};
	checkPrefix(spec.open.prefix, refuse);
	if (spec.close.prefix === '') refuse('the closing side needs a prefix to be looked for by');
	const side = (each: MarkerSide<unknown>): WrapSide => ({
		prefix: each.prefix,
		take: claimReader(each)
	});
	const sides = { open: side(spec.open), close: side(spec.close) };
	return madeInline({
		local: spec.name,
		label: spec.label,
		prefix: spec.open.prefix,
		after: [],
		pair: false,
		split: 'plain',
		samples: [spec.sample ?? []].flat(),
		claim: (raw, pos, end, kind, range) => readWrap(sides, raw, pos, end, kind, range),
		widget: null,
		className: spec.class ?? null,
		row: rowOf(spec.copy === 'content' ? wrapCopy : undefined)
	});
}

// ── Internal ─────────────────────────────────────────────────────────────────

// A wrap keeps its sides when its text goes; what a split does inside it is its rules' to say. Made per
// wrap, since a page that lists none keeps whatever a module builds as it loads.
const rowOf = (copy?: WrapCopy): InlineConstructPolicy => ({
	edgeAffinity: 'two-stop',
	autoUnwrapOnEmpty: false,
	splitBehavior: 'plain',
	revealable: true,
	prose: 'all',
	wrap: { ...wrapRanges, edge: wrapEdge, copy }
});
