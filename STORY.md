# The story: how it is built

The story page (`public/index.html`) is an investigation told in order. Simple World's scientists open an archive of weather records in 2020 and ask whether their world is getting warmer. Each chapter begins from what the previous one left wrong, and a method is named only after the reader has seen why it is needed.

This file records what each scene shows, how a figure follows the text, what was checked before the copy was written, and what remains limited. The visual language (landmasses, station names, colours, type, chart conventions, header, footer, the Explorer and Methods pages) is unchanged.

## What was checked first

Before any copy was written, the simulation was audited to confirm that each experiment shows the problem it is meant to show, using the production model's own output. No change to the climate field, the records or any method was needed. The result is the evaluation matrix at the top of the comparison in [model/REPORT.md](model/REPORT.md), regenerated on every build. It lists, for each chapter, what is held fixed, the naive and the changed estimate, the metric, and both the favourable and the unfavourable result. The copy is written from it, so the results that do not flatter a method are in the story:

- Anomalies still let the average move when Northhaven joins, by 0.15 °C: they remove differences in climate, not sampling.
- Adjusting Hilltown improves the land record's change since 1950 and makes 1900–1949 worse.
- Weighting by area changes the 1995 answer by 0.04 °C in the reference run, and there the plain average happens to sit nearer the truth. The chapter says in two sentences why the change is small here and why that does not make the step unnecessary; three labelled alternate runs, in a disclosure headed "When does weighting matter?", show how the effect grows with the unevenness of the change.
- Seven stations cannot be estimated from neighbours in 1995, and eight never can. Over a quarter of the land stays out of reach, and it was warmer than the land that could be estimated.
- The record before 1950 runs warm, because of area nobody observed, which no method here recovers.
- On land since 1950, the plain station average is as close to the truth as the spatial estimate.

Model version 1.2.0 publishes a few more slices for the new figures (listed in [model/README.md](model/README.md)). Every value published before is byte-for-byte the same.

## Scene specification

Truth (the generated climate) appears in three places only, each announced: the size of Hilltown's step after it has been estimated; the pattern of change put into the three alternate runs, which is an input and is drawn without numbers; and the last chapter.

| Chapter | Question it opens on | Mechanism | Steps of the figure | Numbers shown | Revealed, and when |
|---|---|---|---|---|---|
| Opening | Is our world getting warmer? | Map with a year slider; plays once when first seen, with pause and replay | Stations appear as they open, 1900–2020 | Year | Nothing: no temperatures |
| A colder place enters the record | Why did the average fall in 1931? | Scene, five beats: map, four bars and one average | Three stations; Northhaven arrives; each station's usual marked; bars re-measured from their own usual; open (include or leave out Northhaven, either scale) | Station values, the average with three and with four stations | The term "temperature anomaly", after the fourth beat |
| A thermometer tells a different story | Did Hilltown get colder, or did its thermometer change? | Scene, six beats: one chart on a fixed time axis | Hilltown alone; Bramble and Farreach; differences between pairs; the step found from neighbours; the step that was put in; Hilltown adjusted (open: three views) | Estimated step, then the true step and the error; the range between neighbours and the detection rate for small steps, in a disclosure | "Homogenization" after the step is found; the true step only after the estimate |
| Whose thermometers count? | Does a crowd of stations deserve a crowd's say? | Scene, four beats: 1995 map with share bars | Dots; shares of the plain average against shares of land; grid, with dots drawn at the size of their say; empty cells hatched (open: either average) | Each landmass's share, both means; a legend entry for dot size once the dots are resized | "Area weighting" after the grid. The three alternate runs on one axis are optional, in a disclosure |
| What about the empty space? | Is an unmeasured place unknown? | Grid slider that plays once, its interpretation held until it has; scene, five beats; map in three layers that plays once | Grid slides east. Hilltown withheld; neighbours linked by weight, with their estimate; reading put back; Westport, where no estimate is possible; open (any station, chosen from the list or by tapping the map). Observed, estimated, out of reach | Land mean for each grid offset; estimate, reading and miss; counts of cells and coverage, on the 10° grid only. Radii, neighbour weights and whole-record misses are in a disclosure | Each withheld reading only after its estimate. The generated field stays hidden |
| The missing majority | Who measured the sea? | Map with a year slider; plays once, with pause and replay | Routes, waypoints and buoys appear in order | Counts of stations, waypoints, buoys; ocean coverage | Nothing from the generated climate |
| How close did we get? | Does the record match the climate that was built in? | Chart with a reveal; then, in two disclosures, a table and a pair of maps with a reveal | Estimate alone; known climate drawn in (button, or once as the chart reaches the top of the window); optional lines, land and ocean separately, error view | The typical miss since 1950, set large below the chart and shown only once the known climate is; error since 1950 and before; the comparison of the two averages in the polar run; in the disclosures, what each step was worth for all land, and cell errors in 1995 | The known climate, here and nowhere earlier |
| Back on Earth | What is different with real data? | The existing Earth chart, the two steps not repeated on Earth stated in a paragraph, then a table in a disclosure | Six decisions: what Simple World did, what SimpleTemp's Earth record does | Fitted change of the adjusted and unadjusted records, with period and versions | Where the Earth record does less: no homogenization of its own, no estimates for empty boxes |

