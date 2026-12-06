# Feature: Keyboard cross-block selection, Shift+Arrow contraction (D1)

Shift+ArrowLeft/Right on a non-collapsed single-block selection contracts the selection without firing cross-block extension.

## User interactions

- Shift+ArrowLeft contracts a forward single-block selection (anchor=0, focus=N) without firing cross-block extension: focus moves N→N-1, cross-block stays inactive
- Shift+ArrowRight contracts a backward single-block selection (anchor=N, focus=0) without firing cross-block extension: focus moves 0→1, cross-block stays inactive

## Post-entry contraction (E-F1)

- Enter cross-block (Shift+ArrowDown twice from `Hello |world`: the line's end, then the next block), then Shift+ArrowLeft back past the second block's start into the anchor block: cross-block goes inactive and the native single-block range `world` is restored (visible, non-collapsed). A Shift+ArrowUp back would keep the column and land where the range started.
- Copy after such a contraction reproduces the restored single-block range, not an empty/garbage payload
