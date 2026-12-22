/**
 * G4.610: a list item's marker and indent are written where a move joins it to a list
 * (`tree-operations/list/ordered-markers.ts`), so every join takes its siblings' style one way.
 * Tab's nest keeps the item's own indent; that exception has two named callers.
 */

import { describe, expect, it } from 'vitest';
import { describeFileRules, under, type FileRule, type Probe } from './file-rule';
import { collectEditorSources } from './scan-source';
import { SOURCE, SOURCE_DIR } from './source-paths';

const inLibrary = (code: string): Probe => ({ relPath: `${SOURCE_DIR.library}probe.ts`, code });
const sources = collectEditorSources();
const TAB_EXCEPTION = /\bnestItems?KeepingIndent\s*\(/g;

const RULES: FileRule[] = [
	{
		id: 'G4.610 an item’s marker is written only where it joins a list',
		population: under(SOURCE_DIR.library, SOURCE_DIR.plugins),
		matches: /\.marker\s*=(?!=)/,
		allowed: { [SOURCE.listOrderedMarkers]: 'the join and the renumber' },
		reaches: [SOURCE.listOrderedMarkers],
		reason:
			'an item that joins a list takes its marker and indent in `ordered-markers.ts` (`joinItemToList`, `joinItemsToList`, `standMovedItem`): call one of those',
		hits: ["metadataOf(item, 'listItem').marker = '- ';", 'meta.marker = target;'].map(inLibrary),
		misses: ['if (meta.marker === target) return;', 'const marker = meta.marker;'].map(inLibrary)
	},
	{
		id: 'G4.610 Tab’s exception to the join is called only by Tab',
		population: under(SOURCE_DIR.library, SOURCE_DIR.plugins),
		matches: /\bnestItems?KeepingIndent\s*\(/,
		allowed: {
			[SOURCE.listOrderedMarkers]: 'the definitions',
			[SOURCE.listItemMoves]: 'Tab’s nest in a list and across a loose list’s runs'
		},
		reaches: [SOURCE.listItemMoves],
		reason:
			'only Tab keeps a joining item’s own indent; any other move joins with `joinItemToList` or `joinItemsToList`',
		hits: ['nestItemKeepingIndent(item, list, grammar);'].map(inLibrary),
		misses: ['joinItemToList(item, list, at, grammar);'].map(inLibrary)
	}
];

describeFileRules(RULES, sources);

describe('G4.610 Tab’s exception, by caller', () => {
	it('is called from nestInList and nestAcrossRuns alone', () => {
		const moves = sources.find((file) => file.relPath === SOURCE.listItemMoves)!;
		const callers = [...moves.code.matchAll(TAB_EXCEPTION)].map(({ index }) => {
			const above = moves.code.slice(0, index);
			return [...above.matchAll(/\bfunction (\w+)\(/g)].at(-1)?.[1];
		});
		expect(callers.sort()).toEqual(['nestAcrossRuns', 'nestInList']);
	});
});
