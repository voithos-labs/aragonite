// The render-primary editable leaf (`RevealLeafBlock.svelte`) registered as a test kind and mounted
// on its own: the fixture every editable-leaf suite drives.

import { expect } from 'vitest';
import RevealLeafBlock from './RevealLeafBlock.svelte';
import type { EditableLeafBlockApi } from '#lib/block-component.js';
import type { CstNode, Document, PluginBlockKind } from '#lib/core/nodes.js';
import { trimTrailingLineEnding } from '#lib/core/lines.js';
import { mountBlock, type MountBlockOptions } from '../../harness/mount-block';
import { settleEditor } from '#lib/test/harness/settle.js';
import { testLeaf, type TestKindFields } from '#lib/test/harness/test-kinds.js';

/** What the leaf takes: a one-line kind, a source painter, and where each source change goes. */
export interface RevealLeafProps {
	singleLine?: boolean;
	paint?: (text: string) => DocumentFragment;
	onSourceEdit?: (text: string) => void;
}

export function registerRevealLeafKind(name: string, over: TestKindFields = {}): PluginBlockKind {
	return testLeaf(name, (kind) => ({
		...(typeof over === 'function' ? over(kind) : over)
	}));
}

export function leafDocument(kind: PluginBlockKind, raw: string): Document {
	const node = { kind, leadingTrivia: '', raw } as CstNode;
	return { kind: 'document', prefix: '', children: [node], suffix: '' };
}

export interface MountRevealLeafOptions extends Omit<MountBlockOptions, 'doc' | 'source' | 'path'> {
	props?: RevealLeafProps & Record<string, unknown>;
}

export function mountRevealLeaf(doc: Document, options: MountRevealLeafOptions = {}) {
	const mounted = mountBlock(RevealLeafBlock, { doc, ...options });
	const blockApi = () => (mounted.instance as { blockApi: EditableLeafBlockApi }).blockApi;
	return {
		...mounted,
		/** What the editor calls on the block. */
		get blockApi(): EditableLeafBlockApi {
			return blockApi();
		},
		/** Reveal the source with the caret at the end of the block's bytes. */
		async revealAtEnd(): Promise<HTMLElement> {
			blockApi().parkCaret(trimTrailingLineEnding(doc.children[0].raw).length);
			await settleEditor();
			const el = mounted.target.querySelector<HTMLElement>('.reveal-leaf-source');
			expect(el, 'the reveal mounted no source element').not.toBeNull();
			return el!;
		}
	};
}