At the end of each of the five method chapters, a panel headed "The record so far" redraws the record with that chapter's step applied, beside the version it replaces. The weighting and interpolation panels lead with one small chart of how much of the land the record describes, the checkpoint that matters at that point, and keep the before-and-after lines in a disclosure. Each panel says what the step gained and what is still unresolved, and ends on the question the next chapter takes up; where the line barely moves, the panel says so in the disclosure and does not draw the chart large. The interpolation panel's two coverage lines are on different grids (occupied 20° cells, and a spatial estimate on 10° cells), and a note under the chart separates that from the effect of estimating between stations. Where a chapter has an "On Earth" aside it comes before the panel, so the panel's last sentence leads into the next chapter. These panels use estimates only. Recorded temperature and anomalies are never drawn on one axis, and the land, sea and combined records are labelled as estimates of different things.

## How a figure follows the text

A scene is a list of beats (short passages) and one figure. `public/js/scene.js` lays it out in one of two ways, chosen for each scene by measuring the window:

- **Anchored**: on a window at least 1001 px wide in which the whole figure fits, the figure stays beside the text. A beat is as tall as its text, with 44–72 px between beats (up to 104 px before a withheld answer is shown); no beat is stretched to fill the window. The beat whose first line has risen to the reading line, 56% of the way down the window, is the current one, marked by a rule in the accent colour beside it, and the figure shows its state. Going back, a beat stays current until it has dropped 40 px below the line, so a small movement of the page does not flicker between two states. Where the text beside a tall figure is short, the line sits lower (never below 78%) so that the last state is on show before the figure leaves with the scene. A figure still arriving from below the window does not change until at least 85% of it is in view; states that went by meanwhile are then played in turn, not skipped. A figure a little too tall for a short window has its drawing made up to 18% shallower before the scene gives up on this layout.
- **Inline**: everywhere else (phones in either orientation, tablets, short or narrow windows), nothing is sticky. The beats are gathered into events, two or three to a scene, and each event has one compact figure in the flow of the text: the sentence that sets it up, the figure, then what it showed. A figure keeps only the parts its event needs (the anomaly scene shows the map for Northhaven's arrival and the bars for the change of scale, never both). It opens on the state the reader last saw, plays its change once when it is first mostly in view, and offers Replay. A sentence under a figure that describes one more change (the reveal of Hilltown's reading, the step that was put in) makes that change when it is scrolled up to. The scene's last event holds the working figure with its controls, caption and table of numbers. Using a control while that figure is still playing ends the sequence and keeps the reader's choice.

The groups are declared beside the states in `public/js/story.js` (`*_GROUPS`).

### On a phone

Outside the scenes the phone layout follows the same idea: a figure is a band across the screen. A map runs edge to edge, a chart nearly so. A choice of several views is one control as wide as the screen. In each "record so far" panel the order is the sentence that sets the chart up, the chart, then what it shows. The table of what each step was worth becomes a list of steps, each with its three numbers under column heads given once.

All prose is always in the page, and no step requires a control. Nothing is hidden on a phone until a task is done.

### When scrolling and the reader's choices disagree

