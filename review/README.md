# The editorial review tool

A private workspace for reviewing SimpleTemp: read the real site, rewrite its
text in place, pin notes to its figures at any screen width, and export the
lot as a packet that Claude can apply to the source.

It is not part of the site. Nothing in `public/` loads it, `wrangler.jsonc`
deploys `public/` only, and `review/dist/` is ignored by git. The tool never
writes to the site's files and never publishes anything: its only output is
the packet you copy out of it.

## Run it

Requires Node 22 or later and nothing else.

```sh
node review/serve.mjs            # http://localhost:8787/, reviewing public/ as it is on disk
node review/serve.mjs 9000       # another port
```

The site's pages are served live from `public/` with one script tag added on
the way out, so a change to the site shows on reload (the ⟳ button). The
revision in the top-left corner is the commit the site was served from; a `+`
after it means there were uncommitted changes under `public/`.

### As a Claude artifact

```sh
node review/build.mjs            # writes review/dist/
```

`review/dist/` holds the shell (`index.html` and five small files) and, under
`site/`, a byte-for-byte copy of `public/` in which the only change is one
script tag added to each HTML page. Every path is relative. Publish the
folder as one multi-file artifact with `index.html` as its entry; it starts
private to its owner and should stay that way. Rebuild and republish after
the site changes: the copy is made fresh each time, so it cannot drift.

Capabilities worth declaring on the artifact, none of them required:

| Capability | What it adds |
| --- | --- |
| `downloads` | A "Download file" button beside "Copy to clipboard" |
| `db` and `user` | A second copy of the feedback in the reviewer's own private document (`data/users/<id>/simpletemp-review`), so it survives a cleared browser |
| `ui` with `claims: "all"` | Removes the artifact's default header row, which the tool does not need |

The artifact code paths are written against the documented runtime but have
**not been run inside an artifact**. See "Not yet verified" below.

## Use it

Three modes, in the middle of the bar (Alt+1, Alt+2, Alt+3):

- **Preview.** The site exactly as a visitor gets it. Every control works and
  nothing of the tool shows in the page. Text you have edited is shown in its
  edited form; blocks you have removed are gone.
- **Edit copy.** Click any text to rewrite it where it stands. Enter or Escape
  finishes (Shift+Enter is a line break); pasting brings plain text only.
  Changed text gets a bar in the margin. Typing the original back, or
  "Restore original" in the toolbar or the panel, removes the edit. Values a figure
  fills in (a temperature, a count) show as shaded chips: they can be moved
  within the sentence or deleted, but not typed into, and the figure keeps
  updating them. Labels inside buttons, links and SVG are edited in a small
  text field instead. For a block inside a run of prose the toolbar also
  offers move up, move down, "+ Paragraph" (adds one below) and "Remove".
- **Annotate.** Click anything to pin a note to it. The note attaches to the
  innermost named thing under the pointer; "Attach to" in the note box steps
  out to the figure that holds it, and on to the whole page. Choose whether
  the note applies at all widths or only at the one you are looking at. Pins
  are numbered with the feedback id, keep their place within their component
  as the layout changes, and are dimmed when they belong to another width.

In Edit copy and Annotate the page's own controls do not act, so that a
click on a button's label selects the label. **Alt+click** passes a click
through to the page (to step a figure, say) without leaving the mode.

**Desktop / Tablet / Mobile** set the page's real width to 1280, 820 and
390 px (scaled to fit if your window is narrower), so the site's own
breakpoints apply. On a phone-sized window the page simply takes the full
width and counts as whatever that width is.

**Feedback** opens the list: every item grouped by page and section, with a
word-level diff for copy edits. From there: go to the item on the page, mark
it resolved, edit a note, restore or undo. "Archive finished" moves resolved
items, and edits the current build already shows, out of the way.

Work is saved on every change and is there after a reload: the page you were
on, the mode, the scroll position and all feedback.

## Export, and the round trip

"Export for Claude…" offers two forms of the same packet, with a Copy button
(and a download where the browser or artifact allows one):

- **Markdown**, to paste into a conversation with Claude. It opens with
  instructions for applying it and then goes page by page and section by
  section, keeping three kinds of item apart:
  *Exact copy replacements (apply verbatim)*, *Structural changes*, and
  *Design feedback (use judgement)*.
- **JSON**, the same items in full. Keep it: "Import…" merges a JSON packet
  back in, in this browser or another.

The intended loop:

