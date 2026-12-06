# Feature: `selection` inside a host's keydown listener

A host's own shortcut handler reads `editor.selection` as a key arrives. It must name the place the editor's own key commands read at that moment, not the place before the last key moved the caret.

## Happy paths

- At each keydown, read by a capture listener on the editor before the editor handles the key: `selection`'s anchor and head equal the live selection mapped to bytes, through ArrowRight three times, a typed letter, Shift+ArrowLeft and Enter, in a paragraph and in a list item. Miss-analysis: no row read `selection` inside a key handler, and the Svelte component's `selection` caches on announced moves, which the browser reports a task after the key; a key outran it and read the caret one move behind.
