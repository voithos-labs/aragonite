import type { PageLoad } from './$types';

// A universal load, so server and client read the same query and hydrate one document.
export const load: PageLoad = ({ url }) => {
	return {
		paragraphs: Number(url.searchParams.get('paragraphs')) || 2,
		math: url.searchParams.get('math') === 'on',
		people: url.searchParams.get('people') === 'on',
		theme: url.searchParams.get('theme') === 'light' ? 'light' : 'dark'
	};
};
