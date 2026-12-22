/**
 * G4.557: a paste that waits (a clipboard read, a host's picture import) lands where it was made,
 * through a write that lands meanwhile, only if its place was held as bytes when it was made and
 * read back from them when the wait ends. Every file that waits on one is declared with the hold
 * it lands through, so a new waiting route is written beside one.
 */

import { collectEditorSources } from './scan-source';
import { describeManifests } from './file-rule';

describeManifests(
	[
		{
			id: 'G4.557 every wait on a clipboard read or a picture import lands at a held place',
			// A call that reads the clipboard or runs an import, never the reader's own declaration.
			matches: (file) =>
				/(?<!function )\breadClipboard\(|navigator\.clipboard\.read(Text)?\(|\bimageArm\s*\.\s*run\(/.test(
					file.code
				),
			declared: {
				'src/lib/browser/clipboard.ts': 'the clipboard reader itself, which lands nothing',
				'src/lib/components/editor-root/paste.ts':
					'the paste entry: every case lands through `heldLanding`, its place read back',
				'src/lib/components/menu/clipboard-actions.ts':
					'the menu’s Paste lands through the paste entry’s `aim`, held at the press',
				'src/lib/components/menu/default-context-actions.ts':
					'Replace with clipboard writes through its block’s hold (`menus.ts :: openBlockActions`)'
			},
			reason:
				'a new wait on the clipboard or an import must land at a place held as bytes when the gesture was made: route it through the paste entry, or hold its block with `holdRange`, and declare it here',
			hits: [
				'const clip = await readClipboard();',
				'readClipboard().then((clip) => paste(clip))',
				'await navigator.clipboard.readText()',
				'await imageArm.run(images)',
				'const settled = imageArm\n\t.run(images)'
			],
			misses: ['export async function readClipboard(plain = false) {', 'const run = imageArm.runs;']
		}
	],
	collectEditorSources()
);
