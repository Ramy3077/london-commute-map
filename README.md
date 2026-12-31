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

- **Fairest** is the shortest longest journey, then the least total. **Least total** adds everyone's minutes. The page shows both and what switching costs.
- **Good places** are shown as equals. Up to four, at least 1.2 km apart, come within three minutes of the best, because the estimates can't separate anything closer. **Next best** lists up to three more.
- **The link** holds stations, for example `#at=brixton,stratford&by=total`. Names are added only if you type them in for sharing, and never appear in the address bar.
- **People** differ by letter and shape as well as colour. The eight colours were chosen by search to stay apart under three kinds of colour blindness, and a test holds that.

### Where its times come from

They are **estimates**. `data/` has real TfL times to four stations only, so `build_fairground.mjs` fits a small journey model to those 580 times. The order of stations on each line is TfL's own, from the snapshot in [tfl-ts](https://www.npmjs.com/package/tfl-ts) (MIT). Ride, change, walk and bus times are fitted, within physical limits.

| Check | Result |
|---|---|
| Error on the times it was fitted to | 3.0 minutes on average |
| Error on a destination hidden from it | 4.1 on average, 8.7 or more for one in ten, 18.9 at worst |
| Choosing the fairest of the four stations for 4,000 random groups, using only hidden-destination estimates | Same choice as TfL's times 55% of the time; the longest journey was 2.5 minutes worse on average, 8 or more for one group in ten |
| The same choice made by always answering Liverpool Street | Same as TfL's times 62% of the time, 2.1 minutes worse on average: the model is no better at picking the single best of these four |

- Weekday 09:00 arrival only. There is no data on evenings, weekends or last trains.
- National Rail is not in the model, so places that depend on it, such as Clapham Junction and Lewisham, read slow. The page says so when it applies.
- It suggests stations, not venues.

To rebuild: `npm install --no-save tfl-ts@2.19.0 h3-js@4`, then `node build_fairground.mjs` (about 25 seconds, no TfL key). `tests/fairground_browser.cjs` drives the page with Playwright and is not part of CI.

### Better times, and whether they beat a simple rule

The next version learns from TfL's own station-to-station journeys and adds National Rail. The tools are ready and wait for one download:

1. `python3 scripts/fetch_tfl_times.py` asks TfL for the 1,750 journeys in `scripts/tfl_plan.json`, arriving at 09:00 on a Monday. It needs no key, sends less than one request a second, takes about 45 minutes and carries on where it stopped. `--dry-run` shows the plan without asking anything. Commit both files it writes in `data/raw/`.
2. `npm install --no-save tfl-ts@2.19.0 uk-railway-stations@1.13.0`, then `node scripts/build_network.mjs` rebuilds `data/fairground.json` (about 30 seconds).
3. `node scripts/compare_rules.mjs --write` stores the verdict, which the page then prints.

The build learns from 1,026 of the journeys. The other 724 are kept for the test: 26 homes to 24 places, eight of which it never learns a journey to, and 100 random pairs. The test compares Fair Ground's pick with the place nearest to whoever is furthest away, the place nearest the middle, a fitted straight line, and the best fixed answer chosen with hindsight.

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
- Fair Ground: river outline from Office for National Statistics boundaries, OGL v3.0; station order via [tfl-ts](https://www.npmjs.com/package/tfl-ts), MIT; National Rail station positions used to plan the download from [uk-railway-stations](https://www.npmjs.com/package/uk-railway-stations), ODbL 1.0; Shrikhand and Figtree typefaces, SIL Open Font License.
- Map rendering: [Leaflet](https://leafletjs.com).

## Licence

MIT, see [LICENSE](LICENSE). The data sources above keep their own licences.
