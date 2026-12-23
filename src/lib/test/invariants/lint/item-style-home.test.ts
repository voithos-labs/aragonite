/**
 * G4.610: a list item's marker is written only where a move joins it to a list
 * (`tree-operations/list/ordered-markers.ts`), the home that also sets its indent.
 */

import { describeFileRules, under, type FileRule, type Probe } from './file-rule';
import { collectEditorSources } from './scan-source';
import { SOURCE, SOURCE_DIR } from './source-paths';

const inLibrary = (code: string): Probe => ({ relPath: `${SOURCE_DIR.library}probe.ts`, code });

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
	}
];

describeFileRules(RULES, collectEditorSources());
