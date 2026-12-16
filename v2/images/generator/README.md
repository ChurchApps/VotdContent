# Generator (v2)

## Verse HTML Tags

Use these tags inside `html` in `v2/verses/<lang>/<translation>.json`:

- `<br/>` — Force a line break.
- `<indent/>` — Add an inline indent (default `2em`; customize with `"indent": "width: 3em;"`).
- `<right/>` — Push the rest of the line flush to the right edge.
- `<split/>` — Split into separate movable/styleable boxes (`box`, `box2`, `box3`, ...). A trailing `<split/> ` creates an empty decorative box (e.g. for borders/backgrounds).
- **Custom tags** (`<em>`, `<strong>`, `<accent>`, etc.) — Wrap text to style it individually in `format.json` (e.g. `"em": "color: #fde68a; font-size: 1.5em;"`). Text inside a tag stays non-breaking unless split by `<br/>`.

## Notes

- **Centering** (`text-align: center`) ignores `<indent/>`, `<right/>`, and trailing spaces.
- **Generator edits**: Changes on `16x9` update global styles (`box`, `box2`, `reference`); changes on `9x16` / `1x1` save per-aspect overrides under `aspects`.
- **Click behavior**: First click selects a box; clicking tagged text inside a selected box edits that tag (clicking outside reverts to the box style).
