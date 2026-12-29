/**
 * G4.415: the plugin entry's names are a pinned list. A name added or dropped is a change to the
 * plugin contract, so it lands here on purpose, with its upgrade note, never by a stray re-export.
 */
import { describe, expect, it } from 'vitest';
import { readSource } from './scan-source';
import { SOURCE } from './source-paths';

/** Every name an `export { … } from` or `export type { … } from` statement publishes, by its
 *  public name, plus any `export function` or `export const` the barrel declares itself. */
export function exportedNames(code: string): string[] {
	const names = [...code.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}\s*from/g)].flatMap((m) =>
		m[1]
			.split(',')
			.map((spec) => spec.trim().replace(/^type\s+/, ''))
			.filter(Boolean)
			.map((spec) => spec.split(/\s+as\s+/).pop()!)
	);
	const declared = [...code.matchAll(/export\s+(?:function|const|class)\s+(\w+)/g)].map(
		(m) => m[1]
	);
	return [...names, ...declared].sort();
}

const PINNED = [
	'ActionRow',
	'Block',
	'BlockAction',
	'BlockCommon',
	'BlockInsert',
	'BlockKey',
	'BlockPaint',
	'BlockRewrite',
	'BlockType',
	'BoxDrawContext',
	'BoxFocus',
	'Captured',
	'CaretMenu',
	'Change',
	'Chord',
	'CodeHighlighter',
	'CodeLanguage',
	'CodePainter',
	'CodeToken',
	'ColonLines',
	'ColonSpec',
	'Command',
	'CommandId',
	'CommandRun',
	'CommandSpec',
	'Completion',
	'ContainerDrawContext',
	'ContainerLines',
	'ContainerSpec',
	'Contribution',
	'Doc',
	'Draft',
	'DraftResult',
	'DrawContext',
	'Drawn',
	'EditInfo',
	'Editor',
	'EditorError',
	'Events',
	'Fence',
	'FencedBlockSpec',
	'FencedCodeData',
	'FencedLines',
	'FunctionMatcher',
	'Grammar',
	'HeadedLines',
	'HeadingData',
	'HeightMetrics',
	'Icon',
	'ImagePiece',
	'ImportOutcome',
	'ImportPlace',
	'ImportTicket',
	'IndentedLines',
	'Inline',
	'InlineArm',
	'InlineSpec',
	'InlineType',
	'InsertRow',
	'LeafCommon',
	'LeafDraw',
	'LineBlockSpec',
	'LineShape',
	'LinkPiece',
	'LinkReferenceDefinitionData',
	'ListData',
	'ListItemData',
	'Mark',
	'MarkAt',
	'MarkSpec',
	'MarkedLines',
	'MarkerPair',
	'MarkerPairSpec',
	'MarkerSide',
	'MenuIconName',
	'MenuPick',
	'MenuRow',
	'MenuRowProps',
	'Mode',
	'Paint',
	'PaintContext',
	'PasteRewrite',
	'Piece',
	'Pin',
	'Plugin',
	'PluginError',
	'PluginList',
	'PluginSpec',
	'PluginView',
	'PluginViewHandle',
	'QUOTE_LINES',
	'RegexMatcher',
	'Selection',
	'SelectionAction',
	'SelectionInput',
	'SetextHeadingData',
	'TableData',
	'TableRowData',
	'TextDrawContext',
	'ThematicBreakData',
	'View',
	'ViewportPoint',
	'Widget',
	'WidgetProps',
	'WrapData',
	'WrapSpec',
	'blockRewrite',
	'builtin',
	'colonLines',
	'command',
	'container',
	'createScanIndex',
	'definePlugin',
	'directives',
	'fencedBlock',
	'fencedLines',
	'grammar',
	'headedLines',
	'inline',
	'lineBlock',
	'mark',
	'mapPos',
	'markerPair',
	'menu',
	'neverACommand',
	'pasteRewrite',
	'renderSourceFallback',
	'rendered',
	'wrap'
];

describe('G4.415 the plugin entry publishes the pinned names', () => {
	it('publishes every pinned name and nothing else', () => {
		expect(exportedNames(readSource(SOURCE.pluginBarrel).code)).toEqual([...PINNED].sort());
	});

	it('reads type, value, renamed and declared exports', () => {
		const code = [
			"export { a, b as c } from './x';",
			"export type { D, type E } from './y';",
			"export { f, type G } from './z';",
			'export function h() {}'
		].join('\n');
		expect(exportedNames(code)).toEqual(['D', 'E', 'G', 'a', 'c', 'f', 'h']);
	});
});
