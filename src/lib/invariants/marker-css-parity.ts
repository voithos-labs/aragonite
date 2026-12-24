/**
 * Checks that the stylesheet and `browser/painted.ts` agree on which marker runs are hidden:
 * the TypeScript side mirrors the stylesheet by hand, since `getComputedStyle` per keystroke is
 * too slow. Once per mode change it compares, per marker family, the stylesheet, the DOM-to-offset
 * traversal and the node-space rule both are stated over. Where no stylesheet hides anything
 * (jsdom, source mode) it does nothing, and the presentation e2e battery asserts instead.
 */

import { type InvariantViolation } from '@voithos-labs/aragonite/dev-checks';
import { familyHidesText, markerFamilyOf, type VisibilityContext } from '../core/inline/visibility';
import {
	CONTENT_EMPTY_ATTR,
	NAME_HIDDEN_ATTR,
	SOURCE_AT_CARET_ATTR,
	isHiddenMarkerRoot,
	screenVisibilityOf
} from '../browser/painted';

interface ProbeCase {
	name: string;
	family: string;
	focusedHost: boolean;
	attrs?: Record<string, string>;
	reveal?: boolean;
	/** The block holds only markers, so two of the three families paint (a ref label does not). */
	contentEmpty?: boolean;
	/** The block shows its source while focused, which an unfocused probe must still hide. */
	sourceAtCaret?: boolean;
	/** The block hides its `:::name` even while focused with nothing else to show. */
	nameHidden?: boolean;
}

const FAMILIES = ['md-marker', 'md-fence-line', 'md-ref-label'];

/** One case per stylesheet branch the check mirrors, in both host-focus states. Marked pure, so a
 *  production build, which never runs the check, drops the table. */
const CASES: ProbeCase[] = /* @__PURE__ */ FAMILIES.flatMap((family) => [
	{ name: family, family, focusedHost: false },
	{ name: `${family} (focused host)`, family, focusedHost: true },
	{ name: `${family} (content-empty block)`, family, focusedHost: false, contentEmpty: true },
	{ name: `${family} (source-at-caret row)`, family, focusedHost: false, sourceAtCaret: true },
	{
		name: `${family} (focused source-at-caret row)`,
		family,
		focusedHost: true,
		sourceAtCaret: true
	},
	{
		name: `${family} (focused untitled source-at-caret row)`,
		family,
		focusedHost: true,
		sourceAtCaret: true,
		contentEmpty: true
	},
	{
		name: `${family} (focused untitled row whose name never shows)`,
		family,
		focusedHost: true,
		nameHidden: true,
		contentEmpty: true
	},
	...(family === 'md-marker'
		? [
				{
					name: 'stamped construct marker (focused host)',
					family,
					focusedHost: true,
					attrs: { 'data-construct-start': '' }
				},
				{
					name: 'revealed construct marker (focused host)',
					family,
					focusedHost: true,
					attrs: { 'data-construct-start': '' },
					reveal: true
				}
			]
		: [])
]);

export function checkMarkerCssParity(editorRoot: HTMLElement): InvariantViolation | null {
	const probes = CASES.map((probe) => mountProbe(editorRoot, probe));
	try {
		const read = probes.map(({ probe, span, block }) => ({
			name: probe.name,
			predicate: isHiddenMarkerRoot(span, block),
			// The node-space rule covers the families and the markers-only case; the reveal
			// branches belong to the traversal alone, so the two may differ on a focused host.
			model: probe.focusedHost ? null : modelHides(span, screenVisibilityOf(block)),
			css: getComputedStyle(span).display === 'none'
		}));
		// Nothing came out hidden: either source mode, where nothing hides by design, or an
		// environment that applies no stylesheet. There is nothing to compare against, so skip.
		if (!read.some((entry) => entry.css)) return null;
		const diverged = read.find(
			(entry) =>
				entry.predicate !== entry.css || (entry.model !== null && entry.model !== entry.css)
		);
		if (!diverged) return null;
		return {
			code: 'marker-css-parity',
			message: `the hidden-run answers disagree about "${diverged.name}": the families in core/inline/visibility.ts, the walk in browser/painted.ts and styles/editor.css moved apart`,
			detail: read
		};
	} finally {
		for (const { host } of probes) host.remove();
	}
}

function mountProbe(
	editorRoot: HTMLElement,
	probe: ProbeCase
): { probe: ProbeCase; host: HTMLElement; block: HTMLElement; span: HTMLElement } {
	const host = document.createElement('div');
	host.className = 'block-host';
	if (probe.focusedHost) host.setAttribute('data-focused', '');
	host.setAttribute('aria-hidden', 'true');
	host.style.position = 'absolute';
	host.style.left = '-9999px';
	const block = document.createElement('div');
	block.setAttribute('contenteditable', 'true');
	if (probe.contentEmpty) block.setAttribute(CONTENT_EMPTY_ATTR, '');
	if (probe.nameHidden) block.setAttribute(NAME_HIDDEN_ATTR, '');
	if (probe.sourceAtCaret) block.setAttribute(SOURCE_AT_CARET_ATTR, '');
	const span = document.createElement('span');
	span.className = probe.reveal ? `${probe.family} md-construct-reveal` : probe.family;
	for (const [name, value] of Object.entries(probe.attrs ?? {})) span.setAttribute(name, value);
	block.appendChild(span);
	host.appendChild(block);
	editorRoot.appendChild(host);
	return { probe, host, block, span };
}

function modelHides(span: Element, ctx: VisibilityContext): boolean {
	const family = markerFamilyOf(span);
	return family !== null && familyHidesText(family, ctx);
}
