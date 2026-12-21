// Vitest setup: every unit suite runs on a page with no media queries, so the editor's `auto` caret
// stays native. jsdom answers them as a desktop with a fine pointer, which would draw the caret in
// every mount; a suite about the pointer installs its own `matchMedia` (`drawn-caret-jsdom.ts`).

if (typeof window !== 'undefined') delete (window as { matchMedia?: unknown }).matchMedia;
