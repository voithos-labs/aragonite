// The plugin list's grammar the fixture editor runs for the current test. It imports nothing, so
// the Vitest setup file can clear it without loading a module a test file mocks.
import type { EditorGrammar } from '#lib/schema/editor-grammar.js';

let listed: EditorGrammar | null = null;

export const listedGrammar = (): EditorGrammar | null => listed;

export function setListedGrammar(grammar: EditorGrammar | null): void {
	listed = grammar;
}
