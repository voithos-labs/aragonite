# Directives

Markdown has no syntax for "a box with a name on it" (e.g. no callout, no admonition, no embed, nothing). The community settled on `:::name` fences instead, and aragonite speaks that dialect: a fence with a **name**, and the editor hands the whole thing to whichever plugin claimed the name.

```
:::note Heads up
Some body markdown.
:::
```

Claim the `note` name and you get a real block type for it: your own drawing, chords, commands, the works. A name nobody claimed, or claimed by a plugin this editor's `plugins` prop leaves out, still parses, renders as a plain labelled box, and saves back byte for byte (i.e. a document written with your plugin survives being opened without it).

---

<details>
<summary>So, what are directives?</summary>
<p>A named box in Markdown, written as a <code>:::name</code> fence, that a plugin can claim by name and turn into its own block</p>
</details>

---

This page assumes you have read the [plugin guide](plugin-guide.md). A directive type reads its lines through the editor's own directive grammar, so you write no parsing at all.

## One grammar for everyone

There is exactly one reading for `:::` and `::` lines, plus one for an inline `:`, and all of them look the name up among the colon types this editor lists. Your plugin never reads `:::` lines itself.

The reason is the way this feature usually gets built wrong: if every plugin read its own `:::` lines, the first one tried would greedily claim every `:::whatever` fence, and no second plugin could ever own its own name. One shared reading, a lookup by name, done.

```
:::name info…
      │  the one reading
      ▼
  lookup by (tier, name) in this editor's types
      ├─ listed     → your type
      └─ not listed → the generic box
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

You don't build the first line. The grammar takes `:::note Heads up` verbatim and puts it in front of the box's body, as child 0 of kind `directiveOpenerLine`. It's a line you type in, with `:::note` drawn dimmed while you edit it, so the title is just the text after the name. (If your type has only the one name, live mode hides it even then: there's no other to type.) Three things follow from that:

- **Reading the title.** The box's `title` says what it is and where it sits on that line, past the name and the spaces after it:

  ```ts
  block.title; // { text: 'Heads up', from: 8, to: 16 } for a box opening the document
  ```

- **Styling it.** The line draws as `.directive-opener-line` inside `[data-block-kind='directiveOpenerLine']`. A plugin value's `colonLines({ title: { className } })` puts a class of its own on its rows, the way [the walkthrough's CSS](plugin-guide/container-walkthrough.md#the-drawing) styles the theory.
- **Renaming the box.** The name lives on that line too, so a command that switches `:::note` to `:::tip` writes the new name: `editor.edit().data(block, { name: 'tip' }).commit()`. That's one undo entry, and the container is read again under its new name, data and all. Same thing when someone types over the name by hand. One exception: text typed at the end of a bare `:::note` starts its title (`:::note x`), unless the longer name starts another one your editor holds (a `notes` of yours, say). To lengthen a name, select it and type the new one.

p.s. You never write a colon box's bytes yourself, which spares you a car crash or two: a `colonLines` type gets them written for you, fences grown and all. The plugin guide's walkthrough shows it in use.

## The info string and attributes

Everything after the name on the opener line is the title row's text. For `:::note Heads up` that's `Heads up`, and an edit of the row writes it. Trim what you show with `trimWhitespace` (from `@voithos-labs/aragonite/plugin/grammar`): plain `trim()` would also eat a non-breaking space someone typed on purpose.

Want the remark-style `[label]{#id .class key=value}` convention? Read it from that text yourself. The editor ships no attribute reader, and a box whose text is just a title (`:::note My Title`) never needs one.

## Switching it on

Directives ship inert. An editor reads them (the generic boxes, the `:::` and `::` lines, and the inline `:`) when its `plugins` list holds `directives`, or a `:::` type made with `colonLines`, which brings `directives` along. An editor listing neither, and `parse()`, read `:::note` as a paragraph.

The generic readings go last: a type your editor lists that claims a `::name` line or a `:name[` run gets it first, no ordering needed.

## What you get on `@voithos-labs/aragonite/plugin`

Everything here is marked pre-freeze, meaning it may still change shape until 1.0.

| Entry | When you reach for it |
| --- | --- |
| `colonLines` | a `container()` type's `lines`, claiming its names; the editor writes the opener line back as it stands, then the body and a closing line long enough for it |
| `directives` | in an editor's `plugins`, to read directives with no colon type listed |

Plus the types: `ColonSpec`, what `colonLines` takes, and `ColonLines`, what it returns.
