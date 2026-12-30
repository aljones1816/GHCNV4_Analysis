# The story: how it is built

The story page (`public/index.html`) is an investigation told in order. Simple World's scientists open an archive of weather records in 2020 and ask whether their world is getting warmer. Each chapter begins from what the previous one left wrong, and a method is named only after the reader has seen why it is needed.

This file records what each scene shows, how a figure follows the text, what was checked before the copy was written, and what remains limited. The visual language (landmasses, station names, colours, type, chart conventions, header, footer, the Explorer and Methods pages) is unchanged.

## What was checked first

Before any copy was written, the simulation was audited to confirm that each experiment shows the problem it is meant to show, using the production model's own output. No change to the climate field, the records or any method was needed. The result is the evaluation matrix at the top of the comparison in [model/REPORT.md](model/REPORT.md), regenerated on every build. It lists, for each chapter, what is held fixed, the naive and the changed estimate, the metric, and both the favourable and the unfavourable result. The copy is written from it, so the results that do not flatter a method are in the story:

- Anomalies still let the average move when Northhaven joins, by 0.15 °C: they remove differences in climate, not sampling.
- Adjusting Hilltown improves the land record's change since 1950 and makes 1900–1949 worse.
- Weighting by area changes the 1995 answer by 0.04 °C in the reference run, and there the plain average happens to sit nearer the truth. The effect of weighting is shown with three labelled alternate runs.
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
| A thermometer tells a different story | Did Hilltown get colder, or did its thermometer change? | Scene, seven beats: one chart on a fixed time axis | Hilltown alone; Bramble; Farreach; differences between pairs; the step found from neighbours; the step that was put in; Hilltown adjusted (open: three views) | Estimated step, then the true step and the error; detection rate for small steps | "Homogenization" after the step is found; the true step only after the estimate |
| Whose thermometers count? | Does a crowd of stations deserve a crowd's say? | Scene, four beats: 1995 map with share bars | Dots; shares of the plain average against shares of land; grid, with dots drawn at the size of their say; empty cells hatched (open: either average) | Each landmass's share, both means | "Area weighting" after the grid; then three alternate runs on one axis |
| What about the empty space? | Is an unmeasured place unknown? | Grid slider that plays once; scene, six beats; map in three layers that plays once | Grid slides east. Hilltown withheld; neighbours linked by weight; estimate; reading put back; Westport, where no estimate is possible; open (any station). Observed, estimated, out of reach | Land mean for each grid offset; estimate, reading and miss; counts of cells and coverage | Each withheld reading only after its estimate. The generated field stays hidden |
| The missing majority | Who measured the sea? | Map with a year slider; plays once, with pause and replay | Routes, waypoints and buoys appear in order | Counts of stations, waypoints, buoys; ocean coverage | Nothing from the generated climate |
| How close did we get? | Does the record match the climate that was built in? | Chart with a reveal; table; pair of maps with a reveal | Estimate alone; known climate drawn in (button, or once as the chart scrolls past); optional lines, land and ocean separately, error view | Error since 1950 and before; what each step was worth, for all land; cell errors in 1995 | The known climate, here and nowhere earlier |
| Back on Earth | What is different with real data? | The existing Earth chart, then a table | Six decisions: what Simple World did, what SimpleTemp's Earth record does | Fitted change of the adjusted and unadjusted records, with period and versions | Where the Earth record does less: no homogenization of its own, no estimates for empty boxes |

At the end of each of the five method chapters, a panel headed "The record so far" redraws the record with that chapter's step applied, beside the version it replaces. These panels use estimates only. Recorded temperature and anomalies are never drawn on one axis, and the land, sea and combined records are labelled as estimates of different things.

## How a figure follows the text

A scene is a list of beats (short passages) and one figure. `public/js/scene.js` lays it out in one of three ways, chosen by measuring the window:

- **Anchored**: on a window at least 1001 px wide in which the whole figure fits, the figure stays beside the text and shows the state of whichever beat is at the middle of the window, in both directions.
- **Pinned**: on a phone (760 px wide or less), a compact version of the figure runs edge to edge and stays under the chapter bar while the beats scroll beneath it. It shows the state of the beat being read, in both directions, and a row of ticks on its lower edge shows how far through the scene the reader is. The figure keeps one height from the first beat to the last. Its controls move to the last beat, below the figure and within reach of a thumb; its caption and its table of numbers follow that beat. This layout is used only if at least 190 px of the screen is left under every scene's figure to read in.
- **Frames**: otherwise (a tablet, a short wide window, a phone too short for a pinned figure), every beat gets its own copy of the figure, fixed at that beat's state, between the sentence that sets it up and the observation that follows. The last beat holds the live figure with its controls.

