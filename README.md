# London Commute Map

[![CI](https://github.com/Ramy3077/london-commute-map/actions/workflows/ci.yml/badge.svg)](https://github.com/Ramy3077/london-commute-map/actions/workflows/ci.yml)

Ships pre-built for 4 destinations (Liverpool Street, King's Cross St Pancras, Canary Wharf, Paddington); to rebuild for yours, add it to `DESTINATIONS` in `config.py` and run `uv run build.py --dest your-id` (see [Rebuild for your own destination](#rebuild-for-your-own-destination)).

A map of how long a door-to-desk commute to a London station takes from across the city, with a direct-only view for single-seat rides, and a shared view that answers "where can we both live?" for two or three people.

**Live: https://web-production-62771.up.railway.app**

![London Commute Map](docs/screenshot.png)

## What the map shows

- **Colour bands** are door-to-desk public transport time to the star (the destination you pick in the dropdown), including the walk at both ends, for a journey arriving at 09:00 on a weekday. Yellow is the shortest, dark purple the longest. Areas beyond 70 minutes are left unshaded, and the colour is clipped to the postcode districts the build covers rather than ending in a rectangle.
- **Direct only** recolours the map by the best single-seat ride: one tube, rail or bus leg with no changes, walking allowed at either end. Areas with no such ride are faded. It is the view to use when strikes or delays make changes risky.
- **Stations** are drawn with their TfL zone and lines.
- **Districts** are ranked by commute time, with links out to SpareRoom and OpenRent searches for that postcode district. The project holds no rent or listing data; bring your own.

## Living together: where can we all live?

![Shared view](docs/shared.png)

_Taken without the OpenStreetMap basemap, which appears under the shading on the live page._

Pick **Living together**, choose a destination for each of two or three people, and set how many days a week each goes in. Every district gets each person's own door-to-desk time, and the list can be ranked three ways:

| Ranking | What it does |
|---|---|
| **Shortest total** | Adds up everyone's travel for a whole week, there and back, and puts the lowest total first. |
| **Fairest split** | Puts the smallest gap between weekly travel times first, skipping districts that add more than 15 minutes to the best possible average trip. Without that rule, places equally far from everything would win. |
| **Time limit** | Keeps only districts where every person's trip is at or under the limit, then puts the lowest weekly total first. Days do not affect who is over the limit. |

- Equal scores share a rank, shown as `=3`. Ties are ordered by the other measure (gap or total), then the longest trip, then postcode.
- **Nowhere is quicker for both of you** marks a district that no other district beats: anywhere faster for one of you is slower for the other.
- **Pin** up to three districts to compare them side by side, with the trade in minutes for each person.
- **Copy link** shares the whole view. The address holds people, days, ranking, limit, route type and pins, for example `#shared=kings-cross:3,canary-wharf:5&rank=cap&max=40&route=direct&pin=E3,N1`. Map position is not included. Old `#kings-cross` links still work.
- **Keyboard:** the first Tab offers a jump to the list, where up, down, Home and End move between districts, Enter shows one on the map, and Tab reaches Pin and the listing links. Every district that qualifies on the map is also in the list.
- **Colours** are viridis, whose lightness falls steadily, so the order survives colour blindness and greyscale. People are told apart by letter as well as colour.

### Limits of the shared view

- **One number per district.** The data that ships has a median time per postcode district, not per street, so shared mode colours whole districts. Times vary inside a district, so check the exact address.
- **The way home is assumed to take as long as the way in.** Only a 09:00 arrival is sampled.
- **Unsampled areas are left clear.** Small City and West End districts with no hex centre in them have no time. Districts cut off by the edge of the map are shaded only where they were sampled, and say so.
- **Some district labels are postcode sectors.** The shipped data has 28 codes such as `E49`, which are really sector `E4 9`. The page now labels them that way and searches listings for `E4`. `build.py` is fixed, but `data/` has not been rebuilt.
- **Three districts are less certain, and say so.** The postcode lookup and the district outlines come from different sources, and in E20, N13 and N15 they disagree about a quarter or more of the sample points. N15's times to Liverpool Street and King's Cross probably read a few minutes slow, because three of its eight points are in Tottenham and Palmers Green. E20's points are around the Olympic Park, so its outline, not its time, looks out of date. This is separate from the sector bug, so a rebuild may not change it.
- **Direct only** uses the median over the parts of a district that have a direct ride. A badge warns when that is under half of it.

## Fair Ground: where should we all meet?

![Fair Ground](docs/fairground.webp)

`fairground.html` takes the stations two to eight friends are coming from and finds where to meet. Everyone's light runs out along the lines at once, and the first station all of it reaches is the fairest place. Drag anyone to another station and the answer follows.

- **Fairest** is the shortest longest journey, then the least total. **Least total** adds everyone's minutes.
- **Good places** are shown as equals. Up to four, at least 1.2 km apart, come within three minutes of the best, because the estimates can't separate anything closer. When only one or two do, **Next best** lists up to three more.
- **The link** holds stations, for example `#at=brixton,stratford&by=total`. Names are added only if you type them in for sharing, and never appear in the address bar.
- **People** differ by letter and shape as well as colour. The eight colours were chosen by search to stay apart under three kinds of colour blindness, and a test holds that.

### Does it beat a simple rule?

Yes. Random groups chose between 24 places, and TfL's own times decided who was right. The model had never seen any of these journeys. "Added" is how many minutes longer the longest journey was than at the truly fairest place. Brackets are 95% ranges.

| Groups of 2 to 8 | Picks the fairest | Within 3 minutes of it | Added, on average |
|---|---|---|---|
| **Fair Ground** | **47%** (32 to 65) | **75%** (57 to 89) | **2.2 min** (1.2 to 3.4) |
| Nearest to whoever is furthest away | 14% (6 to 28) | 28% (16 to 48) | 6.8 (4.4 to 9.5) |
| Nearest the middle | 12% (6 to 20) | 25% (14 to 38) | 7.5 (5.8 to 10.6) |
| Always Liverpool Street | 9% (0 to 30) | 26% (1 to 52) | 6.4 (4.4 to 9.2) |
| Always Tottenham Court Road, the best fixed answer with hindsight | 10% (0 to 28) | 29% (7 to 45) | 6.3 (5.1 to 8.4) |

| By size | Picks the fairest | Within 3 minutes | Added |
|---|---|---|---|
| 2 to 3 people | 58% | 82% | 1.6 min |
| 4 to 8 people | 41% | 73% | 2.4 min |

A fitted straight line picks the same places as "nearest to whoever is furthest away". The first version, which had real times to only four stations, lost to always answering Liverpool Street. On that same four-way choice, this one picks the fairest 74% of the time against 63%, and adds 0.7 minutes against 1.6. For groups of four or more that lead (70% against 63%) could still be chance.

### Does it work when friends actually meet?

**On a Friday evening, yes: as well as on a Monday morning. On a Saturday with engineering works it does worse, with no clear lead over the simplest rules.** The model only ever learned Monday mornings and was not changed for this. The 23 homes and 16 places were fixed before any of these times were fetched. Brackets are 95% ranges.

| Groups of 2 to 8, choosing between 16 places | Friday, arriving 19:30 | Monday, arriving 09:00 |
|---|---|---|
| **Fair Ground** picks the fairest | **45%** (25 to 64) | 41% (28 to 62) |
| **Fair Ground** within 3 minutes of it | **73%** (53 to 87) | 68% (53 to 86) |
| **Fair Ground** adds, on average | **2.2 min** (1.2 to 4.0) | 2.4 min (1.4 to 3.5) |
| Nearest the middle: fairest, within 3, added | 23%, 43%, 6.0 min | 23%, 40%, 5.9 min |
| Nearest to whoever is furthest away | 19%, 40%, 5.7 min | 21%, 37%, 5.6 min |
| Always Liverpool Street | 14%, 29%, 6.8 min | 21%, 39%, 5.3 min |
| Always Tottenham Court Road, best with hindsight | 11%, 33%, 6.4 min | 12%, 36%, 5.3 min |
| One journey: average error, within 5 minutes | 3.2 min, 83% | 3.1 min, 84% |

On Friday its lead over every simple rule is larger than chance for coming within three minutes and for minutes added. For picking the very fairest, the lead over the place nearest the middle could be chance.

| Stress test: Saturday 30 January 2027, arriving 14:00 | Fairest | Within 3 minutes | Added |
|---|---|---|---|
| **Fair Ground** | 36% (17 to 59) | 57% (31 to 86) | 5.1 min (1.4 to 9.4) |
| Nearest to whoever is furthest away | 20% | 39% | 5.3 |
| Nearest the middle | 22% | 40% | 5.8 |

That Saturday had the fewest closures of the four checked, but the Central, Piccadilly, Mildmay and Waterloo & City lines still had planned work. It is one disrupted day, not a typical Saturday. Journeys ran 3.2 minutes over the estimate on average, and the page's range for the longest journey held 58% of the time, against 80% on the Friday and 90% on the Monday, whose times it was set from. The page knows nothing about closures.

The page's times stay weekday-morning ones, and it says so. On the learning journeys, Friday was 0.4 minutes quicker than the model on average, so an evening version would change nothing worth showing. One Friday and one Saturday were tested. Ordinary Saturdays, Sundays, late nights and last trains weren't.

### Is the detailed model worth having?

For the times, yes. For the choice, no. A plain version uses the same rail map and trains with five averages for all of London: minutes a stop, a kilometre, a change, a kilometre on foot, and to set out.

| Same test, groups of 2 to 8 | Fitted in detail | Five averages |
|---|---|---|
| Picks the fairest | 47% | 53% |
| Within 3 minutes of it | 75% | 78% |
| Added, on average | 2.2 min | 1.7 min |
| Average error of one journey | **3.1 min** | 3.7 min |
| One journey within 5 minutes | **83%** | 76% |

The differences in the first three rows could be chance, so the rail map is what beats the simple rules. The page prints everyone's minutes, though, and the detailed fit gets those closer. It was also closer on the learning journeys, a quarter set aside at a time: 3.0 minutes against 3.9. That is why it stays.

### Where its times come from

They are **estimates** for a weekday arrival at 09:00. The page says so beside the answer.

- `scripts/fetch_tfl_times.py` asked TfL's journey planner for the 1,750 journeys in `scripts/tfl_plan.json`, arriving on Monday 11 January 2027. The replies are in `data/raw/`.
- `scripts/build_network.mjs` learns from 1,026 of them. TfL lines follow TfL's own order of stations ([tfl-ts](https://www.npmjs.com/package/tfl-ts), MIT). National Rail trains are the ones TfL offered in its answers. Waits, changes, walks and buses are fitted.
- `scripts/fetch_tfl_times.py --out-of-hours` fetched another 1,750, for Friday 15 and Saturday 30 January 2027. They are only used to test, never to learn from.
- `scripts/compare_rules.mjs` runs the test on the other 724: 26 homes to 24 places, and 100 random pairs. No learning journey starts at a test home or touches eight of the 24 places. Every modelling choice was made, and committed, before this set was opened.

| Journey times | Average error | Within 5 minutes |
|---|---|---|
| Learning journeys, a quarter set aside at a time | 3.0 min | 85% |
| Test journeys | 3.1 min | 83% |
| Test journeys, a fitted straight line | 6.3 min | |

- **The longest journey runs over.** The best-looking place is partly a lucky guess, so the real longest journey was usually 4 minutes over the estimate in groups of four or more. The page shows a range that leans late, set from the test: up to 9 minutes over. Set on half the homes and checked on the other half, such ranges held 70 to 81% of the time, not the 80% aimed for in every case.
- **Three test homes couldn't be scored.** Hayes, Isleworth and New Barnet have no trains in the learning journeys, so the page leaves them out, along with St Helier and St Johns.
- **The test offered 24 places; the page offers all 476 stations.** There are no TfL times to score that wider choice, and it is harder. Giving every station errors like the test's, the page would find the very fairest 32% of the time, come within three minutes 64% of the time, and add 2.9 minutes. That is an estimate, not a measurement.
- **On the eight places it never learned a journey to, the lead isn't proven.** For 2 to 8 people it picks the fairest 44% of the time, against 39% for the place nearest the middle, and adds 2.5 minutes against 4.5.
- With 23 homes the ranges are wide. They cover a different choice of homes, not a different choice of places.
- It suggests stations, not venues.

To rebuild: `npm install --no-save tfl-ts@2.19.0 uk-railway-stations@1.13.0`, then `node scripts/build_network.mjs` and `node scripts/compare_rules.mjs --write`. They take one to two minutes each. `tests/fairground_browser.cjs` drives the page with Playwright and is not part of CI.

## Files

There is no server. The page is `index.html` plus pre-built JSON in `data/`: `base.json` (stations and district shapes, shared) and one `<destination>.json` per destination, fetched when you pick it. `shared.js` holds the scoring, ranking, wording and URL state as pure functions; `shared-ui.js` draws the shared view and is only fetched when you open it. There is no build step for the page.

## How the pipeline works

`build.py` produces the files in `data/`. Run `uv run build.py` for every destination, or `uv run build.py --dest kings-cross` for one (dependencies are declared inline, so there is nothing to install first).

1. **H3 grid.** The bounding box in `config.py` is covered with [H3](https://h3geo.org) hexagons at resolution 8. Each hex is one sample point, taken at its centre.
2. **Journey planner sampling.** For every hex centre, and for each destination, the script asks the TfL Journey Planner for trips to it, arriving at the reference time, with two preferences: least time and least interchange. Each hex stores its fastest journey overall and the lines used.
3. **Direct-only computation.** From the journeys returned for a hex, those with at most one non-walking leg count as single-seat rides. The fastest of those is the hex's direct time, and the lines used within ten minutes of it are kept as the "via" list. Hexes with no such journey have no direct time.
4. **Contours.** Hex times are rasterised to a grid, blurred slightly (skipping rivers and parks that have no data), and turned into filled bands with matplotlib. This is done once for all routes and once for direct-only, then clipped to the union of the matched postcode districts (trimmed to an ellipse inside the bounding box).
5. **Districts and stations.** Each hex is reverse-geocoded to a postcode district with OpenStreetMap Nominatim. Districts get their median times and most common lines. District outlines come from open postcode polygons. Station names, zones and lines come from the TfL StopPoint API.
6. **Caching and resume.** Every API response is cached as a small JSON file under `cache/` (not committed), with journeys kept in one folder per destination. A run that is interrupted, rate limited or offline picks up where it stopped, and a re-run with warm caches takes seconds. If a destination's coordinates or the date or time change, that destination's cached journeys are cleared automatically; geocodes and stations are shared.

## Rebuild for your own destination

1. Get a free TfL key at <https://api-portal.tfl.gov.uk>.
2. Set it in your shell. It is read from the environment and never stored in the repo:

   ```sh
   export TFL_APP_KEY=your-tfl-key
   ```

3. Edit `config.py`: add your station to `DESTINATIONS` (`id`, `name`, `lat`, `lng`), adjust `BBOX` for the area if needed, and optionally `COMMUTE_DATE` and `COMMUTE_TIME`. By default the date is the next Monday, because TfL rejects dates more than a week in the past.
4. Run `uv run build.py --dest your-id`. A cold build makes two TfL requests per hex, so it takes a while and is paced to stay inside TfL's rate limit; a re-run resumes from the cache.
5. Serve the folder with any static host (`python3 -m http.server`). `index.html` loads `data/` with `fetch`, so opening it as a file will not work.

If you have a `cache/geocode/` folder from before the postcode fix above, delete it before rebuilding, because it stores the wrong codes. Geocoding again takes about 12 minutes.

## Tests

`npm test` (Node 22, nothing to install) covers `shared.js`: scoring, ties, missing times, unreachable areas, damaged links, and every pair of shipped destinations.

`pip install -r requirements-dev.txt && pytest` runs the tests for the pure parts of `build.py` (hex generation, direct-route classification, postcode districts, cache-key invalidation). CI runs both on pull requests and on pushes to `main`.

## Notes and limits

- Times follow the published timetable, not strike-day reality.
- Hex centres are samples. A hex that straddles a river or park can read slightly off.
- Nominatim is used politely (about one request a second) with a descriptive User-Agent.

## Attribution

- Journey times, stations and zones: **Powered by TfL Open Data**, used under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). Contains OS data &copy; Crown copyright and database rights.
- Map data and tiles &copy; [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. Reverse geocoding by OpenStreetMap Nominatim.
- Postcode district outlines: [missinglink/uk-postcode-polygons](https://github.com/missinglink/uk-postcode-polygons).
- Fair Ground: river outline from Office for National Statistics boundaries, OGL v3.0; station order via [tfl-ts](https://www.npmjs.com/package/tfl-ts), MIT; National Rail station positions from [uk-railway-stations](https://www.npmjs.com/package/uk-railway-stations), ODbL 1.0; Shrikhand and Figtree typefaces, SIL Open Font License.
- Map rendering: [Leaflet](https://leafletjs.com).

## Licence

MIT, see [LICENSE](LICENSE). The data sources above keep their own licences.
