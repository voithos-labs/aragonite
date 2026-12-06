// The plugin list the fixture editor runs for the current test, and its grammar. It imports
// nothing at run time, so the Vitest setup file can clear it without loading a module a test mocks.
import type { EditorGrammar } from '#lib/schema/editor-grammar.js';
import type { PluginList } from '#lib/schema/plugin-unit.js';

let listed: { plugins: PluginList; grammar: EditorGrammar } | null = null;

export const listedGrammar = (): EditorGrammar | null => listed?.grammar ?? null;

export const listedPlugins = (): PluginList => listed?.plugins ?? [];

export function setListed(entry: { plugins: PluginList; grammar: EditorGrammar } | null): void {
	listed = entry;
}
