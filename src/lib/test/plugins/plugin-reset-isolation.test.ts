// @vitest-environment jsdom
// A plugin author's suite, written against the published testing API: reset in `beforeEach`,
// re-install in each case, and every case sees exactly one install's registrations.
import { describe, it, expect, beforeEach } from 'vitest';
import { __resetSchemaRegistriesForTests } from '#lib/schema/registry-reset.js';
import { definePlugin } from '#lib/schema/plugin-install.js';
import { registerInlineWidgetKind } from '#lib/core/inline/inline-widgets.js';
import { installPlugins } from '#lib/schema/plugin-install.js';
import { completeTypedLine, registerBlockCompleter } from '#lib/schema/block-completions.js';
import { isInlineWidgetKind } from '#lib/core/inline/inline-widgets.js';
import { defaultGrammarView } from '#lib/schema/editor-grammar.js';

function installCompleter(to: string): void {
	const caret = { path: [], line: 0, column: 0 };
	const tryComplete = (line: string) => (line === 'probe' ? { lines: [to], caret } : null);
	installPlugins([
		definePlugin({
			name: 'rows',
			setup: () => registerBlockCompleter('paragraph', { tryComplete })
		})
	]);
}

const completed = () => completeTypedLine('probe', defaultGrammarView)?.lines;

describe('__resetSchemaRegistriesForTests between cases', () => {
	beforeEach(() => __resetSchemaRegistriesForTests());

	it('case 1 completes through its own completer', () => {
		installCompleter('one');
		expect(completed()).toEqual(['one']);
	});

	it("case 2 completes through its own completer, not an earlier case's", () => {
		installCompleter('two');
		expect(completed()).toEqual(['two']);
	});
});

// Miss-analysis: the reset tests registered plugin entries only for plugin kinds, so a reset that
// asked whose activation an entry answers to, not who registered it, kept a built-in kind's entry.
describe('a plugin’s entry for a built-in kind', () => {
	const routes = [
		{
			name: 'a block completer for paragraph',
			register: () =>
				registerBlockCompleter('paragraph', {
					tryComplete: (line) =>
						line === '¤' ? { lines: ['¤', '¤'], caret: { path: [], line: 1, column: 1 } } : null
				}),
			isRegistered: () => completeTypedLine('¤', defaultGrammarView) !== null
		},
		{
			name: 'an inline widget for emphasis',
			register: () =>
				registerInlineWidgetKind('emphasis', {
					isWidget: () => true,
					view: () => ({})
				}),
			isRegistered: () => isInlineWidgetKind('emphasis', defaultGrammarView)
		}
	];

	it.each(routes)(
		'$name is dropped by the reset, so the next case can install it again',
		(route) => {
			const install = () =>
				installPlugins([definePlugin({ name: 'fills-a-slot', setup: route.register })]);
			install();
			__resetSchemaRegistriesForTests();
			expect(route.isRegistered()).toBe(false);
			expect(install).not.toThrow();
			__resetSchemaRegistriesForTests();
		}
	);
});
