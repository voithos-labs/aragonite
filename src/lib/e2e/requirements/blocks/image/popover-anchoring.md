# Feature: Image popover anchoring

## Layout

- The toolbar hangs off the widget's right edge as a column, level with its top, not at end
  of editor flow
- A widget with no room beside it (full width) tucks the toolbar inside its top-right corner
  as a row (`inside`); the placement is measured again whenever the overlay re-anchors
- Buttons and fields look like the editor's menus (same background, border, radius, shadow);
  the Markdown title survives commits but has no field
- Overlay re-anchors when a sibling image finishes loading and reflows the document, so the popover follows its target image's new position rather than staying behind over the old one
- Overlay re-anchors when a font load moves the text above the image (the font set's
  `loading`, then its `ready`); a load that resizes nothing is a row of
  `decorations/placed-over-text.md`
  - Miss-analysis: the re-anchor rows moved the image by an edit, a resize or a sibling's load;
    none moved the text above it by a font, which the link card's overlay already answered
- Overlay follows the image when a box inside the document scrolls it (here a quote a host's CSS
  caps at 160px and lets scroll), though the scroll fires on that box alone
  - Miss-analysis: every re-anchor row moved the image by something the page or the editor fired;
    none scrolled a box inside the document, which only the carousel's strip made common