The page uses one layout for all four scenes: if one figure cannot be pinned, none is.

The implementation directive asked that no sticky figure take the screen from the text on a phone. The pinned layout departs from the letter of that line and keeps its purpose: the figure is recomposed to be short (its title drops out, its readouts close up, its controls and caption leave it), and it is not pinned at all unless there is room to read under it. The gain is that a phone reader sees one figure change, as a desktop reader does, where frames showed twenty-two separate pictures.

### On a phone

Outside the scenes the phone layout follows the same idea: a figure is a band across the screen. A map runs edge to edge, a chart nearly so. A choice of several views is one control as wide as the screen. In each "record so far" panel the order is the sentence that sets the chart up, the chart, then what it shows. The table of what each step was worth becomes a list of steps, each with its three numbers under column heads given once.

All prose is always in the page. Nothing is hidden until a task is done, and no step requires a control.

### When scrolling and the reader's choices disagree

1. The beat decides. Arriving at a beat, from above or below, shows that beat's state.
2. A control may be used at any time. A choice made on a beat holds for as long as the reader stays on that beat, and scrolling to another beat lets the text take over again.
3. The last beat of a scene is open: it describes no fixed state. Choices made there are remembered and restored when the reader comes back. Scrolling up shows the earlier beats as written, and returning shows the reader's own choice again.
4. Animation that starts by itself plays once, the first time it is seen. It never restarts because of scrolling. The play button replays it, and pauses it.
5. The known climate in the last chapter is revealed by its button, or once when the chart is scrolled past. After that only the button changes it.

With reduced motion requested, every change is immediate and nothing plays by itself; the play buttons still step to the end state.

### Accessibility

Canvases carry a text alternative that names the state shown. Scroll-driven changes are not announced; a change made with a control is announced once through a status element in that figure. Frame copies contain no controls. Controls are at least 44 px tall. The chapter bar marks the current chapter with `aria-current` and anchors work without scripts once the page has loaded.

## What changed

- The page's chapters keep their anchors and order. Their text was rewritten as beats, in sentence case, and the "Try it", "Next", "What we found" prompts, the skip links and `/?show=all` are gone.
- `public/js/scene.js` is new: the scene layouts above, a tween, a player for year sliders, and first-view and scrolled-past triggers. No library was added.
- `public/js/draw.js` gained fades and reveals for existing marks, weighted links, a coverage strip under a chart, and a two-mark comparison chart.
- `public/js/story.js` was rewritten around scenes. It still computes nothing: every state reads a precomputed slice.
- `public/site.css`: the rules that held text back were removed; rules for scenes, the record panels and the chapter bar were added with the existing tokens.
- The chapter bar stays at the top and names the chapter in view.
- Tests: the check that every gated step could be reached is replaced by checks that each scene has a state for each beat, that controls exist only in live figures, that the record panels come in order, and that no copy before the last chapter quotes the known climate.

## Assumptions

- The narrator stands in 2020 and looks back through the archive. That is why a 1931 reading can be measured from a 1951–1980 average; the text says so where it first matters.
- "Usual" is each station's 1951–1980 mean for the same calendar month, as in the model.
- The reveal of the known climate is offered as a button and also happens once by scrolling, so a reader who never presses anything still reaches the comparison.

## Remaining limitations

- In frames layout a scene repeats its figure once for each beat. That keeps each sentence beside the picture it describes, at the cost of a long page, and a screen reader meets the figure's title once for each beat. Tablets and phones shorter than about 600 px read this way.
- In pinned layout the figure takes about half of a phone's screen, and up to six tenths in the weighting scene, while a scene is being read. The controls sit in the last beat, so a reader who wants to try something on an earlier beat has to scroll to the end of the scene.
- A phone held sideways is treated as a short tablet and gets frames.
- On a wide but short window (under about 700 px tall) the two tallest scenes, weighting and the withheld station, use frames because their figures do not fit.
- The homogenization shown is a teaching method with one constant per step. The story says it is not NOAA's algorithm and gives its detection limits, but shows only one station's step.
- The weighting chapter's three runs show how the two averages separate. Whether either is nearer the truth is left to the last chapter, where one comparison of trends is given.
- Withheld-station errors are reported as typical misses, not as an uncertainty interval. Simple World has no uncertainty estimate.
- Simple World's ships have no bias against its buoys, and report at fixed waypoints. The text says what is left out.
- The Earth record does no homogenization of its own and no interpolation; the published records it is compared with share most of its observations. The closing table and text say so.
