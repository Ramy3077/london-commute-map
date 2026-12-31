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
- **Districts** are ranked by commute time, with links out to SpareRoom and OpenRent searches for that postcode district. The project holds no listings.

## Living together: where can we all live?

![Shared view](docs/living-together/after.jpg)

_Taken without the OpenStreetMap basemap, which appears under the shading on the live page._

Pick **Living together** and choose a destination for each of two or three people. For each person, set how many days a week they go in, the minutes from the station on to their desk, and the longest trip they would accept.

| Ranking | What it does |
|---|---|
| **Weigh it up** | Scores each district from 0 to 100 on what you say matters. Sliders on the map set how much each thing counts, and the map recolours as you move them. |
| **Shortest total** | Adds up everyone's travel for a whole week, there and back, and puts the lowest total first. |
| **Fairest split** | Puts the smallest gap between weekly travel times first, skipping districts that add more than 15 minutes to the best possible average trip. Without that rule, places equally far from everything would win. |

You can weigh short trips, an even split, trips with no change, lower rent or price, and a park within a walk. A station within a walk, lines to fall back on, and a lower fare zone are folded under "Stations and fares".

- **Your home and budget:** choose what you would share (rent a 1, 2, 3 or 4-bed, or buy a flat or a house) and the most you would pay together. Places whose average rent (by borough), or district median price, is over it drop out.
- **What dropped out, and why:** every place that misses a limit has the reason in numbers, ten at a time with those just over budget first. If nothing fits, the page gives the smallest change that would let somewhere in.
- **Thin data looks thin:** a price from 10 to 29 sales is rounded, marked "about", and pale on the map. Under 10 sales there is no figure. Every price shows its number of sales.
- **City and West End:** these postcodes start left out of every ranking, because few people look for a home there. One tick box brings them back.
- **Why it ranks here:** every card says what helps and what holds it back, in points against a typical district. The points add up to how far its score is from a typical district's.
- **How steady the rank is:** each card gives the best and worst rank it would get if any one thing you already weigh moved a step. Turning on something new can move it further.
- **Scoring:** for each measure, 100 is the best district on the map and 0 is the worst tenth. The match is the weighted mean.
- **Missing figures:** a district with no figure for something you weigh is listed as not placed. Nothing is guessed.
- **Colour by:** the map can show any single measure instead of the match, including either person's own trip.
- **Pin** up to three districts to compare them side by side on every measure.
- **Share this** sends a link with every choice in it, for example `#shared=kings-cross:3:10:45,canary-wharf:5&rank=mix&w=total.3,gap.2,cost.2&home=renttwo&budget=2500&pin=E3,N1`. A person is `station:days:minutes to desk:longest trip`. The link only holds stations from the list, never an address. Older links still work.
- **Keyboard:** the first Tab offers a jump to the list, where up, down, Home and End move between districts and Enter shows one on the map. The sliders use the arrow keys.
- **Colours** are viridis, whose lightness falls steadily, so the order survives colour blindness and greyscale. People are told apart by letter as well as colour.

Where each figure comes from, and what is missing, is in [docs/living-together.md](docs/living-together.md).

### Limits of the shared view

- **Rent is one average per borough.** It covers people already renting as well as new lets, so a home on the market now may cost more. A district that spans boroughs gets their average, weighted by where its homes were sold, and the page says so.
- **Sale prices are for 2025.** Late sales may still be missing. A median mixes homes of every size.
- **The budget covers rent or price only.** Bills, council tax and fares are not in it. There is nothing on night or step-free travel either.
- **Station figures lean against south-east London.** Stations served only by National Rail are not in the TfL list, so these figures start switched off.
- **One number per district.** The data that ships has a median time per postcode district, not per street, so shared mode colours whole districts. Times vary inside a district, so check the exact address.
- **The way home is assumed to take as long as the way in.** Only a 09:00 arrival is sampled.
- **Unsampled areas are left clear.** Small City and West End districts with no hex centre in them have no time. Districts cut off by the edge of the map are shaded only where they were sampled, and say so.
- **Some district labels are postcode sectors.** The shipped data has 28 codes such as `E49`, which are really sector `E4 9`. The page now labels them that way and searches listings for `E4`. `build.py` is fixed, but `data/` has not been rebuilt.
- **Three districts are less certain, and say so.** The postcode lookup and the district outlines come from different sources, and in E20, N13 and N15 they disagree about a quarter or more of the sample points. N15's times to Liverpool Street and King's Cross probably read a few minutes slow, because three of its eight points are in Tottenham and Palmers Green. E20's points are around the Olympic Park, so its outline, not its time, looks out of date. This is separate from the sector bug, so a rebuild may not change it.
- **Direct only** uses the median over the parts of a district that have a direct ride. A badge warns when that is under half of it.

## Files

There is no server. The page is `index.html` plus pre-built JSON in `data/`: `base.json` (stations and district shapes, shared) and one `<destination>.json` per destination, fetched when you pick it. `shared.js` (times, limits, URL state), `mix.js` (weighing and reasons) and `home.js` (costs, budget and drop-out reasons) are pure functions. `shared-ui.js`, `shared.css`, `fonts/` and `data/places.json` are only fetched when you open the shared view. There is no build step for the page.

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

`python3 scripts/fetch_open_data.py` fetches official rents, sale prices and parks into `data/raw/` (standard library only; `--list` shows the addresses and licences). `places.py` turns them into figures per district.

After a rebuild, run `python3 places.py` to refresh `data/places.json`. It needs `h3`, `shapely` and `pyproj` (all in `requirements-dev.txt`) and `data/raw/`, but no network.

If you have a `cache/geocode/` folder from before the postcode fix above, delete it before rebuilding, because it stores the wrong codes. Geocoding again takes about 12 minutes.

## Tests

`npm test` (Node 22, nothing to install) covers `shared.js`, `mix.js` and `home.js`: scoring, budgets, drop-out reasons, weighing, reasons, ties, missing times, unreachable areas, damaged links, and every pair of shipped destinations.

`pip install -r requirements-dev.txt && pytest` runs the tests for the pure parts of `build.py` (hex generation, direct-route classification, postcode districts, cache-key invalidation), `places.py` and `scripts/fetch_open_data.py`. CI runs both on pull requests and on pushes to `main`.

## Notes and limits

- Times follow the published timetable, not strike-day reality.
- Hex centres are samples. A hex that straddles a river or park can read slightly off.
- Nominatim is used politely (about one request a second) with a descriptive User-Agent.

## Attribution

- Journey times, stations and zones: **Powered by TfL Open Data**, used under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). Contains OS data &copy; Crown copyright and database rights.
- Rents: Source: Office for National Statistics licensed under the [Open Government Licence v.3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/).
- Sale prices: Contains HM Land Registry data &copy; Crown copyright and database right 2026. This data is licensed under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/).
- Parks: OS Open Greenspace. Contains OS data &copy; Crown copyright and database rights 2026.
- Map data and tiles &copy; [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. Reverse geocoding by OpenStreetMap Nominatim.
- Postcode district outlines: [missinglink/uk-postcode-polygons](https://github.com/missinglink/uk-postcode-polygons).
- Typefaces in the shared view: Bricolage Grotesque and Instrument Sans, under the SIL Open Font License ([fonts/OFL.txt](fonts/OFL.txt)).
- Map rendering: [Leaflet](https://leafletjs.com).

## Licence

MIT, see [LICENSE](LICENSE). The data sources above keep their own licences.
