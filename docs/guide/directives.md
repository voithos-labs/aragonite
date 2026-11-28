# Directives

Markdown has no syntax for "a box with a name on it" (e.g. no callout, no admonition, no embed, nothing). The community settled on `:::name` fences instead, and aragonite speaks that dialect: a fence with a **name**, and the editor hands the whole thing to whichever plugin claimed the name.

```
:::note Heads up
Some body markdown.
:::
```

Claim the `note` name and you get a real block kind for it: your own component, keymap, commands, the works. A name nobody claimed, or claimed by a plugin this editor's `plugins` prop leaves out, still parses, renders as a plain labelled box, and saves back byte for byte (i.e. a document written with your plugin survives being opened without it).

---

<details>
<summary>So, what are directives?</summary>
<p>A named box in Markdown, written as a <code>:::name</code> fence, that a plugin can claim by name and turn into its own block</p>
</details>

---

This page assumes you have read the [plugin guide](plugin-guide.md). Directives replace the parsing half of a plugin (you don't write an opener; defined in the next section), not the registration underneath it (you still have to declare a kind).

## One opener for everyone

There is exactly one opener (opener /ˈōp(ə)nər/: the part of the aragonite parser that recognizes the syntax a block starts with. Each block kind usually brings its own; a paragraph is what you get when none of them match.) for `:::` and `::`, plus one inline recognizer for `:`, and both dispatch on the name. Your plugin never registers an opener of its own.

The reason is the way this feature usually gets built wrong: if every plugin registered its own `:::` opener, the first one to register would greedily claim every `:::whatever` fence, and no second plugin could ever own its own name. One shared opener, a registry lookup by name, done.

```
:::name info…
      │  the one opener
      ▼
  registry lookup by (tier, name)
      ├─ registered   → your kind
      └─ unregistered → the generic box
```

## The three tiers

| Tier | Syntax | Colons | Where | Body |
| --- | --- | --- | --- | --- |
| **Container** | `:::name info` … `:::` | 3 or more | block | nested markdown, real child blocks |
| **Leaf** | `::name info` | 2 | block | one line, no children |
| **Text** | `:name[label]{attrs}` | 1 | inline | an atomic widget, source shown on focus |

The colon count is the tier (one colon is text, two is a leaf, three or more is a container). A name is a letter followed by letters, digits or hyphens (no underscores). And the text tier is deliberately shy: `:name` only counts when a `[` or `{` follows immediately, so `:smile:`, `10:30` and `http://` all stay plain text, as they should.

**Nesting containers.** The closing syntax for a container follows a simple rule: it closes on the first line that (only) contains a sequence of colons with length >= the length of the opening colons. This is, coincidentally, the same rule used for the code fences (in that case it's backticks instead of colons).

As a consequence, to nest containers, the outer fence has to be longer:

```
::::note          outer opens with 4 colons
:::warning         inner :::… is body, not a closer
inner body
:::                inner closes (3 ≥ 3)
::::              outer closes (4 ≥ 4)
```

---

<details>
<summary>Pasting BS into the Container</summary>
Don't worry, we've got A-Hole protection. Pasting a ::: into a container won't ruin things - the editor lengthens the note's fence so the paste doesn't close it.

So,

```
:::note
Some text.
:::
```

turns into:

```
::::note
Some text.
:::
::::
```

so to speak. One thing: delete the line again and the fence stays at `::::`. That's what a reload of the saved file gives you anyway, and we'd rather the live editor never show you something a reload wouldn't.
</details>

---

## Claiming a name

A name is claimed by a block type your plugin lists, one shape per tier:

- **A `:::name` box** is a `container()` on `colonLines({ names })`. One type can hold many names (`:::note`, `:::warning`, `:::tip` drawn alike), and the name a box was written with is its `data.name`.
- **A `::name` line** is a `lineBlock` whose `match` reads that line.
- **A `:name[...]` run** is an `inline()` claiming it.

Each one wins over the generic reading with no ordering, in the editors that list it. Two colon types in one editor can't share a name: the later one is left out.

### The opener line

You don't build the first line. The grammar takes `:::note Heads up` verbatim and puts it in front of the box's body, as child 0 of kind `directiveOpenerLine`. It's a line you type in, with `:::note` drawn dimmed while you edit it, so the title is just the text after the name. Three things follow from that:

- **Reading the title.** `rowContentRange(node)` says where it sits on that line, past the name and the spaces after it:

  ```ts
  const { start, end } = rowContentRange(node);
  node.children[0].raw.slice(start, end); // 'Heads up'
  ```

- **Styling it.** The line draws as `.directive-opener-line` inside `[data-block-kind='directiveOpenerLine']`. A plugin value's `colonLines({ title: { className } })` puts a class of its own on its rows, the way [the walkthrough's CSS](plugin-guide/container-walkthrough.md#the-drawing) styles the theory.
- **Renaming the box.** The name lives on that line too, so a command that switches `:::note` to `:::tip` writes the new name: `editor.edit().data(block, { name: 'tip' }).commit()`. That's one undo entry, and the container is read again under its new name, metadata and all. Same thing when someone types over the name by hand. One exception: text typed at the end of a bare `:::note` starts its title (`:::note x`), unless the longer name starts another one your editor holds (a `notes` of yours, say). To lengthen a name, select it and type the new one.

p.s. Please, for chrissake, don't hand-write `rebuildRaw` for a container, lest you enjoy watching a car crash. A `colonLines` type gets its bytes written for you; the plugin guide's walkthrough shows it in use.

## The info string and attributes

Everything after the name on the opener line is the **info string**. For `:::note Heads up` that's `' Heads up'`, leading space included, so trim it with `trimWhitespace` (from `@voithos-labs/aragonite/plugin`) before you show it (plain `trim()` would also eat a non-breaking space someone typed on purpose).

If you want the remark-style `[label]{#id .class key=value}` convention, `parseDirectiveAttributes(info)` reads it into `{ label, id, classes, properties }`. It is opt-in and pure: a directive whose "info" is just a title (`:::note My Title`) never calls it.

```ts
parseDirectiveAttributes('[Heads up]{#intro .warning level=3}');
// { label: 'Heads up', id: 'intro', classes: ['warning'], properties: { level: '3' } }

parseDirectiveAttributes(' Heads up');
// { classes: [], properties: {} }
```

One limitation though: the helper goes one way, info to structure, not the inverse. A directive that edits its attributes rewrites its own opener line with `replaceRaw`, the same way a rename does. If a real plugin needs the inverse, it is an additive addition; raise an issue and present your case.

## Switching it on

Directives ship inert. An editor reads them (the generic boxes, the block opener for `:::` and `::`, and the inline `:` recognizer) when its `plugins` list holds `directives`, or a `:::` type made with `colonLines`, which brings `directives` along. An editor listing neither, and `parse()`, read `:::note` as a paragraph.

The generic readings go last: a type your editor lists that claims a `::name` line or a `:name[` run gets it first, no ordering needed.

## What you get on `@voithos-labs/aragonite/plugin`

Everything here is marked pre-freeze, meaning it may still change shape until 1.0.

The ones you will actually use:

| Entry | When you reach for it |
| --- | --- |
| `directives` | in an editor's `plugins`, to read directives with no colon type listed |
| `COLON_LINES` | your container kind's `container.lines`, so the editor writes its bytes (the thing you were told not to hand-write): the opener line back as it stands, then the body and the closing line |

The ones you probably won't:

| Entry | When you reach for it |
| --- | --- |
| `parseDirectiveAttributes` | if your info strings use the `[label]{#id .class key=value}` convention and you want them read into an object |
| `serializeDirective` | writes a fence back out from its parts, if you build `:::name` text yourself |
| `DIRECTIVE_BODY_WRAP` | how a `:::` body is wrapped in blank lines, for a parser of your own; `COLON_LINES` already says it |
| `escalatedColonCount` | how many colons a fence needs to hold a given body; only if you build `:::name` text by hand |

Plus the types: `DirectiveTier`, `DirectiveFence` and `DirectiveAttributes`.
