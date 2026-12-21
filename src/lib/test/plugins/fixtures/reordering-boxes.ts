// Container types with a title row that say `reorders: true`, one `:::` and one fenced, and a `:::`
// type that leaves the field out, for the reorder suites.
import { colonLines, container, definePlugin, fencedLines } from '#lib/plugin.js';

export const reorderingBoxes = definePlugin({
	name: 'boxes',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({
		blocks: [
			container<{ name: string }>({
				name: 'slides',
				label: 'Slides',
				lines: colonLines({ names: ['slides'], title: { label: 'Slides title' } }),
				sample: ':::slides T\n\none\n\n:::\n',
				insert: { none: 'a test block type' },
				reorders: true
			}),
			container<{ name: string }>({
				name: 'boxed',
				label: 'Boxed',
				lines: colonLines({ names: ['boxed'], title: { label: 'Boxed title' } }),
				sample: ':::boxed T\n\none\n\n:::\n',
				insert: { none: 'a test block type' }
			}),
			container<object>({
				name: 'folds',
				label: 'Folds',
				lines: fencedLines({
					open: /^%%% folds$/,
					data: () => ({}),
					write: () => '%%% folds',
					title: { match: /^%t (?<text>.*)$/, write: (t) => `%t ${t}`, label: 'Folds title' },
					close: { match: /^%%% end$/, write: () => '%%% end' },
					escape: (line) => `\\${line}`
				}),
				sample: '%%% folds\n%t T\n\none\n\n%%% end\n',
				insert: { none: 'a test block type' },
				reorders: true
			})
		]
	})
});

/** The opening and closing lines of each type that reorders. */
export const REORDERING_SHAPES = [
	{ name: 'a `:::` box', open: ':::slides T', close: ':::' },
	{ name: 'a fenced box', open: '%%% folds\n%t T', close: '%%% end' }
];

/** A box holding `body` under its title row, as its bytes. */
export const boxOf = (open: string, close: string, body = ['one', 'two', 'three']) =>
	[open, ...body].join('\n\n') + `\n\n${close}`;
