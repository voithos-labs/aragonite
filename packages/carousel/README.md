# @voithos-labs/aragonite-carousel

Image carousel plugin for [aragonite](https://github.com/voithos-labs/aragonite).

## What it reads

```markdown
:::carousel Hike, May

![The ridge at eight](ridge.jpg)

![The hut](hut.jpg)

:::
```

That's a carousel titled "Hike, May" with two pictures, shown one at a time.

Note:

- One picture per paragraph, a blank line between them. Each paragraph is a slide.
- Whatever follows `carousel` on the opening line is the title. It's optional.
- GitHub (or any editor without the plugin) shows the pictures stacked between the two `:::` lines, so the file still reads fine.

## Install

```bash
npm install @voithos-labs/aragonite @voithos-labs/aragonite-carousel
```

Btw, the plugin's version should match the editor's version.

## Use it

```ts
import { carousel } from '@voithos-labs/aragonite-carousel';

const plugins = [carousel];
```

Hand `plugins` to the editor. No options: it draws with your theme's tokens, so a restyled editor restyles the carousel too. A few things worth knowing:

- On React, Vue or plain JS, import `@voithos-labs/aragonite-carousel/style.css` beside the editor's.
- The caption under a picture is its alt text.
- The arrow keys walk the slides like any other blocks, and the carousel follows the caret. Alt+ArrowUp and Alt+ArrowDown move the slide you're on a place back or forward (past either end, the whole carousel moves).
- "Ungroup pictures" in its menu turns it back into plain pictures, the title kept as a paragraph.

## Adding pictures

Drop picture files on a carousel and they land where you dropped them. Paste them and they land beside the slide you're on. The `+` on the title line adds them after the picture showing.

All three hand the files to the editor's `onPasteImage`, your app's hook that stores a picture and answers with its Markdown (the consumer guide's [Image paste](https://github.com/voithos-labs/aragonite/blob/main/docs/guide/consumer-guide.md#image-paste) has the details). No hook, no `+`, and dropped or pasted files aren't taken in. A picture by URL still works, since that's just Markdown.

While your hook uploads, a dropped, pasted or added picture waits as a dimmed slide. If the hook fails on one, the carousel says so, with Retry and Dismiss.

## More

The [consumer guide](https://github.com/voithos-labs/aragonite/blob/main/docs/guide/consumer-guide.md#bundled-plugins) lists the first party plugins.

## License

Aragonite and its first party plugins are free software, released under [MPL-2.0](./LICENSE): use it, study it, fork it, embed it in whatever you're building, closed source included. The one string attached: if you change the lib/plugin's files, you share those changes under the same license.
