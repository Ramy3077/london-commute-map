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

All seven are addressed, the last with the limits described below.

## What is used

Everything here is under the Open Government Licence v3.0. "District" means a postcode district, or a postcode sector for the 28 sector codes in the shipped data.

| Measure | Source and date | Area level | Districts with a figure |
|---|---|---|---|
| Rent for a 1, 2, 3 or 4-bed home | ONS Price Index of Private Rents, November 2026 | **Borough** | 141 of 145 |
| Flat sold for | HM Land Registry Price Paid Data, 2025 | District | 139 of 145 |
| House sold for | HM Land Registry Price Paid Data, 2025 | District | 121 of 145 |
| Park within a walk | OS Open Greenspace, release current on 31 December 2026 | District | 137 of 145 |
| Trip times | TfL Journey Planner, built 15 October 2026 | District | 145 of 145 |
| Trips with no change | Same | District | 145 of 145 |
| TfL station within a walk | TfL station list, built 15 October 2026 | District | 113 of 145 |
| TfL lines nearby | Same | District | 96 of 145 |
| Zone of nearest TfL station | Same | District | 96 of 145 |

Rents, prices and parks were fetched on 31 December 2026 by `scripts/fetch_open_data.py`. `data/raw/sources.json` records each address, licence and file date.

## How each figure is worked out, and what to watch

**Rent**
- A district shows its borough's average rent, so districts wholly inside one borough all show the same figure.
- 51 districts span boroughs. They get the average of those boroughs' rents, weighted by how many of the district's 2025 home sales were in each, rounded to £10 and marked "about". E20 is 51% Newham, 39% Hackney and 11% Waltham Forest, so its 1-bed rent is about £1,770, not Newham's £1,649.
- Homes sold are a stand-in for homes rented, because the rent data has no split below borough.
- A borough with under 5% of a district's sales is left out. If boroughs without a rent figure hold over 25% of the sales, the district has no rent.
- 18 districts have under 75% of their sales in one borough. Their rent is drawn as thin.
- ONS covers existing tenancies as well as new lets, so a home on the market now may cost more.
- ONS publishes no figure for the City of London, so EC1A, EC2R, EC3N and EC4Y have none.

**Sale prices**
- The median of standard sales (category A), new and old, of every size. Flats and houses are kept apart because a mix of the two misleads: in E17 the median flat sold for about £428,000, and the median of all homes was about £545,000.
- Under 10 sales gives no figure. From 10 to 29, the price is rounded to £10,000, marked "about", and drawn pale. The number of sales is always shown.
- **Some late 2025 sales may still be missing**, because registration takes time. Counts and prices can move when the file is fetched again.

**Park within a walk**
- The share of the district within 500 m, in a straight line, of a public park or garden of at least 2 hectares. Land inside parks is left out. The park named is the one most of the district can reach.
- Only sites that OS calls a public park or garden count. Playing fields, woods and some marshes and commons do not. A railway or river can make the real walk longer.

**Budget**
- It is one amount for the household. It is compared with the average rent or the district's median price, so cheaper homes exist in places that drop out, and dearer ones in places that stay.
- It does not include bills, council tax, fares, a deposit or a mortgage.
- With a budget set, a district with no cost figure is listed as not placed. It is not assumed to fit.

**Stations**
- The station list stops at the edge of the map. A district where a closer station outside could affect more than a quarter of its points has no figure. Parks follow the same rule.
- The list has Tube, DLR, Overground and Elizabeth line stations. Places served only by National Rail look worse than they are, mostly in south-east London. These three sliders are therefore off and folded away until someone wants them.
- A direct ride counts as "no change" only when it is within 10 minutes of the fastest route.

## What is left out

Night Tube, step-free access, more workplaces, bills, council tax, schools and crime. The page says the figures do not cover them.

## Adding a measure

Add a layer to `places.py`. The sliders, map colours, cards, comparison, links and source notes pick it up from `data/places.json`. Each layer must state its source, publisher, licence, period, fetch date, area level and method, and `tests/mix.test.js` fails if one is missing. Leave a district out when it has no figure.
