// The public names deleted with nothing left behind them, by the plugin API freeze and since (G4.414):
// no declaration, no import, no doc sentence names one. verify-pack.mjs checks the published
// declarations; a unit lint checks the library, the packages, the examples and the docs.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export const DELETED_PUBLIC_NAMES = [
	'activateDirectives',
	'augmentBlockKind',
	'BlockCommandContext',
	'BlockCommandHandler',
	'BlockCommandOptions',
	'BlockCommandTarget',
	'BlockquoteMetadata',
	'ChromeLeafOptions',
	'containerPaste',
	'createAsyncRendererSlot',
	'createRendererSlot',
	'declaredPluginInlineKind',
	'declaredPluginKind',
	'declarePluginInlineKind',
	'declarePluginKind',
	'DecorationRegistry',
	'DecorationSource',
	'DecorationSourceHandle',
	'DirectiveDefinition',
	'documentGeneration',
	'EditorContext',
	'EditorPlugin',
	'EditorPluginEntry',
	'getCommandContext',
	'getDecorations',
	'getInlineMenus',
	'INLINE_PRIORITIES',
	'InlineMenuOpenOptions',
	'InlineMenuRegistry',
	'InlineMenuSourceHandle',
	'InlineSyntaxOptions',
	'InlineSyntaxRecognizer',
	'InlineWidgetComponentProps',
	'InlineWidgetDescriptor',
	'InsertEntry',
	'insertPlainText',
	'installPlugins',
	'isDirectiveRegistered',
	'isPluginInstalled',
	'OnEditorCallback',
	'parrotPlugin',
	'PasteTransform',
	'pluginEditorFor',
	'PluginSetupContext',
	'ProvideContext',
	'registerBlockCommand',
	'registerBlockCompleter',
	'registerBlockKind',
	'registerChromeLeaf',
	'registerDirective',
	'registerInlineSyntax',
	'registerInlineWidgetKind',
	'registerInsertEntry',
	'registerPasteTransform',
	'resetPluginPlatformForTests',
	'runContainerConformance',
	'runInlineKindConformance',
	'runKindConformance',
	'runPluginConformance',
	'spellcheckPlugin'
];

const NAME = new RegExp(`\\b(?:${DELETED_PUBLIC_NAMES.join('|')})\\b`, 'g');

/**
 * Each deleted name `text` holds, once per name.
 * @param {string} text
 * @returns {string[]}
 */
export function deletedNamesIn(text) {
	return [...new Set(text.match(NAME) ?? [])].sort();
}

/**
 * Every published declaration file under `dist` that names a deleted name, as a message.
 * @param {string} [root] The package root, holding dist.
 * @returns {string[]}
 */
export function declarationHits(root = '.') {
	/** @type {string[]} */
	const failures = [];
	/** @param {string} dir */
	const walk = (dir) => {
		for (const entry of readdirSync(dir)) {
			const full = path.join(dir, entry);
			if (statSync(full).isDirectory()) walk(full);
			else if (entry.endsWith('.d.ts')) {
				const names = deletedNamesIn(readFileSync(full, 'utf8'));
				if (names.length > 0)
					failures.push(`${path.relative(root, full)} names ${names.join(', ')}`);
			}
		}
	};
	walk(path.join(root, 'dist'));
	return failures;
}
