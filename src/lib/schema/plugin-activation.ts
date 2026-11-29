/**
 * Which plugins one editor turned on, and the one check every plugin registration is read
 * through. An editor turns on exactly the plugins its `plugins` prop lists, and one mounted
 * without that prop turns on none (`docs/design/plugin-contract.md` § Per-instance enablement).
 */
import type { EditorContributions } from './editor-contributions';

export interface PluginActivation {
	isActive(pluginName: string): boolean;
	/** Counts the changes to an activation that changes in place, so a list built from it rebuilds. */
	readonly generation?: number;
	/** What the editor's plugin values contribute; absent outside an editor, where none run. */
	readonly contributions?: EditorContributions;
}

/** One editor's plugins, by name, which `use` changes in place. */
export interface EditorActivation extends PluginActivation {
	readonly generation: number;
	readonly names: readonly string[];
	set(names: readonly string[]): void;
}

/** The activation with no plugin on: a read outside any editor, which sees the built-ins alone. */
export const noPlugins: PluginActivation = { isActive: () => false };

export function activationFor(pluginNames: readonly string[]): PluginActivation {
	const active = new Set(pluginNames);
	return { isActive: (name) => active.has(name) };
}

export function createEditorActivation(
	names: readonly string[],
	contributions?: EditorContributions
): EditorActivation {
	let active = new Set(names);
	let generation = 0;
	return {
		contributions,
		isActive: (name) => active.has(name),
		get generation() {
			return generation;
		},
		get names() {
			return [...active];
		},
		set(next) {
			active = new Set(next);
			generation++;
		}
	};
}

/** An entry no plugin owns always resolves; a plugin's only where the editor turned it on. */
export function resolvesIn(activation: PluginActivation, owner: string | null): boolean {
	return owner === null || activation.isActive(owner);
}
