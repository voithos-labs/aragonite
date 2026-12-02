/**
 * A core answer that names its block's own line commits as that block's write in one place
 * (G4.426): `range-removal.ts`, beside the byte splice. A second reader of `ownLine` would commit
 * the line some other way, and a splice reparses it as a blank line.
 */

import { collectEditorSources } from './scan-source';
import { describeFileRules, under, type FileRule } from './file-rule';
import { SOURCE, SOURCE_DIR } from './source-paths';

const REMOVAL = SOURCE.rangeRemoval;
const PROBE = `${SOURCE_DIR.selection}probe.ts`;

const RULES: FileRule[] = [
	{
		id: 'G4.426 a removal’s own line commits only through the removal’s commit',
		population: under(SOURCE_DIR.selection, SOURCE_DIR.editorActions),
		matches: /\.ownLine\b|\{[^}]*\bownLine\b[^}]*\}\s*=/,
		allowed: { [REMOVAL]: '`commitRemoval`, the block’s own write of the line' },
		reason:
			'the line is the block’s own only in its write; commit it through `commitRemoval` rather than reading it elsewhere',
		reaches: [REMOVAL],
		hits: [
			{ relPath: PROBE, code: 'if (answer.ownLine) await writeOwnLine(ctx, answer);' },
			{ relPath: PROBE, code: 'const { ownLine } = answer;' }
		],
		misses: [
			{ relPath: PROBE, code: 'const ownLines = 2;' },
			{ relPath: PROBE, code: 'const lines = { own: 1 };' }
		]
	}
];

describeFileRules(RULES, collectEditorSources());
