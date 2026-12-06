// An example of per-editor state in a plugin value: its `setup` runs once per editor, reads that
// editor's document, id and events, and keys what it publishes by the editor's id.
import { definePlugin, type Editor } from '#lib/plugin.js';

export interface DocStatsOptions {
	label: string;
}

interface StatsRecord {
	label: string;
	blocks: number;
	edits: number;
}

const statsByEditor = new Map<string, StatsRecord>();

declare global {
	interface Window {
		__docStats?: Record<string, StatsRecord>;
	}
}

function publish() {
	window.__docStats = Object.fromEntries(statsByEditor);
}

function recompute(editor: Editor, label: string, edits: number) {
	statsByEditor.set(editor.id, { label, blocks: editor.doc.blocks.length, edits });
	publish();
}

export const docStatsPlugin = definePlugin<DocStatsOptions>({
	name: 'doc-stats',
	version: '1.0.0',
	editor: '*',
	defaults: { label: 'default' },
	contributes: ({ label }) => ({
		setup(editor) {
			let edits = 0;
			recompute(editor, label, edits);
			const off = editor.on('edit', () => recompute(editor, label, ++edits));
			return () => {
				off();
				statsByEditor.delete(editor.id);
				publish();
			};
		}
	})
});
