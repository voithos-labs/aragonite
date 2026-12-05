# Feature: the host's CORS mode for images

`imageCrossOrigin` draws each image in the CORS mode the host answers for its URL. A picture from
another origin can then be read, so its menu can copy it as a picture. The harness turns it on with
`?imageCrossOrigin=anonymous`.

## Happy paths

- A picture served from another origin with a CORS header, the option on: its `<img>` carries
  `crossorigin="anonymous"`, its menu offers Copy image, and Copy image writes a `data:` `<img>`
- Ctrl+C on that picture, the option on: the clipboard holds its PNG

## Edge cases

- The same picture with the option off: no `crossorigin` attribute and no Copy image, and Ctrl+C
  writes no PNG, only its Markdown and an `<img>` with its URL
