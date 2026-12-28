# Changelog

Everything this editor has actually shipped, newest first. The README sends people here to experience my suffering, and it is not entirely joking: read a few families back and you can watch the same three problems get solved properly on the fourth attempt.

A word on the numbers. Everything before 0.10.1 was a working number: the label a batch of work got filed under, bumped whenever it felt like a version, never a git tag and never an npm release. Those entries stay as they are, since they're the record of what got built and in what order. From 0.10.1 on, every number is a release you can install (a `v0.10.x` tag on this repo and the same version on npm), except 0.10.5 and 0.10.6, which went out inside 0.10.7.

**Style:** one tight entry per version, newest first; the entries live in a per-family file under `changelog/`, and this page is the index. **Product changes only:** behavior, API, plugins; never repo meta-work (conventions, comment or docs hygiene, tooling, process).

## [0.12](changelog/0.12.md)

- [0.12.2](changelog/0.12.md#0122-dividers-you-can-type-past-and-clicks-beside-a-line): a typed divider that leaves the caret on the line below it, clicks under and beside text that land where you pressed, and pasted empty headings that stay
- [0.12.1](changelog/0.12.md#0121-writing-together-picture-carousels-and-long-code-blocks): another person's edits land without touching your caret, your undo or a word you're composing, with the calls a plugin needs to draw their cursor; a carousel package; typing in a long code block that costs only the lines around the key; and lists indented four spaces that do what Shift+Tab says
- [0.12.0](changelog/0.12.md#0120-cut-copy-paste-and-drag-that-agree-and-plugins-as-values): cut, copy, paste, delete and drag on one set of rules over any selection, plugins as values on an API that now breaks only in a minor release, spell check and code highlighting as their own packages, and a long-pressed word as the editor's own selection on both phones

## [0.11](changelog/0.11.md)

- [0.11.5](changelog/0.11.md#0115-plugins-as-their-own-packages-and-touch-selection-across-blocks): every bundled plugin as its own package, with a plugin template and check, touch selection that scrolls and crosses blocks, link text that follows Google Docs with a Text field in the link card, an app's own shortcuts that run wherever the editor doesn't take the key, and paste between blocks
- [0.11.4](changelog/0.11.md#0114-pictures-in-their-line-and-caret-keys-that-land-the-same-everywhere): pictures that sit in their line and an input method that types after one, word keys and Home and End that land the same on every browser, a double-click that takes the word you see, openers you write above a block that no longer swallow it, React and Vue views and whole blocks, and typing beside a huge last block at full speed again
- [0.11.3](changelog/0.11.md#0113-an-undo-that-always-undoes-something-plugins-that-cant-half-write-your-document-and-edits-that-read-back-like-a-reload): an undo that always undoes something, plugins that can't half-write your document on a keystroke, alerts and footnotes that keep the lines you didn't touch, line codecs for plugin containers, edits around unclosed fences and blank last lines that read back the way a reload does, and Firefox fixes for headings and long tables
- [0.11.2](changelog/0.11.md#0112-plugin-blocks-in-react-and-vue-an-editor-that-fills-its-box-and-clicks-that-land-where-you-pressed): plugin blocks drawn with React or Vue components, click-to-edit blocks without Svelte, an editor that stays as tall as its host, clicks that land where you pressed, a CommonMark-faithful inline parser that no paste can freeze, and production builds without the dev checks
- [0.11.1](changelog/0.11.md#0111-deletes-the-editor-decides-lists-that-line-up-and-reading-mode-as-a-page): Backspace and Delete take the same text in every browser, lists keep one column, and reading mode works like a page
- [0.11.0](changelog/0.11.md#0110-react-and-vue-no-svelte-required-and-a-caret-like-the-browsers): React and Vue packages, no Svelte required in your app, and a caret that looks like the browser's again

## [0.10](changelog/0.10.md)

- [0.10.10](changelog/0.10.md#01010-an-ime-over-a-selection-and-a-menu-that-can-insert-every-block): an IME over a selection that takes its own block, Edit link on a bare URL, no caret flash on a checkbox click, emptied items that survive a reload, formats that apply however text arrives, a deletable break at a block's end, highlights that stay on their text, `/` and Insert for every plugin block, a slash list that hands your word to the right row, and the move to MPL-2.0
- [0.10.9](changelog/0.10.md#0109-a-caret-that-shows-what-youll-type-word-processor-edges-and-links-that-follow-a-click): a caret the editor draws that shows the format you're about to type (the `caret` prop), live-mode edges that work like a word processor's, links that follow a click (`linkClick`) with an Edit link menu row, and a `placeholder` prop for empty blocks
- [0.10.8](changelog/0.10.md#0108-edits-that-touch-only-what-you-touched-and-a-selection-that-acts-like-one-thing): `edit` once per key and note switches that drop what's in flight, edits that keep the bytes of every line and row you didn't touch, a selection that paints, indents, types and breaks like one thing, bold that keeps going past a space in live mode, and lists that keep their order
- [0.10.7](changelog/0.10.md#0107-a-page-that-stays-put-and-a-caret-that-lands-where-you-meant): one owner for the scroll, so the page stops jumping when heights change; undo, deletes and paste put the caret where they began or pointed; range edits and live-mode paste keep what typing keeps; and a round of plugin API tightening, some of it breaking
- [0.10.6](changelog/0.10.md#0106-one-copy-of-each-rule): CRLF kept to the last line, reading mode refused wherever bytes are written, plugins that stay out of editors that don't list them, fence lines you can edit
- [0.10.5](changelog/0.10.md#0105-inline-menus-and-slash-commands-a-name-for-every-block-finns-behavior-pass): a typed trigger opens a list, slash commands ship as a plugin, every block has a name and a keyboard road, a selected image keeps no stray caret, and Finn's behavior pass
- [0.10.4](changelog/0.10.md#0104-the-click-ladder-a-selection-toolbar-and-a-drop-that-moves): the editor owns the word and block clicks and the drop of a dragged selection, a toolbar opens over a selection, inline math opens with a digit, the picker lists each language once
- [0.10.3](changelog/0.10.md#0103-finns-uiux-once-over): context menus and the block menu, table flyouts and strips, the code rail and the language picker, math layouts, image crop, delimiters that pair themselves
- [0.10.2](changelog/0.10.md#0102-an-editor-you-can-see-on-a-white-page): an unthemed editor inherits its page's text color, and the quickstart mounts one you can read
- [0.10.1](changelog/0.10.md#0101-large-documents-the-plugins-prop-and-a-phone): typing inside a huge list costs the block, the plugins prop is the enablement set, a plugin can say where a click lands, the parrot ships and dances in CSS, and the demo answers a phone
- [0.10.0](changelog/0.10.md#0100-reload-truth-at-every-door-and-windowing-under-host-scroll): reload truth at every mutating door, windowing under host scroll, the whole-block editing host

## [0.9](changelog/0.9.md)

- [0.9.42](changelog/0.9.md#0942-the-audits-fixes-merges-that-refuse-to-corrupt-live-gestures-that-all-verify): merges refuse to corrupt, every live gesture verifies, overrides reach every focus state
- [0.9.41](changelog/0.9.md#0941-the-command-door-typed-math-and-the-live-mode-hardening): the command door, typed `$$` math, and the live-mode hardening
- [0.9.40](changelog/0.9.md#0940-the-host-theming-contract): the host theming contract, in two token tiers, with radius and selection bases
- [0.9.39](changelog/0.9.md#0939-typed-tables-insertmarkdown-the-language-chip): a table typed into existence, `insertMarkdown`, the code language chip
- [0.9.38](changelog/0.9.md#0938-markers-that-stand-over-nothing): markers paint where nothing stands behind them, so the caret can land
- [0.9.37](changelog/0.9.md#0937-mode-flip-caret-opaque-gaps-reported-fixes): the caret survives a mode flip, gaps open between opaque containers, footnotes match GitHub
- [0.9.36](changelog/0.9.md#0936-fully-live-mode--the-caret-placement-funnel): fully live mode, the caret-placement funnel, the gap caret, the host-embed surfaces
- [0.9.35](changelog/0.9.md#0935-the-navigation-api--toc-v2): `rects.scrollTo`, a real table of contents, faster inline scanning
- [0.9.34](changelog/0.9.md#0934-emoji--native-alerts--parity-smalls): emoji shortcodes, native GitHub alerts, two GFM parity smalls
- [0.9.33](changelog/0.9.md#0933-inline-priority-ladder--footnotes): the inline priority ladder, and GFM footnotes as a bundled plugin
- [0.9.32](changelog/0.9.md#0932-latent-fixes-and-plugin-conveniences): three latent bugs, list overrides rejoined the shared core, plugin conveniences
- [0.9.31](changelog/0.9.md#0931-reported-fixes-byte-fidelity-cell-parity): reported fixes, CRLF byte fidelity, table cells reach prose parity
- [0.9.30](changelog/0.9.md#0930-simpler-closure-declarations-for-leaf-kinds): `simpleLeafClosure` bakes the structurally-fixed closure columns for leaf kinds
- [0.9.29](changelog/0.9.md#0929-live-reads-become-thunks): live plugin reads become functions, and twelve CRLF downgrades close
- [0.9.28](changelog/0.9.md#0928-corruption-conformance-keybinding-and-selection-fixes): corruption, GFM conformance, keybinding routing and selection fixes
- [0.9.27](changelog/0.9.md#0927-typed-unions-and-per-instance-grammar): discriminated node and selection unions, per-instance grammar views
- [0.9.26](changelog/0.9.md#0926-presentation-modes-the-full-live-preview-ladder): presentation modes: reading, block-granular preview, inline-granular preview
- [0.9.25](changelog/0.9.md#0925-inline-observability): the inline interaction trace, and a field report a consumer can attach
- [0.9.24](changelog/0.9.md#0924-enforcement-hardening-the-load-bearing-contracts-climb-to-types): required closure declarations, readonly node views, branded coordinate spaces
- [0.9.23](changelog/0.9.md#0923-demo-groundwork-bundled-plugins-ship-as-package-subpaths--is-the-showcase): bundled plugins ship as package subpaths, and `/` becomes the showcase
- [0.9.22](changelog/0.9.md#0922-decorations--the-public-rect-api-the-extension-surface-completes): decorations as view-only annotations, and the public rect API
- [0.9.21](changelog/0.9.md#0921-the-plugin-context-spine-per-instance-editor-handle): the per-instance editor handle a plugin's `setup` finally receives
- [0.9.20](changelog/0.9.md#0920-plugin-platform-hardening): ownership gates, the `@voithos-labs/aragonite/testing` subpath, the command-to-component channel
- [0.9.19](changelog/0.9.md#0919-selection-and-focus-completeness): selection and focus completeness for opaque and childless blocks
- [0.9.18](changelog/0.9.md#0918-caret-entry-ux-widgets-reveal-opaque-blocks-focus): horizontal caret entry reveals widgets; opaque blocks take whole-block focus
- [0.9.17](changelog/0.9.md#0917-editor-fixes-and-showcase-quality): editor fixes, plus admonition, details and mermaid showcase quality
- [0.9.16](changelog/0.9.md#0916-the-editable-leaf-tier): `createEditableLeaf`, the text-editing plugin tier beside containers
- [0.9.15](changelog/0.9.md#0915-mermaid-reference-plugin): the mermaid reference plugin, and the render-primary recipe it validates
- [0.9.14](changelog/0.9.md#0914-component-portal-inline-widgets): a Svelte component can be an atomic inline widget
- [0.9.13](changelog/0.9.md#0913-the-plugin-unit--paste-conversion-config): `definePlugin`, the `plugins` prop, and content-keyed paste transforms
- [0.9.12](changelog/0.9.md#0912-the-admonitions-extension-and-the-published-plugin-guide): admonitions ship as a reference extension; the plugin guide publishes
- [0.9.11](changelog/0.9.md#0911-the-name-directive-primitive): one `:::name` directive grammar across container, leaf and text tiers
- [0.9.10](changelog/0.9.md#0910-inline-widget-editing-registry--katex): the inline-widget editing registry, and a first-party KaTeX extension
- [0.9.9](changelog/0.9.md#099-inline-scanner-rework-the-commonmark-delimiterbracket-stack-pass): the inline scanner reworked onto CommonMark's delimiter and bracket stacks
- [0.9.8](changelog/0.9.md#098-registry-hardening): container fields register as one unit, and opener order stops depending on load order
- [0.9.7](changelog/0.9.md#097-command-mint-plugin-block-commands--registry-fail-loud): plugin block-commands mint through the registry, which now fails loud
- [0.9.6](changelog/0.9.md#096-corruption-fixes-path-dialect-unification-contract-quick-wins): table-selection corruption closed, one path dialect on the event channel
- [0.9.5](changelog/0.9.md#095-detailscollapsible-the-second-chrome-consumer--first-class-collapse): `<details>` as a first-class kind, with collapse as a windowing clamp
- [0.9.4](changelog/0.9.md#094-plugin-authoring-containers-editable-chrome-the-reserved-chrome-contract): plugin container authoring, editable chrome, the reserved-chrome contract
- [0.9.3](changelog/0.9.md#093-library-packaging--external-consumer-harness): an installable package, proven from outside the repo
- [0.9.2](changelog/0.9.md#092-table-mouse-affordances): table hover grips, drag reorder, and a contextual menu
- [0.9.1](changelog/0.9.md#091-pre-10-polish-theming-for-extraction-consumer-docs-hygiene): theming scoped for extraction, and the consumer guide completed
- [0.9.0](changelog/0.9.md#090-remaining-gfm--public-api): absolute-URI autolinks, the `keybindings` prop, a truthful public API

## [0.8](changelog/0.8.md)

- [0.8.10](changelog/0.8.md#0810-perf-attribution--flat-shape-gate): attribution confirms windowing bounds the flat keystroke
- [0.8.9](changelog/0.8.md#089-editor-quality-pass): keyboard table-row reorder, find/replace polish, link-activation hardening
- [0.8.8](changelog/0.8.md#088-in-document-findreplace): in-document find and replace, over a read-only lens
- [0.8.7](changelog/0.8.md#087-block-reordering): block reordering from the keyboard and by pointer drag
- [post-0.8.6 hardening](changelog/0.8.md#post-086-hardening): cross-block table selection, commit rollback, editor-root keystroke routing
- [0.8.6](changelog/0.8.md#086-virtual-rendering-windowing): virtual rendering bounds mounted components to the viewport at every depth
- [0.8.5](changelog/0.8.md#085-lazy-inlinecontent): `inlineContent` becomes cost-on-read, and the scale gate un-caps
- [0.8.3](changelog/0.8.md#083-plugin-api-contract-freeze-foundation): the foundational plugin-API contract freezes before anything binds to it
- [0.8.2](changelog/0.8.md#082-inline-widget-registry-consolidation): inline-widget recognition single-sources into one registry
- [0.8.0](changelog/0.8.md#080-latency-attribution--first-edit-re-render-fix): latency attribution, and the first-edit full-document re-render fixed

## [0.7](changelog/0.7.md)

- [0.7.12](changelog/0.7.md#0712-module-readiness-completion): `index.ts` curated to exactly what an `<Editor>` consumer needs
- [0.7.11](changelog/0.7.md#0711-css-ownership-migration): the editor module owns its CSS, namespaced at zero added specificity
- [0.7.10](changelog/0.7.md#0710-editor-boundary-hardening): the error boundary, URL and link policy, the accessibility baseline
- [0.7.9](changelog/0.7.md#079-command-registry--per-kind-keybinding-declaration): per-kind keybindings become declarative over a command registry
- [0.7.8](changelog/0.7.md#078-schema-seam): the block-kind schema becomes the single dispatch authority
- [0.7.7](changelog/0.7.md#077-performance-harness--inline-sweep-scoping): the performance harness, and the inline sweep scoped to a dirty set
- [0.7.6](changelog/0.7.md#076-block-edit-ladder--decomposition): one block-edit core behind a commit-scope adapter
- [0.7.5](changelog/0.7.md#075-propertyfuzz-test-the-invariants): property and fuzz coverage over the load-bearing invariants
- [0.7.4](changelog/0.7.md#074-structural-sharing-undo): undo checkpoints stop deep-cloning; structural sharing, guarded three ways
- [0.7.3](changelog/0.7.md#073-specdoc-accuracy): design-doc reconciliation, and the invariant catalog
- [0.7.2](changelog/0.7.md#072-node-model--schema-guardrails): node-model and schema guardrails, at compile time and at runtime
- [0.7.1](changelog/0.7.md#071-table-cell-inline-rendering-and-paste-fixes): table cells render inline content, and three paste corruptions close

## [0.6](changelog/0.6.md)

- [0.6](changelog/0.6.md#06-complete-gfm-coverage): every GFM construct parses, renders and edits, across the 0.6.x ladder

## [0.5](changelog/0.5.md)

- [0.5](changelog/0.5.md#05-structural-spine--pre-coverage-seams): one commit primitive, the events seam, the ambient-prefix contract

## [0.4](changelog/0.4.md)

- [0.4](changelog/0.4.md#04-cross-block-selection--clipboard): cross-block selection, clipboard operations, path-based addressing

## [0.3](changelog/0.3.md)

- [0.3.5](changelog/0.3.md#035-the-code-block-moves-to-contenteditable-with-live-syntax-highlighting): the code block moves to contenteditable with live syntax highlighting
- [0.3.4](changelog/0.3.md#034-architecture-refactor-with-no-user-visible-change): architecture refactor, with no user-visible change
- [0.3.3](changelog/0.3.md#033-list-and-blockquote-unwrap-rules-cross-container-merge-sticky-column): list and blockquote unwrap rules, cross-container merge, sticky column
- [0.3.2](changelog/0.3.md#032-geometry-based-focus-traversal-recursive-lists-multi-block-paste): geometry-based focus traversal, recursive lists, multi-block paste
- [0.3.1](changelog/0.3.md#031-container-raw-propagation-for-nested-edits-and-list-markers-round-trip): container raw propagation for nested edits, and list markers round-trip
- [0.3](changelog/0.3.md#03-inline-parsing-and-the-dimmed-marker-renderer): inline parsing, and the dimmed-marker renderer

## [0.2](changelog/0.2.md)

- [0.2](changelog/0.2.md#02-block-editing-the-editor-shell-the-tree-ops-undo-and-redo): block editing: the editor shell, the tree ops, undo and redo

## [0.1](changelog/0.1.md)

- [0.1](changelog/0.1.md#01-the-cst-foundation-and-the-lossless-round-trip): the CST foundation, and the lossless round-trip
