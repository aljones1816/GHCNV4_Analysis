# Simple World

Simple World is a simulated planet with a known temperature history, a
simulated network of weather stations, ships and buoys that observed it
imperfectly, and a reconstruction of its temperature record from those
observations. Because the planet's temperature is known everywhere, every step
of the reconstruction can be compared with the right answer.

It is the foundation of the story on the SimpleTemp site. This folder is the
whole model: about a thousand lines of Python that use numpy and nothing
else of their own. The anomalies, the gridding and the area-weighted averages
are done by the same functions that build SimpleTemp's record of Earth
(`scripts/ghcn_grid.py`, `scripts/regions.py`).

## Run it

From the repository root, with the pipeline's libraries installed
(`pip install -r requirements-pipeline.txt`):

```sh
python3 -m simpleworld                    # build the site's files: public/data/simpleworld*.json (about a minute)
python3 -m simpleworld --validate 6       # also run every scenario with 6 seeds each (several minutes)
python3 -m simpleworld --scenario flat    # print how one scenario's records did; writes nothing
python3 -m simpleworld --seed 7           # the canonical scenario with another seed
python3 -m simpleworld --tables out/      # the canonical world as CSV tables (add --scenario or --seed for another)
python3 -m unittest tests.test_simpleworld
```

`--tables` writes plain files for use outside the site: the stations, every
change made at them with its true size, every monthly reading beside the true
temperature and each non-climatic effect, the sea readings, the true
temperature of every grid box, and the yearly records beside the truth.

In Python:

```python
from simpleworld.config import scenario
from simpleworld.world import build
from simpleworld.reconstruct import reconstruct

world = build(scenario('canonical'))       # or scenario('cooling', seed=3)
results = reconstruct(world)
results['truth']['planet']                 # the known answer, year by year
results['series']['planet_filled']         # the reconstruction
results['scores']['planet_filled']         # how it did
```

## What is in it

| File | What it holds |
| --- | --- |
| `config.py` | Everything that defines a world: the landmasses, where people settle and when, the shipping lanes, every setting of the climate and of the observing network, the canonical scenario and six variations of it |
| `geography.py` | Land and sea, height, distances and areas on the sphere, the grids |
| `climate.py` | The temperature field: defined at every point and month |
| `network.py` | Stations and their histories; ships and buoys |
| `world.py` | Builds a world from a configuration |
| `homogenize.py` | Finds and removes steps in station records by comparing neighbours |
| `reconstruct.py` | Builds the records, the known answer, and the comparison |
| `story.py` | Picks the story's examples out of the generated history, by rule |
| `export.py` | Writes the site's files and the CSV tables |

## The planet

A sphere the size of Earth (radius 6,371 km), so that a distance in km means
what it means here. 23% of it is land: four continents named for their shapes
(Quadra, a rectangle; Trine, a triangle; Rhomba, a rhombus; Hexa, a hexagon),
an uninhabited polar cap in the south, and three small islands. Each is a
polygon whose sides are straight on a plain latitude-longitude chart. Heights
are a base level for each landmass plus a few smooth highlands.

The chart is only a picture. Areas and distances are always computed on the
sphere: a grid box's weight is the difference of the sines of its bounding
latitudes, and a 10° box at 85° is under a tenth of the size of one at the
equator.

The calendar has 150 years of 12 months. Years are numbered from 1 and are
not Earth's years.

## The temperature

Not a physical model. There is no atmosphere, no ocean circulation, no
radiation. It is a statistical field built to have the features that make a
temperature record hard to construct, and to be known exactly:

```
temperature(place, month) = reference climatology     fixed for each place and calendar month
                          + long-term signal          one curve for the planet × a fixed pattern
                          + slow variability          lasts years, reaches thousands of km
                          + weather                   lasts a month or two, reaches hundreds of km
```

**Reference climatology.** Annual mean falls from 27 °C at the equator by
40 °C × sin²(latitude). The seasonal cycle is a cosine whose size grows with
sin(latitude), so the hemispheres have opposite seasons and the equator has
none; it is four times larger over land (±18 °C at the pole) than at sea, and
peaks a month and a half later at sea. Land cools by 6.5 °C per km of height.
The sea does not go below −1.8 °C. A fixed smooth random field adds lasting
differences between regions (1.2 °C on land, 0.6 °C at sea, one standard
deviation).

**Long-term signal.** A curve giving the change in the planet's mean
temperature since year 1, defined by a few points joined by straight lines
(canonical: 0, +0.15, +0.5 and +1.3 °C at years 1, 60, 100 and 150). It is
multiplied by a fixed pattern that is larger over land, larger towards the
poles (more in the north), and varies smoothly from region to region. The
pattern is scaled to average exactly 1 over the planet, so the curve *is* the
change in the planet's mean.

