# Miles & More Status Tracker

A no-dependency web app (plain HTML, CSS and JavaScript, no build step) to track and plan your
Miles & More status per calendar year (CY): Points, Qualifying Points (QP) and HON Circle Points.

## Features

- **Activity log per CY** (flights, trains and buses): booking code, date, flight number, airline (taken from the flight number),
  booked class, upgrade class (defaults to the booked class), upgrade type (Fixed (Online), Fixed (Airport), Bid (Online), Miles / eVoucher, Operational;
  required when the flight is upgraded), upgrade cost.
  Choose Flight, Train or Bus first; trains and buses only ask for what applies to them (no upgrades, codeshares or CO₂ compensation).
- **Fares per booking**: with a booking code, you enter the fare once for the whole booking. It is shown and counted once,
  as a single total on the booking's first segment (the first one that counts towards the forecast, if a planned
  segment is left out), so the cost charts, the cost per Point, QP and HON Point and the yearly totals put it in that
  segment's month and year.
  The booking's other segments show where the fare is. Upgrade and CO₂ costs stay per segment.
- **Route lookup** from the flight number via [adsbdb.com](https://www.adsbdb.com) (free, no API key), or by date
  via [AeroDataBox](https://aerodatabox.com/) with your own key (called directly, via API.Market or via RapidAPI).
  The origin and destination airports decide whether a flight is **continental** (short-haul) or
  **intercontinental** (long-haul). You can override the haul, or enter the airports manually.
- **Points engine**: earns on the booked class, or on the upgrade class for upgrades paid online before check-in (fixed price or a winning bid), which rebook the ticket. Upgrades paid at check-in, the airport or on board, with miles or an eVoucher, and operational upgrades earn on the booked class.
  - Lufthansa Group airlines and co-issuing partners (Air Dolomiti, Austrian, Brussels, Croatia, Discover,
    Eurowings, ITA, LOT, Lufthansa, Lufthansa City, Luxair, SWISS): Points, QP and HON Circle Points
  - Star Alliance airlines: Points only
  - Other airlines: nothing
- **Planning mode**: a flight counts as planned until its scheduled departure (looked up with AeroDataBox; the time is
  in UTC, so the airport's and your browser's time zones are taken into account), else until its date has come in your
  browser's time zone; corrections and stays dated in the future are planned too. The forecast shows the date you
  reach each status. Each planned flight can be left out of the forecast to try what-if scenarios.
  Planned flights also count when the history decides which status you carry into the next year.
- **Extra Benefits tab** (read only): the milestones of each status (Frequent Traveller and Senator in Qualifying Points,
  HON Circle in HON Circle Points per calendar year), with the date each one was or will be unlocked, what's still missing,
  and when each ladder applies. A milestone counts only while you hold its status: the status held in the year before
  (until the end of February; or the higher one your planned flights earn in that year), the one carried in (from
  March) or one earned during the year (from that day). The ladders of other statuses don't add up: the ladder of
  a status below the highest one you hold in the year is marked "not eligible", and the ladder of a higher status
  shows what's missing to reach it, since its milestones apply once you do. Follows the "Planner" switch like the dashboard.
- **Planner tab**: build a what-if scenario per calendar year on top of your forecast, saved in the `.json`:
  - **Extra segments**: a mix of rows like 2 × Business continental + 4 × Premium Economy intercontinental with a
    Medium booster, Star Alliance flights (Points only) or trains (up to 999 per row), each with an estimated cost per segment. They have
    no dates, so they count on 31 December, and no longer once the year has ended.
  - **Upgrades & CO₂ compensation**, one table of your existing and planned flights:
    - **Upgrade** (planned flights only, a flown one can't be upgraded any more): try a paid upgrade (fixed price or
      bid) to a cabin above the booked one (Lufthansa Group continental flights have Economy and Business only) and
      type in its price (it is never estimated). The flight then earns in the upgraded cabin, also if it had a manual
      earning class, and a booster on it earns and is priced there too. Flights that are already upgraded are locked;
      change their upgrade in the flight dialog.
    - **CO₂ booster**: try a booster on any flight (on a flown one until the status of its year expires: it can be
      bought afterwards) and see the extra Points, or set one for all flown, planned or all
      flights at once (optionally only those that earn HON Circle Points). The cost is prefilled with an estimate of
      the lufthansa.com price (see below), else with the average you paid.
    - Each row shows what its what-ifs cost and add, and the cost per added Point, QP and HON Circle Point (a Star
      Alliance flight adds Points only; flights left out of the forecast add nothing); a compensated flight shows the
      same for its booster. "Apply" saves the upgrade and the booster to the flight.
  - The result builds the year step by step: flown so far, + planned flights (your forecast), + upgrades, + CO₂
    boosters (on top of the upgrades, so a booster on an upgraded flight earns in the upgraded cabin, and the part that
    is only there thanks to the upgrade is named), + extra segments. Each step shows only what it adds, so the Points
    and costs add up to the total, plus the status after it, what is still missing for the next status, and its cost
    per QP (HON Circle Points when HON Circle is next). It also shows when each status is reached and how many more
    segments of one type would close the gap.
  - The "Planner" switch (dashboard and Extra Benefits) counts the scenario as planned: a booster what-if on a flown flight adds to
    the forecast and the planned cost, while what you have flown and spent stays as it is.
- **Expense report** (optional, turn it on in Settings): what your flights cost, what your employer reimbursed and
  what is personal.
  - Each booking gets the date it was **paid**, which decides the year it counts in (the year paid, not the year
    flown), whether it was a **business trip** and whether it was an award booking (the fare is then the cash part
    paid). On a business trip, the dialog also asks what your employer **reimbursed** of the fare (empty: all of it);
    the rest is personal. With a booking code these belong to the whole booking, else to the segment.
  - Upgrades and CO₂ compensation have their own paid date (empty: paid with the fare) and are either personal
    or paid by the employer (reimbursed in full). One applied from the Planner is dated the day you apply it.
  - Activity marks every booking with a cost but no paid date with ⚠, and the Report tab says how many there are (and
    in which years, when not only in the selected one) with a link to them; the report leaves those costs out until
    you enter the date. Opening such a booking highlights its paid date. Saving a flown trip with a cost needs the date; a planned one can wait until it is paid. The year selector also offers
    every year in which something was paid.
  - Activity also marks an upgrade or CO₂ cost without a paid date of its own with *: the report counts it as paid with
    the fare.
  - The **Report tab** shows the costs paid in the year, or in one of its months (a dropdown; "Full year" by default),
    by the date paid, oldest first like Activity, per item (fare, upgrade, CO₂ compensation) or one line per booking:
    cost, employer and personal (never below zero), and the Planner's upgrade and CO₂ what-ifs on the year's flights in
    the forecast. A filter picks the trips: all, personal, business (all), business with a personal part in the year, or
    business without one.
  - **Export CSV** for a spreadsheet (German formats: `;`, decimal comma, DD.MM.YYYY; `reisekosten-flug-2026.csv`, or
    `reisekosten-flug-2026-03.csv` for a month) and **Print / PDF** (A4 landscape), both with the period and the trips shown.
  - The dashboard's cost charts then show the items (flight, upgrade, CO₂ compensation) and what the employer and you
    paid: **side by side** (two bars per month and year: the items, and employer and personal) or **combined** (one bar,
    each item split into employer and a faded personal part), switched on the chart and remembered in this browser.
    They count what the forecast counts (not the flights left out of it), by the month and year paid (without a paid
    date: flown). With the
    "Planner" switch, its upgrade and CO₂ what-ifs count as personal and paid today, its extra segments as personal
    on 31 December. The employer's and the personal part are shown only there and in the Report tab. The cost tile
    and the history table keep the cost of the year's flights (what €/P and the other costs per point use) and add
    what was paid in the year, as the charts count it.
- **CO₂ price estimate** (`MM.CO2_PRICE` in `js/data.js`): when you pick a booster, in the flight dialog or the
  planner, the cost is prefilled with the estimated lufthansa.com price until you type your own. It is fitted
  to 16 flights seen in Oct 2026 (all four packages each) and the costs paid in 2026. The packages are
  5 / 20 / 50 / 80 % SAF and priced as fixed multiples of Medium (Small 0.476×, Large 2.047×, X-Large 3.094×).
  Medium for Business grows with √distance on continental flights and per km on long-haul; other cabins are a factor
  on Business by the cabin paid for (a fixed-price online or bid upgrade is priced in the upgraded cabin, an airport, miles / eVoucher or
  operational upgrade as booked): continental Economy 0.695×. The aircraft makes no difference. It is within about 1 %
  on all samples except MUC→SFO (one way 1.31× the model, not modelled);
  distances outside the samples are rough; long-haul Economy, Premium Economy and First have no estimate yet. Only
  used when the currency is EUR. Details and the samples:
  [docs/CO2-PRICE-MODEL.md](docs/CO2-PRICE-MODEL.md).
- **Starting status** (Settings): the status you already hold and the year it was earned (from your
  statement), so the first tracked year shows the right "status held", validity and downgrade.
- **Marriott Bonvoy stays** (Activity tab): with linked accounts, each qualifying stay of at least two nights
  earns 40 Points (no QP / HON), up to 120 Points per calendar year. The values are editable in Settings.
- **Point corrections** (Activity tab): add manual adjustments of Points, QP and HON Circle Points with a
  date and a remark, e.g. a retro credit or a deduction from your account statement. Negative values are
  allowed. Corrections count in all totals, status dates, charts and forecasts, and are saved in the `.json`.
- **CO₂ compensation boosters** per flight (Small / Medium / Large / X-Large), with a CO₂ cost column
  that appears as soon as one flight uses a booster.
- **Dashboard**: KPI tiles (incl. the year's cost and the cost per Point, QP and HON Point), status progress
  (flown and forecast), cumulative P/QP/HON charts with status thresholds, costs per month, a segment breakdown,
  and a history table by year with each status, its validity and the cost per Point, QP and HON Point.
- **Save / Load `.json`**: the file holds your flights and fares (with their payment details), point corrections, hotel stays, planner
  scenarios, your settings (including an AeroDataBox key) and every route lookup the app made so far (`apiCache`, with a `status` per flight
  number and date). When you load a saved file, the app reuses those answers and calls the API again only
  for failed lookups, provisional routes (see Notes) and, with an AeroDataBox key, routes without times. Lookups that no flight uses (by its flight number or operating flight on its date, e.g. of a deleted or re-dated flight) are dropped once they are older than 7 days, on load and import and whenever a flight is saved, deleted or loses its booster. Lookups saved before 18 Oct 2026 had no date and are dropped on load;
  the routes stored with your flights stay. Files in the old format (version 1, saved
  before the fares-per-booking update of 16 Oct 2026) can no longer be loaded.
  With your Miles & More number set in Settings, the file is named `miles-and-more-<number>.json`.
- **Light / dark mode** switch in the header (Light · System · Dark). System follows the OS setting.
  Your choice is remembered in this browser and is not saved in the `.json`. The layout is responsive.
- **Unreadable saved data**: if the data in this browser can't be loaded (e.g. saved by a version too old), the app starts
  empty and says so. A copy of the data is kept in localStorage under `mm-status-tracker:v1:unreadable`, since the
  next change overwrites the saved data.

## Default rules (editable in Settings)

| Per segment (Lufthansa Group) | Economy | Premium Economy | Business | First |
|---|---:|---:|---:|---:|
| Continental      | 20 | 20 | 40  | 40  |
| Intercontinental | 60 | 80 (**120** from 2027) | 200 | 400 |

Flights from 1 January 2027 earn 120 Points and QP in intercontinental Premium Economy, whenever they were booked
(Miles & More news of 11 Dec 2026; Star Alliance partners: 120 Points). A flight earns by the table of its date.
HON Circle Points are earned only in Business and First.

Points per segment are set per calendar year (pick the year at the top of the page): Settings shows the year's
periods, which run from 1 January until the day before the next one starts, so they always cover the whole year. Add
a period from a date (e.g. 30 May) to change the values from then on; it starts with the values it splits. The
planner's extra segments earn by the period of 31 December. Only the values that differ from the defaults are saved in
the browser and the `.json`, each with its period; every other value is the default of its year, so a later correction
of the defaults reaches it (a value equal to the default follows it too). A year set back to its defaults (also with
"Reset <year> to defaults") is removed. Data saved with all the values of a year keeps only those that differ.
Files saved before 2027 support had one table for all years: one equal to the defaults is dropped, one that differs
is kept as the own values of each year before 2027 that has flights.

| Status | Requirement within one calendar year |
|---|---|
| Frequent Traveller | 650 Points, incl. 325 QP |
| Senator | 2,000 Points, incl. 1,000 QP |
| HON Circle | 6,000 HON Circle Points |

A status is valid from the day you reach it until the end of February of the year after next.
For example, a status reached in June 2026 is valid until 28 Feb 2028.
If you don't requalify in the following year, you land one level lower from March
(HON Circle → Senator → Frequent Traveller → Base); this repeats for each further year without requalification.

| CO₂ booster | Points | QP | HON |
|---|---:|---:|---:|
| Small   | +5%  | +5%  | +5%  |
| Medium  | +20% | +20% | +20% |
| Large   | +50% | +50% | +20% |
| X-Large | +80% | +80% | +20% |

The rules are based on the Miles & More programme as of 2024–2027. Check the official terms before you rely on them.

## Run locally

Open `index.html` directly in a browser, or serve the folder:

```bash
powershell -ExecutionPolicy Bypass -File tools/serve.ps1
```

Then open http://localhost:8765. Your data also autosaves to the browser's localStorage.

The airport table `js/airports.js` is generated, not committed. Build it once to resolve airports
you type by hand (without it, only airports from route lookups are known):

```bash
powershell -ExecutionPolicy Bypass -File tools/build-airports.ps1
```

## Tests

```bash
node tests/engine.test.js
```

The tests expect `js/airports.js`, so build it first (see above). Without Node, serve the folder and open
http://localhost:8765/tests/browser.html to run the same tests in the browser. That page also runs
`tests/ui.test.js`, which drives the Settings editor for points per segment and the route lookup of the flight dialog
in the real page (it needs a DOM, so CI doesn't run it).

To update airline or points rules, follow [docs/UPDATING-RULES.md](docs/UPDATING-RULES.md).

## Deploy (GitHub Pages)

`.github/workflows/deploy.yml` downloads the current OurAirports data, builds `js/airports.js`, checks
the JavaScript syntax and runs the engine tests on every push and pull request. On pushes to `main`,
on manual runs from `main` and once a week (Monday, 03:17 UTC, to pick up fresh airport data) it also deploys the
site to GitHub Pages.

1. Push this folder to a GitHub repository (`main` branch).
2. In the repository, go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
3. Push again, or run the workflow by hand. The URL appears in the workflow's `deploy` job.

## Notes

- **Codeshares**: enter the operating flight in "Operated by" (e.g. UA9414 → `LH488`). Miles & More credits by
  the **operating** airline: UA9414 operated by Lufthansa earns Points, QP and HON Circle Points, while LH9246
  operated by United earns Points only (Star Alliance). Exception: SWISS LX8000–8499 operated by Edelweiss
  earns like SWISS. Codeshare numbers are often unknown to the route APIs, so the app looks up the operating
  flight first and the marketing number only when that gives no route; the flight dialog says which one the route
  came from. Route lookups try the IATA (`UA9414`) and the ICAO (`UAL9414`) form.
- adsbdb keeps one route per flight number (the one it currently operates) and ignores the date. The app caches
  each lookup per flight number and date, so an answer for one date is not reused for another. Airlines plan routes
  per IATA schedule season (summer from the last Sunday of March, winter from the last Sunday of October), and some
  fly a number on another route in the other season: LH1966 is MUC–OLB in summer and MUC–BER in winter. A route
  looked up in another season than the flight's is explained in the flight dialog; once the flight's season has
  started, "Look up route" there asks adsbdb again. If an airline reused or changed the number, the lookup can still show the wrong route
  (e.g. UA2837 shows NRT–SFO). Type the
  airports by hand, or set the haul, in the dialog in that case.
- **Routes by date (optional)**: with your own AeroDataBox key (Settings → Route lookup), the app asks AeroDataBox
  for the route on the flight date first and falls back to
  adsbdb when it doesn't know the flight or fails (e.g. quota used up). "Call AeroDataBox" there picks where the key
  is from: **directly** from [AeroDataBox](https://doc.aerodatabox.com/direct.html) (`api.aerodatabox.com`; the key
  goes in the `apiKey` query parameter, since that gateway blocks the browser's preflight for its `X-Api-Key`
  header), **via API.Market** ([AeroDataBox on API.Market](https://api.market/store/aedbx/aerodatabox),
  `prod.api.market`, header `x-api-market-key`) or **via RapidAPI** ([AeroDataBox on RapidAPI](https://rapid.aerodatabox.com/pricing),
  headers `X-RapidAPI-Key` / `X-RapidAPI-Host`; the default, also for files saved before the choice existed). A key
  works only the way it was bought; Settings warns when a RapidAPI key is set for another way. Route lookups,
  **Refresh flight data** (Activity: routes, times and aircraft for the year's flights without them) and a flight's
  "↻ Refresh" all go that way. Each lookup costs 2 API units on all three, and "Refresh flight data" first asks to
  confirm how many units it may use (cached answers cost nothing). It stops at the first failure that would repeat
  for every flight (blocked or unreachable, key rejected, quota) and says why in a message that stays until closed;
  such a failure is not saved as the flight's lookup. Each answer is saved as it arrives. When AeroDataBox answers
  that a date is outside your plan (e.g. "must not be earlier than 180 day(s) ago"), the app remembers that range per
  way of calling, doesn't ask (or count) dates outside it, and says so in the flight's times line and the summary (a
  date too far ahead is asked once it is within the range);
  switching the way or the key lets those dates be asked again. On RapidAPI, the free Basic plan has 400 units a month
  (about 200 lookups), at most 1 per second; it covers up to 365 days ahead. With a key
  set, "Look up route" in the dialog replaces a route from another season; a route AeroDataBox gave for the date stays
when it can't answer again (it fails, or the date is now outside your plan), rather than taking adsbdb's. A route
  adsbdb gave because AeroDataBox didn't know the flight is asked of AeroDataBox again by "Look up route" (and a
  flight's "↻ Refresh"), so it is replaced once AeroDataBox knows the flight. Changing a flight's number, operating
  flight or date looks its route up again for the new ones, AeroDataBox first: a looked-up route is replaced, or dropped
  when none is found (a route typed by hand stays). Without an answer (e.g. offline) the route stays, and the dialog
  says which number and date it was looked up for. Times that came from a former operating flight are dropped. The key is saved with your settings, in the
  browser and in the `.json`, so loading the file on another device brings it along: keep the file to yourself.
- **Security**: the page runs only its own scripts and styles, and may connect only to adsbdb and the three
  AeroDataBox hosts (a Content-Security-Policy in `index.html`), so even text that slipped past escaping could neither
  run code nor send your key elsewhere. It sends no referrer. Everything stays in your browser and your `.json`.
- Continental means both airports are in the same country or in the same Miles & More zone (e.g. SEA–SFO,
  FRA–ZRH). The zones follow Miles & More: Europe includes Algeria, Egypt, Libya, Morocco and Tunisia;
  Israel, Jordan and Lebanon belong to "Middle East and Asia" (so FRA–TLV is intercontinental); Greenland
  belongs to North America. Every other flight counts as intercontinental. You can override the haul per flight.
- **Trains** (Austrian AIRail, Lufthansa Express Rail, SWISS Air Rail; choose Train when adding a segment) earn like
  flights, but their QP / HON Circle Points count towards a status only up to 160 QP (Frequent Traveller),
  500 QP (Senator) and 1,000 HON (HON Circle). The limits can be changed in Settings. The **Lufthansa Express
  Bus** earns nothing, and neither do award flights and some special fares (set "Earning" to "No status credit").
- **Edelweiss** earns only on LX8000–8499 code-shares booked with SWISS under the LX number. Enter the LX number,
  with the WK flight under "Operated by" if you like.
- **Retro credits** count in the calendar year of the flight, so date a point correction on the flight date.
- Other Miles & More airline partners (Air Astana, Cathay Pacific, LATAM, Olympic Air) earn award miles
  only, so they count as "No status credit".

## Disclaimer

This is an independent, unofficial tool. It is not affiliated with, endorsed by, or sponsored by
Miles & More GmbH, Deutsche Lufthansa AG, Star Alliance or any airline. "Miles & More", "HON Circle",
"Lufthansa" and all other airline and product names are trademarks of their respective owners. They
are used here only to describe what the tool is compatible with.

Points, status dates and costs are estimates. The official Miles & More terms and your account
statement always apply. Route data comes from [adsbdb.com](https://www.adsbdb.com) and, with your own key,
[AeroDataBox](https://aerodatabox.com/), and may be
incomplete or out of date. Airport data for routes you type by hand (5,400+ airports with an IATA
code) comes from [OurAirports](https://ourairports.com/data/), which is public domain.

## License

[MIT](LICENSE) © 2026 Florian Hibler · Source: [github.com/fhibler/mm-status-tracker](https://github.com/fhibler/mm-status-tracker)
