// An activation carrying what these plugin values contribute, read the way one editor reads its
// list, so the command lookups resolve their commands and chords without a mounted editor.
import { createEditorContributions } from '#lib/schema/editor-contributions.js';
import { DETACHED_READING } from '#lib/schema/doc-view.js';
import { everyInstalledPlugin, type PluginActivation } from '#lib/schema/plugin-activation.js';
import { installPluginList, type Editor, type PluginList } from '#lib/schema/plugin-unit.js';
import { createPluginAsking } from '#lib/schema/plugin-asking.js';

export function valueActivation(
	plugins: PluginList,
	editor: Editor = {} as Editor,
	base: PluginActivation = everyInstalledPlugin
): PluginActivation {
	const thrown = ({ cause }: { cause: unknown }) => {
		throw cause;
	};
	const contributions = createEditorContributions({
		asking: createPluginAsking(),
		editorFor: () => editor,
		report: thrown,
		blocksAround: () => ({ blocks: [] }),
		controlsOf: () => undefined,
		blockOf: (node) => DETACHED_READING.blockOf(node, null),
		pastedReader: () => ({
			doc: () => {
				throw new Error('no clipboard is read here');
			},
			blockOf: (node) => DETACHED_READING.blockOf(node, null)
		})
	});
	contributions.read(installPluginList(plugins, thrown));
	return { isActive: base.isActive, contributions };
}
