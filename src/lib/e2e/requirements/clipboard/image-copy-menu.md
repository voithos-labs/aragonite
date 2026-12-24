# Feature: the copy rows of a picture's menu

A right-click on a picture offers "Copy image", the picture for the apps that paste pictures, and
"Copy as Markdown", its text. "Copy image" shows only where it can deliver: one picture, pixels the
page may read, and a clipboard that takes a PNG. Its write is the picture alone, with no text.

## Happy paths

- Right-click a lone picture: the menu reads Copy image, Copy as Markdown, Replace with clipboard,
  Move up, Move down, Remove image
- Its Copy as Markdown puts the picture's Markdown on the clipboard and changes nothing
- Its Copy image puts a PNG and an `<img>` whose `src` is a `data:` URL and whose `alt` is the
  image's, and no text
- Click the picture, then right-click it: Copy image and Copy as Markdown follow Copy, Move up and
  Move down end the menu, and its Copy image writes the same picture
- Right-click an image beside text, in a paragraph or a list item: the same two rows follow Copy,
  and Copy as Markdown writes the image's Markdown alone

## Edge cases

- A paragraph of two pictures: Copy as Markdown alone, writing both
- A picture from another origin that sends no CORS headers: no Copy image, Copy as Markdown stays
- A clipboard that takes no PNG (Windows WebKit): no Copy image anywhere
