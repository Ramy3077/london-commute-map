# London in minutes: how it works and what was decided

`unfold.html` draws one sheet of London in five states: the ordinary map, and one time map per destination. Every line, station and name knows its position in all five, and a frame is five weights that add up to one. While it moves, those weights differ from point to point, so the pull travels.

| File | Job |
| --- | --- |
| `unfold_warp.py` | The mathematics: time surface and fold-free warp |
| `build_unfold.py` | Reads `data/`, fetches the geometry, writes `data/unfold-*.json` |
| `unfold/core.js` | Spline, choreography, ink, label placement, search. No DOM |
| `unfold/scene.js`, `gl.js`, `plate.js` | Geometry, the WebGL picture, lettering and poster |
| `unfold/print.js`, `clip.js` | The poster and the film, both made on the device |
| `unfold/app.js` | State, controls, opening, finds |

## The warp

**Time surface.** Raw hexagon times are not shipped, only district medians and the 20 to 70 minute contour lines. A smooth surface is fitted to both, and each hexagon is held inside the band it was published in. Hiding the medians of a fifth of the districts at a time and predicting them gives a mean error of 2.4 to 3.4 minutes. The contour lines stay visible in that test, and they were drawn from the same samples; hiding the lines through those districts as well gives 2.8 to 3.7.

**Sheet.** A bicubic B-spline, so it is smooth everywhere. It is fitted to put each place at `minutes x 0.194 km` from the station, the same scale for all four maps. Places may slide sideways to make room.

**No folds.** Exact distances are impossible: where a well-connected place is ringed by worse ones, the paper would have to tear. The fit is penalised as any patch approaches zero area. The smallest patch keeps at least 0.078 of its area.

**Error**, drawn distance against the shipped district median, in minutes:

| From | Half within | 90% within | Mean | Worst |
| --- | --- | --- | --- | --- |
| Liverpool Street | 1.1 | 3.2 | 1.5 | 7.0 |
| King's Cross | 1.0 | 2.5 | 1.2 | 6.3 |
| Canary Wharf | 1.0 | 3.1 | 1.4 | 7.4 |
| Paddington | 0.9 | 3.0 | 1.3 | 5.0 |

**No data.** Unsampled ground inside the sheet is ruled thin and pale, with times carried across from its edges. Nothing is drawn beyond the sheet. About 1% of the sheet, at its corners, lies outside the sampled hexagons.

## The movement

- **A wave.** The pull starts at the station and reaches a place later the farther out it will be drawn. Each point is drawn back, pulled, carried up to 2% too far and swings to rest. At rest the map is exactly the published one; a test checks every district.
- **How strong it may be was measured.** Between the ordinary map and a time map the rim may lag by 0.7 of a move. Between two time maps a lag of 0.35 already folds the sheet, so those use 0.2 and half the overshoot. A strong wave is also unsafe when another station's map is still in the cloth after an interrupted move. `waveFor` in `core.js` picks the strength and the tests hold the limits.
- **A change of mind** runs the same move backwards. Any other interruption first closes the wave up, then sets off again.
- **Names are planned.** Before a move starts, 41 moments of it are rehearsed and each name gets the stretches in which it is clear of the more important ones. Names are drawn once as small pictures, because browsers snap moving text to whole pixels.

## The look

- **Relief is the warp.** Shading comes from how tightly each patch is gathered. It adds no information the ruling does not already carry.
- **The river** is cut into the cloth as a distance-to-bank field, so its engraved lines stretch with it.
- **Night** is a second set of inks, not a second set of times. The journeys are the same. The page follows the device's light or dark setting until told otherwise.
- **The opening** compares Manor Park with Peckham, five and eleven samples, rather than the most extreme pair, which rests on two samples in Pimlico. Two lines swap length, with one plain sentence for each beat, and it ends on the question "Where do you live?". Any key, touch or scroll ends it, and it never plays with reduced motion or on a link to a particular map.
- **The film** is compressed with the browser's own encoder and wrapped by about 60 lines in `clip.js`, so nothing is uploaded and no library is loaded. Without WebCodecs it is recorded in real time.