1. The beat decides. Arriving at a beat, from above or below, shows that beat's state.
2. A control may be used at any time. A choice made on a beat holds for as long as the reader stays on that beat, and scrolling to another beat lets the text take over again.
3. The last beat of a scene is open: it describes no fixed state. Choices made there are remembered and restored when the reader comes back. Scrolling up shows the earlier beats as written, and returning shows the reader's own choice again.
4. Animation that starts by itself plays once, the first time it is seen. It never restarts because of scrolling. The play button replays it, and pauses it.
5. The known climate in the last chapter is revealed by its button, or once when the chart reaches the top of the window, while it is still on screen to be watched. After that only the button changes it. The typical miss below the chart follows the same state.
6. A passage that interprets a demonstration comes after it. Below a figure that is true by position. Beside a figure (the grid, on a wide window) the passage is held back until the figure has played through, a control has been used, or the reader has scrolled on. It is never held on a phone or with reduced motion, and it is always in the page for a screen reader.

With reduced motion requested, every change is immediate and nothing plays by itself: an inline figure opens on the end state of its event, without Replay, and the play buttons still step to the end state.

### Accessibility

Canvases carry a text alternative that names the state shown. Scroll-driven changes are not announced; a change made with a control is announced once through a status element in that figure. A figure copied for one event contains no controls. Controls are at least 44 px tall, and on a phone at least 44 px wide. A station can be withheld by tapping the map or, with the keyboard, from the list beside it. The chapter bar marks the current chapter with `aria-current` and anchors work without scripts once the page has loaded.

## What changed

- The page's chapters keep their anchors and order. Their text was rewritten as beats, in sentence case, and the "Try it", "Next", "What we found" prompts, the skip links and `/?show=all` are gone.
- `public/js/scene.js` is new: the scene layouts above (anchored and inline; the earlier pinned and frame-per-beat layouts are gone), a tween, a player for year sliders, and first-view and scrolled-past triggers. No library was added.
- `public/js/draw.js` gained fades and reveals for existing marks, weighted links, a coverage strip under a chart, and a two-mark comparison chart.
- `public/js/story.js` was rewritten around scenes. It still computes nothing: every state reads a precomputed slice.
- `public/site.css`: the rules that held text back were removed; rules for scenes, the record panels and the chapter bar were added with the existing tokens.
- The chapter bar stays at the top and names the chapter in view.
- An editorial pass then cut the main narrative by about a seventh (the weighting chapter by a third) without removing a qualification: each demonstration is set up as a question and interpreted after it; method detail (neighbour distances and weights, the fitted radius, whole-record misses, the month and season of Hilltown's step, detection limits) moved to captions and disclosures; the three alternate weighting runs became optional; and the last chapter gives the typical miss room of its own.
- Tests: the check that every gated step could be reached is replaced by checks that each scene has a state for each beat, that controls exist only in live figures, that the record panels come in order, and that no copy before the last chapter quotes the known climate.

## Assumptions

- The narrator stands in 2020 and looks back through the archive. That is why a 1931 reading can be measured from a 1951–1980 average; the text says so where it first matters.
- "Usual" is each station's 1951–1980 mean for the same calendar month, as in the model.
- The reveal of the known climate is offered as a button and also happens once by scrolling, so a reader who never presses anything still reaches the comparison.

## Remaining limitations

- Inline, a scene shows two or three figures where a desktop reader sees one figure change. Each is a crop of the same figure, so a screen reader meets its title once for each event.
- The inline sequences are timed, not scrubbed: a figure plays its change over one to three seconds when it comes into view. A reader who scrolls past quickly sees the end state on the way back, and Replay shows the change again.
- Anchored, the beats of a scene are short, so several can be on screen at once and a fast scroll passes through states quickly. The marker beside the text shows which one the figure is showing.
- On a wide but short window (under about 750 px tall) the weighting scene, whose figure is the tallest, is laid out inline. Its figures then sit in the text column with empty space to their right.
- With a figure's table of numbers opened, an anchored figure can be taller than the window until the table is closed.
- Layout and interaction were tested in Chromium at phone, tablet and desktop sizes with touch emulation, not on physical devices or in WebKit.
- The homogenization shown is a teaching method with one constant per step. The story says it is not NOAA's algorithm and gives its detection limits, but shows only one station's step.
- The weighting chapter's three runs, now optional, show how the two averages separate. Whether either is nearer the truth is left to the last chapter, where one comparison of trends is given.
- Withheld-station errors are reported as typical misses, not as an uncertainty interval. Simple World has no uncertainty estimate.
- Simple World's ships have no bias against its buoys, and report at fixed waypoints. The text says what is left out.
- The Earth record does no homogenization of its own and no interpolation; the published records it is compared with share most of its observations. The closing table and text say so.
