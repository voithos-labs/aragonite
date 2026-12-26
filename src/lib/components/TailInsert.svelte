<script lang="ts">
	/**
	 * The row below the last block: a full-width, invisible strip. Under text, a click puts the caret
	 * at the end of it; under anything else (a table, a fence, an equation) it adds an empty paragraph
	 * and puts the caret there, so there is always a way to write below. A drag that starts on it is the
	 * editor's own drag-select, like one from any margin (`editor-root/gestures.ts`).
	 */
	import type { BlockEditActions } from '../action-contracts';
	import { TAIL_ADD_ROW } from '../a11y-strings';

	let {
		blockEdit,
		childCount,
		readOnly,
		landInText
	}: {
		blockEdit: BlockEditActions | undefined;
		childCount: number;
		readOnly: boolean;
		landInText?: () => boolean;
	} = $props();

	// `insertParagraph` focuses the new block, which places the caret; the mousedown is
	// swallowed so nothing else places one.
	function writeBelow(): void {
		if (landInText?.()) return;
		void blockEdit?.insertParagraph(childCount, '');
	}
</script>

{#if !readOnly}
	<div class="editor-tail">
		<button
			type="button"
			class="editor-tail-row"
			aria-label={TAIL_ADD_ROW}
			onmousedown={(e) => e.preventDefault()}
			onclick={writeBelow}
		></button>
	</div>
{/if}

<style>
	.editor-tail {
		display: flex;
		align-items: center;
		height: 34px;
		margin-top: 2px;
	}
	.editor-tail-row {
		flex: 1;
		height: 100%;
		padding: 0;
		border: 0;
		background: transparent;
		cursor: text;
	}
	.editor-tail-row:focus-visible {
		outline: 1px solid var(--color-border);
		outline-offset: -1px;
		border-radius: 4px;
	}
</style>
