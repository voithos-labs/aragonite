// The Svelte API, published at the `@voithos-labs/aragonite/svelte` subpath: the `<Editor>`
// component and everything whose types name Svelte's, for a host or plugin written in Svelte. The
// rest of the package names no Svelte type, so a React or Vue app type-checks without Svelte.

// ── The editor component ─────────────────────────────────────────────────────

export { default as Editor } from './components/Editor.svelte';
export type { EditorProps } from './components/editor-component-props';

// ── Plugin views from Svelte components ──────────────────────────────────────

// A block type's `draw` from a Svelte component, placing the editor's elements with `<Slot>` and
// adding a `focus`, `keep`, `caret`, `save` or `controls` with `useDrawn`.
export {
	svelteBlock,
	useDrawn,
	type SvelteBlockOptions,
	type SvelteBlockProps
} from './components/drawn-block/svelte-block.svelte';
export { svelteView } from './svelte-view.svelte';