## Your own place

Looking up a place replays the opening about it: back to miles, two lines, then the pull. The second line is its rival (`duel` in `core.js`): a district farther out that gets in sooner, or a nearer one it beats, whichever has the larger ratio of distances. Gaps under three minutes and one-sample districts do not count, and the sheet must draw the pair the way the words tell it. A test recounts every such claim, for all 145 districts and four stations, against `data/`. Tapping the map gives the same answer without the replay.

"Get the picture to send" makes a 1080 x 1350 PNG with that sentence and that map.

## One file to publish

`node publish/build.mjs` writes `publish/unfold-london.html`: code, data and font inline, nothing to install. `--check` fails if the committed file is out of date. `node publish/check.mjs` opens it in Chromium and WebKit, phone and desktop, inside a sandboxed frame with a strict content policy, and fails on any console error or outside request. CI runs both.

A sandboxed frame refuses downloads and the share sheet, and storage throws. The page stores nothing. Saving depends on where it is:

| Where | Save | Share |
| --- | --- | --- |
| In a viewer that grants `downloads` (`await claude.use("downloads")`) | Asks the viewer, which may ask the reader | Hidden |
| In any other frame, or a viewer that answers `null` | Hidden; hold or right-click the picture | Hidden |
| On its own | An ordinary download | Shown if the browser can share files |

A viewer's refusal for this view hides Save for good; "declined", "busy" and "too large" leave it there to try again. The address is only written when the page is not in a frame, so a published copy cannot be linked to one station.

## Decisions

- **Relaxing between stations.** Blending straight from King's Cross to Paddington folded an early version of the sheet. The path now relaxes part-way towards geography in the middle, which stays clear. Every pair is tested in both directions, overshoot included.
- **The ruling is the cloth.** The first version drew lines of constant width, and the busy centre came out empty. The ink is now decided by where a pixel sits on the unwarped sheet, so lines swell and crowd with the stretch.
- **Ink is time, rings are drawn distance.** Where the two disagree, the reader is looking at the error.
- **A find must be visible.** Hornsey against St John's Wood was the stronger statistic, but the sheet drew them the wrong way round. Finds now have to be true in the data and in the drawing.
- **Miles.** The data is metric, but a page titled "London in miles" cannot speak in kilometres.

## Limits

- The planner was asked for arrivals by 9:00 on a Monday, but `build.py` keeps only durations and direct lines, not times of day. Night buses (N8, N26, N73, N205, N277) are listed in 11 of the 580 district entries, so a few journeys may not be morning ones. The page says so.
- Frame rate was not measured on a real graphics chip. In a container without one, script cost while unfolding was 0.8 ms a frame at laptop size (median) and 3.7 ms at phone size with the processor slowed four times, against a budget of 16.7 ms. Planning the names costs about 15 ms and 50 ms once, before a move begins. If a device falls behind, the moving map drops resolution until it comes to rest.
- The film was made in Chromium and in Firefox 162 on Linux, where H.264 High and Main reorder their frames and Baseline is used instead. Firefox's real-time recording works too, but drops frames on a slow device. WebKitGTK, which has no H.264 encoder here, cannot make a film and says so. Safari itself, macOS or iOS, has not been tried.
- A smooth sheet passing every check on a 100 m grid is strong evidence against folds, not a proof between grid points.
- Interrupted journeys are tested on the worst cases found in a random scan of 3,240 moments, none of which folded. That is a sample, not every path.
- National Rail lines other than Thameslink are not drawn, which leaves the south-east looking emptier than it is.
- Station times are read from the surface, not from a journey query. District names were tidied by hand in `build_unfold.py`.
- Borough edges date from 2013. Rail alignments are as old as the source file.
