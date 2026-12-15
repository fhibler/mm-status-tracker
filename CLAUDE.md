# Miles & More Status Tracker – notes for Claude

A dependency-free web app (plain HTML/CSS/JS, no build step) that tracks and forecasts Miles & More status.
It is deployed to GitHub Pages by `.github/workflows/deploy.yml`.

## Layout

- `js/data.js`: airlines and earning groups, zones, default points per segment by calendar year (`MM.POINTS_TABLES`), default rules (`MM.DEFAULT_RULES`, with the user's own periods of points per segment per year in `pointsByYear`), CO₂ price model (`MM.CO2_PRICE`, see `docs/CO2-PRICE-MODEL.md`), Extra Benefits milestones per status (`MM.EXTRA_BENEFITS`, not editable), who paid an upgrade or a CO₂ compensation (`MM.PAID_BY`)
- `js/engine.js`: pure calculation logic (earning by the points table of the flight date (`E.pointsTable`, `E.pointPeriods`, `E.defaultPoints`; the planner's extra segments on 31 December), haul, status, history, rail caps, soft landing, fares per booking, CO₂ price estimate by distance and the cabin paid for, Extra Benefits unlocked with the status held at the time (`E.extraBenefits`, `E.nextExtraBenefit`), planner scenarios with upgrade and CO₂ what-ifs per flight (`E.upgradeWhatIf`, `E.co2WhatIf` (on a flown flight until its status expires, `E.boosterOpen`), `E.whatIfFlight`) built as additive steps (`E.planScenario`, `E.withPlans` for the Planner switch of the dashboard and Extra Benefits)), the optional expense report by the date paid (`E.booking`, `E.fareExpense`, `E.bookings`, `E.fareReimbursed`, `E.unpaidBookings`, `E.paidYears`, `E.expenseReport` of a year or one of its months, with the trips it shows (`E.REPORT_TRIPS`), `E.costSplit` for the dashboard's cost charts, `E.expenseWhatIfs`). Functions that depend on the time take `now` (a Date) as a parameter; a flight is flown from its scheduled departure in UTC (`E.isPlanned`), without looked-up times from its date in the browser's time zone (`E.todayISO`)
- `js/store.js`: state (`flights`, `bookings`, `adjustments`, `stays`, `plans` (`S.newPlan`), `apiCache`), `S.normalize` (fills defaults, resets invalid choice fields, drops invalid entries; migrations: upgrade type `voucher` is read as `miles`, and the old single points table `rules.points` becomes own periods of the years before 2027 with flights where it differs from the default (temporary)), `S.pointPeriods` / `S.setPointPeriods` (a year's periods of points per segment made valid and covering the year, each with only the values that differ from the year's default, which `E.pointPeriods` fills in; a year equal to its default isn't kept, so defaults are never saved), `S.parse` (refuses other files and older versions), `S.load` (keeps a copy of saved data it can't read under `S.UNREADABLE_KEY`), `.json` import/export, `S.saveFlight` / `S.deleteFlight` (a fare's payment details, `S.newExpense`, go with its booking, else with the segment), the expense report's CSV (`S.expenseCsv`, `S.expenseCsvName`), a prune on load, import, save / delete and booster removal that drops bookings without segments, what-ifs of flights that can't take them any more (deleted, moved to another year, locked or not upgradable) and cached lookups no flight uses once older than `S.CACHE_KEEP` (7 days), demo data. `S.normalize` keeps only the own fields of a flight, correction or stay (`S.newFlight`, `S.newAdjustment`, `S.newStay`)
- `js/api.js`: route lookup via AeroDataBox (by date, with the user's key from `state.settings.aerodataboxKey`, called directly, via API.Market or via RapidAPI as `state.settings.aerodataboxVia` says (`A.ADB_VIA`), both saved in the `.json`; the direct gateway gets the key as the `apiKey` query parameter, since it blocks the browser's preflight for a key header) and adsbdb.com, with a cache per flight number and date (`A.cacheKey`) that is saved in the `.json`, provisional answers from another IATA season (`A.isProvisional`, `E.iataSeason`), and codeshares, which ask the operating flight first and fall back to the marketing number (`A.resolveRoute`). AeroDataBox answers also carry the departure and arrival times (UTC and local) and the aircraft, which a flight keeps in `f.times` (`A.timesFromCache`; `E.flightTimes` ignores times of another number, date or operating flight); adsbdb knows neither. The flight dialog looks the route up again when the number, operating flight or date changes; a looked-up route goes only when the new lookup finds none, and stays (named as looked up for the old ones) when it gives no answer, e.g. offline. AeroDataBox can list several routes for one number on a date (`A.legs`); the flight's airports pick one (`A.legIndex`), and the dialog offers a choice. Flights on the same day are sorted by departure in UTC (`E.byDeparture`). A failure that repeats for every flight (`A.repeats`: blocked or unreachable, key rejected, quota) is returned as `failure` and not cached; an error, or adsbdb's "not found" while AeroDataBox failed, is no final answer (`A.settled`) and is asked again, and a forced lookup while AeroDataBox fails keeps its earlier answer; "Refresh flight data" asks first what it costs (`A.timesCalls` × `A.UNITS_PER_CALL`) and stops at such a failure. A plan's date range, learned from AeroDataBox's 400 answers, is kept per way of calling in `state.settings.aerodataboxLimits` (`A.outsidePlan`, `A.forgetPlanNotes`); dates outside it are not asked
- `js/app.js`, `js/charts.js`: UI and SVG charts; `js/theme.js`: sets light or dark before the page is drawn
- `js/airports.js`: generated in CI by `tools/build-airports.ps1` and git-ignored
- `tests/engine.test.js` (Node, run by CI), plus `tests/browser.html` to run the same tests in a browser, followed by
  `tests/ui.test.js` (browser only: drives the Settings editor for points per segment and the flight dialog's route
  lookup in the real page, with an in-memory localStorage and a stubbed fetch)

## Updating Miles & More rules or airline data

Follow **[docs/UPDATING-RULES.md](docs/UPDATING-RULES.md)**. It covers the sources, how to read them (the
pages are behind a bot check, so use the built-in browser and never bypass it), what to compare, which files
to change, and what to do about saved user data when a default changes.

## Working here

- No Node or Python on the dev machine. Preview with the launch config "mm-status-tracker" in the git-ignored
  `.claude/launch.json` (runs `powershell -NoProfile -ExecutionPolicy Bypass -File tools/serve.ps1`, port 8765; create
  it if missing), and run the tests at http://localhost:8765/tests/browser.html.
- Keep it dependency-free: no npm packages, no CDN libraries.
- `index.html` has a Content-Security-Policy: only the app's own scripts and styles, and connections only to adsbdb and
  `A.ADB_VIA`'s hosts (a test checks both). So no inline scripts, `style` attributes or `on…` handlers: markup built in
  `js/` uses classes, and a value known only at run time is set through the DOM (`el.style.width = …`).
- Code quality: make sure the code is bug-free, well designed and well tested. Neither over-engineer (unneeded
  abstractions, fallbacks) nor under-engineer (hacks, duplication); simplify or refactor over-engineered code wherever it
  makes it more maintainable. Keep the code elegant, follow best practices and integrate cleanly with the rest of the app.
- Tests: every critical behaviour is tested. Tests are clean, test the real production code, stub only the minimum
  that's needed, and don't duplicate each other.
- Documentation: leave no stale documentation; update README, this file and `docs/` with every change they describe.
- Commits: use the repo's git identity, and add no AI or Claude attribution lines. Commit and push only when asked.
- To push over HTTPS from a non-interactive shell, set `GCM_GUI_PROMPT=1 GIT_TERMINAL_PROMPT=0`.
