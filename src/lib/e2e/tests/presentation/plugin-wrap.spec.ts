import { test, expect } from '../../fixtures';
import { PluginsPage } from '../plugins/helpers';
import { WORD_MODIFIER, edgeKey } from '../../platform-keys';
import { multiClickElement } from '../../multi-click';
import { textRunRect } from '../../text-runs';

/** A plugin's wrap (`<alt>words</alt><!--1 / others -->`, on the harness's `versions` seed): one
 *  construct whose two hidden sides hold data, with a stop each side of its edges. */

const block = (path: string) => `[data-block-path="[${path}]"]`;
const squash = (text: string) =>
	text.replaceAll('<alt>', '⟨').replace(/<\/alt><!--\d \/ .*? -->/g, '⟩');

test.describe('a wrap in live mode', () => {
	let editor: PluginsPage;

	test.beforeEach(async ({ page }) => {
		editor = new PluginsPage(page);
		await editor.gotoPlugins('versions');
		await editor.setPresentationMode('live');
	});

	const lines = async () => squash(await editor.bridge.getSource()).split('\n\n');
	const press = async (...keys: string[]) => {
		for (const key of keys) await editor.page.keyboard.press(key);
	};
	const times = (key: string, count: number) => press(...Array<string>(count).fill(key));

	/** The caret at the start of block `i`, then `steps` presses right. */
	async function from(i: number, steps = 0) {
		await editor.focusBlockAtPath([i], 0);
		await press(edgeKey('lineStart'));
		await times('ArrowRight', steps);
	}

	/** The words between `steps` presses in and `length` characters on, selected. */
	async function select(i: number, steps: number, length: number) {
		await from(i, steps);
		await times('Shift+ArrowRight', length);
	}

	const line = (i: number) => expect.poll(async () => (await lines())[i]);

	test('hides both sides, and leaves a lone opening side as it was', async ({ page }) => {
		await expect.poll(() => page.locator(block('0')).innerText()).toBe('The big dog.');
		await expect(page.locator(`${block('9')} .versions-set`)).toHaveCount(0);
		await editor.setPresentationMode('source');
		await expect.poll(() => page.locator(block('3')).innerText()).toContain('<alt>Whole.</alt>');
	});

	test('a flip keeps the caret inside, and one undo takes it back', async ({ page }) => {
		await from(0, 6);
		await press('Alt+.');
		await line(0).toBe('The ⟨silent⟩ dog.');
		await page.keyboard.type('X');
		await line(0).toBe('The ⟨silentX⟩ dog.');
		await editor.endTypingBatch();
		await press('ControlOrMeta+z', 'ControlOrMeta+z');
		await line(0).toBe('The ⟨big⟩ dog.');
	});

	test('the element says when the next letter lands inside', async ({ page }) => {
		const inside = page.locator(`${block('0')} .versions-set[data-holds-caret]`);
		await from(0, 4);
		await expect(inside).toHaveCount(0);
		await press('ArrowRight');
		await expect(inside).toHaveCount(1);
		await times('ArrowRight', 3);
		await expect(inside).toHaveCount(1);
		await press('ArrowRight');
		await expect(inside).toHaveCount(0);
	});

	test('the element follows a key that moves the side and not the caret', async ({ page }) => {
		const inside = page.locator(`${block('2')} .versions-set[data-holds-caret]`);
		await from(2);
		await press(edgeKey('lineEnd'));
		await expect(inside).toHaveCount(0);
		await press('ArrowLeft');
		await expect(inside).toHaveCount(1);
		await press(edgeKey('lineEnd'));
		await expect(inside).toHaveCount(0);
		await page.keyboard.type('Z');
		await line(2).toBe('It ⟨ended.⟩Z');
	});

	test('in a table cell the element says it too', async ({ page }) => {
		await editor.loadContent('| a |\n| --- |\n| It <alt>ended.</alt><!--1 / two --> |\n');
		const cell = page.locator('.table-cell').nth(1);
		const inside = cell.locator('[data-holds-caret]');
		await cell.click();
		await press(edgeKey('lineEnd'), 'ArrowLeft');
		await expect(inside).toHaveCount(1);
		await press('ArrowRight');
		await expect(inside).toHaveCount(0);
		await press('ArrowLeft', ...Array<string>(6).fill('Backspace'));
		await expect(inside).toHaveCount(1);
		await press('Backspace');
		await expect(cell.locator('[data-marked]')).toHaveCount(1);
	});

	for (const [name, i, steps, back, after] of [
		['before the opening side', 0, 4, 0, 'The Z⟨big⟩ dog.'],
		['past the opening side', 0, 5, 0, 'The ⟨Zbig⟩ dog.'],
		['before the closing side', 0, 8, 0, 'The ⟨bigZ⟩ dog.'],
		['past the closing side', 0, 9, 0, 'The ⟨big⟩Z dog.'],
		['past the closing side, from the right', 0, 10, 1, 'The ⟨big⟩Z dog.'],
		['before the closing side, from the right', 0, 10, 2, 'The ⟨bigZ⟩ dog.'],
		['before an empty one', 4, 3, 0, 'An Z⟨⟩ empty one'],
		['in an empty one', 4, 4, 0, 'An ⟨Z⟩ empty one'],
		['past an empty one', 4, 5, 0, 'An ⟨⟩Z empty one']
	] as const) {
		test(`a letter ${name}`, async ({ page }) => {
			await from(i, steps);
			await times('ArrowLeft', back);
			await page.keyboard.type('Z');
			await line(i).toBe(after);
		});
	}

	test('a line marker typed before one that starts the line', async () => {
		await from(1);
		await editor.typeSlowly('# ');
		await line(1).toBe('# ⟨First⟩ words.');
	});

	test('a sentence typed at the end of a line that ends with one', async ({ page }) => {
		await from(2);
		await press(edgeKey('lineEnd'));
		await page.keyboard.type(' Then more.');
		await line(2).toBe('It ⟨ended.⟩ Then more.');
	});

	test('from the line below, an arrow or a join stays outside', async ({ page }) => {
		await from(3);
		await press('ArrowLeft');
		await page.keyboard.type('Z');
		await line(2).toBe('It ⟨ended.⟩Z');
		await press('Backspace');
		await from(3);
		await press('Backspace');
		await page.keyboard.type('Z');
		await line(2).toBe('It ⟨ended.⟩Z⟨Whole.⟩');
	});

	for (const [name, last, keys, after] of [
		['ArrowLeft', 'An ⟨⟩', ['ArrowLeft'], 'An ⟨⟩Z'],
		['ArrowUp', 'An ⟨⟩', [edgeKey('lineEnd'), 'ArrowUp'], 'An ⟨⟩Z'],
		['Backspace', 'An ⟨⟩', ['Backspace'], 'An ⟨⟩ZThe line below it.'],
		['ArrowLeft', '⟨⟩', ['ArrowLeft'], '⟨Z⟩'],
		['ArrowUp', '⟨⟩', [edgeKey('lineEnd'), 'ArrowUp'], '⟨Z⟩']
	] as const) {
		test(`${name} from the line below \`${last}\``, async ({ page }) => {
			const bytes = last.replace('⟨⟩', '<alt></alt><!--1 / two -->');
			await editor.loadContent(`${bytes}\n\nThe line below it.\n`);
			await from(1);
			await press(...keys);
			await page.keyboard.type('Z');
			await expect.poll(async () => (await lines())[0].trimEnd()).toBe(after);
		});
	}

	test('a click names the side it hits', async ({ page }) => {
		const box = await textRunRect(page, 'big', { path: [0] });
		await page.mouse.click(box.left + 1, box.top + box.height / 2);
		await page.keyboard.type('Z');
		await line(0).toBe('The ⟨Zbig⟩ dog.');
		const last = await textRunRect(page, 'ended.', { path: [2] });
		await page.mouse.click(last.left + last.width + 150, last.top + last.height / 2);
		await page.keyboard.type('Z');
		await line(2).toBe('It ⟨ended.⟩Z');
	});

	for (const [name, i, side, past, after] of [
		['the mark of an empty one', 4, 'left', 2, 'An ⟨Z⟩ empty one'],
		['the text before it', 4, 'left', -2, 'An Z⟨⟩ empty one'],
		['the text after it', 4, 'right', 2, 'An ⟨⟩Z empty one'],
		['far past one alone on its line, which reads as blank', 5, 'right', 150, '⟨Z⟩']
	] as const) {
		test(`a click on ${name}`, async ({ page }) => {
			const box = (await page.locator(`${block(`${i}`)} .versions-set`).boundingBox())!;
			const x = box.x + (side === 'left' ? 0 : box.width) + past;
			await page.mouse.click(x, box.y + box.height / 2);
			await page.keyboard.type('Z');
			await line(i).toBe(after);
		});
	}

	test('a word typed after Enter in front of one stays outside', async () => {
		await from(0, 4);
		await press('Enter');
		await editor.typeSlowly('New ');
		await line(1).toBe('New ⟨big⟩ dog.');
	});

	test('Enter in the words leaves it with the first half', async () => {
		await from(0, 6);
		await press('Enter');
		await line(0).toBe('The ⟨b⟩');
		await line(1).toBe('ig dog.');
		await press('Backspace');
		await line(0).toBe('The ⟨b⟩ig dog.');
		await press('ControlOrMeta+z', 'ControlOrMeta+z');
		await line(0).toBe('The ⟨big⟩ dog.');
	});

	test('Backspace empties one, marks it, then takes it', async ({ page }) => {
		await from(0, 8);
		await times('Backspace', 3);
		await line(0).toBe('The ⟨⟩ dog.');
		await press('Backspace');
		await expect(page.locator(`${block('0')} [data-marked]`)).toHaveCount(1);
		await line(0).toBe('The ⟨⟩ dog.');
		await press('Backspace');
		await line(0).toBe('The  dog.');
		await press('ControlOrMeta+z');
		await line(0).toBe('The ⟨⟩ dog.');
	});

	test('Delete against an empty one marks it, and a letter then goes inside', async ({ page }) => {
		await from(4, 3);
		await press('Delete');
		await expect(page.locator(`${block('4')} [data-marked]`)).toHaveCount(1);
		await page.keyboard.type('Z');
		await line(4).toBe('An ⟨Z⟩ empty one');
	});

	for (const [name, steps, key, after] of [
		['Backspace in front of', 3, 'Backspace', 'An⟨⟩ empty one'],
		['Delete past', 5, 'Delete', 'An ⟨⟩empty one']
	] as const) {
		test(`${name} an empty one takes the character it faces`, async ({ page }) => {
			await from(4, steps);
			await press(key);
			await line(4).toBe(after);
			await expect(page.locator(`${block('4')} [data-marked]`)).toHaveCount(0);
		});
	}

	for (const [side, steps, after] of [
		['past', 9, 'The ⟨big⟩Zdog.'],
		['in', 8, 'The ⟨bigZ⟩dog.']
	] as const) {
		test(`Delete ${side} its closing side leaves the caret on that side`, async ({ page }) => {
			await from(0, steps);
			await press('Delete');
			await page.keyboard.type('Z');
			await line(0).toBe(after);
		});
	}

	for (const [kind, i, path, left] of [
		['a paragraph', 5, [5], ''],
		['a heading', 6, [6], '# '],
		['an item', 7, [7, 0, 0], '- '],
		['a quote', 8, [8, 0], '> ']
	] as const) {
		test(`alone in ${kind}, an empty one shows no tags and goes by two presses`, async ({
			page
		}) => {
			const leaf = page.locator(block(path.join(',')));
			await editor.focusBlockAtPath([...path], 0);
			await expect.poll(() => leaf.innerText()).not.toContain('alt');
			await page.keyboard.type('Z');
			await line(i).toBe(`${left}⟨Z⟩`);
			await press('Backspace', 'Backspace');
			await line(i).toBe(`${left}⟨⟩`);
			await press('Backspace');
			await expect
				.poll(async () => (await editor.bridge.getSource()).split('<alt>').length - 1)
				.toBe(9);
		});
	}

	test('a word delete keeps an empty one', async () => {
		await from(0, 10);
		await press(`${WORD_MODIFIER}+Backspace`);
		await line(0).toBe('The ⟨⟩dog.');
	});

	test('exactly the words: a delete empties it, a letter replaces them', async ({ page }) => {
		await select(0, 4, 3);
		await press('Delete');
		await line(0).toBe('The ⟨⟩ dog.');
		await press('ControlOrMeta+z');
		await select(0, 4, 3);
		await page.keyboard.type('Q');
		await line(0).toBe('The ⟨Q⟩ dog.');
	});

	test('the words and a space: a delete takes it', async () => {
		await select(0, 4, 4);
		await press('Delete');
		await line(0).toBe('The dog.');
	});

	test('a line that is all one: a letter rewrites it, a delete takes it', async ({ page }) => {
		const words = page.locator(`${block('3')} .versions-set`);
		await multiClickElement(words, 3);
		await page.keyboard.type('Q');
		await line(3).toBe('⟨Q⟩');
		await multiClickElement(words, 3);
		await press('Delete');
		await expect.poll(async () => (await lines()).join('|')).not.toContain('⟨Q⟩');
	});

	test('a word cut from one and pasted back is one wrap', async () => {
		await select(0, 4, 3);
		await press('ControlOrMeta+x');
		await line(0).toBe('The ⟨⟩ dog.');
		await editor.paste();
		await line(0).toBe('The ⟨big⟩ dog.');
	});

	test('bold goes round it and comes off, and does nothing across an edge', async () => {
		await select(0, 4, 3);
		await press('ControlOrMeta+b');
		await line(0).toBe('The **⟨big⟩** dog.');
		await press('ControlOrMeta+b');
		await line(0).toBe('The ⟨big⟩ dog.');
		await select(0, 0, 5);
		await press('ControlOrMeta+b');
		await editor.typeSlowly('Z');
		await line(0).toBe('Z⟨ig⟩ dog.');
	});
});
