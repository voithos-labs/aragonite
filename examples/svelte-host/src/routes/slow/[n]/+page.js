// A load that waits, so a hover's preload is still pending across the next keys; the probe counts them.
export const load = async ({ params }) => {
	if (typeof window !== 'undefined') ((window.__preloads ??= []), window.__preloads.push(params.n));
	await new Promise((resolve) => setTimeout(resolve, 300));
	return { n: params.n };
};
