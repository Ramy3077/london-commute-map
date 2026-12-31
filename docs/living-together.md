# Living together: data and gaps

## Where the first version stopped helping

Found by using it as a couple, one at King's Cross three days a week and one at Canary Wharf five days:

1. The five best places were all City or West End postcodes, where few people look for a home.
2. It ranked by total time or by fairness, never both. You could not say "mostly short, but reasonably even".
3. It did not say why a place ranked where it did, or whether second place was nearly first.
4. "Work" had to be the station itself, and one time limit applied to both people.
5. It compared places on minutes only, and said nothing about the place.
6. A shared link could not carry what the two of you had decided matters.
7. It said nothing about cost.

Points 1 to 6 are addressed. Point 7 is not: see below.

## What is used

Every figure is for a postcode district, or a postcode sector for the 28 sector codes in the shipped data. All of it comes from TfL data already in this repository, under the Open Government Licence v3.0, built on 15 October 2026.

| Measure | How it is worked out | Districts with a figure |
|---|---|---|
| Trip times | TfL Journey Planner, arriving 09:00 on a Monday, median of the sample points | 145 of 145 |
| Trips with no change | Share of the week's trips with a single-seat ride. It counts only where the typical direct ride is within 10 minutes of the fastest route | 145 of 145 |
| TfL station within a walk | Share of sample points with a station within 1 km in a straight line | 113 of 145 |
| TfL lines nearby | Lines within 1 km of a typical sample point (median) | 96 of 145 |
| Zone of nearest TfL station | Zone of the station nearest to a typical sample point. Boundary stations count as the lower zone | 96 of 145 |

- **Why some are missing:** the station list stops at the edge of the map. Near the edge, a closer station might exist outside it. A district where that could affect more than a quarter of its points has no figure.
- **National Rail:** the list has Tube, DLR, Overground and Elizabeth line stations. Places served only by National Rail look worse than they are, mostly in south-east London. The three station measures are therefore off until someone turns them on, and the page says this beside the slider, the list, the map colours and the comparison when they are used.

## What is left out

These were wanted and are not in the map. Their publishers could not be reached from the environment this was built in, and no copy from another source was used instead.

| Wanted | Publisher | Area it would describe |
|---|---|---|
| Typical rents | ONS | Borough, not neighbourhood |
| Sale prices | HM Land Registry Price Paid Data | Postcode district |
| Green space | ONS | Not checked |
| Night Tube and step-free access | TfL API | Station |
| More workplaces | TfL Journey Planner | Same as the trip times |

The licences for these were not checked, because the pages could not be opened. Check them before adding any.

## Adding a measure

Add a layer to `places.py`. The sliders, map colours, cards, comparison, links and source notes pick it up from `data/places.json`. Each layer must state its source, publisher, licence, period, fetch date, area level and method, and `tests/mix.test.js` fails if one is missing. Leave a district out when it has no figure.
