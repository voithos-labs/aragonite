import { describe, it, expect } from 'vitest';
import * as pluginBarrel from '#lib/plugin.js';
import type { EditInfo, EditorError, Events } from '#lib/plugin.js';
import { type OperationKind } from '#lib/schema/operations.js';

// The event types a plugin's listeners name: a dropped re-export fails here rather than turning
// `op` into a bare string in a downstream plugin.
describe('@voithos-labs/aragonite/plugin event payloads', () => {
	it('keeps the emitter itself off the barrel: a plugin subscribes, never emits', () => {
		for (const seam of ['createEditorEvents', 'toEditEvent', 'EditorEvents']) {
			expect(pluginBarrel).not.toHaveProperty(seam);
		}
	});

	it('narrows an edit listener against the operation vocabulary (compile-time contract)', () => {
		const kind: OperationKind = 'updateContent';
		const read = (info: EditInfo) => (info.op === 'updateContent' ? info.detail.length : -1);
		const handlers: { [K in keyof Events]?: (payload: Events[K]) => void } = {
			edit: (info) => read(info),
			error: (error: EditorError) => error.origin
		};

		expect(kind).toBe('updateContent');
		expect(Object.keys(handlers)).toEqual(['edit', 'error']);
	});
});