1. Review, export the Markdown, give it to Claude.
2. Claude changes the source and reports what it did for each `feedback-NNN`.
3. Reload the tool on the new build (or rebuild the artifact). Each item is
   checked against the page as it now is:
   - *In this build*: the page already says what the edit asked for.
   - *Not applied*: the text under an edit has changed to something else. The
     edit is kept, shown beside the new text, and not applied.
   - *Target missing*: the element's id is gone.
   - *Re-applied*: a structural change whose neighbours changed, placed again
     by the neighbours that remain. Check it.
4. Archive what is finished, carry on.

### The JSON packet

```jsonc
{
  "schemaVersion": 1,
  "tool": "simpletemp-review",
  "baselineRevision": "<git commit the site was served or built from>",
  "baselineDirty": false,          // true if public/ had uncommitted changes
  "builtAt": "…", "exportedAt": "…",
  "pages": [{ "page": "story", "route": "/", "sourceFile": "public/index.html" }],
  "summary": { "total": 0, "open": 0, "resolved": 0, "copyEdits": 0, "structural": 0, "annotations": 0, "needAttention": 0 },
  "archivedCount": 0,
  "feedback": [{
    "id": "feedback-001",          // stable, never reused; shown on pins and in the panel
    "uid": "…",                    // identity across browsers, used when merging
    "type": "copy-edit",           // or annotation, block-add, block-remove, block-move
    "status": "open",              // or resolved
    "route": "/", "page": "story", "sourceFile": "public/index.html",
    "section": "anomalies",        // nearest [data-section]
    "target": "anomalies-p1",      // the data-id, data-component, or page name
    "targetKind": "text",          // or component, page, block
    "element": "p",
    "original": "…", "replacement": "…",          // copy edits; text in the notation below
    "annotation": "…", "position": { "x": 0.44, "y": 0.33 },   // notes; fractions of the target's box
    "viewport": "all",             // or desktop, tablet, mobile
    "viewportWidth": 390,
    "flow": "anomalies-flow", "after": "text:anomalies-p1", "before": "component:anomaly-stations",   // structural
    "baselineRevision": "…",       // the build the item was made on
    "check": "apply", "stale": false, "orphaned": false,
    "createdAt": "…", "updatedAt": "…"
  }]
}
```

Text is written in a small notation so that it reads as prose and still says
exactly what to put in the HTML: `*emphasis*`, `**strong**`,
`[link text](href)`, `{{name}}` for a live value
(`<span data-value="name">`), a line break for `<br>`, and any other inline
element as its own tag (`km<sup>2</sup>`). A backslash keeps a following
`*`, `[`, `{` or `<` literal.

In structural items `after` and `before` name the nearest blocks that shipped
with the page and are staying: `text:<data-id>`, `component:<data-component>`,
or `fixed:<tag>-<n>` for a block with neither.

## What the site's pages must provide

The tool finds everything through attributes; it knows nothing else about the
site.

| Attribute | On | Meaning |
| --- | --- | --- |
| `data-page="story"` | `<html>` | Names the page in exports |
| `data-section="<id>"` | any container | Groups feedback; the nearest one above a target is recorded |
| `data-id="<id>"` | any element holding prose or a label | Editable text. Unique within the page, and stable across builds: it is how an edit finds its element again |
| `data-value="<name>"` | a `<span>` inside a `data-id` element | A value that scripts fill in. Not editable; written as `{{name}}` |
| `data-flow="<id>"` | a container | Its direct children can be added to, removed and reordered |
| `data-component="<id>"` | a figure or a part of one | Can be annotated. Optional `data-label` (a readable name) and `data-source` (the file that draws it, recorded in exports; inherited from the nearest component above) |

Rules the tool relies on:

1. Scripts may rewrite what is *inside* a `[data-value]` span, and may add or
   remove classes and attributes on a `[data-id]` element, but must not
   rewrite the other text of a `[data-id]` element. If a figure redraws and
   brings a fresh element with the same `data-id`, the tool puts the
   reviewer's version back into it. The tool keeps the page's own
   `[data-value]` nodes when text is edited, so references held by scripts
   stay valid.
2. Inside a `[data-id]` element use only inline markup. `em`, `strong`, `a`,
   `i`, `b`, `sup`, `sub`, `code`, `abbr`, `span`, `br` and a few others
   survive an edit, with `href`, `class`, `title` and `data-value`; anything
   else is flattened to its text.
3. Every direct child of a `[data-flow]` should carry `data-id` or
   `data-component`. One that carries neither stays put and is known by its
   tag and position, which is less robust. Give `data-flow` a value; without
   one the flow is named `<section>-flow`.
