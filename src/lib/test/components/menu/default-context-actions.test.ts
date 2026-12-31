import { describe, it, expect } from 'vitest';
import { parse } from '#lib/core/parser.js';
import type { NodeView } from '#lib/core/node-views.js';
import {
	blockActionsFor,
	blockNoun,
	type BlockActionContext,
	type BlockContextAction
} from '#lib/components/menu/default-context-actions.js';
import { isProseLeaf } from '#lib/schema/page-role.js';
import { definitionsOf } from '#lib/core/inline/scan/definitions.js';
import { fixtureReading } from '#lib/test/harness/fixture-grammar.js';

const block = (md: string): NodeView => parse(md).children[0];
// The document's own link definitions, as the editor's reading carries them.
const readingOf = (md: string) => {
	const refs = definitionsOf(parse(md).children);
	return fixtureReading({ resolver: refs.resolve, resolverSignature: refs.signature });
};
const noun = (md: string) => blockNoun(block(md), readingOf(md));
const isProse = (md: string) => isProseLeaf(block(md), readingOf(md));
const FENCE = '```\ncode\n```\n';

function clipboard(text: string) {
	const written: string[] = [];
	Object.defineProperty(navigator, 'clipboard', {
		value: { readText: async () => text, writeText: async (t: string) => void written.push(t) },
		configurable: true
	});
	return written;
}

function context(node: NodeView): BlockActionContext & { deleted: number; replaced: string[] } {
	const ctx = {
		node,
		path: [0],
		deleted: 0,
		replaced: [] as string[],
		deleteBlock: async () => void ctx.deleted++,
		replaceRaw: async (raw: string) => (ctx.replaced.push(raw), true),
		transformPaste: (clip: { text: string }) => clip.text,
		copyOf: (text: string) => ({ text }),
		lineEnding: '\n' as const
	};
	return ctx;
}

const ids = (actions: BlockContextAction[]) => actions.map((a) => a.id);
const actionsFor = (node: NodeView) =>
	blockActionsFor(node, blockNoun(node, fixtureReading()), [], []);
const row = (node: NodeView, id: string) => actionsFor(node).find((a) => a.id === id)!;

describe("the noun a block's menu uses", () => {
	it('names the kind the way a user would', () => {
		expect(noun(FENCE)).toBe('code block');
		expect(noun('> quote\n')).toBe('quote');
		expect(noun('---\n')).toBe('divider');
		expect(noun('<div>\n</div>\n')).toBe('HTML block');
	});

	it('calls a paragraph holding nothing but an image an image', () => {
		expect(noun('![a](x)\n')).toBe('image');
		expect(noun('see ![a](x)\n')).toBe('paragraph');
	});

	it('names a kind with no label by its kind name in words', () => {
		const mystery = { kind: 'mysteryWidget', raw: '' } as unknown as NodeView;
		expect(blockNoun(mystery, fixtureReading())).toBe('mystery widget');
	});
});

describe('prose is the page background', () => {
	it('gives prose no block menu, an image-only paragraph one', () => {
		expect(isProse('text\n')).toBe(true);
		expect(isProse('# Title\n')).toBe(true);
		expect(isProse('![a](x)\n')).toBe(false);
		expect(isProse(FENCE)).toBe(false);
	});

	// Miss-analysis: every picture case held one inline image, never several or a reference.
	it('treats a paragraph of several images, or of a reference image, as a picture', () => {
		for (const picture of ['![a](x) ![b](y)\n', '![a][ref]\n\n[ref]: x\n', '[![a](x)](y)\n']) {
			expect(isProse(picture), picture).toBe(false);
		}
		expect(noun('![a][ref]\n\n[ref]: x\n')).toBe('image');
		expect(noun('[![a](x)](y)\n')).toBe('image');
	});

	// "Remove image" on a paragraph of two would read as removing one of them.
	it('names a paragraph of several images in the plural', () => {
		expect(noun('![a](x) ![b](y)\n')).toBe('images');
	});

	// A reference with no definition renders as its text, so it reads as prose.
	it('treats a reference image with no definition as prose', () => {
		expect(isProse('![a][nowhere]\n')).toBe(true);
		expect(noun('![a][nowhere]\n')).toBe('paragraph');
	});

	// A right-click on a quote's own bar is aimed at the quote, not at its text.
	it('gives a prose container its block menu', () => {
		expect(isProse('> quote\n')).toBe(false);
		expect(isProse('- item\n')).toBe(false);
	});
});

describe('the default context actions', () => {
	it("offers copy, replace and remove, named for the block, after its kind's own rows", () => {
		const actions = actionsFor(block(FENCE));
		expect(ids(actions)).toEqual(['code.dissolve', 'block.copy', 'block.replace', 'block.remove']);
		expect(actions.slice(1).map((a) => a.label)).toEqual([
			'Copy code block',
			'Replace with clipboard',
			'Remove code block'
		]);
		expect(ids(actionsFor(block('---\n')))).toEqual([
			'block.copy',
			'block.replace',
			'block.remove'
		]);
	});

	it('puts the copy rows of a picture where Copy stands', () => {
		const node = block('![a](x)\n');
		const copyRows = ['picture.copy', 'picture.copy-markdown'].map((id) => ({
			id,
			label: id,
			run: () => {}
		}));
		expect(ids(blockActionsFor(node, 'image', [], [], copyRows))).toEqual([
			'picture.copy',
			'picture.copy-markdown',
			'block.replace',
			'block.remove'
		]);
	});

	it('copies the block bytes, removes through the context, replaces from the clipboard', async () => {
		const written = clipboard('pasted\n');
		const node = block(FENCE);
		const ctx = context(node);
		const [copy, replace, remove] = ['block.copy', 'block.replace', 'block.remove'].map((id) =>
			row(node, id)
		);
		await copy.run(ctx);
		// Without the closing line ending, as whole-block Mod+C writes it.
		expect(written).toEqual([FENCE.slice(0, -1)]);
		await remove.run(ctx);
		expect(ctx.deleted).toBe(1);
		await replace.run(ctx);
		expect(ctx.replaced).toEqual(['pasted\n']);
	});

	it('copy resolves when the clipboard refuses the write', async () => {
		Object.defineProperty(navigator, 'clipboard', {
			value: { writeText: async () => Promise.reject(new Error('denied')) },
			configurable: true
		});
		const node = block(FENCE);
		await expect(row(node, 'block.copy').run(context(node))).resolves.toBeUndefined();
	});

	it('terminates a replacement that arrives without its line ending, and declines a blank one', async () => {
		const node = block(FENCE);
		clipboard('plain');
		const ctx = context(node);
		await row(node, 'block.replace').run(ctx);
		expect(ctx.replaced).toEqual(['plain\n']);
		clipboard('   ');
		await row(node, 'block.replace').run(ctx);
		expect(ctx.replaced).toEqual(['plain\n']);
	});

	// Miss-analysis: the blank check read the clipboard as it came, and no row held a rewrite that
	// leaves every pasted block out.
	it('declines a clipboard the paste rewrites leave nothing of', async () => {
		const node = block(FENCE);
		clipboard('> dropped\n');
		const ctx = { ...context(node), transformPaste: () => '' };
		await row(node, 'block.replace').run(ctx);
		expect(ctx.replaced).toEqual([]);
	});
});
