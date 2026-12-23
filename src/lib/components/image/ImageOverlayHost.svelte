<script lang="ts">
	import { getContext, untrack } from 'svelte';
	import type { Document, ImageFields } from '../../core/nodes';
	import type { InlineRangeCommit } from '../../editor-actions/inline-range-commit';
	import {
		EDITOR_DOC_KEY,
		EDITOR_SERVICES_KEY,
		type EditorDoc,
		type EditorServices
	} from '../../editor-keys';
	import type { EditorEvents } from '../../editor-events';
	import {
		installWidgetSelectionPainter,
		type WidgetSelectionPainter
	} from '../../selection/widget-selection-paint';
	import ImageProperties from './ImageProperties.svelte';
	import ImageResizeHandles from './ImageResizeHandles.svelte';
	import { createImageEditCommitter } from './image-edit-commit';
	import { imageFieldsFromInline } from '../../core/inline/image-source-bytes';
	import type { MenuPresence } from '../menu/menu-presence.svelte';
	import { pressLeavesImage } from './image-press';
	import { pressesSelectedWidget } from '../../selection/widget-press';
	import { isContextPress } from '../../selection/held-selection';
	import { clearOnPress } from '../../selection/pointer-gesture';
	import type { WidgetTarget } from '../../selection/primitives';
	import type { CaretRestore } from '../../selection/caret-restore';
	import { rendered } from '../../rendered';
	import type { BlockSpan, HeldPlace } from '../../selection/range-bytes';
	import type { LayoutTrack } from '../overlays/layout-track';

	// Mounted unconditionally by Editor: the effects below must observe the selected widget
	// changing, so the overlay's {#if} lives here.
	let {
		inlineRange,
		events,
		getDoc,
		getContentVersion,
		getEditorEl,
		lifetime,
		menuPresence,
		holdSpan,
		fieldCaret,
		editorTakesChord,
		track
	}: {
		inlineRange: InlineRangeCommit;
		events: EditorEvents;
		getDoc: () => Document;
		getContentVersion: () => number;
		getEditorEl: () => HTMLElement | null;
		menuPresence: MenuPresence;
		lifetime: AbortSignal;
		holdSpan: (span: BlockSpan) => HeldPlace<BlockSpan> | null;
		/** Puts focus back on the selected image once its alt field, which borrows it, closes. */
		fieldCaret: CaretRestore;
		/** The editor's own chords, which a crop keeps from writing over the image. */
		editorTakesChord: (e: KeyboardEvent) => boolean;
		track: LayoutTrack['track'];
	} = $props();

	let imageOverlayEl: HTMLDivElement | undefined = $state();
	let popoverView: ReturnType<typeof ImageProperties> | undefined = $state();
	// While cropping, the pointer over the image belongs to the crop; the resize handle yields.
	let cropping = $state(false);

	const { reading } = getContext<EditorDoc>(EDITOR_DOC_KEY);
	const { selection, caretWriter } = getContext<EditorServices>(EDITOR_SERVICES_KEY);

	// Captured once: props are stable for the editor's lifetime, and reactive ones are getters.
	// svelte-ignore state_referenced_locally
	const imageEdit = createImageEditCommitter({
		getDoc,
		getEditorEl,
		selection,
		caretWriter,
		inlineRange,
		reading,
		track,
		holdSpan,
		commitPopover: () => popoverView?.commitIfChanged()
	});

	$effect(() => {
		const root = getEditorEl();
		if (!root) return;
		const handlePointerDown = (e: PointerEvent) => {
			// A right-click on the held widget keeps it for the menu's rows, as one on a range does.
			if (isContextPress(e) && pressesSelectedWidget(selection, e.target)) return;
			if (selection.widget !== null && pressLeavesImage(e, root))
				clearOnPress(e, lifetime, { selection: () => selection.clearWidget() });
		};
		root.addEventListener('pointerdown', handlePointerDown);
		return () => root.removeEventListener('pointerdown', handlePointerDown);
	});

	$effect(() => imageEdit.attachWidgetSelectListener());
	// A selected widget of any kind moves with its bytes as each write announces, and stops being
	// selected once they are gone.
	$effect(() =>
		events.on('edit', () => {
			if (closing) return;
			selection.followWidget();
			writeUnrendered = true;
			void rendered().then(() => (writeUnrendered = false));
		})
	);
	$effect(() => {
		getContentVersion();
		untrack(imageEdit.clearStaleSelection);
	});

	// Both plain, since a cleanup reads reactive state as it stood before the change that runs it.
	let writeUnrendered = false;
	let closing = false;

	/** Writes what a closing popover still holds, unless the write that closes it took the image. */
	function commitOnClose(commit: () => void): void {
		if (writeUnrendered) return;
		closing = true;
		commit();
		closing = false;
	}

	// The popover's effects and cleanup can run once more after the selection or its image is
	// gone, before the branch that mounts it tears down, so they read the last live pair.
	let lastPopover: { target: WidgetTarget; fields: ImageFields; entry: number } | null = null;
	const popover = $derived.by(() => {
		const target = selection.widget;
		const image = imageEdit.getSelectedImageFields()?.image;
		const entry = selection.widgetEntry;
		if (target && image) lastPopover = { target, fields: imageFieldsFromInline(image), entry };
		return lastPopover;
	});

	// Selecting an image stays available in reading mode; the overlay is a set of editing controls,
	// so reading mode never mounts it, and the image wears the selection wash instead of its ring.
	const overlayShown = $derived(
		selection.widget !== null &&
			reading.mode() !== 'reading' &&
			popover !== null &&
			// Open, it needs no element: a write that moves the image is read before it's drawn again.
			(!!imageOverlayEl || !!imageEdit.getSelectedImageFields()?.widgetEl) &&
			imageEdit.getSelectedImageFields() !== null
	);

	$effect(() => {
		void selection.widget; // re-run + reposition when the selected widget changes
		return imageEdit.syncOverlayToWidget(() => imageOverlayEl ?? null);
	});

	let widgetPainter: WidgetSelectionPainter | null = null;
	$effect(() => {
		const root = getEditorEl();
		if (!root) return;
		widgetPainter = installWidgetSelectionPainter({
			editorRoot: root,
			getSelectionIsCustomRendered: () => selection.isCustomRendered,
			getHeldWidget: () => selection.widget,
			getHeldWidgetDrawnElsewhere: () => overlayShown,
			lifetime
		});
	});
	// A re-render rebuilds the widget's element without the class, and fires no `selectionchange`.
	$effect(() => {
		void [selection.widget, overlayShown, getContentVersion()];
		untrack(() => widgetPainter?.repaint());
	});
</script>

{#if overlayShown && popover}
	<div bind:this={imageOverlayEl} class="md-image-overlay" data-image-overlay>
		{#if !cropping}
			<ImageResizeHandles
				getWidgetEl={() => imageEdit.getSelectedImageFields()?.widgetEl ?? null}
				editorContentWidth={imageEdit.getEditorContentWidth()}
				editorEvents={events}
				onCommit={imageEdit.commitImageResize}
			/>
		{/if}
		{#key popover.entry}
			<ImageProperties
				bind:this={popoverView}
				target={popover.target}
				fields={popover.fields}
				getWidgetEl={() => imageEdit.getSelectedImageFields()?.widgetEl ?? null}
				buildBytes={imageEdit.buildEditBytes}
				onCommit={imageEdit.commitImageEdit}
				onRemove={imageEdit.removeImage}
				onDismiss={imageEdit.dismissImagePopover}
				maxFrameWidth={imageEdit.getEditorContentWidth}
				{menuPresence}
				onClose={commitOnClose}
				{caretWriter}
				{fieldCaret}
				{editorTakesChord}
				bind:cropping
			/>
		{/key}
	</div>
{/if}
