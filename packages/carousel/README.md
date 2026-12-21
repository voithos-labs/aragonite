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
- The arrow keys walk the slides like any other blocks, and the carousel follows the caret.
- "Ungroup pictures" in its menu turns it back into plain pictures, the title kept as a paragraph.

## More

The [consumer guide](https://github.com/voithos-labs/aragonite/blob/main/docs/guide/consumer-guide.md#bundled-plugins) lists the first party plugins.

## License

Aragonite and its first party plugins are free software, released under [MPL-2.0](./LICENSE): use it, study it, fork it, embed it in whatever you're building, closed source included. The one string attached: if you change the lib/plugin's files, you share those changes under the same license.
