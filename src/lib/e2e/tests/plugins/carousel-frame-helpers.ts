import type { Page } from '@playwright/test';

// Pictures served by size, and what the carousel's frame measures, for the specs on its height.

const HOST = 'https://pictures.test';

/** A slide holding the picture `size` names (`300x200` is 300 px wide), `hint` its written size. */
export const pic = (size: string, hint = '') => `![${size}${hint}](${HOST}/${size}.svg)`;

export const BROKEN = pic('gone');

/** Serves every `pic` but the broken one, which isn't found. One held stays unanswered until it's released. */
export async function servePictures(page: Page) {
	let waiting = 0;
	const held = new Map<string, { opened: Promise<void>; open: () => void }>();
	await page.route(`${HOST}/**`, async (route) => {
		const size = new URL(route.request().url()).pathname.slice(1, -4);
		waiting++;
		await held.get(size)?.opened;
		waiting--;
		if (size === 'gone') return route.fulfill({ status: 404 });
		const [width, height] = size.split('x');
		await route.fulfill({
			contentType: 'image/svg+xml',
			headers: { 'cache-control': 'no-store' },
			body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#48c"/></svg>`
		});
	});
	return {
		hold(size: string) {
			let open = () => {};
			const opened = new Promise<void>((resolve) => (open = resolve));
			held.set(size, { opened, open });
		},
		release: (size: string) => held.get(size)!.open(),
		/** How many pictures the page asked for and hasn't been sent. */
		waiting: () => waiting
	};
}

/** The heights that follow the frame's width, by their shape. */
const SHAPES = { '3:2': 1.5, '2:1': 2, '5:1': 5 };

/** A height in px, or its shape where it follows the width, which a browser's scrollbar changes. */
const heightOf = ({ width, height }: { width: number; height: number }) =>
	Object.entries(SHAPES).find(([, shape]) => Math.abs(width / shape - height) < 1)?.[0] ??
	Math.round(height);

/** The heights a carousel's slides and the frame over them have, one where they agree, and whether
 *  every picture shows whole in its slide. */
export async function frame(page: Page) {
	const { boxes, ...rest } = await page.evaluate(() => {
		const box = document.querySelector('.carousel')!;
		const slides = [...box.querySelectorAll('.block-list > .block-host')].slice(1);
		const rects = [...slides, box.querySelector('.carousel-frame')!].map((el) =>
			el.getBoundingClientRect()
		);
		const cut = [...box.querySelectorAll('.md-image-widget')].filter((picture) => {
			const [inner, outer] = [picture, picture.closest('.block-host')!].map((el) =>
				el.getBoundingClientRect()
			);
			return (
				inner.top < outer.top - 1 ||
				inner.bottom > outer.bottom + 1 ||
				inner.left < outer.left - 1 ||
				inner.right > outer.right + 1
			);
		});
		return {
			boxes: rects.map(({ width, height }) => ({ width, height })),
			full: rects.every((rect) => Math.abs(rect.width - box.clientWidth) < 1),
			cut: cut.length
		};
	});
	return { heights: [...new Set(boxes.map(heightOf))], ...rest };
}

/** Films, a frame at a time, each height the carousel's first slide is seen at. */
export const filmFrame = (page: Page) =>
	page.evaluate(() => {
		const film: { width: number; height: number }[] = [];
		(window as any).__frameFilm = film;
		const look = () => {
			const slide = document.querySelector('.carousel[data-layout="strip"] .block-list')
				?.children[1];
			const box = slide?.getBoundingClientRect();
			if (box && Math.round(film.at(-1)?.height ?? 0) !== Math.round(box.height))
				film.push({ width: box.width, height: box.height });
			requestAnimationFrame(look);
		};
		// At once: a busy machine can hand over its next frame after the write being filmed.
		look();
	});

/** The heights filmed so far, a few frames from now, so one on its way is in it. */
export async function filmed(page: Page) {
	const film = await page.evaluate(async () => {
		for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);
		return [...(window as any).__frameFilm] as { width: number; height: number }[];
	});
	return film.map(heightOf);
}
