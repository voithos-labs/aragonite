// What you'd go to at an offset: the link or autolink the card edits (live mode only), or a widget
// the offset touches whose kind claims the activation click. Mod+K and the "Edit link" row read this.
// Miss-analysis: Mod+K only knew links, so a widget that followed on a click had no editing path
// but the arrow keys, and no test asked what Mod+K does beside one.
import { describe, it, expect } from 'vitest';
import { followTargetAt } from '#lib/components/blocks/text/link-at-point.js';
import type { PresentationMode } from '#lib/presentation-mode.js';
import {
	fixtureReading,
	parseFixture as parse,
	useFixturePlugins
} from '#lib/test/harness/fixture-grammar.js';
import { percentWidget } from '#lib/test/harness/percent-widget.js';

// `[a](https://e.com)` spans 2..20 and `%%w%%` 21..26.
const SOURCE = 'x [a](https://e.com) %%w%% y\n';

function listWidget(claimsActivationClick: boolean): void {
	useFixturePlugins([
		claimsActivationClick
			? percentWidget({
					widget: { delete: 'whole', arrows: 'into', click: 'follow' },
					follow: () => {}
				})
			: percentWidget()
	]);
}

function targetAt(offset: number, mode: PresentationMode, source = SOURCE) {
	const node = parse(source).children[0];
	const hit = followTargetAt(node, offset, fixtureReading({}, mode));
	if (hit === null) return null;
	if (hit.edit === 'card') return `link@${hit.link.start}`;
	return `widget@${hit.widget.start}`;
}

describe('followTargetAt', () => {
	it('finds the link around the offset in live mode only, where the card edits it', () => {
		listWidget(true);
		expect(targetAt(3, 'live')).toBe('link@2');
		expect(targetAt(3, 'source')).toBeNull();
		expect(targetAt(3, 'preview-inline')).toBeNull();
	});

	it('finds an autolink in live mode only, which the card edits like a link', () => {
		listWidget(true);
		expect(targetAt(5, 'live', 'x https://e.com y\n')).toBe('link@2');
		expect(targetAt(5, 'live', 'x <https://e.com> y\n')).toBe('link@2');
		expect(targetAt(5, 'source', 'x https://e.com y\n')).toBeNull();
	});

	it('finds a claiming widget the offset touches, from either edge, in every editable mode', () => {
		listWidget(true);
		for (const mode of ['live', 'source', 'preview-block', 'preview-inline'] as const) {
			expect(targetAt(21, mode), mode).toBe('widget@21');
			expect(targetAt(26, mode), mode).toBe('widget@21');
		}
		expect(targetAt(21, 'reading')).toBeNull();
	});

	it('finds nothing at plain text, or at a widget whose kind claims no click', () => {
		listWidget(false);
		expect(targetAt(0, 'live')).toBeNull();
		expect(targetAt(28, 'live')).toBeNull();
		expect(targetAt(21, 'live')).toBeNull();
	});
});
