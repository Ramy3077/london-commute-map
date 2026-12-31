# London in minutes: how it works and what was decided

`unfold.html` draws one sheet of London in five states: the ordinary map, and one time map per destination. Every line, station and name knows its position in all five, and a frame is five weights that add up to one.

| File | Job |
| --- | --- |
| `unfold_warp.py` | The mathematics: time surface and fold-free warp |
| `build_unfold.py` | Reads `data/`, fetches the geometry, writes `data/unfold-*.json` |
| `unfold/core.js` | Spline, choreography, ink, label placement, search. No DOM |
| `unfold/scene.js`, `gl.js`, `plate.js` | Geometry, the WebGL picture, lettering and poster |
| `unfold/app.js` | State, controls, finds |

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

## Decisions

- **Relaxing between stations.** Blending straight from King's Cross to Paddington folded an early version of the sheet. The path now relaxes part-way towards geography in the middle, which stays clear. Every pair is tested in both directions, overshoot included.
- **The ruling is the cloth.** The first version drew lines of constant width, and the busy centre came out empty. The ink is now decided by where a pixel sits on the unwarped sheet, so lines swell and crowd with the stretch.
- **Ink is time, rings are drawn distance.** Where the two disagree, the reader is looking at the error.
- **A find must be visible.** Hornsey against St John's Wood was the stronger statistic, but the sheet drew them the wrong way round. Finds now have to be true in the data and in the drawing.
- **Miles.** The data is metric, but a page titled "London in miles" cannot speak in kilometres.

## Limits

- Frame rate was not measured on a real graphics chip. In a container without one, script cost was 1.5 ms a frame at laptop size (median) and 3.1 ms at phone size with the processor slowed four times, against a budget of 16.7 ms. If a device falls behind, the moving map drops resolution until it comes to rest.
- A smooth sheet passing every check on a 100 m grid is strong evidence against folds, not a proof between grid points.
- Interrupting one journey with another takes a path the fold tests do not cover.
- National Rail lines other than Thameslink are not drawn, which leaves the south-east looking emptier than it is.
- Station times are read from the surface, not from a journey query. District names were tidied by hand in `build_unfold.py`.
- Borough edges date from 2013. Rail alignments are as old as the source file.
