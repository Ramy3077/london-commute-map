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

## Files

There is no server. The page is `index.html` plus pre-built JSON in `data/`: `base.json` (stations and district shapes, shared) and one `<destination>.json` per destination, fetched when you pick it. `shared.js` holds the scoring, ranking, wording and URL state as pure functions; `shared-ui.js` draws the shared view and is only fetched when you open it. There is no build step for the page.

## London in minutes

`unfold.html` redraws the same data so that distance means time: press the button and the map stretches until every place sits as far from the station as it takes to get there.

![London redrawn so that distance from Canary Wharf is journey time](docs/unfold.png)

Half of all districts are drawn within about a minute of their TfL time and nine in ten within about three, without the sheet ever folding over itself. It comes on day and night paper, and the page makes an A3 poster and a ten-second looping film on your own device. `uv run build_unfold.py` rebuilds its data from the files already in `data/` (about ten seconds, no key). How it works, what was decided and what it cannot do: [docs/unfold.md](docs/unfold.md).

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

`npm test` (Node 22, nothing to install) covers `shared.js` (scoring, ties, missing times, unreachable areas, damaged links, and every pair of shipped destinations), how the shared view recovers from a failed download, and the pure parts of `unfold.html`.

`pip install -r requirements-dev.txt && pytest` runs the tests for the pure parts of `build.py` (hex generation, direct-route classification, postcode districts, cache-key invalidation) and for the time warp and published figures behind `unfold.html`. CI runs both on pull requests and on pushes to `main`.

`node publish/build.mjs` presses `unfold.html` into one self-contained file, `publish/unfold-london.html`; `node publish/check.mjs` opens it with the network blocked. Run the first after any change to `unfold/`. CI checks both.

`tests/unfold_browser.cjs` drives `unfold.html` in Chromium and is run by hand.

## Notes and limits

- Times follow the published timetable, not strike-day reality.
- Hex centres are samples. A hex that straddles a river or park can read slightly off.
- Nominatim is used politely (about one request a second) with a descriptive User-Agent.

## Attribution

- Journey times, stations and zones: **Powered by TfL Open Data**, used under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). Contains OS data &copy; Crown copyright and database rights.
- Map data and tiles &copy; [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. Reverse geocoding by OpenStreetMap Nominatim.
- Postcode district outlines: [missinglink/uk-postcode-polygons](https://github.com/missinglink/uk-postcode-polygons).
- `unfold.html` only: river and borough edges from Office for National Statistics boundaries (December 2013), Open Government Licence v3.0, via [martinjc/UK-GeoJSON](https://github.com/martinjc/UK-GeoJSON). Rail alignments &copy; OpenStreetMap contributors, prepared by Oliver O'Brien ([oobrien/vis](https://github.com/oobrien/vis)); `data/unfold-geo.json` is derived from them and is available under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/). Type: [Archivo](https://github.com/Omnibus-Type/Archivo), SIL Open Font Licence.
- Map rendering: [Leaflet](https://leafletjs.com).

## Licence

MIT, see [LICENSE](LICENSE). The data sources above keep their own licences.
