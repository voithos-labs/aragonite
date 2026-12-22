// Every block type a bundled plugin lists can be made from `/` and the Insert menu: its insert row's
// Markdown parses, in an editor listing the plugin, to a tree holding it, or it says why it has none
// (G4.157).
// Miss-analysis: each plugin added its entry by hand, and nothing compared the entries with the
// kinds the plugins install, so details, mermaid and the table of contents shipped with none.
import { describe, expect, it } from 'vitest';
import { grammar, type PluginList } from '#lib/plugin.js';
import { rowMarkdown } from '#lib/schema/insert-catalogue.js';
import { installPluginList } from '#lib/schema/plugin-unit.js';
import { makingOf } from '#lib/schema/block-type.js';
import { bundledPluginDirs, PLUGIN_VALUE_DIRS } from '../invariants/lint/scan-source';
import { admonitions } from '#packages/admonitions/src/index.js';
import { carousel } from '#packages/carousel/src/index.js';
import { details } from '#packages/details/src/index.js';
import { emoji } from '#packages/emoji/src/index.js';
import { footnotes } from '#packages/footnotes/src/index.js';
import { highlightOccurrences } from '#packages/highlight-occurrences/src/index.js';
import { latex } from '#packages/latex/src/index.js';
import { mermaid } from '#packages/mermaid/src/index.js';
import { parrot } from '#packages/parrot/src/index.js';
import { slashCommands } from '#packages/slash-commands/src/index.js';
import { toc } from '#packages/toc/src/index.js';

/** Every bundled plugin by its directory, so a plugin added on disk fails until it is listed. */
const BUNDLED: Record<string, PluginList[number]> = {
	admonitions,
	carousel,
	details,
	emoji,
	footnotes,
	'highlight-occurrences': highlightOccurrences,
	latex,
	mermaid,
	parrot,
	'slash-commands': slashCommands,
	toc
};

/** Each block type a plugin lists with an insert row: its qualified name and the row's Markdown. */
function insertedTypes(plugin: PluginList[number]): { name: string; markdown: string }[] {
	const [unit] = installPluginList([plugin], ({ cause }) => {
		throw cause;
	});
	return (unit.contribution.blocks ?? []).flatMap((type) => {
		const { insert, local } = makingOf(type)!;
		if ('none' in insert) return [];
		return [{ name: `${plugin.name}/${local}`, markdown: rowMarkdown({ ...insert, id: local }) }];
	});
}

describe('insertable plugin block types', () => {
	it('enrolls every bundled plugin directory', () => {
		expect([...Object.keys(BUNDLED), ...PLUGIN_VALUE_DIRS].sort()).toEqual(bundledPluginDirs());
	});

	it.each(Object.entries(BUNDLED))("%s: each type's insert row parses to the type", (_, plugin) => {
		for (const { name, markdown } of insertedTypes(plugin)) {
			const kinds = [...grammar([plugin]).parse(markdown).walk()].map((block) => block.type.name);
			expect(kinds, `${name} from ${JSON.stringify(markdown)}`).toContain(name);
		}
	});

	it('finds an insert row to read', () => {
		expect(Object.values(BUNDLED).flatMap(insertedTypes).length).toBeGreaterThan(3);
	});
});
