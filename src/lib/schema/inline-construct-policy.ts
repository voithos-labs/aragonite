/**
 * Per-inline-kind editing policy: how a construct behaves at its edges, whether emptying it
 * unwraps it, how a split treats its markers, whether preview-inline may show its markers, and
 * what a format chord writes for it. The rows are data; the live split and join rewrites are
 * functions the component layer registers here.
 */

import { isBuiltinInlineKind, type AnyInlineKind, type InlineNode } from '../core/nodes';
import type { ContentRange } from '../core/inline';
import { inlineDescendants } from '../core/inline/walk';
import type { AnyCommandId } from './command-id';
import { isBuiltinCommandId } from './commands';
import { createPluginRegistry } from './plugin-registry';
import { enrollTestReset } from './registry-reset';
import type { WrapCopy, WrapRules } from './wrap-rules';
import { devChecksOn, devWarn } from '@voithos-labs/aragonite/dev-checks';

// ── Policy rows ─────────────────────────────────────────────────────────────

/** The constructs a format chord addresses: whichever rows below declare a mark. An alias rather
 *  than a union, so a plugin's markable kind needs no edit here; membership is the row lookup,
 *  done at runtime. */
export type InlineMarkKind = AnyInlineKind;

/**
 * What a format chord needs in order to write a construct's own delimiters. Present in full or
 * absent, so a kind cannot call itself markable without saying what a mark on it writes.
 */
export interface InlineMarkPolicy {
	/** Where the kind sits when one insertion carries several marks: ascending is outermost first,
	 *  and the order is this table's, never the order the chords arrived in. */
	nestingRank: number;
	/** The bare run that opens and closes the construct. */
	markerBytes: string;
	/** Wrap `content` for a kind whose delimiters depend on what they enclose: a code span makes
	 *  its fence longer than the longest run inside it. Absent means marker, content, marker. */
	wrapBytes?: (content: string) => string;
	/** The command that toggles this mark. */
	command: AnyCommandId;
}

/** How a hidden edge decides where a letter typed at it goes: with the character before the caret,
 *  at one of two drawn stops either side of a painted box, at one of two stops with no box to show
 *  them, never inside the construct, or always on one side of a plugin's marker, the side its pair
 *  declares as its text. */
export type EdgePolicy =
	'left-sticky' | 'boxed' | 'two-stop' | 'never-extend' | 'joins-after' | 'joins-before';

export interface InlineConstructPolicy {
	edgeAffinity: EdgePolicy;
	autoUnwrapOnEmpty: boolean;
	splitBehavior: SplitBehavior;
	revealable: boolean;
	/** Present when a click follows the construct, saying how Edit link and Mod+K edit it then.
	 *  Absent reads as a construct a click never follows. */
	followEdit?: FollowEdit;
	/** Absent for a construct no format chord addresses. */
	mark?: InlineMarkPolicy;
	/**
	 * How much of the construct is prose, where a trigger such as `#` may open the inline menu.
	 * Absent reads as `'all'`, or `'none'` for an inline widget kind.
	 */
	prose?: InlineProseExtent;
	/** A marker side's pair, named by its open side's kind, and whether this side opens it. */
	pair?: { of: AnyInlineKind; opens: boolean; key?: (data: unknown) => string };
	/** What an edit does around a construct that holds text between two sides (`wrap`). */
	wrap?: WrapRules;
}

export type InlineProseExtent = 'none' | 'content' | 'all';

/** How a cut inside the construct treats it. `close-and-reopen` closes it before the cut and reopens
 *  it after (Enter, a pending mark, a live delete), `plain` leaves the literal cut, and `whole` means
 *  no part stands alone: Enter moves the cut to its nearer edge, and a delete whose every cut
 *  unmakes it takes it whole (live-mode.md § 4.4). */
export type SplitBehavior = 'close-and-reopen' | 'whole' | 'plain';

/** `card`: the link card edits the text and the destination, the only way in a mode that hides
 *  the URL (`docs/design/live-mode.md` § 4.6 The link card). */
export type FollowEdit = 'card';

// The editor's own rows and a test's, read with no editor at hand.
const policies = createPluginRegistry<AnyInlineKind, InlineConstructPolicy>({
	label: 'registerInlineConstructPolicy',
	isBuiltin: isBuiltinInlineKind
});
const policyOf = (kind: AnyInlineKind) => held.get(kind)?.policy ?? policies.get(kind);

// A plugin mark's row, page-wide by its qualified name while any editor runs it, so every reader
// that takes a kind answers for it.
const held = new Map<AnyInlineKind, { policy: InlineConstructPolicy; editors: number }>();
// How many held rows are a marker side's, so a page with none answers a side question unread.
let heldSides = 0;
// The same for the rows that carry a wrap's rules.
let heldWraps = 0;
const sideRows = (policy: InlineConstructPolicy): number =>
	policy.edgeAffinity === 'joins-after' || policy.edgeAffinity === 'joins-before' ? 1 : 0;
enrollTestReset(() => {
	held.clear();
	heldSides = heldWraps = 0;
});

/** Lends a plugin mark's row to the page while one editor runs it; call the result when that
 *  editor stops. A second editor's differing row is warned of, and the first one's stands. */
