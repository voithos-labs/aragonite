import { test, expect } from '../../fixtures';
import { EditorPage } from '../../editor-page';
import { insertText } from '../../insert-text';
import { attachIme } from '../../simulation/ime';
import { PluginsPage } from '../plugins/helpers';
import { edgeKey } from '../../platform-keys';
import { makeRng } from '../../simulation/rng';

// A marker finished by the space already in front of the line takes the caret past itself, and the
// text typed next still goes on from the text typed before it.
// Requirements: e2e/requirements/text-editing/marker-typed-before-a-space.md.

const MODES = ['source', 'live', 'preview-inline', 'preview-block'] as const;

const TYPED = [
	...['# ', '## A', '#tag', '- A', '-5', '* A', '*b*', '+ A', '+1', '1. A', '1.5', '1) A'],
	...['> A', '>x', '- [ ] A', '--- ', '| a |', '- # A', '> - A']
];

/** Each document with `say` where the split goes, and the path of the block holding it. */
const HOSTS = [
	{ name: 'a paragraph', source: 'say', leaf: [0] },
	{ name: 'a quote', source: '> say', leaf: [0, 0] },
	{ name: 'a quote in a list item', source: '- a\n\n  > say', leaf: [0, 0, 1, 0] },
	{ name: 'an alert', source: '> [!NOTE]\n>\n> say', leaf: [0, 0] }
];

/** Splits `say` off the `line` after it, as Enter does, and returns the bytes a text typed at the
 *  caret there has to give. */
async function splitBefore(ep: EditorPage, host: (typeof HOSTS)[number], line: string) {
	await ep.loadContent(`${host.source}${line}\n`);
	const leaf = await ep.page.evaluate(() => {
		type Block = { raw: string; children?: Block[] };
		const find = (blocks: Block[], path: number[]): number[] | null => {
			for (const [i, block] of blocks.entries()) {
				const at = [...path, i];
				if (block.children?.length) {
					const inside = find(block.children, at);
					if (inside) return inside;
				} else if (block.raw.startsWith('say')) return at;
			}
			return null;
		};
		return find((window as any).__test.getDocument().children, []);
	});
	await ep.focusBlockAtPath(leaf!, 3);
	await ep.page.keyboard.press('Enter');
	await expect.poll(() => ep.bridge.getSource()).not.toContain(`say${line}`);
	return around(await ep.bridge.getSource(), line);
}

/** `source` with a text typed in front of its last `line`. */
function around(source: string, line: string) {
	const at = source.lastIndexOf(line);
	return { holding: (text: string) => source.slice(0, at) + text + source.slice(at) };
}

/** `text` typed at the start of the block at `leaf`, the ` here` of `source`, goes in as typed. */
async function typedInFront(ep: EditorPage, source: string, leaf: number[], text: string) {
	await ep.loadContent(source);
	await ep.focusBlockAtPath(leaf, 0);
	const { holding } = around(source, ' here');
	await ep.typeSlowly(text);
	await expect.poll(() => ep.bridge.getSource(), text).toBe(holding(text));
}

for (const mode of MODES) {
	test.describe(`${mode} mode`, () => {
		let ep: EditorPage;

		test.beforeEach(async ({ page }) => {
			ep = new EditorPage(page);
			await ep.goto();
			await ep.setPresentationMode(mode);
		});

		for (const host of HOSTS.slice(0, 3)) {
			for (const line of [' here', 'here']) {
				test(`each marker in front of "${line}" in ${host.name}`, async () => {
					for (const text of TYPED) {
						const { holding } = await splitBefore(ep, host, line);
						await ep.typeSlowly(text);
						await expect.poll(() => ep.bridge.getSource(), text).toBe(holding(text));
					}
				});
			}
		}

		test('each marker in front of an item’s second paragraph', async () => {
			for (const text of TYPED) await typedInFront(ep, '- a\n\n   here\n', [0, 0, 1], text);
		});

		test('random text in front of a line keeps to the rule', async () => {
			const rng = makeRng(953);
			const keys = [...'##--+>>12.)xa   =|:'];
			const lines = [' here', ' *here* x', ' [x] y', '. here', ' `c` d', ' é😀', ' 1'];
			for (let round = 0; round < 40; round++) {
				const line = rng.pick(lines);
				const text = Array.from({ length: rng.int(1, 7) }, () => rng.pick(keys)).join('');
				const beside = rng.int(0, HOSTS.length + 2);
				let holding: (text: string) => string;
				if (beside < HOSTS.length) ({ holding } = await splitBefore(ep, HOSTS[beside], line));
				else {
					const under = beside === HOSTS.length;
					await ep.loadContent(under ? `- a\n\n${line}\n` : `${line}\n\n- z\n`);
					await ep.focusBlockAtPath([under ? 1 : 0], 0);
					({ holding } = around(await ep.bridge.getSource(), line));
				}
				await ep.typeSlowly(text);
				const typed = JSON.stringify([text, line, beside]);
				await expect.poll(() => ep.bridge.getSource(), typed).toBe(holding(text));
			}
		});

		test('a list item’s first line keeps the space as its marker’s', async ({ page }) => {
			await ep.loadContent('- say here\n');
			await ep.focusBlockAtPath([0, 0, 0], 3);
			await page.keyboard.press('Enter');
			await ep.typeSlowly('# A');
			await expect.poll(() => ep.bridge.getSource()).toBe('- say\n-  # Ahere\n');
		});
	});
}

