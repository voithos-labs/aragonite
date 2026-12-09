// @vitest-environment jsdom
// Every route that runs a plugin's `follow` hands it the event that ran it: the click, with its
// modifiers and the part of the drawing it landed on, or the Enter or Space on the tab stop.
// Miss-analysis: `follow` took no event, so a host had no Shift-click or head-only click to read,
// and no test asked what a route handed `follow` beyond the data.
import { describe, it, expect } from 'vitest';
import { createViewWidgetPool } from '#lib/components/blocks/widget-portal.js';
import { buildAmbientSpan } from '#lib/components/blocks/marker-prefix.js';
import { bindActivationClick, createPressTracker } from '#lib/activation-click.js';
import { ambientMarker } from '#lib/schema/container-block.js';
import { definePlugin, inline } from '#lib/plugin.js';
import type { NodeView } from '#lib/core/node-views.js';
import type { IndentedLines } from '#lib/core/strip-lines.js';
import type { Editor } from '#lib/schema/plugin-unit.js';
import { fixtureReading, useFixturePlugins } from '#lib/test/harness/fixture-grammar.js';
import { PERCENT_WIDGET, percentWidget } from '#lib/test/harness/percent-widget.js';

type FollowEvent = MouseEvent | KeyboardEvent;

const EDITOR = {} as Editor;

// Each `follow` call, as the route made it.
let calls: unknown[][] = [];
const record = (...args: unknown[]) => void calls.push(args);

/** The editor's widget pool under a host whose plain click follows, in live mode. */
function livePool() {
	const reading = fixtureReading({}, 'live');
	return createViewWidgetPool({
		reportError: (error) => {
			throw error;
		},
		getTheme: () => 'light',
		reading,
		activationClick: bindActivationClick(reading.mode, () => 'plain', createPressTracker()),
		own: {
			editorFor: () => EDITOR,
			byteAt: () => -1,
			keys: () => {
				throw new Error('no document read in a fixture');
			}
		}
	});
}

/** A `%%w%%` widget drawn as a card with a head and a body, on a tab stop of its own. */
function mountCard(): HTMLElement {
	useFixturePlugins([
		percentWidget({
			widget: { delete: 'whole', arrows: 'over', click: 'follow' },
			draw: (target) => {
				target.tabIndex = 0;
				target.innerHTML = '<span class="head">Head</span><span class="body">Body</span>';
				return {};
			},
			follow: record
		})
	]);
	const pool = livePool();
	pool.beginPass();
	const node = { kind: PERCENT_WIDGET, start: 0, end: 5, data: 'w' };
	const shell = pool.acquire(PERCENT_WIDGET as never, node as never, '%%w%%')!;
	pool.sweep();
	document.body.append(shell);
	return shell;
}

function shiftClick(target: Element): MouseEvent {
	const click = new MouseEvent('click', {
		bubbles: true,
		cancelable: true,
		shiftKey: true,
		detail: 1
	});
	target.dispatchEvent(click);
	return click;
}

function enter(target: Element): KeyboardEvent {
	const key = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' });
	target.dispatchEvent(key);
	return key;
}

/** The one call made, checked to carry `event` third, its default already prevented. */
function followedWith(event: FollowEvent): unknown[] {
	expect(calls).toHaveLength(1);
	const [, editor, handed] = calls[0];
	expect(editor).toBe(EDITOR);
	expect(handed).toBe(event);
	expect(event.defaultPrevented).toBe(true);
	return calls[0];
}

describe('follow gets the event that ran it', () => {
	it('an inline widget gets the click, its modifiers and the part it landed on', () => {
		calls = [];
		const head = mountCard().querySelector('.head')!;
		const click = shiftClick(head);

		const [data] = followedWith(click);
		expect(data).toBe('w');
		expect(click.shiftKey).toBe(true);
		expect(click.target).toBe(head);
	});

	it('an inline widget gets the Enter on its tab stop', () => {
		calls = [];
		const key = enter(mountCard());

		followedWith(key);
		expect(key).toBeInstanceOf(KeyboardEvent);
	});

	it('a class construct gets the click', () => {
		calls = [];
		const tag = inline<string>({
			name: 'tag',
			label: 'Tag',
			prefix: '#',
			match: /#[a-z]+/,
			read: (m) => m[0].slice(1),
			sample: '#a',
			class: 'tag',
			follow: record
		});
		useFixturePlugins([
			definePlugin({
				name: 'tags',
				version: '1.0.0',
				editor: '*',
				contributes: () => ({ inlines: [tag] })
			})
		]);
		const el = document.createElement('span');
		document.body.append(el);
		livePool().followText({ kind: 'tags/tag', start: 0, end: 2, data: 'a' } as never, el);
		const click = shiftClick(el);

		const [data] = followedWith(click);
		expect(data).toBe('a');
	});

	describe("an indented container's marker link", () => {
		const lines: IndentedLines<{ label: string }> = {
			shape: 'indented',
			open: /^\[\^(\w+)\]: /,
			data: (match) => ({ label: match[1] }),
			first: (data) => `[^${data.label}]: `,
			rest: () => '    ',
			lazy: true,
			link: { length: (data) => data.label.length + 3, label: () => 'Back', follow: record }
		};
		const markerLink = (reading: boolean): Element => {
			const node = { metadata: { label: 'a' } } as unknown as NodeView;
			const prefix = ambientMarker(lines, node, { editor: EDITOR, follows: () => true, reading });
			const span = buildAmbientSpan(prefix);
			document.body.append(span);
			return span.querySelector('.marker-link')!;
		};

		it('gets the click', () => {
			calls = [];
			const link = markerLink(false);
			const click = shiftClick(link);

			const [data] = followedWith(click);
			expect(data).toEqual({ label: 'a' });
			expect(click.target).toBe(link);
		});

		it('gets the Enter on its tab stop in reading mode', () => {
			calls = [];
			followedWith(enter(markerLink(true)));
		});
	});
});