export function holdInlineConstructPolicy(
	kind: AnyInlineKind,
	policy: InlineConstructPolicy
): () => void {
	const existing = held.get(kind);
	if (existing) {
		existing.editors++;
		if (devChecksOn && JSON.stringify(existing.policy) !== JSON.stringify(policy)) {
			devWarn(
				'inline-type-facts',
				`"${kind}" reads differently in two editors: a mark's row can't depend on its options, so the first editor's stands`
			);
		}
	} else {
		held.set(kind, { policy, editors: 1 });
		heldSides += sideRows(policy);
		if (policy.wrap) heldWraps++;
	}
	let released = false;
	return () => {
		const entry = held.get(kind);
		if (released || !entry) return;
		released = true;
		if (--entry.editors > 0) return;
		held.delete(kind);
		heldSides -= sideRows(entry.policy);
		if (entry.policy.wrap) heldWraps--;
	};
}

/** Whether a mark an editor runs holds a row for `kind`. */
export const isHeldInlineKind = (kind: AnyInlineKind): boolean => held.has(kind);

/** Every row: the registered ones, then the held marks'. */
function allPolicies(): [AnyInlineKind, InlineConstructPolicy][] {
	const rows = policies.entries();
	return held.size === 0
		? rows
		: [
				...rows,
				...[...held].map(([k, h]) => [k, h.policy] as [AnyInlineKind, InlineConstructPolicy])
			];
}

export function registerInlineConstructPolicy(
	kind: AnyInlineKind,
	policy: InlineConstructPolicy
): void {
	assertMarkCommandMintable(kind, policy.mark);
	policies.register(
		kind,
		policy,
		`registerInlineConstructPolicy: "${kind}" is already registered. Policies are register-once.`
	);
}

/** Runs before the register-once check, so it throws in every environment: that check forgives a
 *  duplicate row, never an invalid one. */
function assertMarkCommandMintable(kind: AnyInlineKind, mark: InlineMarkPolicy | undefined): void {
	if (!mark || isBuiltinInlineKind(kind) || !isBuiltinCommandId(mark.command)) return;
	throw new Error(
		`registerInlineConstructPolicy: "${kind}" claims built-in command "${mark.command}" for its mark; that id already has a built-in meaning; create a plugin command id for the mark`
	);
}

/** Undefined for a kind with no row: absent means "no live-mode construct behavior at all". */
export function getInlineConstructPolicy(kind: AnyInlineKind): InlineConstructPolicy | undefined {
	return policyOf(kind);
}

/** Whether the preview-inline mode may show this kind's markers. */
export function isRevealableInlineKind(kind: AnyInlineKind): boolean {
	return policyOf(kind)?.revealable === true;
}

/** A marker side's text edge, the empty range where a letter typed at the side lands; null for
 *  any construct that isn't all marker. */
export function markerSideEdge(node: InlineNode): ContentRange | null {
	if (heldSides === 0 || node.kind === 'text') return null;
	const edge = held.get(node.kind)?.policy.edgeAffinity;
	if (edge === 'joins-after') return { start: node.end, end: node.end };
	return edge === 'joins-before' ? { start: node.start, end: node.start } : null;
}

/** Whether the caret has a stop of its own on each side of this kind's edge. */
export function hasTwoStops(kind: AnyInlineKind): boolean {
	const edge = policyOf(kind)?.edgeAffinity;
	return edge === 'boxed' || edge === 'two-stop';
}

/** An inline node that holds text between two sides (`wrap`), where that text is. */
export type WrapNode = InlineNode & { content: ContentRange };

/** The wraps in what `read` returns, outermost first; `read` goes unasked where no editor on the
 *  page runs one. */
export function wrapsIn(read: () => readonly InlineNode[]): WrapNode[] {
	if (heldWraps === 0) return [];
	return [...inlineDescendants(read())].filter((node): node is WrapNode => !!node.content);
}

/** What an edit does around the wraps in what `read` returns, null where it holds none. */
export function wrapRulesIn(read: () => readonly InlineNode[]): WrapRules | null {
	const [first] = wrapsIn(read);
	return (first && policyOf(first.kind)?.wrap) ?? null;
}

/** The copy rules of the wraps that hand other apps their content; undefined where no editor on the
 *  page runs one. */
export function wrapCopy(): WrapCopy | undefined {
	for (const { policy } of held.values()) if (policy.wrap?.copy) return policy.wrap.copy;
}

/** How Edit link edits a construct of this kind a click follows, or undefined for one it doesn't. */
export function followEditOf(kind: AnyInlineKind): FollowEdit | undefined {
	return policyOf(kind)?.followEdit;
}

export function listInlineConstructPolicies(): readonly (InlineConstructPolicy & {
	kind: AnyInlineKind;
})[] {
	return allPolicies().map(([kind, policy]) => ({ kind, ...policy }));
}

// ── The mark vocabulary ─────────────────────────────────────────────────────

/** A kind's mark policy, or undefined for a kind no chord addresses. The toggle paths check this
 *  before writing any delimiter. */
export function getInlineMarkPolicy(kind: AnyInlineKind): InlineMarkPolicy | undefined {
	return policyOf(kind)?.mark;
}

export interface InlineMark {
	kind: AnyInlineKind;
	mark: InlineMarkPolicy;
}

/** Every markable kind, outermost first. Returning the row with the kind saves each caller a
 *  second lookup that could miss. */
export function listInlineMarks(): readonly InlineMark[] {
	const marks: InlineMark[] = [];
	for (const [kind, policy] of allPolicies()) {
		if (policy.mark) marks.push({ kind, mark: policy.mark });
	}
	return marks.sort((a, b) => a.mark.nestingRank - b.mark.nestingRank);
}

/** The mark a command toggles, or null when no row names that command. */
export function inlineMarkForCommand(command: string): InlineMark | null {
	return listInlineMarks().find((entry) => entry.mark.command === command) ?? null;
}
