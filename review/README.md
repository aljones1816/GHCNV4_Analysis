# Private editorial review tool

A local tool for reading the site as a reviewer: rewrite its text in place, pin comments to its
figures, and export the result as a packet that names exactly what to change.

It is not a copy of the site. It loads the real pages in a frame and works through hooks the pages
already have: the copy registry (`public/js/content.js`), the `data-target` name on every component,
and each chart's own record of what lies under a point.

## Start it

```
python review/serve.py
```

Then open <http://127.0.0.1:8788/review/>. Use `--port` for a different port.

The tool is private by construction, not by an obscure address:

- It lives in `review/`, outside `public/`. The site deploys `./public` only (`wrangler.jsonc`), so
  none of this is published. A test (`tests/review.test.mjs`) fails if that changes.
- The server listens on this computer only, refuses requests addressed to any other host name,
  answers only `GET` and `HEAD`, and never writes a file.
- There is no hosted mode. Putting this tool on a server would need real sign-in first.

## The bar

| Control | What it does |
| --- | --- |
| **Preview** | The site behaves exactly as published. No outlines, no pins. |
| **Edit copy** | Click any text to rewrite it. The page re-renders at once in its real layout. |
| **Annotate** | Click a figure or a passage to pin a comment to it. |
| **Actual / Desktop 1440 / Mobile 390** | The width the page is laid out at. Fixed widths are scaled to fit the window; the layout width does not change. |
| **Page** | The story, the Explorer or Methods. Links inside the page work too, in Preview. |
| **Feedback** | Shows or hides the panel: a side panel in a wide window, a bottom sheet in a narrow one. |
| **Export** | Downloads the JSON packet and the Markdown packet. |

## Editing text

Every piece of text on the site has a content key, such as `hero.title` or
`figures.grid-shift.caption`, and lives in one of the files in `public/content/`. Clicking text in
Edit copy mode opens that key in the panel with its original beside it.

- What you type is the source text. `{{world.anomaly.withAll.absoluteC|c1}}` is a number filled from
  the data: leave it in place and the number stays true. `**bold**` and `[words](address)` are the
  only markup. Anything else, including HTML, is shown as the characters you typed.
- **Restore original** removes the edit.
- **Add a passage after**, **Remove**, **Move up** and **Move down** record a structural change and
  show it in place.
- Text with nowhere to click (chart labels, descriptions for screen readers, table headings) can be
  found under **Find text on this page**, by its words or its key.

## Commenting on figures

In Annotate mode a click records the component's stable name (`figure.grid-shift`), the position of
the click as a fraction of that component's box, the width the page was laid out at, and, on a
chart or map, what was under the click (a station, a year, a latitude and longitude). A pin is never
stored as a position on the page, so it stays with its figure when the layout changes.

## What is saved, and where

Feedback is saved in this browser's local storage as you write it, with the revision of the site it
was written against, the schema version and the model version. Nothing is written to the repository
and nothing is sent anywhere. Reloading keeps everything. **Delete all feedback** asks first.

When the site has changed since the feedback was saved, the tool says so. An edit whose original
text is no longer the current text is marked as a **conflict** and is not applied; the panel shows
both versions and lets you apply your edit to the new text or drop it. A comment whose component
has been renamed or removed is flagged the same way. Nothing is silently attached to something else.

## Export and import

- **Download JSON**: the machine-readable packet, following `review/review-feedback.schema.json`
  (the contract from the design kit).
- **Download Markdown** / **Copy Markdown**: the same content for a person or a coding session to
  act on, grouped by route and chapter, with each content key, source file, target, viewport and the
  exact original and replacement text.
- **Import a saved packet**: adds a previously exported JSON file. Items already present are
  replaced by the imported version, then everything is checked against the current text.

To apply a packet, change the named keys in the named `public/content/*.json` files; for comments,
the target name is the `data-target` attribute in the page's HTML.

## How it is built

| File | Role |
| --- | --- |
| `serve.py` | The local server: the public site as deployed, plus `/review/`. |
| `app/index.html`, `app/review.css` | The tool's own bar and panel. |
| `app/review.js` | Modes, the frame, editing, pins, storage. |
| `app/packet.js` | The export contract, the Markdown, conflict checks. Tested in `tests/review.test.mjs`. |
| `review-feedback.schema.json` | The packet schema, unchanged from the design kit. |