**Slow variability and weather.** Each is a random field with variance 1 at
every point, multiplied by a size that depends on the surface. A field is a
sum of smooth bumps, `exp(-d² / 2L²)`, centred on points spread evenly over
the sphere, each bump's strength following its own AR(1) series. The
correlation between two places then falls with distance as `exp(-(d / 2L)²)`.
Slow variability has L = 2,000 km and a month-to-month persistence of 0.93
(0.45 °C on land, 0.40 °C at sea). Weather has L = 700 km and persistence
0.30 (0.9 °C on land at the equator rising to 2.2 °C at the poles; 0.25 °C at
sea).

**Local weather.** A station also feels 0.2 °C of variation that no neighbour
shares. It is real air temperature at that spot, and it averages out of any
area.

### Land and sea are different quantities

Over land the field is the temperature of the air near the ground. Over sea
it is the temperature of the sea surface. The "surface temperature of the
planet" is the area-weighted combination of the two, as in the published
records of Earth. They are modelled as related fields: the same random
patterns with different sizes, with the sea varying much less from month to
month. The air over the sea is not modelled, sea ice is not modelled (polar
seas sit at freezing in the climatology and their anomalies vary like any
other sea), and coasts have no effect on either.

## The known answer

The field is evaluated on a 2° grid (16,200 boxes). The true temperature of
the land and of the sea in each 10° box is the area-weighted mean of its 2°
boxes of that surface. From those:

- the true mean temperature of all land, of all sea, and of the planet, month
  by month;
- the same as anomalies from the reference period (years 111 to 140), which
  is how every reconstruction is expressed.

A record is always compared with the truth for its own surface: a land record
with all land (including the unobserved polar cap), an ocean record with all
sea, a combined record with the planet.

## The observing network

**Stations.** People settle in thirteen regions, each from a given year. A
region's first station opens with it; the rest follow over the decades. Three
in four new stations open near an existing one (about 150 km away), so
settlement clusters. 22% of stations later close. The canonical world has 267
stations in all, 223 reporting at the peak, and large areas with none.

What a station records is the sum of parts that the model keeps separate:

```
recorded = field at the station's location     the underlying climate
         + local weather
         + site effect                         height and exposure of the site; a growing town
         + instrument effect                   the bias of the instrument in use
         + measurement noise                   0.15 °C early, 0.08 °C late, per monthly mean
         (missing in some months)
```

- **Moves.** About 0.9 per station per century. The new site differs in
  height (90 m, one standard deviation) and exposure (−0.10 ± 0.25 °C).
- **A change of instrument.** Every station open at the time changes once,
  at its own date between years 78 and 91 (191 of the 267). The new instrument reads −0.30 ± 0.12 °C against
  the old.
- **Growing towns.** 12% of stations warm slowly for a local reason
  (0.8 ± 0.3 °C per century).
- **Missing months.** 1 to 6% of months at random, plus outages of 3 to 24
  months about twice a century.
- **Station histories.** 60% of the moves and instrument changes are
  documented. The reconstruction may use those dates. It never sees the sizes.

Every change is listed with its true size, so an estimated correction can be
compared with what actually happened. A move changes what a station records.
It does not change the climate field.

**The sea.** Ships take readings along eleven lanes that open between years 8
and 104, more often as the decades pass. A 2° box of sea stands in for a
station, as it does in SimpleTemp's check on Earth's ocean record. Readings
are made with buckets (which read 0.35 °C cold) and later at engine intakes
(0.15 °C warm); the fleet changes over between years 70 and 85. From year 100
to 130, 1,500 moored buoys are placed evenly over the sea and read without
bias. The sea is under 25% observed before the buoys and about 90% after.

## The reconstruction

1. **Anomalies** (`scripts.ghcn_grid.station_anomalies`). Each reading minus
   its station's own mean for that calendar month over years 111 to 140. A
   station needs 15 of the 30 years, month by month. In the canonical world
   219 of the 267 stations qualify; the first station ever opened closed in
   year 72 and does not.
2. **Homogenization** (`homogenize.py`). A simplified pairwise method, after
   Menne and Williams (2009): yearly differences between a station and its
   best-matched neighbours; steps found in them with the standard normal
   homogeneity test; each step given to the station that shows it against
   most neighbours; the size measured as the median over the neighbours.
   Documented changes are measured and removed at their recorded dates. It
   does not look for slow drifts, and a station with fewer than two usable
   neighbours is left alone.
3. **Gridding** (`scripts.ghcn_grid.grid_release`). Stations are averaged
   into 10° boxes.
4. **Estimating empty boxes** (`scripts.story_data.fill_field`). A box with
   no stations takes the distance-weighted mean of the nearest eight observed
   boxes within 1,200 km. A box with none in reach stays empty.
5. **The sea.** The fleet's biases are estimated from box-months measured by
   two methods at once, with buoys as the reference. Then steps 1, 3 and 4.
6. **Averaging** (`scripts.regions.regional_mean`). Boxes are weighted by
   area, each hemisphere on its own and then combined, as for Earth. A box
   with both land and sea counts each by the area it covers.

The site's story is told with the canonical world, seed 1816.

## What the comparison shows

For the canonical world (yearly anomalies; error is root mean square against
the truth for the same surface; trends are in °C per century):

