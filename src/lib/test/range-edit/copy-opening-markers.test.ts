// @vitest-environment jsdom
// Miss-analysis: the copy law's expected bytes wrote a container's head lines as the copy did, so
// it agreed with a head that dropped the outer markers, and no row nested a container with a head.
import { describe, expect, it } from 'vitest';
import type { NodeView } from '#lib/core/node-views.js';
import { copyRange } from '#lib/range-edit/edit-range.js';
import { rangeOf, unmark } from './named-rows';
import { checkHost } from './test-host';

const kinds = (nodes: readonly NodeView[]): string =>
	nodes.map((n) => (n.children ? `${n.kind}(${kinds(n.children)})` : n.kind)).join(' ');

/** A range starting below a container's head: the copy, and the blocks it reads back as. */
const ROWS: [name: string, marked: string, copy: string][] = [
	[
		'an alert in a quote, from its first body line',
		'> > [!NOTE]\n> > ⟦one\n> > two\n\nbe⟧low\n',
		'> > [!NOTE]\n> > one\n> > two\n\nbe'
	],
	[
		'an alert in a quote, from a later body line',
		'> > [!NOTE]\n> > one\n> > ⟦two\n\nbe⟧low\n',
		'> > [!NOTE]\n> > two\n\nbe'
	],
	['an alert in a list item', '- > [!NOTE]\n  > ⟦one\n\nbe⟧low\n', '- > [!NOTE]\n  > one\n\nbe'],
	[
		'a callout in a quote',
		'> :::tip Title\n> ⟦body\n> :::\n\nbe⟧low\n',
		'> :::tip Title\n> body\n> :::\n\nbe'
	],
	['a table, from inside a cell', '|a|b|\n|-|-|\n|⟦xy|z|\n\nbe⟧low\n', '|a|b|\n|-|-|\nxy|z|\n\nbe'],
	[
		'a table in a quote, from inside a cell',
		'> |a|b|\n> |-|-|\n> |⟦xy|z|\n\nbe⟧low\n',
		'> |a|b|\n> |-|-|\n> xy|z|\n\nbe'
	]
];

const crlf = (text: string) => text.replace(/\n/g, '\r\n');

describe('a copy starting below a container’s head writes the outer markers on every line', () => {
	for (const [name, marked, copy] of ROWS)
		for (const [ending, eol] of [
			['LF', (t: string) => t],
			['CRLF', crlf]
		] as const)
			for (const mode of ['source', 'live'] as const)
				it(`${name}, ${ending}, ${mode}`, () => {
					const source = eol(unmark(marked));
					const host = checkHost();
					const { clipboard } = copyRange(source, rangeOf(eol(marked)), mode, host);
					expect(clipboard).toBe(eol(copy));
					// Pasted elsewhere, its first line reads under the containers it sat under.
					const head = kinds(host.read(source).children).split(' ')[0];
					expect(kinds(host.read(clipboard).children).split(' ')[0]).toBe(head);
				});
});

describe('a copy starting inside a line’s markers writes each marker once', () => {
	for (const [name, marked, copy] of [
		['at the inner marker', '> > [!NOTE]\n> ⟦> one\n\nbe⟧low\n', '> > [!NOTE]\n> > one\n\nbe'],
		['inside a quote marker', '> one\n>⟦ two\n\nbe⟧low\n', '> two\n\nbe']
	])
		for (const mode of ['source', 'live'] as const)
			it(`${name}, ${mode}`, () => {
				const { clipboard } = copyRange(unmark(marked), rangeOf(marked), mode, checkHost());
				expect(clipboard).toBe(copy);
			});
});

describe('a copy starting in a title row writes the head lines above it without the shared markers', () => {
	for (const [name, marked, copy] of [
		[
			'a details block in a quote',
			'> <details open>\n> <summary>S⟦um</summary>\n>\n> bo⟧dy\n>\n> </details>\n',
			'<details open>\n<summary>um</summary>\n\nbo\n</details>'
		],
		[
			'a details block in a list item',
			'- <details open>\n  <summary>S⟦um</summary>\n\n  bo⟧dy\n\n  </details>\n',
			'<details open>\n<summary>um</summary>\n\nbo\n</details>'
		],
		[
			'a details block in a quote, leaving it',
			'> <details open>\n> <summary>S⟦um</summary>\n>\n> body\n>\n> </details>\n\nbe⟧low\n',
			'> <details open>\n> <summary>um</summary>\n>\n> body\n>\n> </details>\n\nbe'
		]
	])
		for (const mode of ['source', 'live'] as const)
			it(`${name}, ${mode}`, () => {
				const host = checkHost();
				const { clipboard } = copyRange(unmark(marked), rangeOf(marked), mode, host);
				expect(clipboard).toBe(copy);
				expect(kinds(host.read(clipboard).children)).toMatch(/details\/details\(/);
			});
});

describe('a copy starting on a container’s head line writes the head once', () => {
	for (const eol of ['\n', '\r\n'])
		for (const mode of ['source', 'live'] as const)
			it(`just past an alert's marker, ${JSON.stringify(eol)}, ${mode}`, () => {
				const marked = `intro${eol}${eol}>⟦ [!NOTE]${eol}${eol}⟧after`;
				const { clipboard } = copyRange(unmark(marked), rangeOf(marked), mode, checkHost());
				expect(clipboard).toBe(`> [!NOTE]${eol}${eol}`);
			});
});
