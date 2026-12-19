import type { PageLoad } from './$types';

// A universal load, so server and client read the same `?paragraphs` and hydrate one document.
export const load: PageLoad = ({ url }) => {
	return { paragraphs: Number(url.searchParams.get('paragraphs')) || 2 };
};
