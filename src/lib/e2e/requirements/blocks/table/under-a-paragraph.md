# Feature: A table under a paragraph

GFM lets a table interrupt a paragraph: a delimiter row turns the line above it into the header, so
text right over a table is a paragraph and then the table. Which shapes count is the parser's
(`test/core/parsers/table-interrupts-paragraph.test.ts`); the moves and removals that leave a table
under a paragraph are pinned beside a heading and a fence there (`test/tree-operations/table-lands-as-heading.test.ts`).

## Happy paths

- Open `some text` over a table: a paragraph, then the table, its cells drawn
- Type ` -` to finish `| - | -` under `text` and `| a | b |`: the paragraph keeps `text` and the two
  lines below it become the table

## User interactions

- Enter at the end of `a` flush over a table opens an empty paragraph between, and a letter lands
  in it, with blank lines on both sides: the same bytes as over a heading
- A paste of `text` and table lines into an empty line lands as a paragraph and a table

## Miss-analysis

Every table spec started its table on a line of its own or under a blank line, so no row put text
right above one; GitHub reads that as a table, and the editor read it as one paragraph.