4. Links between pages are relative and include `.html`
   (`explorer.html`, not `/explorer`), so that they work under `site/` in the
   built folder. `serve.mjs` also resolves extensionless paths; the built
   folder cannot.
5. All of the site's own URLs are relative. An absolute path such as
   `/data/x.json` would miss under `site/`.
6. Figures may mount late and may redraw: the tool watches for new
   `data-id`, `data-component` and `data-flow` nodes and re-applies edits to
   them.

A page with none of these attributes still loads and can be browsed, and
notes can be pinned to the page as a whole; the bar says that nothing on it
is editable.

## How it is put together

```
review/
  serve.mjs        local server: shell at /, public/ live under /site/
  build.mjs        writes review/dist/ for publishing
  lib/site.mjs     shared: page list, git revision, adding the agent tag
  shell/
    index.html     the shell page
    shell.js       bar, frame, panel, export/import; owns all stored state
    shell.css
    storage.js     localStorage, plus the artifact's database and downloads where present
    agent.js       loaded into each site page; does nothing unless the page is inside the shell
    core.js        logic with no DOM: notation, diff, flow ordering, checks, packets, merge
  fixtures/        a three-page stand-in site for the tests
  test/e2e.cjs     browser tests
tests/review.test.mjs   unit tests for core.js and lib/site.mjs
```

The shell holds the site in an `<iframe>` and the two talk only by
`postMessage`, never through the frame's document, so the tool does not
depend on sharing an origin with the page. The agent draws its outlines, pins
and toolbar in a shadow root attached to `<html>`, outside `<body>`, so the
site's styles and the tool's cannot touch each other, and adds one small
stylesheet that only applies while a review mode is on. All feedback lives in
the shell; the page is told what to show.

### Where feedback is stored

- **`localStorage`** (key `simpletemp-review:v1`) is the working copy, written
  on every change. It is per browser and per origin: the local server on
  another port, or the artifact, each have their own. Use Export and Import
  to move a review between them.
- **The artifact database**, when the artifact has the `db` and `user`
  capabilities, holds a second copy in a document only the signed-in
  reviewer can read. On opening, the newer of the two copies is used. Nothing
  is written there until the stored copy has been read from the server.
- If neither is available (some private-browsing modes, a sandbox without
  storage) the tool says so in a banner and keeps working in memory; export
  before closing.

Considered and not used: files written back into the repository by
`serve.mjs` (the artifact could not do the same, and two behaviours for one
tool is worse than one), and storing feedback in the page's URL (artifacts do
not allow query strings, and a review outgrows a URL quickly).

## Tests

```sh
node --test tests/review.test.mjs     # logic: 24 tests, no browser
node review/test/e2e.cjs              # browser: needs Playwright and Chromium installed
```

The browser tests copy `review/fixtures/` to a temporary folder and run the
same scenario twice: through `serve.mjs`, and against a folder made by
`build.mjs` behind a plain static server. They cover editing a paragraph that
holds a live value and a link, reload, structure (add, move, remove),
annotating at mobile width, export in both forms, clipboard, clear, import,
the page's text changing under an edit, an edit being implemented, an element
disappearing, a phone-sized shell, and loading the real `public/` site. They
use ports 8801 to 8804. Set `REVIEW_SHOTS=<folder>` to keep screenshots.

## Limits

- A paragraph can be added after any block of a flow, not before the first
  one. Add it after the first and move it up.
- Added blocks are paragraphs. Headings, lists and figures cannot be added in
  review; ask for them in a note.
- Figures and blocks without a `data-id` cannot be moved or removed; a
  paragraph can be moved past them.
- Text outside any `[data-flow]` can be edited but not added to, removed or
  reordered.
- Notes are text. There is no drawing, screenshot or attachment.
- A pin sits at a fraction of its target's box. If the figure's layout
  changes a great deal between builds the pin is on the right component but
  may not be on the same detail.
- Two people reviewing at once in separate browsers work on separate copies;
  merge them with Export and Import. Items with the same target are taken to
  be the same piece of feedback and the newer one wins.
- If a site script rewrites the static text of a `[data-id]` element while it
  is being edited, the edit wins until the next reload, when it will be
  flagged as not applied.
- Dark mode: the shell is light only. The site inside it follows its own
  setting.

## Not yet verified

- Running as a published artifact: loading `site/index.html` in a frame under
  the artifact's content policy, `localStorage` there, the `db`/`user` mirror
  and the `downloads` button. The same built folder passes the browser tests
  behind a plain static server.
- Touch editing on a real phone (on-screen keyboard, selection handles). The
  tests drive a phone-sized, touch-enabled Chromium, not a device.
- Browsers other than Chromium.
