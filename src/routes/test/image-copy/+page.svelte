<script lang="ts">
	import { Editor } from '#lib/svelte.js';
	import { trackParityDocument } from '../../parity-documents.svelte';
	import { writeClipboardPicture } from '#lib/browser/clipboard.js';
	import {
		pictureFile,
		SYNC_PIXEL_CAP,
		pictureHtml,
		readablePixels,
		type PictureFields
	} from '#lib/components/image/picture-copy.js';

	// A real-machine check of what other apps paste from a copied image. Each button selects an
	// image in the editor and writes one candidate clipboard set: the editor's own copy writes the
	// Markdown and its own entry, and the button adds what that set adds. Paste into the target
	// app, then into the box below to see what the clipboard held.

	interface CandidateSet {
		id: string;
		label: string;
		image: number;
		withHtml: boolean;
	}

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

	const COPY_SETS: CandidateSet[] = [
		{ id: 'A', label: 'Markdown + data: <img> + own type', image: 0, withHtml: true },
		{ id: 'B', label: 'Markdown + public-URL <img> + own type', image: 1, withHtml: true },
		{ id: 'C', label: 'Markdown + own type only', image: 0, withHtml: false }
	];

	let host = $state<HTMLElement>();
	let editor = $state<ReturnType<typeof Editor>>();
	trackParityDocument(() => editor);
	let written = $state<{ id: string; flavors: [string, number][]; ms?: number } | null>(null);
	let pasted = $state<[string, number, string][] | null>(null);
	let pending: CandidateSet | null = null;

	const imageEl = (index: number): HTMLImageElement | null =>
		host?.querySelectorAll<HTMLImageElement>('.md-image-widget img')[index] ?? null;

	// Runs after the editor's own copy handler, which wrote the Markdown and its own entry.
	function onCopy(e: ClipboardEvent): void {
		const set = pending;
		pending = null;
		if (!set || !e.clipboardData) return;
		if (!e.clipboardData.getData('text/plain')) {
			// The editor wrote nothing, so the image wasn't selected; a partial set would mislead.
			e.preventDefault();
			written = { id: set.id, flavors: [['nothing: click the image, then the button again', 0]] };
			return;
		}
		const start = performance.now();
		const html = set.withHtml
			? pictureHtml(IMAGES[set.image], readablePixels(imageEl(set.image)))
			: null;
		const ms = Math.round(performance.now() - start);
		if (html) e.clipboardData.setData('text/html', html);
		written = {
			id: set.id,
			ms: set.withHtml ? ms : undefined,
			flavors: e.clipboardData.types.map((type) => [type, e.clipboardData!.getData(type).length])
		};
	}

	function writeCopySet(set: CandidateSet): void {
		// A copy event reaches the editor only from inside it, wherever the last paste left focus.
		host?.querySelector<HTMLElement>('[contenteditable="true"]')?.focus();
		imageEl(set.image)?.click();
		pending = set;
		document.execCommand('copy');
	}

	async function writePictureSet(): Promise<void> {
		const pixels = readablePixels(imageEl(0));
		if (!pixels) {
			written = { id: 'D', flavors: [['unreadable image: nothing written', 0]] };
			return;
		}
		const picture = pictureFile(IMAGES[0], pixels);
		const ok = await writeClipboardPicture(picture);
		written = {
			id: 'D',
			flavors: ok
				? [
						['image/png', (await picture.png).size],
						['text/html', (await picture.html).length]
					]
				: [['the clipboard refused the write', 0]]
		};
	}

	let capTiming = $state<string | null>(null);

	// A picture of exactly the cap, shown small as a document's picture is, encoded twice the way
	// a copy event encodes it: the first copy pays the full decode.
	async function timeCap(): Promise<void> {
		const side = Math.floor(Math.sqrt(SYNC_PIXEL_CAP));
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = side;
		const g = canvas.getContext('2d')!;
		for (let i = 0; i < 400; i++) {
			g.fillStyle = `hsl(${(i * 37) % 360} 60% 50%)`;
			g.fillRect(Math.random() * side, Math.random() * side, side / 8, side / 8);
		}
		// A photo's grain, which is what makes PNG slow; flat colour alone encodes in no time.
		const pixels = g.getImageData(0, 0, side, side);
		for (let i = 0; i < pixels.data.length; i += 4) {
			const grain = Math.random() * 12;
			pixels.data[i] += grain;
			pixels.data[i + 1] += grain;
			pixels.data[i + 2] += grain;
			pixels.data[i + 3] = 255;
		}
		g.putImageData(pixels, 0, 0);
		const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
		const img = new Image();
		img.style.width = '300px';
		img.src = URL.createObjectURL(blob!);
		await img.decode();
		document.body.append(img);
		const fields = { alt: '', url: '/cap.png' };
		const times = [0, 1].map(() => {
			const start = performance.now();
			pictureHtml(fields, readablePixels(img));
			return Math.round(performance.now() - start);
		});
		img.remove();
		capTiming = `a ${((side * side) / 1e6).toFixed(1)} MP picture: first copy ${times[0]} ms, second ${times[1]} ms`;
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
		Each button writes one clipboard set. Paste it into Google Docs, Word, Slack, Obsidian, Typora,
		Notion and a plain text editor, and note what lands. A–C are what Ctrl+C on a selected image
		could write; D is the menu's "Copy image".
	</p>

	<div class="buttons">
		{#each COPY_SETS as set (set.id)}
			<button onmousedown={(e) => e.preventDefault()} onclick={() => writeCopySet(set)}>
				{set.id}: {set.label}
			</button>
		{/each}
		<button onmousedown={(e) => e.preventDefault()} onclick={writePictureSet}>
			D: PNG + data: &lt;img&gt;, no text ("Copy image")
		</button>
		<button onclick={timeCap}>Time a copy at the size cap</button>
		{#if capTiming}<p data-testid="cap-timing">{capTiming}</p>{/if}
	</div>

	{#if written}
		<section data-testid="written">
			<h2>Set {written.id} wrote</h2>
			<ul>
				{#each written.flavors as [type, size] (type)}
					<li>
						<code>{type}</code>: {size.toLocaleString()}
						{type.startsWith('image/') ? 'bytes' : 'characters'}
					</li>
				{/each}
			</ul>
			{#if written.ms !== undefined}<p>Encoding the picture took {written.ms} ms.</p>{/if}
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
