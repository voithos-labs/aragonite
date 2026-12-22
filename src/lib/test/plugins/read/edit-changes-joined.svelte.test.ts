// @vitest-environment jsdom
// An `edit` listener hears the whole change of the first write after it joins, whenever it joined:
// applied to the text it held, the first `edit`'s changes give the document. The write is a paste
// at the document's end, which also changes the blank line there.
// Miss-analysis: every write route writes above the last block, so no first write changed the text
// after the blocks, and no row had a listener leave.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import type { EditInfo } from '#lib/editor-events.js';
import type { EditorInstance } from '#lib/editor-props.js';
import { definePluginUnit } from '#lib/schema/plugin-unit.js';
import { changedBytes } from '#lib/tree-operations/byte-changes.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled,
	placeCaret,
	surfaceAt,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { dispatchPaste, pressHardwareKey } from '#lib/test/harness/insertion-routes.js';

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

type Mounted = MountedEditor<EditorTestSurface>;

/** A listener that keeps its own copy of the text by each `edit`'s changes alone. */
interface Copy {
	text: string;
	leave(): void;
}

function follow(editor: Pick<EditorInstance, 'doc' | 'on'>): Copy {
	const copy: Copy = { text: editor.doc.text, leave: () => {} };
	copy.leave = editor.on('edit', ({ changes }: EditInfo) => {
		copy.text = changedBytes(copy.text, 0, copy.text.length, changes);
	});
	return copy;
}

async function pasteAtEnd(m: Mounted): Promise<void> {
	const last = m.instance.__test.getDocument().children.length - 1;
	const el = surfaceAt(m, [last]);
	placeCaret(el, el.textContent!.length);
	dispatchPaste(el, '- a\n- b\n');
	await m.settle();
}

const typeFirst = async (m: Mounted) => {
	placeCaret(surfaceAt(m, [0]), 0);
	await pressHardwareKey(surfaceAt(m, [0]), { key: 'k' });
	await m.settle();
};

/** A cross-block delete, whose `selection` is heard before its `edit`. */
async function deleteAcross(m: Mounted): Promise<void> {
	await m.instance.select({ anchor: 1, head: m.source().indexOf('end') });
	await m.settle();
}
const commitDelete = async (m: Mounted) => {
	await m.instance
		.edit()
		.replace({ from: 1, to: m.source().indexOf('end') }, '')
		.commit({ caret: 1 });
	await m.settle();
};

const JOINS: Record<string, (m: Mounted, other: string) => Promise<Copy>> = {
	'as the editor mounts': async (m) => follow(m.instance),
	'after a key nobody heard': async (m) => {
		await typeFirst(m);
		return follow(m.instance);
	},
	'after a load nobody heard': async (m, other) => {
		m.instance.load(other);
		await m.settle();
		return follow(m.instance);
	},
	'after a source swap': async (m, other) => {
		m.props.source = other;
		await m.settle();
		return follow(m.instance);
	},
	'before a load, reading the new text from it': async (m, other) => {
		const copy = follow(m.instance);
		m.instance.on('load', ({ doc }) => (copy.text = doc.text));
		m.instance.load(other);
		await m.settle();
		return copy;
	},
	'after another left': async (m) => {
		follow(m.instance).leave();
		await typeFirst(m);
		return follow(m.instance);
	},
	"after another left inside a write, before the write's edit": async (m) => {
		await deleteAcross(m);
		const gone = follow(m.instance);
		const off = m.instance.on('selection', () => (off(), gone.leave()));
		await commitDelete(m);
		return follow(m.instance);
	},
	"inside another listener's edit": async (m) => {
		let copy: Copy | null = null;
		m.instance.on('edit', () => void (copy ??= follow(m.instance)));
		await typeFirst(m);
		return copy!;
	},
	'inside a write, from a selection listener': async (m) => {
		await deleteAcross(m);
		let copy: Copy | null = null;
		const off = m.instance.on('selection', () => (off(), void (copy = follow(m.instance))));
		await commitDelete(m);
		return copy!;
	}
};

const ENDINGS = [
	['\\n', '\n'],
	['\\r\\n', '\r\n']
] as const;

describe.each(ENDINGS)('the first edit a listener hears, %s', (_, nl) => {
	const source = ['one', '', 'end', ''].join(nl);
	const other = ['other', '', 'two', '', 'end', ''].join(nl);

	it.each(Object.entries(JOINS))('is the whole change: %s', async (_, join) => {
		const m = await mountSettled<EditorTestSurface>({ source });
		const copy = await join(m, other);
		await pasteAtEnd(m);
		expect(m.source()).toContain(`- a${nl}- b`);
		expect(copy.text).toBe(m.source());
	});

	it("is the whole change: from a plugin's setup", async () => {
		let copy: Copy | null = null;
		const follower = definePluginUnit({
			name: 'follower',
			version: '1.0.0',
			editor: '*',
			contributes: () => ({ setup: (editor) => void (copy = follow(editor)) })
		});
		const m = await mountSettled<EditorTestSurface>({ source, plugins: [follower] });
		await pasteAtEnd(m);
		expect(copy!.text).toBe(m.source());
	});

	it('keeps two editors a host relays between in step', async () => {
		const RELAY = {};
		const a = await mountSettled<EditorTestSurface>({ source });
		const b = await mountSettled<EditorTestSurface>({ source });
		a.instance.on('edit', ({ changes, origin }) => {
			if (origin !== RELAY) b.instance.applyChanges(changes, { origin: RELAY });
		});
		await pasteAtEnd(a);
		await b.settle();
		expect(b.source()).toBe(a.source());
	});
});
