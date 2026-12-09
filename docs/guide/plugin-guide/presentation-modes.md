# Presentation modes

Part of the [plugin guide](../plugin-guide.md). The reads below come off your plugin's `Editor` ([One process, many editors](per-editor.md)), a drawing's context and a widget's props.

**The contract: every plugin tier can learn the editor's current presentation mode and render for it.** The editor isn't permanently the marker-always source view (a **marker** is the syntax itself, the `**` around bold or the `#` before a heading, which the editor shows dimmed). A consumer can flip the editor into any of five modes, and a plugin that assumes source mode renders wrong the day its host flips the prop. What each mode looks like to a user is the [consumer guide's table](../consumer-guide.md#presentation-modes); this section is what each asks of a plugin.

Two facts about the type first. A `Mode` has a `name` (`'source'`, `'reading'`, `'preview-block'`, `'preview-inline'` or `'live'`), says whether it's `editable`, and says where its `markers` show (`shown`, `hidden`, in the caret's block, or on the construct under the caret). Every read below reports the **effective** mode, which is the requested prop except for the moment a switch is still saving the outgoing mode's open edit. And the list of names **grows by addition**, so handle it non-exhaustively: read the one property your rendering depends on (`markers`, `editable`) and default the rest, or the next mode renders your block wrong the day it lands.

How each tier reads it:

| Tier | Mode read |
| --- | --- |
| Plugin logic (`setup`, a command) | `editor.mode` on your plugin's `Editor`, a live getter, and the `mode` event on a flip |
| A block type's drawing | `ctx.mode`, and `update` runs when it flips |
| Inline widget | `mode` on the `WidgetProps` your `draw` gets, which gets an update when the mode flips; `key(event, props)` gets the same props ([Inline kinds](inline-kinds.md#rendering-it-as-a-widget)) |
| CSS | The `data-presentation` attribute on the editor root, absent in source mode |

In `reading` mode the platform does most of it for you, which is why most plugins need no mode code at all:

- the editor's text element never reveals and never commits;
- chord dispatch (block commands, plugin commands, keymaps) is swallowed at the dispatcher;
- a container's whole-block Enter and Backspace do nothing;
- marker spans hide by CSS.

You read the mode yourself in two cases: when your drawing owns an edit affordance of its own (a toolbar button, a click-to-edit swap, an interactive widget) which must go inert, the bundled mermaid block's Edit button being the worked example, or when your rendering should genuinely differ between a source view and a reading view.

`preview-block` is different: it's a **live editing** mode, so none of those reading gates fire. You type, edit, and command in it exactly as in source; only the marker visibility changes. A **render-primary** plugin block (the quickstart parrot, [the render-primary recipe](render-primary.md#recipe-a-render-primary-block)) gets this for free, since it already shows its picture until the caret enters. A plugin block that instead renders always-visible source chrome should hide that chrome when it isn't the focused block. There's no "am I the focused block" signal to read, so the render-primary pattern is the supported way to get there.

`preview-inline` narrows the reveal to the construct under the caret, inside the focused block. For a plugin's inline constructs nothing changes at the API level:

- **An inline widget** keeps its editing policy exactly as in every other live mode (`arrows: 'into'` still shows its bytes on caret entry).
- **A construct drawn as its bytes** (the `class` arm) shows them, the same as in source mode. If you want rendered-until-touched behavior, make it a widget with `arrows: 'into'`.
- **A marker pair's side** shows its bytes once the caret is beside it, as a built-in marker does.

`live` asks nothing new of you: render for it as you render for `preview-block` (hide your own source chrome) and edit in it as you edit in source.

## Live reads

`editor.mode` reads the mode as it stands, `ctx.mode` and a widget's `mode` prop change with an `update`, and the `mode` event fires on each switch, so a drawing never has to poll. A Svelte drawing reads `ctx.mode` in a `$derived`, as the bundled mermaid's does: `$derived(ctx.mode.name === 'reading')`.

**The theme rides exactly where the mode rides.** `editor.theme`, `ctx.theme` and a widget's `theme` prop, with the `theme` event on a switch. The theme is never missing (the editor defaults to `'dark'`). Reach for it only when your content's colors are painted by an engine CSS can't reach; token-styled chrome rethemes itself through the cascade.

**Reading mode writes no bytes, which isn't the same as "nothing happens".** An affordance whose flip is view-only may stay live there: the built-in `<details>` disclosure lets a reader open a collapsed section. An affordance whose flip would rewrite the document (a task checkbox) stays inert. A `container()` type that declares `closable` gets that from `ctx.setClosed`, as `<details>` does: in reading mode it changes only what shows, and the bytes show again once reading mode ends.

**Check the mode you handle.** Gate on the specific mode you render for (`=== 'reading'` for a reading affordance), never a `'source'` check you invert: `preview-block` is a live editing mode, so a reading-style gate must not fire in it, and a future mode then falls back to your default rendering.