test.describe('what ends the typed text, in live mode', () => {
	let ep: EditorPage;
	const PARAGRAPH = HOSTS[0];

	test.beforeEach(async ({ page }) => {
		ep = new EditorPage(page);
		await ep.goto('?presentationMode=live');
		await splitBefore(ep, PARAGRAPH, ' here');
		await page.keyboard.press('#');
		await expect.poll(() => ep.bridge.getSource()).toBe('say\n\n# here\n');
	});

	test('the caret shows in front of the text between keys', async () => {
		const at = (offset: number) => ({ path: [1], offset });
		await expect.poll(async () => (await ep.bridge.getSelectionPaths())?.focus).toEqual(at(2));
	});

	for (const [name, keys] of [
		['an arrow and back', ['ArrowRight', 'ArrowLeft']],
		['the line-start key', [edgeKey('lineStart')]],
		['a letter and Backspace', ['y', 'Backspace']],
		['a format chord twice', ['ControlOrMeta+b', 'ControlOrMeta+b']]
	] as const) {
		test(`${name} ends it`, async ({ page }) => {
			for (const key of keys) {
				await page.keyboard.press(key);
				await ep.waitForRenderFlush();
			}
			await ep.typeSlowly('x');
			await expect.poll(() => ep.bridge.getSource()).toBe('say\n\n# xhere\n');
		});
	}

	test('a click in front of the text ends it', async () => {
		await ep.clickBlockAtPath([1], 2);
		await ep.typeSlowly('x');
		await expect.poll(() => ep.bridge.getSource()).toBe('say\n\n# xhere\n');
	});

	test('Shift alone does not', async ({ page }) => {
		await page.keyboard.press('Shift');
		await ep.typeSlowly('x');
		await expect.poll(() => ep.bridge.getSource()).toBe('say\n\n#x here\n');
	});
});

test('text from a soft keyboard goes on from the marker', async ({ page }) => {
	const ep = new EditorPage(page);
	await ep.goto('?presentationMode=live');
	const { holding } = await splitBefore(ep, HOSTS[0], ' here');
	for (const text of ['-', 'soft']) await insertText(page, text);
	await expect.poll(() => ep.bridge.getSource()).toBe(holding('-soft'));
});

test('text composed with an IME goes on from the marker', async ({ page }) => {
	const ep = new EditorPage(page);
	await ep.goto('?presentationMode=live');
	const { holding } = await splitBefore(ep, HOSTS[0], ' here');
	await ep.typeSlowly('-');
	const ime = await attachIme(page);
	await ime.compose('に');
	await ime.commit('日本');
	await expect.poll(() => ep.bridge.getSource()).toBe(holding('-日本'));
	await ep.typeSlowly('x');
	await expect.poll(() => ep.bridge.getSource()).toBe(holding('-日本x'));
});

test('each marker in front of a line in a callout', async ({ page }) => {
	const ep = new PluginsPage(page);
	await ep.gotoPlugins();
	for (const mode of ['source', 'live'] as const) {
		await ep.setPresentationMode(mode);
		for (const text of TYPED) {
			await typedInFront(ep, ':::note T\nabove\n\n here\n:::\n', [0, 2], text);
		}
	}
});
