<script lang="ts">
	// An inline widget that renders only the presentation mode and theme it is handed.
	import type { WidgetProps } from '#lib/schema/inline-type.js';

	let { mode, theme }: WidgetProps<string> = $props();
</script>

<span class="mode-reading-widget">{mode.name}/{theme}</span>