| Record | Error, °C | Trend | True trend |
| --- | --- | --- | --- |
| Plain average of station readings | 0.50 | +0.64 | +1.25 |
| Plain average of station anomalies | 0.34 | +0.86 | +1.25 |
| Land, gridded and area-weighted | 0.40 | +0.71 | +1.25 |
| Land, homogenized | 0.28 | +0.99 | +1.25 |
| Land, homogenized, empty boxes estimated | 0.27 | +0.98 | +1.25 |
| Sea, as measured | 0.33 | +1.49 | +0.94 |
| Sea, fleet biases corrected | 0.10 | +0.94 | +0.94 |
| Planet, nothing corrected | 0.19 | +0.98 | +0.99 |
| Planet, corrected, empty boxes estimated | 0.14 | +0.81 | +0.99 |

Records of one surface are scored over the same years, those in which all of
them have a value (land and planet from year 14, sea from year
18), so that the rows can be compared. Each record's score over
its own years is in the files as well.

These are the results as they came out. The method was developed while
running this world, so this world is not an independent test of it; the
other seeds (`--validate`) were first run after the method was finished.
Things worth noticing:

- Gridding makes the land record slightly worse than a plain average of
  anomalies here. Averaging each hemisphere by area gives the first southern
  station, Torcrest, 35% of the land record from year 14 to
  year 29, when it is the only one south of the equator. Its record has an
  undocumented move that nothing is near enough to reveal. From year
  30 gridding is slightly ahead.
- `story.lone_station` measures that by running the reconstruction twice
  more. The planet's record is 0.14 °C from the truth as published,
  0.08 °C with that one station's faults taken out of its readings, and
  0.11 °C with every station's change of instrument taken out instead. So the
  early warm bias is first this station and second the change of instrument,
  which neighbours share and so cannot reveal.
- Homogenization finds 235 of the 381 true changes with the help of station
  histories, and 109 without them. It cannot help an isolated station, and
  8 of its 20 false alarms are at stations in growing towns.
- The uncorrected planet record has almost exactly the right trend. That is
  an accident: the land instruments' cold bias and the fleet's warm one
  cancel. Its year-by-year error is larger than the corrected record's.
- Estimating empty boxes helps a little on land and a little for the planet.

## Scenarios

Each is the canonical configuration with a few settings changed. Scenarios
that change the climate keep the same stations and the same weather;
scenarios that change the network keep the same climate.

| Name | What differs |
| --- | --- |
| `canonical` | A warming world: +1.3 °C over 150 years, faster later |
| `flat` | No long-term change |
| `cooling` | The canonical signal with its sign reversed |
| `regional` | The signal's regional pattern is eight times stronger: some regions cool while the planet warms |
| `sparse` | A quarter of the stations, in four regions of the Northern Hemisphere only |
| `breaks` | Nearly three times as many moves, nearly twice as large; an instrument change twice as large |
| `rough` | Weather correlated over 350 km instead of 700, and four times the local variation |

`python3 -m simpleworld --validate N` runs each with N seeds and writes the
mean and worst error of every record to
`public/data/simpleworld-validation.json`, which the site's methods page
quotes.

In the `sparse` world no station in the Southern Hemisphere ever reports. The
averaging will not report a value for a hemisphere with no measurement in it,
so the land-only records have no value there unless estimated boxes reach
across the equator, which depends on the seed. The planet's record still
exists, because the sea is measured in both hemispheres. The validation file
gives, for each record, the number of runs in which it had a value (`runs`);
its means are over those runs only.

## Reproducibility

A world is a function of its configuration. Each part (weather, slow
variability, station sites, events, noise, missing months, ships, buoys) draws
from its own random stream, seeded by the configuration's seed and the name of
the part. The files the site reads carry a fingerprint, a hash of the
configuration, the geography and `MODEL_VERSION`; a test rebuilds the
canonical world and checks that the published numbers are the ones this code
makes. The pipeline pins its numpy version, and the model's random numbers
depend on it.

## Limits

- The climate is a statistical field. Nothing in it follows from physics, and
  nothing about Earth's climate should be concluded from it.
- Variability does not depend on the season, and its reach does not depend on
  place or direction. On Earth both do.
- Correlation falls off with distance as a Gaussian, faster at long range
  than Earth's.
- Land and sea temperatures are the same random patterns at different sizes.
- Biases are constants. On Earth an instrument's bias depends on season,
  place and weather, which is much of why real corrections carry uncertainty.
  The fleet's biases are recovered almost exactly here for that reason, and
  that should not be read as a claim about Earth.
- Buoys are moored. Real ones mostly drift.
- The homogenization is a sketch of the method, not NOAA's algorithm.
- One planet, one history. The validation runs vary the random numbers, not
  the geography.

## Where the idea comes from

Testing a method of analysis on simulated observations of a known truth is an
established practice. In meteorology it is called an observing system
simulation experiment; in climatology the same idea underlies benchmark
studies of homogenization (Williams, Menne and Thorne 2012; Venema et al.
2012) and "pseudo-proxy" tests of climate reconstructions. Simple World is a
small, readable instance of it built for teaching. The full references are on
the site's Methods & sources page.
