<script lang="ts">
	// The inert counterpart of `RogueCaretDoorBlock`: the same marker-only content behind its own
	// caret call, with `contenteditable="false"` the whole difference. A block that takes no
	// keystroke traps no caret, so the caret check skips it however little it paints (G1.33).
	import { type BlockComponent } from '#lib/block-component.js';
	import { type NodeView } from '#lib/core/node-views.js';

	let { node }: { node: NodeView } = $props();

	let sourceEl: HTMLDivElement | undefined = $state();

	export const editable = true;
	export const focusable = true;

	export function parkCaret(_offset: number): void {
		sourceEl?.focus();
	}
	export function focus(offset: number): void {
		parkCaret(offset);
	}
	export function getCursorOffset(): number | null {
		return document.activeElement === sourceEl ? 0 : null;
	}

	void ({ editable, focusable, focus, parkCaret, getCursorOffset } satisfies BlockComponent);
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div bind:this={sourceEl} contenteditable="false" tabindex="0" class="inert-door-block">
	<span class="md-marker">{node.raw}</span>
</div>
