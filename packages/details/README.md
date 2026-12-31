# @voithos-labs/aragonite-details

Collapsible sections plugin for [aragonite](https://github.com/voithos-labs/aragonite).

## What it reads

```markdown
<details>
<summary>Spoilers</summary>

The butler did it.

</details>
```

Note:

- The body is ordinary Markdown, and `<details open>` starts the section open.
- `<details>` and `</details>` each start their own line. The `<summary>…</summary>` goes right after the opener or on a line under it, or you can leave it out. One the title can't hold (a class on it, or spread over a few lines) shows up as HTML in the body. A class on the `<details>` tag keeps the whole thing a plain HTML block.

## Install

```bash
npm install @voithos-labs/aragonite @voithos-labs/aragonite-details
```

Btw, the plugin's version should match the editor's version.

## Use it

```ts
import { details } from '@voithos-labs/aragonite-details';

const plugins = [details];
```

Hand `plugins` to the editor. No options. A few things worth knowing:

- On React, Vue or plain JS, the sections bring a stylesheet of their own: import `@voithos-labs/aragonite-details/style.css` beside the editor's.
- Opening or closing a section while you edit adds or drops the `open` on the tag, so the file remembers how you left it.
- `Enter` in the summary moves you into the body.

## More

The [consumer guide](https://github.com/voithos-labs/aragonite/blob/main/docs/guide/consumer-guide.md#bundled-plugins) lists the first party plugins, and the plugin guide's [container walkthrough](https://github.com/voithos-labs/aragonite/blob/main/docs/guide/plugin-guide/container-walkthrough.md) builds a block that holds other blocks from scratch, collapse toggle included, if you'd rather write your own.

## License

Aragonite and its first party plugins are free software, released under [MPL-2.0](./LICENSE): use it, study it, fork it, embed it in whatever you're building, closed source included. The one string attached: if you change the lib/plugin's files, you share those changes under the same license.
