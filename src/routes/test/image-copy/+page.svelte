<script lang="ts">
	import { Editor } from '#lib/svelte.js';
	import { trackParityDocument } from '../../parity-documents.svelte';
	import { writeClipboardPicture } from '#lib/browser/clipboard.js';
	import {
		pictureFile,
		readablePixels,
		type PictureFields
	} from '#lib/components/image/picture-copy.js';

	// A real-machine check of what other apps paste from a copied image. "Ctrl+C" selects an image
	// and runs the editor's own copy, exactly what Ctrl+C on it writes; "Copy image" writes what the
	// image's menu row writes. Paste into the target app, then into the box below to see what the
	// clipboard held.

	// The fields the editor's parse gives the two images in SOURCE.
	const IMAGES: PictureFields[] = [
		{ alt: 'human transmutation', url: '/demo/transmutation.png', width: 300, height: 300 },
		{
			alt: 'dice with a transparent background',
			url: 'https://upload.wikimedia.org/wikipedia/commons/4/47/PNG_transparency_demonstration_1.png',
			width: 400,
			height: 300
		}
	];
	const SOURCE =
		`![${IMAGES[0].alt}|300x300](${IMAGES[0].url})\n\n` +
		`![${IMAGES[1].alt}|400x300](${IMAGES[1].url})\n`;

	let host = $state<HTMLElement>();
	let editor = $state<ReturnType<typeof Editor>>();
	trackParityDocument(() => editor);
	let written = $state<{ label: string; flavors: [string, number][] } | null>(null);
	let pasted = $state<[string, number, string][] | null>(null);
	let copying: number | null = null;

	const imageEl = (index: number): HTMLImageElement | null =>
		host?.querySelectorAll<HTMLImageElement>('.md-image-widget img')[index] ?? null;

	// Runs after the editor's own copy handler: what the copy event itself holds.
	function onCopy(e: ClipboardEvent): void {
		const index = copying;
		copying = null;
		if (index === null || !e.clipboardData) return;
		const data = e.clipboardData;
		written = {
			label: `Ctrl+C on image ${index + 1}`,
			flavors: data.getData('text/plain')
				? data.types.map((type) => [type, data.getData(type).length])
				: [['nothing: click the image, then the button again', 0]]
		};
	}

	function copyAsCtrlC(index: number): void {
		// A copy event reaches the editor only from inside it, wherever the last paste left focus.
		host?.querySelector<HTMLElement>('[contenteditable="true"]')?.focus();
		imageEl(index)?.click();
		copying = index;
		document.execCommand('copy');
	}

	async function copyImage(): Promise<void> {
		const pixels = readablePixels(imageEl(0));
		if (!pixels) {
			written = { label: 'Copy image', flavors: [['unreadable image: nothing written', 0]] };
			return;
		}
		const picture = pictureFile(IMAGES[0], pixels);
		const ok = await writeClipboardPicture(picture);
		written = {
			label: 'Copy image',
			flavors: ok
				? [
						['image/png', (await picture.png).size],
						['text/html', (await picture.html).length]
					]
				: [['the clipboard refused the write', 0]]
		};
	}

	function onPaste(e: ClipboardEvent): void {
		e.preventDefault();
		const data = e.clipboardData;
		if (!data) return;
		pasted = [
			...data.types
				.filter((type) => type !== 'Files')
				.map((type): [string, number, string] => {
					const value = data.getData(type);
					return [type, value.length, value.slice(0, 120)];
				}),
			...Array.from(data.files).map((file): [string, number, string] => [
				`file ${file.type}`,
				file.size,
				file.name
			])
		];
	}
</script>

<svelte:window oncopy={onCopy} />

<main class="aragonite-editor-theme">
	<h1>Copy an image: what lands</h1>
	<p>
		Each button writes what the editor writes. Paste it into Google Docs, Word, Slack, Obsidian
		(Ctrl+V and Ctrl+Shift+V), Typora, Notion and a plain text editor, and note what lands. Ctrl+C
		writes the Markdown at once, then, where the browser takes it, replaces it with the picture, the
		Markdown and an <code>&lt;img&gt;</code>: paste below to see which.
	</p>

	<div class="buttons">
		<button onmousedown={(e) => e.preventDefault()} onclick={() => copyAsCtrlC(0)}>
			Ctrl+C on the first image (a picture this page can read)
		</button>
		<button onmousedown={(e) => e.preventDefault()} onclick={() => copyAsCtrlC(1)}>
			Ctrl+C on the second image (a web picture it can't)
		</button>
		<button onmousedown={(e) => e.preventDefault()} onclick={copyImage}>
			"Copy image" on the first image: PNG + &lt;img&gt;, no text
		</button>
	</div>

	{#if written}
		<section data-testid="written">
			<h2>{written.label} wrote, in the copy event</h2>
			<ul>
				{#each written.flavors as [type, size] (type)}
					<li>
						<code>{type}</code>: {size.toLocaleString()}
						{type.startsWith('image/') ? 'bytes' : 'characters'}
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	<div class="editor" bind:this={host}>
		<Editor bind:this={editor} source={SOURCE} />
	</div>

	<h2>Paste here to see what the clipboard holds</h2>
	<div class="paste" contenteditable="true" role="textbox" tabindex="0" onpaste={onPaste}>
		Click, then Ctrl+V
	</div>
	{#if pasted}
		<ul data-testid="pasted">
			{#each pasted as [type, size, head] (type)}
				<li><code>{type}</code>: {size.toLocaleString()} — <code>{head}</code></li>
			{/each}
		</ul>
	{/if}
</main>

<style>
	main {
		max-width: 52rem;
		margin: 0 auto;
		padding: 1rem;
	}
	.buttons {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.5rem;
	}
	.editor {
		border: 1px solid var(--color-border, #3d4047);
		margin: 1rem 0;
	}
	.paste {
		border: 1px dashed var(--color-border, #3d4047);
		padding: 1rem;
	}
</style>
