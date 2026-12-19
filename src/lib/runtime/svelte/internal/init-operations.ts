/**
 * The editor's own copy of the DOM setup a compiled Svelte component imports for its side effect,
 * which each bundled plugin's prebuilt build imports in place of `svelte/internal/init-operations`.
 * Not for hand-written imports.
 */
/* eslint-disable svelte/no-svelte-internal -- importing the runtime's DOM setup is this module's job */
import 'svelte/internal/init-operations';
