/* Dependency-free tests for engine, store, API and the chart helpers: `node tests/engine.test.js` (CI), or tests/browser.html */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

// The app's scripts run in their own context (like a browser page), which has only the language's globals:
// the browser ones they use are passed in. fetch is stubbed per test via `respond`.
let respond = () => { throw new Error('unexpected fetch'); };
const ctx = { console, setTimeout, fetch: async (url, opts) => respond(url, opts) };
ctx.window = ctx;
vm.createContext(ctx);
for (const f of ['data.js', 'airports.js', 'engine.js', 'api.js', 'store.js', 'charts.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8'), ctx, { filename: f });
}
const { MM } = ctx;
const E = MM.engine, S = MM.store, A = MM.api;
A.adbGap = 0;   // no wait between AeroDataBox requests
const rules = MM.DEFAULT_RULES;
const TODAY = '2026-06-15';   // fixed "today": later items are planned
const noon = (iso) => new Date(`${iso}T12:00`);   // the moment `now` (local time) of functions that depend on it
const NOW = noon(TODAY);
// Objects and arrays made by the app come from its context; compare their fields (or joined strings), since
// deepStrictEqual also compares prototypes and those differ between contexts.
const ap = (country) => ({ iata: 'X', country, lat: 0, lon: 0 });
const r = (o, d) => ({ origin: ap(o), destination: ap(d) });
const fraJfk = r('DE', 'US'), fraZrh = r('DE', 'CH');
const flight = (o) => ({ ...S.newFlight('2026-03-01'), ...o });
const lhBiz = (o) => flight({ flightNo: 'LH400', route: fraJfk, bookedClass: 'Business', upgradeClass: 'Business', ...o });
const state = (o = {}) => S.normalize(o);   // a state as the app holds it
const pts = (e) => [e.p, e.qp, e.hon].join(',');
const earn = (o) => E.earn(flight(o), rules);

/* ---------- IATA schedule seasons (2026: summer from 29 Mar, winter from 25 Oct) ---------- */
assert.strictEqual(['2026-03-28', '2026-03-29', '2026-10-24', '2026-10-25', '2027-01-10', '2025-12-31'].map(E.iataSeason).join(','), 'W25,S26,S26,W26,W26,W25');
assert.strictEqual(E.iataSeason('2026-11-17T08:00:00.000Z'), 'W26');   // a fetchedAt timestamp works too

/* ---------- flight numbers and airports ---------- */
assert.strictEqual(E.parseFlightNo('lh 400').iata, 'LH400');
assert.strictEqual(E.parseFlightNo('4Y123').code, '4Y');
assert.strictEqual(E.parseFlightNo('DLH400').code, 'LH');       // ICAO form
assert.strictEqual(E.parseFlightNo('LGL4591').code, 'LG');
assert.strictEqual(E.parseFlightNo('12345'), null);
assert.strictEqual(E.parseFlightNo('XYZ123'), null);            // unknown ICAO prefix
// the airline comes from the flight number; adsbdb's name only for airlines not in the list
assert.strictEqual(E.airlineName(flight({ flightNo: 'LH1', route: { ...fraJfk, airlineName: 'Other' } })), 'Lufthansa');
assert.strictEqual(E.airlineName(flight({ flightNo: 'ZZ1', route: { ...fraJfk, airlineName: 'Zed Air' } })), 'Zed Air');
assert.strictEqual(E.airlineName(flight({ flightNo: 'ZZ1', route: { ...fraJfk, airlineName: 'United', via: 'UA1' } })), 'ZZ');   // operator's name
assert.strictEqual(MM.airport('aus').city, 'Austin');
assert.strictEqual(MM.airport('XXX'), null);

/* ---------- haul: same country or same Miles & More zone is continental ---------- */
{
  const haul = (o, d) => E.autoHaul(flight({ route: r(o, d) }));
  assert.strictEqual(haul('DE', 'US'), 'intercontinental');
  assert.strictEqual(haul('DE', 'CH'), 'continental');
  assert.strictEqual(haul('US', 'US'), 'continental');           // SEA–SFO
  assert.strictEqual(haul('US', 'CA'), 'continental');
  assert.strictEqual(haul('JP', 'US'), 'intercontinental');
  assert.strictEqual(haul('DE', 'EG'), 'continental');           // North Africa is Europe
  assert.strictEqual(haul('DE', 'TN'), 'continental');
  assert.strictEqual(haul('DE', 'IL'), 'intercontinental');      // Israel is Asia
  assert.strictEqual(haul('DK', 'GL'), 'intercontinental');      // Greenland is North America
  assert.strictEqual(haul('CA', 'GL'), 'continental');
  assert.strictEqual(E.haul(flight({ route: fraJfk, haulOverride: 'continental' })), 'continental');
  assert.strictEqual(E.haul(flight({ route: null })), null);     // flight without route: unknown
  assert.strictEqual(E.haul(flight({ route: null, transport: 'rail' })), 'continental');
  const e = earn({ flightNo: 'LH1', route: null });
  assert.strictEqual(`${e.unknown}:${pts(e)}`, 'true:0,0,0');      // unknown haul earns nothing
}

/* ---------- earning per segment ---------- */
assert.strictEqual(pts(earn({ flightNo: 'LH1', route: fraJfk, bookedClass: 'First', upgradeClass: 'First' })), '400,400,400');
// upgrades: only those paid online before check-in (fixed price, bid) earn the upgraded class
{
  const up = (upgradeType) => earn({ flightNo: 'LH1', route: fraJfk, bookedClass: 'Economy', upgradeClass: 'Business', upgradeType }).p;
  assert.strictEqual(['fixed-online', 'bid', 'fixed-airport', 'miles', 'operational', ''].map(up).join(','), '200,200,60,60,60,60');
  const e = earn({ flightNo: 'LH1', route: fraJfk, bookedClass: 'Economy', upgradeClass: 'Business', upgradeType: 'bid', earnClassOverride: 'Premium Economy' });
  assert.strictEqual(`${e.cls}:${pts(e)}`, 'Premium Economy:80,80,0');   // cabin override beats the upgrade
}

/* ---------- points per segment by calendar year and period ---------- */
{
  const pe = (o) => pts(earn({ flightNo: 'LH1', route: fraJfk, bookedClass: 'Premium Economy', upgradeClass: 'Premium Economy', ...o }));
  // default tables: 120 in intercontinental Premium Economy for flights from 1 Jan 2027 (also Star Alliance, Points only)
  assert.strictEqual([['2026-12-31'], ['2027-01-01'], ['2023-06-01']].map(([date]) => pe({ date })).join('|'), '80,80,0|120,120,0|80,80,0');
  assert.strictEqual(pe({ date: '2027-03-01', flightNo: 'UA1' }), '120,0,0');
  assert.strictEqual(pe({ date: '2027-03-01', flightNo: 'UA1', route: fraZrh }), '20,0,0');   // continental unchanged
  assert.strictEqual(E.pointPeriods(rules, 2027).map(p => `${p.from}:${p.points.intercontinental['Premium Economy']}`).join(), '2027-01-01:120');
  // a year's own periods: each until the day before the next one; other years keep their default
  const biz = (n) => ({ intercontinental: { Business: n } });
  const ps = S.pointPeriods(2027, [{ from: '2027-05-30', points: biz(250) }, { from: '2027-01-01', points: {} }]);
  const own = { ...rules, pointsByYear: { 2027: ps } };
  const bizOn = (date) => E.earn(lhBiz({ date }), own).p;
  assert.strictEqual(['2026-06-01', '2027-05-29', '2027-05-30', '2027-12-31'].map(bizOn).join(), '200,200,250,250');
  assert.strictEqual(ps.map((p, i) => `${p.from}–${E.periodEnd(ps, i)}`).join(), '2027-01-01–2027-05-29,2027-05-30–2027-12-31');
  // saved: of each period only the values that differ from the year's default, also when given with all values;
  // the others are the default, so a correction of it reaches them
  const full = E.pointPeriods(own, 2027);
  assert.strictEqual(JSON.stringify(S.pointPeriods(2027, full)), JSON.stringify(ps));
  assert.strictEqual(JSON.stringify(ps.map(p => p.points)), '[{},{"intercontinental":{"Business":250}}]');
  assert.strictEqual(full.map(p => `${p.points.intercontinental.Business}/${p.points.intercontinental['Premium Economy']}`).join(), '200/120,250/120');
  const pe2027 = E.defaultPoints(2027).intercontinental;
  pe2027['Premium Economy'] = 130;   // a corrected default
  try {
    assert.strictEqual(E.pointPeriods(own, 2027).map(p => p.points.intercontinental['Premium Economy']).join(), '130,130');
  } finally { pe2027['Premium Economy'] = 120; }
  // made valid: only real dates in the year, sorted, one per date, the first from 1 January, equal neighbours joined
  const v = S.pointPeriods(2027, [{ from: '2027-09-01', points: biz(300) }, { from: '2026-12-01', points: biz(1) }, { from: '2027-02-30', points: biz(2) },
    { from: '2027-03-01', points: biz(250) }, { from: '2027-03-01', points: biz(3) }, { from: '2027-04-01', points: biz(250) }, null]);
  assert.strictEqual(v.map(p => `${p.from}:${p.points.intercontinental.Business}`).join(), '2027-01-01:250,2027-09-01:300');
  // the default all year is no own period (not saved): also when split into periods of the same values
  assert.strictEqual(S.pointPeriods(2027, [{ from: '2027-01-01', points: {} }, { from: '2027-06-01', points: biz(200) }]), null);
  assert.strictEqual(S.pointPeriods(2027, 'x'), null);
  assert.strictEqual(S.pointPeriods(2026, [{ from: '2026-01-01', points: E.defaultPoints(2027) }]).length, 1);   // 120 differs in 2026
  const ru = { pointsByYear: { 2027: ps } };
  S.setPointPeriods(ru, 2028, [{ from: '2028-01-01', points: biz(210) }]);
  S.setPointPeriods(ru, 2027, null);
  assert.strictEqual(Object.keys(ru.pointsByYear).join(), '2028');
  // the planner's extra segments count on 31 December, by the table that applies then
  const row = { count: 1, kind: 'STAR', haul: 'intercontinental', cls: 'Premium Economy', co2Level: 'none' };
  assert.strictEqual([2026, 2027].map(y => E.mixRowEarn(row, y, rules).p).join(), '80,120');
  assert.strictEqual(E.mixRowEarn({ ...row, kind: 'LHG', cls: 'Business' }, 2027, own).p, 250);
}

// earning groups as listed by Miles & More
assert.strictEqual(earn({ flightNo: 'OU1', route: fraZrh }).qp, 20);    // Croatia: Lufthansa Group
assert.strictEqual(earn({ flightNo: 'LO1', route: fraZrh }).qp, 20);    // LOT
assert.strictEqual(pts(earn({ flightNo: 'LG1', route: fraZrh, bookedClass: 'Business', upgradeClass: 'Business' })), '40,40,40');   // Luxair
assert.strictEqual(pts(earn({ flightNo: 'A31', route: fraZrh })), '20,0,0');   // Aegean: Star Alliance, Points only
assert.strictEqual(earn({ flightNo: 'CX1', route: fraJfk }).p, 0);       // Cathay: no status credit
// the three official examples from the "Points system" page
assert.strictEqual(pts(earn({ flightNo: 'LX1', route: r('CH', 'TH'), bookedClass: 'Business', upgradeClass: 'Business' })), '200,200,200');   // ZRH–BKK
assert.strictEqual(pts(earn({ flightNo: 'TG1', route: r('DE', 'TH') })), '60,0,0');                                                          // FRA–BKK Thai
{
  const a = earn({ flightNo: 'LX1', route: r('CH', 'DE'), bookedClass: 'Business', upgradeClass: 'Business' });
  const b = earn({ flightNo: 'LH1', route: r('DE', 'TH'), bookedClass: 'Business', upgradeClass: 'Business' });
  assert.strictEqual(pts({ p: a.p + b.p, qp: a.qp + b.qp, hon: a.hon + b.hon }), '240,240,240');                                              // ZRH–MUC–BKK
}
// codeshares: the operating airline decides
assert.strictEqual(E.earningGroup(flight({ flightNo: 'UA1', operatingFlightNo: 'LH488' })), 'LHG');
assert.strictEqual(E.earningGroup(flight({ flightNo: 'LH9246', operatingFlightNo: 'UA679' })), 'STAR');
assert.strictEqual(E.earningGroup(flight({ flightNo: 'LH1', operatingFlightNo: 'ZZ1' })), 'LHG');   // unknown operator: marketing airline
assert.strictEqual(E.earningGroup(flight({ flightNo: 'LH1', operatingFlightNo: 'UA1', earningGroup: 'NONE' })), 'NONE');   // override
// Edelweiss: only LX8000–8499 operated by Edelweiss earns (like SWISS); WK numbers and other LX numbers on WK don't
assert.strictEqual(E.earningGroup(flight({ flightNo: 'LX8123', operatingFlightNo: 'WK123' })), 'LHG');
assert.strictEqual(E.earningGroup(flight({ flightNo: 'LX1000', operatingFlightNo: 'WK1000' })), 'NONE');
assert.strictEqual(E.earningGroup(flight({ flightNo: 'LX8123', operatingFlightNo: 'UA1' })), 'STAR');
assert.strictEqual(E.earningGroup(flight({ flightNo: 'WK123' })), 'NONE');
// trains earn like flights (continental by default), buses earn nothing
assert.strictEqual(E.earningGroup(flight({ flightNo: 'LH1', transport: 'bus' })), 'NONE');
{
  const e = earn({ flightNo: 'LH1', transport: 'rail', route: null, bookedClass: 'Business', upgradeClass: 'Business' });
  assert.strictEqual(`${pts(e)}:${e.rail}:${e.haul}`, '40,40,40:true:continental');
}
// CO₂ boosters, for flights only
assert.strictEqual(pts(earn({ flightNo: 'LX1', route: fraJfk, bookedClass: 'Business', upgradeClass: 'Business', co2Level: 'large' })), '300,300,240');
assert.strictEqual(pts(earn({ flightNo: 'LH1', route: fraZrh, co2Level: 'small' })), '21,21,0');
{
  const train = flight({ flightNo: 'LH1', transport: 'rail', co2Level: 'large', co2Cost: 9 });
  assert.strictEqual(`${pts(E.earn(train, rules))}:${E.cost(train, 0).co2}`, '20,20,0:0');
}

/* ---------- date field ---------- */
assert.strictEqual(['2026/01/15', '2026-1-15', '2026.1.5', '20260115', '2026/02/30', '2026/13/01', '15.01.2026'].map(E.parseDate).join(','),
  '2026-01-15,2026-01-15,2026-01-05,2026-01-15,,,');
// dates shown in the page: a real date (or a time stamp starting with one), never other text, since it goes into HTML
assert.strictEqual(['2026-11-17', '2026-11-17T08:00:00.000Z', '<img src=x', '2026-13-01', null].map(MM.charts.fmtDate).join(','), '17 Nov 2026,17 Nov 2026,–,–,–');
// any other text from the data goes through esc
assert.strictEqual(MM.charts.esc(`<a href="x" title='y'>&`), '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;');

/* ---------- money fields: a comma is a decimal separator too; three digits after it group thousands ---------- */
assert.strictEqual(['9,11', '9.11', '146,60', ' 146.6 ', '9,', ',5', '1.234,56', '1,234.56', '1.000.000', '12 345,6', '€ 7,30', "1'200.50", '1,200', '€1.000']
  .map(E.parseAmount).join(' '), '9.11 9.11 146.6 146.6 9 0.5 1234.56 1234.56 1000000 12345.6 7.3 1200.5 1200 1000');
assert.strictEqual(['', null, undefined, 'abc', '-5', '5-3', '.', 0, 12.5].map(E.parseAmount).join(' '), '0 0 0 0 0 0 0 0 12.5');

/* ---------- status ---------- */
{
  const status = (p, qp, hon, qpRail = 0, honRail = 0) => E.status({ p, qp, hon, qpRail, honRail }, rules);
  assert.strictEqual(status(650, 325, 0), 'FTL');
  assert.strictEqual(status(2000, 999, 0), 'FTL');
  assert.strictEqual(status(2000, 1000, 0), 'SEN');
  assert.strictEqual(status(0, 0, 6000), 'HON');
  // train QP / HON count only up to the caps (FTL 160 QP, SEN 500 QP, HON 1,000 HON)
  assert.strictEqual(status(700, 400, 0, 300), 'NONE');           // 100 + min(300, 160) = 260 < 325
  assert.strictEqual(status(700, 500, 0, 300), 'FTL');            // 200 + 160 = 360
  assert.strictEqual(status(2000, 1199, 0, 700), 'FTL');          // SEN: 499 + 500 = 999 < 1,000
  assert.strictEqual(status(2000, 1200, 0, 700), 'SEN');          // 500 + 500 = 1,000
  assert.strictEqual(status(0, 0, 6500, 0, 1500), 'HON');         // 5,000 + 1,000
  assert.strictEqual(status(0, 0, 6500, 0, 1600), 'NONE');        // 4,900 + 1,000 = 5,900
  // a year of trains: the totals keep the rail share, the status uses the capped value
  const trains = Array.from({ length: 10 }, (_, i) => flight({ id: 't' + i, date: `2020-03-${String(i + 1).padStart(2, '0')}`, flightNo: 'LH1', transport: 'rail', route: null }));
  const s = E.yearSummary(state({ flights: trains }), 2020, NOW);
  assert.strictEqual(`${s.actual.qp}:${s.actual.qpRail}`, '200:200');
  assert.strictEqual(E.effective(s.actual, 'FTL', rules).qp, 160);
  assert.strictEqual(E.gap(s.actual, 'FTL', rules).qp, 165);
}
// validity: until the end of February of the year after next (leap years included)
assert.strictEqual(E.validUntil(2026), '2028-02-29');
assert.strictEqual(E.validUntil(2025), '2027-02-28');

/* ---------- year summary: flown vs planned, forecast, costs ---------- */
{
  const st = state({
    flights: [
      lhBiz({ id: 'f1', date: '2026-03-01', bookingCode: 'B1', upgradeCost: 50 }),                         // flown, 200; upgrade cost without upgrade
      lhBiz({ id: 'f2', date: '2026-09-01', bookingCode: 'B1', flightNo: 'LH401' }),                       // planned, 200
      lhBiz({ id: 'f3', date: '2026-10-01', flightNo: 'LH402', includeInPlan: false, flightCost: 999 }),  // planned, left out
      flight({ id: 'f4', date: '2026-07-01', flightNo: 'LH403', route: fraJfk, bookedClass: 'Economy', upgradeClass: 'Business',
        upgradeType: 'fixed-online', upgradeCost: 300, flightCost: 100, co2Level: 'none', co2Cost: 50 }),  // planned, 200; CO₂ cost without booster
    ],
    bookings: { B1: { fare: 1000 } },
    adjustments: [{ id: 'a1', date: '2026-04-01', p: 400, qp: 100, hon: 0, remark: 'retro credit' }],
  });
  const s = E.yearSummary(st, 2026, NOW);
  assert.strictEqual(s.rows.map(x => `${x.f.id}:${x.planned}:${x.counts}`).join(' '), 'f1:false:true f4:true:true f2:true:true f3:true:false');
  assert.strictEqual(pts(s.actual), '600,300,200');                // f1 + correction
  assert.strictEqual(pts(s.forecast), '1000,700,600');             // + f4 + f2 (f3 left out)
  assert.strictEqual(`${s.statusActual}:${s.statusForecast}`, 'NONE:FTL');
  assert.strictEqual(`${s.reached.actual.FTL}:${s.reached.forecast.FTL}:${s.reached.forecastBy.FTL}`, 'undefined:2026-07-01:LH403');
  // costs: booking B1 once, on its first segment f1; upgrade cost only when upgraded, CO₂ cost only with a booster; f3 not counted
  assert.strictEqual(Object.values(s.cost.actual).join(','), '1000,0,0,1000');
  assert.strictEqual(Object.values(s.cost.plan).join(','), '100,300,0,400');
  assert.strictEqual(Object.values(s.cost.all).join(','), '1100,300,0,1400');
  // an item dated today is flown; on the same day flights come before corrections, which decides the reached date
  const sameDay = state({
    flights: [lhBiz({ id: 'g1', date: TODAY }), lhBiz({ id: 'g2', date: '2026-06-01' })],
    adjustments: [{ id: 'a', date: TODAY, p: 250, qp: 0, hon: 0, remark: 'r' }],
  });
  const t = E.yearSummary(sameDay, 2026, NOW);
  assert.strictEqual(`${t.rows[1].planned}:${t.events.map(x => (x.f ? x.f.id : 'adj')).join(',')}`, 'false:g2,g1,adj');
  assert.strictEqual(`${t.reached.actual.FTL}:${t.reached.forecastBy.FTL}`, `${TODAY}:Correction`);   // 400 P after g1, 650 with the correction
  // unknown haul: counted only for flights in the forecast that would earn
  const unknown = state({ flights: [
    flight({ id: 'u1', flightNo: 'LH1' }), flight({ id: 'u2', flightNo: 'CX1' }),
    flight({ id: 'u3', date: '2026-09-01', flightNo: 'LH1', includeInPlan: false }),
  ] });
  assert.strictEqual(E.yearSummary(unknown, 2026, NOW).unknown, 1);
  // a booking with segments in two years: the whole fare counts once, in the year of its first segment
  const two = state({ flights: [lhBiz({ id: 'y', date: '2027-01-10', bookingCode: 'X' }), lhBiz({ id: 'x', date: '2026-12-20', bookingCode: 'X' })], bookings: { X: { fare: 900 } } });
  assert.strictEqual(`${E.yearSummary(two, 2026, NOW).cost.plan.flight}:${E.yearSummary(two, 2027, NOW).cost.plan.flight}`, '900:0');
  // the first segment left out of the forecast: the fare moves to the next segment that counts
  two.flights.find(f => f.id === 'x').includeInPlan = false;
  assert.strictEqual(`${E.yearSummary(two, 2026, NOW).cost.plan.flight}:${E.yearSummary(two, 2027, NOW).cost.plan.flight}`, '0:900');
}

/* ---------- point corrections and Marriott Bonvoy stays ---------- */
{
  const st = state({ flights: [lhBiz({ id: 'f', date: '2020-05-01' })], adjustments: [
    { id: 'a1', date: '2020-06-01', p: 1400, qp: 400, hon: 0, remark: 'retro credit' },
    { id: 'a2', date: '2020-07-01', p: -10, qp: 0, hon: 0, remark: 'deduction' },
  ] });
  const s = E.yearSummary(st, 2020, NOW);
  assert.strictEqual(`${s.actual.p}:${s.actual.qp}:${s.adjTotal.p}:${s.events.length}`, '1590:600:1390:3');
  assert.strictEqual(s.statusActual, 'FTL');
  // a deduction below the threshold takes the status away again, and with it the date it was reached
  const down = E.yearSummary(state({ ...st, adjustments: [...st.adjustments, { id: 'a3', date: '2020-08-01', p: -1000, qp: 0, hon: 0, remark: 'r' }] }), 2020, NOW);
  assert.strictEqual(`${down.statusActual}:${down.reached.actual.FTL}:${down.reached.forecast.FTL}:${down.reached.forecastBy.FTL}`, 'NONE:undefined:undefined:undefined');
}
{
  // 40 Points per stay of 2+ nights, no QP / HON; here capped at 100 per year, so the third stay earns 20
  const stay = (id, date, nights) => ({ id, date, nights, hotel: 'H', remark: '' });
  const st = state({
    settings: { rules: { marriott: { maxPointsPerYear: 100 } } },
    stays: [stay('s1', '2020-02-03', 1), stay('s2', '2020-03-03', 2), stay('s3', '2020-04-03', 3), stay('s4', '2020-05-03', 2), stay('s5', '2020-06-03', 4), stay('s6', '2021-01-10', 2)],
  });
  const s = E.yearSummary(st, 2020, NOW);
  assert.strictEqual(s.stays.map(x => `${x.e.p}${x.e.reason}`).join(','), '0short,40ok,40ok,20partial,0cap');
  assert.strictEqual(`${pts(s.actual)}:${s.stayTotal.p}`, '100,0,0:100');
  assert.strictEqual(E.yearSummary(st, 2021, NOW).stayTotal.p, 40);   // the cap resets each year
  assert.strictEqual(E.years(st, NOW).join(','), '2020,2021,2026');    // years with items, plus the current one
}

/* ---------- history: soft landing and starting status ---------- */
{
  const segs = (year, n) => Array.from({ length: n }, (_, i) => lhBiz({ id: `${year}-${i}`, date: `${year}-05-${String(i + 1).padStart(2, '0')}` }));
  const held = (flights) => Object.fromEntries(E.history(state({ flights }), undefined, NOW).map(x => [x.year, `${x.carriedIn},${x.held},${x.downgraded}`]));
  assert.strictEqual(E.softLanding('HON'), 'SEN');
  assert.strictEqual(E.softLanding('NONE'), 'NONE');
  // Senator in 2020, nothing after: SEN through Feb 2022, FTL from Mar 2022, Base from Mar 2023 (gap years filled in)
  let h = held(segs(2020, 10));
  assert.strictEqual([2020, 2021, 2022, 2023, 2024].map(y => h[y]).join(' | '), 'NONE,SEN,false | SEN,SEN,false | FTL,FTL,true | NONE,NONE,true | NONE,NONE,false');
  // HON Circle in 2020, only FTL earned in 2021: the soft landing (SEN) beats the earned FTL
  h = held([...segs(2020, 30), ...segs(2021, 4)]);
  assert.strictEqual([2021, 2022, 2023].map(y => h[y]).join(' | '), 'HON,HON,false | SEN,SEN,true | FTL,FTL,true');
  // requalified each year, then not
  h = held([...segs(2020, 10), ...segs(2021, 10), ...segs(2022, 10)]);
  assert.strictEqual(`${h[2023]} | ${h[2024]}`, 'SEN,SEN,false | FTL,FTL,true');
  // lands on FTL in March 2022, then earns Senator again in May 2022
  h = held([...segs(2020, 10), ...segs(2022, 10)]);
  assert.strictEqual(`${h[2022]} | ${h[2023]}`, 'FTL,SEN,false | SEN,SEN,false');

  // starting status from the statement: counts as earned in that year and carries into the next
  const st = state({ flights: segs(2026, 1), settings: { startStatus: { status: 'SEN', year: 2025 } } });
  const y = (hist, year) => hist.find(x => x.year === year);
  const hist = E.history(st, 2027, NOW);
  assert.strictEqual(`${y(hist, 2025).statusActual}:${y(hist, 2025).fromStatement}`, 'SEN:true');
  assert.strictEqual(`${y(hist, 2026).carriedIn}:${y(hist, 2026).held}:${y(hist, 2026).hasPrev}`, 'SEN:SEN:true');
  assert.strictEqual(`${y(hist, 2027).held}:${y(hist, 2027).carriedByPlan}`, 'FTL:false');   // not requalified in 2026: soft landing
  // planned flights that requalify in 2026 carry Senator into 2027
  const planned = Array.from({ length: 10 }, (_, i) => lhBiz({ id: 'p' + i, date: `2026-09-${String(i + 1).padStart(2, '0')}` }));
  const fc = y(E.history(state({ ...st, flights: [...st.flights, ...planned] }), 2027, NOW), 2027);
  assert.strictEqual(`${fc.carriedIn}:${fc.held}:${fc.carriedByPlan}:${fc.downgraded}`, 'SEN:SEN:true:false');
  // a statement status below the one earned with tracked flights changes nothing
  const lower = y(E.history(state({ flights: segs(2025, 10), settings: { startStatus: { status: 'FTL', year: 2025 } } }), undefined, NOW), 2025);
  assert.strictEqual(`${lower.statusActual}:${lower.fromStatement}`, 'SEN:false');
  // the planner counts it in every step: Senator from the statement in 2026 with a single flight
  const sc = E.planScenario(state({ flights: segs(2026, 1), settings: { startStatus: { status: 'SEN', year: 2026 } } }), 2026, S.newPlan(), NOW);
  assert.strictEqual(`${sc.status.actual}:${sc.status.forecast}:${sc.status.total}:${sc.base.fromStatement}`, 'SEN:SEN:SEN:true');
  const none = y(E.history(state({ flights: segs(2026, 1) }), undefined, NOW), 2026);
  assert.strictEqual(`${none.carriedIn}:${none.hasPrev}`, 'NONE:false');
}

/* ---------- Extra Benefits: milestones of the status held while collecting ---------- */
{
  const segs = (dates) => dates.map(d => lhBiz({ id: d, date: d }));   // 200 P / QP / HON each
  const may = (n) => Array.from({ length: n }, (_, i) => `2026-05-${String(i + 1).padStart(2, '0')}`);
  const ladders = (o, year = 2026, now = NOW) => {
    const st = state(o);
    return E.extraBenefits(st, E.history(st, year, now).find(h => h.year === year), now);
  };
  const benefits = (...args) => Object.fromEntries(ladders(...args).map(b => [b.key, b]));
  const periods = (b) => b.periods.map(p => `${p.from}..${p.to || ''}`).join(' ');
  const next = (l) => { const n = E.nextExtraBenefit(l); return n ? `${n.l.key} ${n.m.at} ${n.m.forecast ? n.m.forecast.date : '-'}` : '-'; };
  const sen2024 = Array.from({ length: 10 }, (_, i) => `2024-04-${String(i + 1).padStart(2, '0')}`);
  const at = (b, i, which) => { const x = b.milestones[i][which]; return x ? `${x.date} ${x.by}` : '-'; };
  // no status at the start: FTL on 4 May (800 QP, so its 700 and 800 QP milestones too), Senator on 10 May, 2,200 QP on 11 May;
  // two planned flights reach 2,500 QP in the forecast
  let b = benefits({ flights: segs([...may(11), '2026-09-01', '2026-09-02']) });
  assert.strictEqual([at(b.FTL, 1, 'actual'), at(b.SEN, 0, 'actual'), at(b.SEN, 1, 'actual'), at(b.SEN, 1, 'forecast')].join(' | '),
    '2026-05-04 LH400 | 2026-05-11 LH400 | - | 2026-09-02 LH400');
  assert.strictEqual(`${b.SEN.total.actual}:${b.SEN.total.forecast}:${b.FTL.held.actual}:${b.SEN.held.actual}:${b.HON.held.forecast}`, '2200:2600:true:true:false');
  assert.strictEqual(b.HON.milestones.every(m => !m.forecast), true);
  assert.strictEqual(`${periods(b.FTL)} | ${periods(b.SEN)}`, '2026-05-04..2026-05-09 | 2026-05-10..');
  // the next one is the first forecast that isn't unlocked yet; planned flights left out of the forecast don't count
  assert.strictEqual(next(ladders({ flights: segs([...may(11), '2026-09-01', '2026-09-02']) })), 'SEN 2500 2026-09-02');
  const out = segs(['2026-09-01', '2026-09-02']).map(f => ({ ...f, includeInPlan: false }));
  assert.strictEqual(`${at(benefits({ flights: [...segs(may(11)), ...out] }).SEN, 1, 'forecast')}:${next(ladders({ flights: [...segs(may(11)), ...out] }))}`, '-:SEN 2500 -');
  assert.strictEqual(next(ladders({ flights: segs(['2026-05-01']) })), '-');   // no status, no ladder
  // HON Circle carried in from 2025: the Senator ladder doesn't apply, however many QP
  b = benefits({ flights: segs([...Array.from({ length: 30 }, (_, i) => `2025-04-${String(i + 1).padStart(2, '0')}`), ...may(13)]) });
  assert.strictEqual(`${b.SEN.held.forecast}:${b.SEN.total.actual}:${at(b.SEN, 0, 'actual')}:${at(b.HON, 0, 'actual')}`, 'false:2600:-:-');
  // Senator from the statement for 2026: held from 1 Jan, so no FTL milestones at 700 / 800 QP
  b = benefits({ flights: segs(may(11)), settings: { startStatus: { status: 'SEN', year: 2026 } } });
  assert.strictEqual(`${at(b.FTL, 0, 'actual')}:${at(b.SEN, 0, 'actual')}`, '-:2026-05-11 LH400');
  // Senator 2024, not requalified in 2025: Senator until the end of Feb 2026, FTL from March. 800 QP in February
  // unlock the FTL eVoucher (700 QP) and exchange (800 QP) on 1 March; before March they count for the Senator ladder only
  b = benefits({ flights: segs([...sen2024, '2026-02-01', '2026-02-02', '2026-02-03', '2026-02-04']) });
  assert.strictEqual(`${b.SEN.held.actual}:${b.FTL.held.actual}:${at(b.FTL, 0, 'actual')}:${at(b.FTL, 1, 'actual')}`, 'true:true:2026-03-01 status from March:2026-03-01 status from March');
  assert.strictEqual(`${periods(b.SEN)} | ${periods(b.FTL)}`, '2026-01-01..2026-02-28 | 2026-03-01..');
  // … and a flight on 1 March that earns Senator again: Frequent Traveller is held that day only, Senator all year
  b = benefits({ flights: segs([...sen2024, ...Array.from({ length: 9 }, (_, i) => `2026-02-0${i + 1}`), '2026-03-01']) });
  assert.strictEqual(`${periods(b.SEN)} | ${periods(b.FTL)}`, '2026-01-01.. | 2026-03-01..2026-03-01');
  // the same before March, with nothing planned: FTL is held from March without planned flights, its milestones are only forecast
  b = benefits({ flights: segs([...sen2024, '2026-02-01', '2026-02-02', '2026-02-03', '2026-02-04']) }, 2026, noon('2026-02-10'));
  assert.strictEqual(`${b.FTL.held.actual}:${at(b.FTL, 0, 'actual')}:${at(b.FTL, 0, 'forecast')}`, 'true:-:2026-03-01 status from March');
  // after the soft landing the next one is the lower status's
  assert.strictEqual(next(ladders({ flights: segs([...sen2024, '2026-05-01']) })), 'FTL 700 -');
  // planned flights this year that earn Senator: held from 1 Jan next year, so no FTL milestones then
  b = benefits({ flights: segs([...may(2), ...Array.from({ length: 8 }, (_, i) => `2026-09-0${i + 1}`), '2027-01-10', '2027-01-11', '2027-01-12', '2027-01-13']) }, 2027);
  assert.strictEqual(`${b.FTL.held.forecast}:${at(b.FTL, 0, 'forecast')}:${periods(b.SEN)}`, 'false:-:2027-01-01..');
  assert.strictEqual(at(benefits({ flights: segs(['2026-02-01', '2026-02-02', '2026-02-03', '2026-02-04']) }).FTL, 0, 'actual'), '2026-02-04 LH400');
}

/* ---------- fares per booking (store) ---------- */
{
  const st = state();
  const a = S.saveFlight(st, flight({ id: 'a', bookingCode: 'abc 123' }), 800, S.newExpense());
  S.saveFlight(st, flight({ id: 'b', bookingCode: 'ABC123', date: '2026-03-05' }), 800, S.newExpense());
  // the whole fare sits on the booking's first segment (a, 1 Mar), not split; b (5 Mar) carries none
  assert.strictEqual(`${a.bookingCode}:${a.flightCost}:${st.bookings.ABC123.fare}:${E.segmentFare(st, st.flights[0])}:${E.segmentFare(st, st.flights[1])}`, 'ABC123:0:800:800:0');
  assert.strictEqual(`${E.yearSummary(st, 2026, NOW).cost.all.flight}`, '800');
  // same date: the lower id carries it
  const same = state({ flights: [flight({ id: 'q', bookingCode: 'S' }), flight({ id: 'p', bookingCode: 'S' })], bookings: { S: { fare: 50 } } });
  assert.strictEqual(E.fareHolders(same, NOW).S, 'p');
  // ... unless the segments have times: then the one that departs first
  const dep = (id, utc) => flight({ id, flightNo: 'LH1', bookingCode: 'S', times: { flightNo: 'LH1', date: '2026-03-01', dep: { scheduled: { utc, local: utc } } } });
  assert.strictEqual(E.fareHolders(state({ flights: [dep('a', '2026-03-01T10:00Z'), dep('b', '2026-03-01T06:00Z')], bookings: { S: { fare: 50 } } }), NOW).S, 'b');
  // moving b to another booking keeps ABC123's fare for a, and b gets the new booking's fare
  S.saveFlight(st, { ...st.flights[1], bookingCode: 'XYZ999' }, 300, S.newExpense());
  assert.strictEqual(`${st.bookings.ABC123.fare}:${st.bookings.XYZ999.fare}:${E.segmentFare(st, st.flights[0])}:${E.segmentFare(st, st.flights[1])}`, '800:300:800:300');
  // without a booking code the fare belongs to the flight; the booking left without segments is dropped
  S.saveFlight(st, { ...st.flights[1], bookingCode: '' }, 120, S.newExpense());
  assert.strictEqual(`${st.flights[1].flightCost}:${E.segmentFare(st, st.flights[1])}:${'XYZ999' in st.bookings}`, '120:120:false');
  // a booking code without a booking entry (e.g. edited in the .json) falls back to the segment's own fare
  assert.strictEqual(E.segmentFare(state(), flight({ bookingCode: 'NOPE', flightCost: 75 })), 75);
  // upgrade and CO₂ costs stay per segment
  const up = state({ flights: [lhBiz({ id: 'u1', bookingCode: 'U', bookedClass: 'Economy', upgradeCost: 100 }), lhBiz({ id: 'u2', date: '2026-03-02', bookingCode: 'U', bookedClass: 'Economy', upgradeCost: 150 })], bookings: { U: { fare: 400 } } });
  const uc = E.yearSummary(up, 2026, NOW).rows.map(r => `${r.c.flight}+${r.c.upgrade}`).join(',');
  assert.strictEqual(uc, '400+100,0+150');
  // deleting a flight drops its booking and its planner what-ifs
  st.plans['2026'] = { ...S.newPlan(), co2: { a: { level: 'small', cost: 5 } } };
  S.deleteFlight(st, 'a');
  assert.strictEqual(`${'ABC123' in st.bookings}:${'a' in st.plans['2026'].co2}`, 'false:false');
  // a flight that becomes a train loses its what-ifs too: the planner neither shows nor resets them
  st.plans['2026'].co2.b = { level: 'large', cost: 40 };
  S.saveFlight(st, { ...st.flights[0], flightNo: 'LH1' }, 0, S.newExpense());
  const kept = 'b' in st.plans['2026'].co2;
  S.saveFlight(st, { ...st.flights[0], transport: 'rail' }, 0, S.newExpense());
  assert.strictEqual(`${kept}:${'b' in st.plans['2026'].co2}`, 'true:false');
}

/* ---------- expense report: costs by the year paid, reimbursed by the employer, the rest personal ---------- */
const expense = (o) => ({ ...S.newExpense(), ...o });
const upgraded = { bookedClass: 'Economy', upgradeClass: 'Business', upgradeType: 'bid' };
/** A state with business trip B (two segments; a personal upgrade and a booster paid by the employer, each with
 * its own date), personal trip p1 (no booking code), business trip M (paid in 2026, flown in 2027; the fare reimbursed in
 * full, its personal upgrade paid with the fare) and U (no paid date yet). */
const expenseState = () => state({
  settings: { expenses: { enabled: true } },
  flights: [
    lhBiz({ id: 'a1', date: '2026-04-14', bookingCode: 'B', ...upgraded, upgradeCost: 600, upgradePaidOn: '2026-03-20',
      co2Level: 'medium', co2Cost: 38, co2PaidOn: '2026-04-14', co2PaidBy: 'employer' }),
    lhBiz({ id: 'a2', date: '2026-04-19', bookingCode: 'B', flightNo: 'LH401' }),
    lhBiz({ id: 'p1', date: '2026-08-01', flightNo: 'LH402', flightCost: 300, expense: expense({ paidOn: '2026-05-01' }) }),
    lhBiz({ id: 'm1', date: '2027-01-10', bookingCode: 'M', ...upgraded, upgradeCost: 400 }),
    lhBiz({ id: 'u1', date: '2026-05-01', bookingCode: 'U' }),
  ],
  bookings: {
    B: { fare: 1000, expense: expense({ paidOn: '2026-03-02', business: true, reimbursed: 600 }) },
    M: { fare: 500, expense: expense({ paidOn: '2026-12-01', business: true }) },
    U: { fare: 80, expense: expense() },
  },
});
const costItems = (b) => b.items.map(x => `${x.kind}@${x.paidOn}:${x.cost}-${x.reimbursed}=${x.own}`).join(' ');
/** A period of E.costSplit: "flight 600/400,upgrade 0/600" (employer/personal of the items with a cost). */
const costParts = (m) => Object.entries(m).filter(([, v]) => v.employer || v.personal).map(([k, v]) => `${k} ${v.employer}/${v.personal}`).join(',');
{
  // what the employer reimbursed of a fare: on a business trip what was entered or else all of it, nothing on a personal trip
  assert.strictEqual([expense({ business: true }), expense({ business: true, reimbursed: 100 }), expense({ reimbursed: 100 })].map(x => E.fareReimbursed(x, 300)).join(), '300,100,0');
  const st = expenseState();
  assert.strictEqual(E.bookings(st).map(b => `${b.code}:${b.flights.map(f => f.id)}`).join(' '), 'B:a1,a2 U:u1 :p1 M:m1');
  // a booking code without a booking entry (e.g. edited in the .json) keeps its code, with the segment's own fare
  assert.strictEqual(E.bookings(state({ flights: [flight({ bookingCode: 'NOPE', flightCost: 75 })] })).map(b => `${b.code}:${b.fare}`).join(), 'NOPE:75');
  const rep = E.expenseReport(st, 2026);
  assert.strictEqual(rep.bookings.map(b => `${b.code || b.flights[0].id}@${b.paidOn}`).join(' '), 'B@2026-03-02 p1@2026-05-01 M@2026-12-01');   // oldest payment first, like Activity
  // an upgrade or a booster is reimbursed in full when the employer paid it, else not at all
  assert.strictEqual(costItems(rep.bookings[0]), 'fare@2026-03-02:1000-600=400 upgrade@2026-03-20:600-0=600 co2@2026-04-14:38-38=0');
  assert.strictEqual(costItems(rep.bookings[1]), 'fare@2026-05-01:300-0=300');
  assert.strictEqual(costItems(rep.bookings[2]), 'fare@2026-12-01:500-500=0 upgrade@2026-12-01:400-0=400');
  // one line per booking adds up its items, and the report's total
  assert.strictEqual(Object.values(rep.bookings[0].total).join(), '1638,638,1000');
  assert.strictEqual(Object.values(rep.total).join(), '2838,1138,1700');
  assert.strictEqual(E.expenseReport(st, 2027).bookings.length, 0);   // flown in 2027, paid in 2026
  // the trips shown: personal or business ones, and business ones with or without a personal part in the year
  const tripsTxt = (s) => Object.keys(E.REPORT_TRIPS).map(k => `${k}:${E.expenseReport(s, 2026, { trips: k }).bookings.map(b => b.code || b.flights[0].id)}`).join(' ');
  assert.strictEqual(tripsTxt(st), 'all:B,p1,M personal:p1 business:B,M businessOwn:B,M businessNoOwn:');
  st.flights.find(f => f.id === 'm1').upgradePaidBy = 'employer';
  assert.strictEqual(tripsTxt(st), 'all:B,p1,M personal:p1 business:B,M businessOwn:B businessNoOwn:M');
  st.flights.find(f => f.id === 'm1').upgradePaidBy = 'personal';
  // the dashboard's costs by who paid, per month paid; without a paid date (U) in the month flown
  const splitTxt = (x) => x.months.map((m, i) => costParts(m) && `${i + 1}:${costParts(m)}`).filter(Boolean).join(' ') + ` =${costParts(x.total)}`;
  assert.strictEqual(splitTxt(E.costSplit(st, 2026, NOW)), '3:flight 600/400,upgrade 0/600 4:co2 38/0 5:flight 0/380 12:flight 500/0,upgrade 0/400 =flight 1100/780,upgrade 0/1000,co2 38/0');
  // like the dashboard, only what counts in the forecast: not a planned booking left out of it, nor such a segment's upgrade
  const out = expenseState();
  out.flights.push(lhBiz({ id: 'x1', date: '2026-09-01', bookingCode: 'X', includeInPlan: false }),
    lhBiz({ id: 'b3', date: '2026-09-02', bookingCode: 'B', ...upgraded, upgradeCost: 70, upgradePaidOn: '2026-07-01', includeInPlan: false }));
  out.bookings.X = { fare: 200, expense: expense({ paidOn: '2026-07-01' }) };
  assert.strictEqual(splitTxt(E.costSplit(out, 2026, NOW)), splitTxt(E.costSplit(st, 2026, NOW)));
  // more reimbursed than paid leaves no personal part
  st.bookings.B.expense.reimbursed = 1200;
  assert.strictEqual(costItems(E.expenseReport(st, 2026).bookings[0]).split(' ')[0], 'fare@2026-03-02:1000-1200=0');
  assert.strictEqual(costParts(E.costSplit(st, 2026, NOW).months[2]), 'flight 1000/0,upgrade 0/600');   // the employer's part is at most the cost
}
{
  // each cost in the year it was paid: an upgrade paid in 2027 on a booking paid in 2026, and the booking's date is its first item's
  const st = expenseState();
  st.flights[0].upgradePaidOn = '2027-01-05';
  st.flights[0].co2PaidOn = '';   // paid with the fare
  st.flights[2].co2Level = 'small';   // a booster without a cost is not reported
  const b26 = E.expenseReport(st, 2026).bookings, b27 = E.expenseReport(st, 2027).bookings;
  assert.strictEqual(`${costItems(b26.find(b => b.code === 'B'))}|${costItems(b26.find(b => !b.code))}|${b27.map(b => `${b.code}@${b.paidOn} ${costItems(b)}`)}`,
    'fare@2026-03-02:1000-600=400 co2@2026-03-02:38-38=0|fare@2026-05-01:300-0=300|B@2027-01-05 upgrade@2027-01-05:600-0=600');
}
{
  // the report of one month: only the items paid in it, the rest of the booking left out; no month is the whole year
  const st = expenseState();
  const monthTxt = (m) => E.expenseReport(st, 2026, { month: m }).bookings.map(b => `${b.code || b.flights[0].id}@${b.paidOn} ${costItems(b)}`).join(' | ');
  assert.strictEqual(monthTxt(3), 'B@2026-03-02 fare@2026-03-02:1000-600=400 upgrade@2026-03-20:600-0=600');
  assert.strictEqual(monthTxt(4), 'B@2026-04-14 co2@2026-04-14:38-38=0');
  assert.strictEqual(`${monthTxt(2)}|${monthTxt(1)}`, '|');
  const mar = E.expenseReport(st, 2026, { month: 3, trips: 'business' });
  assert.strictEqual(`${mar.year}-${mar.month}:${Object.values(mar.total).join()}`, '2026-3:1600,600,1000');
  assert.strictEqual(E.expenseReport(st, 2026, { month: 0 }).month, null);
  assert.strictEqual(E.expenseReport(st, 2026, { month: 0 }).total.cost, E.expenseReport(st, 2026).total.cost);
  // its CSV is named after the period
  assert.strictEqual(`${S.expenseCsvName(mar)} ${S.expenseCsvName(E.expenseReport(st, 2026))}`, 'reisekosten-flug-2026-03.csv reisekosten-flug-2026.csv');
}
{
  // the dashboard's costs per month match the report of each month once every cost has a paid date, also for a fare
  // paid in the year before its flight (in that year's December, not in the month flown)
  const st = expenseState();
  st.bookings.U.fare = 120;
  st.bookings.U.expense.paidOn = '2025-12-20';
  const monthSum = (c) => Math.round(Object.values(c).reduce((a, v) => a + v.employer + v.personal, 0) * 100) / 100;
  for (const y of [2025, 2026]) {
    const split = E.costSplit(st, y, NOW);
    assert.strictEqual(split.months.map(monthSum).join(), Array.from({ length: 12 }, (_, i) => E.expenseReport(st, y, { month: i + 1 }).total.cost).join(), `costs per month ${y}`);
  }
  assert.strictEqual(costParts(E.costSplit(st, 2025, NOW).months[11]), 'flight 0/120');
  assert.strictEqual(costParts(E.costSplit(st, 2026, NOW).months[4]), 'flight 0/300');   // May: p1 only, not U flown then
}
{
  // without a paid date a cost is left out of the report and listed until it is entered; a booking without costs needs none
  const st = expenseState();
  st.flights.push(lhBiz({ id: 'z1', date: '2026-06-01', bookingCode: 'Z' }), lhBiz({ id: 'z2', date: '2026-06-02', flightNo: 'LH9' }));
  st.bookings.Z = { fare: 0, expense: expense() };
  assert.strictEqual(E.unpaidBookings(st).map(b => b.code).join(), 'U');
  // an upgrade with its own date is reported even before the fare's date is entered; it no longer makes the booking unpaid alone
  Object.assign(st.flights.find(f => f.id === 'z1'), { upgradeClass: 'First', upgradeType: 'bid', upgradeCost: 90, upgradePaidOn: '2025-12-20' });
  assert.strictEqual(`${E.unpaidBookings(st).map(b => b.code).join()}:${E.expenseReport(st, 2025).bookings.map(b => b.code)}`, 'U:Z');
  // the years with a payment, for the year selector: a fare paid in the year before the flight
  assert.strictEqual(E.paidYears(st).join(), '2025,2026');
}
{
  // CSV for a spreadsheet: German number and date formats, one row per item or per booking, and a total
  const st = expenseState();
  st.bookings.B.expense.reimbursed = 1200;
  const csv = (collapse, s = st) => S.expenseCsv(E.expenseReport(s, 2026, { trips: 'business' }), collapse, 'EUR').split('\r\n');
  const rows = csv(false);
  assert.strictEqual(rows[0], '﻿Bezahlt am;Buchungscode;Flüge;Geschäftsreise;Posten;Kosten (EUR);Arbeitgeber (EUR);Persönlich (EUR)');
  assert.strictEqual(rows[1], '02.03.2026;B;14.04.2026 LH400 X–X, 19.04.2026 LH401 X–X;ja;Flugpreis;1000,00;1200,00;0,00');
  assert.strictEqual(`${rows.length}:${rows[rows.length - 2]}`, '8:Summe;;;;;2538,00;1738,00;1000,00');
  const one = csv(true);
  assert.strictEqual(`${one.length}:${one[1]}`, '5:02.03.2026;B;14.04.2026 LH400 X–X, 19.04.2026 LH401 X–X;ja;1638,00;1238,00;600,00');
  // a booking code from an edited .json that a spreadsheet would run as a formula stays text, and one with a separator is quoted
  const code = (k) => csv(true, state({ flights: [flight({ bookingCode: k })], bookings: { [k]: { fare: 10, expense: expense({ paidOn: '2026-01-01', business: true }) } } }))[1].split(';').slice(1, -5).join(';');
  assert.strictEqual(['=1+1', '+1', '-1', '@SUM(A1)', 'A;"B'].map(code).join('|'), `'=1+1|'+1|'-1|'@SUM(A1)|"A;""B"`);
  // so is any cell starting with a tab or a carriage return (booking codes can't, as they drop spaces)
  const rep = E.expenseReport(st, 2026);
  rep.bookings[0].code = '\t=1';
  rep.bookings[1].code = '\r=1';
  assert.strictEqual(S.expenseCsv(rep, true, 'EUR').split('\r\n').slice(1, 3).map(x => x.split(';')[1]).join('|'), `'\t=1|"'\r=1"`);
}
{
  // the Planner's what-ifs of the year's flights in the forecast
  const st = expenseState();
  st.flights.push(lhBiz({ id: 'w1', date: '2026-09-01', bookingCode: 'B', flightNo: 'LH403', bookedClass: 'Economy', upgradeClass: 'Economy' }),
    lhBiz({ id: 'w2', date: '2026-09-02', bookingCode: 'B', flightNo: 'LH404', bookedClass: 'Economy', upgradeClass: 'Economy', includeInPlan: false }));
  st.plans['2026'] = { ...S.newPlan(), upgrade: { w1: { cls: 'Business', cost: 400 }, w2: { cls: 'Business', cost: 300 } }, co2: { w1: { level: 'small', cost: 9 }, p1: { level: 'small', cost: 7 } } };
  assert.strictEqual(E.expenseWhatIfs(st, 2026, NOW).map(x => `${x.kind}:${x.f.id}:${x.cost}`).join(' '), 'co2:p1:7 upgrade:w1:400 co2:w1:9');   // not w2, left out of the forecast
  assert.strictEqual(E.expenseWhatIfs(st, 2025, NOW).length, 0);
  // with the Planner switch (E.withPlans), the dashboard's costs by who paid add the what-ifs, personal and paid today
  // (as "Apply" saves them), and the extra segments, personal on 31 December
  st.plans['2026'].mix = [S.newMixRow({ count: 2, cost: 150 })];
  const month = (s, m) => costParts(E.costSplit(s, 2026, NOW).months[m - 1]);
  assert.strictEqual(`${month(st, 6)} | ${month(st, 12)}`, ' | flight 500/0,upgrade 0/400');
  const wp = E.withPlans(st, NOW);
  assert.strictEqual(`${month(wp, 6)} | ${month(wp, 12)}`, 'upgrade 0/400,co2 0/16 | flight 500/300,upgrade 0/400');
  // a Planner segment has every field of a flight
  assert.strictEqual(Object.keys(S.newFlight()).filter(k => !(k in wp.flights.find(f => f.flightNo === 'Planner'))).join(), '');
}
{
  // saving a flight keeps the payment details with its booking, or with the flight itself without a booking code
  const sv = state();
  S.saveFlight(sv, flight({ id: 's1', bookingCode: 'S', expense: expense({ paidOn: '2026-01-01' }) }), 100, expense({ paidOn: '2026-02-01', business: true }));
  S.saveFlight(sv, flight({ id: 's2' }), 50, expense({ paidOn: '2026-02-03' }));
  assert.strictEqual(`${E.fareExpense(sv, sv.flights[0]).paidOn}:${sv.flights[0].expense.paidOn}:${E.fareExpense(sv, sv.flights[1]).paidOn}`, '2026-02-01::2026-02-03');
}

/* ---------- cache pruning (store): lookups no flight uses go once older than S.CACHE_KEEP ---------- */
{
  const ago = (days) => new Date(Date.now() - days * 864e5).toISOString(), keep = S.CACHE_KEEP / 864e5;
  const lookup = (date, fetchedAt) => ({ date, fetchedAt, status: 'notfound' });
  const keys = (st) => Object.keys(st.apiCache).sort().join('|');
  // a codeshare uses the lookups of its number and of its operating flight, in any spelling, on its date
  const st = state({
    flights: [flight({ id: 'c', flightNo: 'lh 1', operatingFlightNo: 'UAL9' })],
    apiCache: { 'LH1 2026-03-01': lookup('2026-03-01', ago(30)), 'UA9 2026-03-01': lookup('2026-03-01', ago(30)),
      'LH1 2026-02-28': lookup('2026-02-28', ago(keep + 1)),   // another date: unused
      'LH2 2026-03-01': lookup('2026-03-01', ago(keep - 1)),   // unused, but recent (e.g. looked up in the dialog, not saved yet)
      'LH3 2026-03-01': lookup('2026-03-01', 'whenever') },   // unused, without a valid time
  });
  assert.strictEqual(keys(st), 'LH1 2026-03-01|LH2 2026-03-01|UA9 2026-03-01');   // on load and import (S.normalize)
  // re-dating the flight leaves its old date's lookups unused
  st.apiCache['LH1 2026-03-02'] = lookup('2026-03-02', ago(10));
  S.saveFlight(st, { ...st.flights[0], date: '2026-03-02' }, 0, S.newExpense());
  assert.strictEqual(keys(st), 'LH1 2026-03-02|LH2 2026-03-01');
  S.deleteFlight(st, 'c');
  assert.strictEqual(keys(st), 'LH2 2026-03-01');
}

/* ---------- planner ---------- */
{
  const lh = lhBiz({ id: 'a', date: '2026-02-01', co2Level: 'large', co2Cost: 40 });   // 300 · 300 · 240
  const gain = (level) => pts(E.co2Gain(lh, level, rules));
  assert.strictEqual(gain('xlarge'), '60,60,0');
  assert.strictEqual(gain('none'), '-100,-100,-40');
  const st = state({ flights: [lh, { ...lh, id: 'b', date: '2025-02-01', co2Cost: 60 }] });
  assert.strictEqual(E.co2CostEstimate(st, 'large', 'intercontinental'), 50);   // average paid
  assert.strictEqual(E.co2CostEstimate(st, 'small', 'intercontinental'), null);

  // price model: estimates within 3 % of prices seen on lufthansa.com (by distance and the cabin paid for; not MUC→SFO, which costs 1.31 × the model)
  const ap2 = (o, d) => ({ origin: MM.airport(o), destination: MM.airport(d) });
  const est = (o, d, cls, level, x = {}) => E.co2PriceEstimate(flight({ flightNo: 'LH1', route: ap2(o, d), bookedClass: cls, upgradeClass: cls, ...x }), level);
  for (const [o, d, cls, level, price, quality] of [
    ['ZRH', 'MUC', 'Business', 'medium', 6.85, 'good'], ['FRA', 'MUC', 'Business', 'xlarge', 22.60, 'good'],
    ['MUC', 'AMS', 'Business', 'large', 22.35, 'good'], ['MUC', 'LHR', 'Business', 'large', 26.82, 'good'],
    ['MUC', 'ZRH', 'Economy', 'medium', 4.74, 'good'], ['VIE', 'HAM', 'Economy', 'xlarge', 25.40, 'good'],
    ['MUC', 'SEA', 'Business', 'medium', 146.60, 'good'], ['FRA', 'SFO', 'Business', 'small', 76.19, 'good'],
    ['SFO', 'MUC', 'Business', 'medium', 165.80, 'good'], ['SFO', 'ZRH', 'Business', 'xlarge', 509.08, 'good'],
  ]) {
    const e = est(o, d, cls, level);
    assert.ok(e && Math.abs(e.cost / price - 1) < 0.03 && e.quality === quality, `${o}-${d} ${cls} ${level}: ${JSON.stringify(e)}`);
  }
  assert.strictEqual(est('MUC', 'SFO', 'Business', 'medium').cost, est('SFO', 'MUC', 'Business', 'medium').cost);   // by distance only
  assert.strictEqual(est('MUC', 'LIS', 'Business', 'medium').quality, 'rough');           // longer than the samples
  {  // booked Business, eVoucher upgrade to First: Points and CO₂ price as Business (also with earnClassOverride)
    const up = { flightNo: 'LH458', route: ap2('MUC', 'SFO'), bookedClass: 'Business', upgradeClass: 'First', upgradeType: 'miles', co2Level: 'medium' };
    assert.strictEqual(pts(E.earn(flight(up), rules)), pts(E.earn(flight({ ...up, upgradeClass: 'Business', upgradeType: '' }), rules)));
    assert.strictEqual(E.earn(flight(up), rules).cls, 'Business');
    assert.strictEqual(E.co2PriceEstimate(flight(up), 'medium').cabin, 'Business');
    assert.strictEqual(E.co2PriceEstimate(flight({ ...up, earnClassOverride: 'First' }), 'medium').cabin, 'Business');
    assert.strictEqual(E.co2PriceEstimate(flight(up), 'medium', 'First'), null);           // no First data
    // a paid upgrade (fixed price, bid) is priced in the upgraded cabin
    const paid = { ...up, bookedClass: 'Premium Economy', upgradeClass: 'Business', upgradeType: 'fixed-online' };
    assert.strictEqual(E.co2PriceEstimate(flight(paid), 'medium').cabin, 'Business');
    assert.strictEqual(E.co2PriceEstimate(flight({ ...paid, upgradeType: 'bid' }), 'medium').cabin, 'Business');
    assert.strictEqual(E.co2PriceEstimate(flight({ ...paid, upgradeType: 'miles' }), 'medium'), null);   // no long-haul Premium Economy data
    const contEco = { flightNo: 'LH2066', route: ap2('MUC', 'HAM'), bookedClass: 'Economy', upgradeClass: 'Business', upgradeType: 'fixed-online' };
    assert.strictEqual(E.co2PriceEstimate(flight(contEco), 'medium').cabin, 'Business');
    assert.strictEqual(E.co2PriceEstimate(flight({ ...contEco, upgradeType: 'miles' }), 'medium').cabin, 'Economy');
    assert.strictEqual(E.co2PriceEstimate(flight({ ...contEco, upgradeType: 'fixed-airport' }), 'medium').cabin, 'Economy');   // paid at the airport: as booked
    // a saved cost that is the estimate in another cabin (e.g. saved before the upgrade) counts as an estimate
    assert.ok(E.co2CostIsEstimate(flight({ ...contEco, co2Cost: E.co2PriceEstimate(flight(contEco), 'medium', 'Economy').cost, co2Level: 'medium' })));
    assert.ok(E.co2CostIsEstimate(flight({ ...up, co2Cost: E.co2PriceEstimate(flight(up), 'medium').cost })));
    assert.ok(!E.co2CostIsEstimate(flight({ ...up, co2Cost: 123.45 })));   // typed in
    assert.ok(!E.co2CostIsEstimate(flight({ ...up, co2Cost: 0 })));
  }
  assert.strictEqual(est('MUC', 'SFO', 'Economy', 'medium'), null);                       // no long-haul Economy data
  assert.strictEqual(est('MUC', 'ZRH', 'Economy', 'none'), null);
  assert.strictEqual(E.co2PriceEstimate(flight({ flightNo: 'LH1', bookedClass: 'Economy' }), 'medium'), null);   // no route

  const plan = {
    ...S.newPlan(),
    co2: { a: { level: 'xlarge', cost: 90 } },   // flight a is compensated, so it is locked: this what-if is ignored
    mix: [
      { count: 2, kind: 'LHG', haul: 'continental', cls: 'Business', co2Level: 'none', cost: 300 },
      { count: 4, kind: 'LHG', haul: 'intercontinental', cls: 'Premium Economy', co2Level: 'medium', cost: 900 },
      { count: 3, kind: 'STAR', haul: 'intercontinental', cls: 'Economy', co2Level: 'none', cost: 0 },
    ],
  };
  const sc = E.planScenario(st, 2026, plan, NOW);
  assert.strictEqual(`${pts(sc.base.forecast)}:${pts(sc.withWhatIfs.forecast)}:${sc.cost.co2}`, '300,300,240:300,300,240:0');
  // + 2 × 40 continental Business, 4 × 96 Premium Economy intercontinental (80 + 20 %, no HON), 3 × 60 Star Alliance (Points only)
  assert.strictEqual(pts(sc.total), `${300 + 80 + 384 + 180},${300 + 80 + 384},${240 + 80}`);
  assert.strictEqual(`${sc.cost.mix}:${sc.status.total}`, '4200:FTL');
  assert.strictEqual(lh.co2Level, 'large');   // what-ifs never change the flight itself
  // when the status is reached: the extra segments have no dates, so they count on 31 December
  assert.strictEqual(JSON.stringify(sc.reached), '{"FTL":{"date":"2026-12-31","step":"mix"}}');
  {  // the CO₂ what-ifs date it by the flight that carries them
    const three = state({ flights: ['2026-01-10', '2026-02-10', '2026-03-10'].map((date, i) => lhBiz({ id: `t${i}`, date })) });   // 3 × 200 P
    const at = (plan, now = NOW) => JSON.stringify(E.planScenario(three, 2026, { ...S.newPlan(), ...plan }, now).reached.FTL);
    assert.strictEqual(at({}), undefined);
    assert.strictEqual(at({ co2: { t1: { level: 'large', cost: 40 } } }), '{"date":"2026-03-10","step":"whatif"}');   // 300 + 200 + 200 ≥ 650 with the 3rd
    const oneMore = { mix: [{ count: 1, kind: 'LHG', haul: 'intercontinental', cls: 'Economy', co2Level: 'none', cost: 0 }] };
    assert.strictEqual(at(oneMore), '{"date":"2026-12-31","step":"mix"}');
  }
  {  // a compensated flight is locked: loading drops its what-ifs; removing the compensation unlocks it
    const lk = state({ flights: [{ ...lh, co2PaidOn: '2026-01-20', co2PaidBy: 'employer' }], plans: { 2026: { co2: { a: { level: 'xlarge', cost: 90 } }, mix: [] } } });
    assert.strictEqual('a' in lk.plans['2026'].co2, false);
    // … with its payment details, so a booster applied from the planner later is personal (E.whatIfFlight)
    const f = S.removeBooster(lk, 'a');
    assert.strictEqual(`${f.co2Level}:${f.co2Cost}:${f.co2PaidOn}:${f.co2PaidBy}:${E.hasBooster(f)}:${lh.co2Level}`, 'none:0::personal:false:large');
    const un = E.planScenario(lk, 2026, { ...S.newPlan(), co2: { a: { level: 'large', cost: 40 } } }, NOW);
    assert.strictEqual(`${pts(un.base.forecast)}:${pts(un.withWhatIfs.forecast)}:${un.cost.co2}`, '200,200,200:300,300,240:40');
    // saving a booster to the flight (Apply, or the flight dialog) locks it again and drops its what-ifs
    lk.plans['2026'].co2.a = { level: 'small', cost: 10 };
    S.saveFlight(lk, { ...f, co2Level: 'large', co2Cost: 40 }, 0, S.newExpense());
    assert.strictEqual('a' in lk.plans['2026'].co2, false);
    assert.strictEqual(S.removeBooster(lk, 'nope'), undefined);
  }
  {  // upgrade what-ifs: a paid upgrade earns (and prices the booster) in the upgraded cabin
    const u = lhBiz({ id: 'u', date: '2026-07-01', bookedClass: 'Premium Economy', upgradeClass: 'Premium Economy' });   // 80 · 80 · 0
    const v = lhBiz({ id: 'v', date: '2026-07-02', bookedClass: 'Economy', upgradeClass: 'Business', upgradeType: 'bid', upgradeCost: 300 });   // upgraded: locked, 200 · 200 · 200
    const us = state({ flights: [u, v] });
    assert.strictEqual(`${E.canUpgrade(u)}:${E.canUpgrade(v)}:${E.canUpgrade(lhBiz({ bookedClass: 'First', upgradeClass: 'First' }))}:${E.upgradeClasses(u)}`, 'true:false:false:Business,First');
    assert.strictEqual(E.upgradeClasses({ ...u, route: null }).join(), 'Business,First');   // unknown haul: every cabin
    const up = {
      upgrade: { u: { cls: 'Business', cost: 500 }, v: { cls: 'First', cost: 900 } },   // v is locked: ignored
      co2: { u: { level: 'medium', cost: 100 } },
      mix: [{ count: 1, kind: 'LHG', haul: 'continental', cls: 'Business', co2Level: 'none', cost: 250 }],
    };
    const wf = E.whatIfFlight(u, up, undefined, NOW);
    assert.strictEqual(`${wf.upgradeClass}:${wf.upgradeType}:${wf.upgradeCost}:${wf.co2Level}:${E.co2Class(wf)}:${E.whatIfFlight(v, up, undefined, NOW) === v}`, 'Business:fixed-online:500:medium:Business:true');
    assert.strictEqual(E.whatIfFlight(u, { ...up, upgrade: { u: { cls: 'Economy', cost: 1 } } }, { upgrade: true }, NOW), u);   // not above the booked cabin
    // a cabin the flight no longer has once its route is known (continental Lufthansa Group: no Premium Economy)
    assert.strictEqual(E.upgradeWhatIf({ ...u, route: fraZrh, bookedClass: 'Economy', upgradeClass: 'Economy' }, { upgrade: { u: { cls: 'Premium Economy', cost: 1 } } }, NOW), null);
    // a flown flight can't be upgraded any more, but its CO₂ can still be compensated
    const flown = E.whatIfFlight(u, up, undefined, noon('2026-07-05'));
    assert.strictEqual(`${flown.upgradeClass}:${flown.co2Level}:${E.upgradeWhatIf(u, up, noon('2026-07-05'))}`, 'Premium Economy:medium:null');
    // … until the status of its year expires (2026: end of Feb 2028)
    assert.strictEqual(['2028-02-29', '2028-03-01'].map(d => E.whatIfFlight(u, up, { co2: true }, noon(d)).co2Level).join(), 'medium,none');
    // a booster what-if of None is none
    assert.strictEqual(E.whatIfFlight(u, { ...S.newPlan(), co2: { u: { level: 'none', cost: 50 } } }, undefined, NOW), u);
    // an upgrade earns in the upgraded cabin, also when the flight had a manual earning class
    const ov = { ...u, earnClassOverride: 'Premium Economy' }, g = E.whatIfGain(ov, { ...up, co2: {} }, rules, NOW);
    assert.strictEqual(`${pts(g.add)}:${g.cost}:${E.whatIfGain(v, up, rules, NOW)}`, '120,120,200:500:null');
    // the steps add only their own share: upgrades, then boosters on top (on the upgraded cabin), then extra segments
    // Lufthansa Group continental flights only have Economy and Business
    const cont = lhBiz({ route: fraZrh, bookedClass: 'Economy', upgradeClass: 'Economy' });
    assert.strictEqual(`${E.upgradeClasses(cont)}|${E.canUpgrade({ ...cont, bookedClass: 'Business', upgradeClass: 'Business' })}|${E.upgradeClasses({ ...cont, flightNo: 'TG920' })}`,
      'Business|false|Premium Economy,Business,First');   // a Star Alliance flight keeps every cabin
    assert.strictEqual(['First', 'Premium Economy', 'Business'].map(cls => S.fitMixRow(S.newMixRow({ kind: 'LHG', haul: 'continental', cls })).cls).join(), 'Business,Economy,Business');
    assert.strictEqual(S.fitMixRow(S.newMixRow({ kind: 'LHG', haul: 'intercontinental', cls: 'First' })).cls, 'First');
    const sc = E.planScenario(us, 2026, up, NOW);
    assert.strictEqual(pts(sc.base.forecast), `${80 + 200},${80 + 200},200`);
    assert.strictEqual([sc.withUpgrades, sc.withWhatIfs].map(x => pts(x.forecast)).join(' | '), '400,400,400 | 440,440,440');
    const a = sc.adds;   // the booster adds 20 % of Business (40 · 40 · 40), of which 24 · 24 · 40 only thanks to the upgrade
    assert.strictEqual([a.planned, a.upgrades, a.co2, a.co2OnUpgrades, a.whatIfs, a.mix, a.total].map(pts).join(' | '),
      '280,280,200 | 120,120,200 | 40,40,40 | 24,24,40 | 160,160,240 | 40,40,40 | 200,200,280');
    assert.strictEqual(`${pts(sc.total)}:${sc.status.withWhatIfs}:${sc.status.total}`, '480,480,480:NONE:NONE');
    assert.strictEqual(`${sc.cost.upgrades}:${sc.cost.co2}:${sc.cost.mix}:${sc.cost.extra}:${sc.cost.total}`, `500:100:250:850:${300 + 850}`);
    // the flights that take a what-if: locked ones (v) and ones left out of the forecast don't count
    const out = state({ flights: [u, { ...v, id: 'w', upgradeClass: 'Economy', upgradeType: '', includeInPlan: false }] });
    const wi = E.planScenario(out, 2026, { ...up, upgrade: { u: { cls: 'Business', cost: 0 }, w: { cls: 'Business', cost: 1 } }, co2: { u: up.co2.u, w: up.co2.u } }, NOW).whatIfs;
    assert.strictEqual(`${wi.upgrades}:${wi.unpriced}:${wi.co2}:${JSON.stringify(sc.whatIfs)}`, '1:1:1:{"upgrades":1,"unpriced":0,"co2":1}');
    // the Planner switch (E.withPlans) applies the upgrades too, but not on a flight flown by then
    for (const now of [NOW, noon('2026-07-05')]) {
      const s = E.planScenario(us, 2026, up, now), w = E.yearSummary(E.withPlans(state({ flights: [u, v], plans: { 2026: up } }), now), 2026, now);
      assert.strictEqual(`${pts(w.forecast)}:${w.cost.all.total}`, `${pts(s.total)}:${s.cost.total}`);
    }
    assert.strictEqual(pts(E.planScenario(us, 2026, up, noon('2026-07-05')).adds.upgrades), '0,0,0');
    // the booster what-if of a flown flight is planned: what was flown and spent stays as it was
    const fl = E.yearSummary(E.withPlans(state({ flights: [u, v], plans: { 2026: up } }), noon('2026-07-05')), 2026, noon('2026-07-05'));
    assert.strictEqual(`${pts(fl.actual)}:${fl.cost.actual.total}:${pts(fl.forecast)}:${fl.cost.plan.total}:${fl.rows.length}:${fl.events.filter(x => x.planned).map(x => (x.booster ? 'booster' : x.f.flightNo))}`,
      '280,280,200:300:336,336,240:350:3:booster,Planner');
    // loading drops what-ifs for locked flights and cabins that aren't above the booked one; upgrading the flight drops its what-if
    const lu = state({ flights: [u, v], plans: { 2026: { upgrade: { u: { cls: 'First', cost: '700' }, v: { cls: 'First', cost: 1 }, x: { cls: 'Bogus' } } } } });
    assert.strictEqual(JSON.stringify(lu.plans['2026'].upgrade), '{"u":{"cls":"First","cost":700}}');
    S.saveFlight(lu, { ...u, upgradeClass: 'Business', upgradeType: 'miles' }, 0, S.newExpense());
    assert.strictEqual(JSON.stringify(lu.plans['2026'].upgrade), '{}');
    const lb = state({ flights: [u], plans: { 2026: { upgrade: { u: { cls: 'First', cost: 0 } } } } });
    S.saveFlight(lb, { ...u, bookedClass: 'First', upgradeClass: 'First' }, 0, S.newExpense());   // booked in First now: nothing above
    assert.strictEqual(JSON.stringify(lb.plans['2026'].upgrade), '{}');
  }
  // the Planner switch (E.withPlans): the same totals, cost and status as the scenario, as planned items
  const sp = state({ ...st, plans: { 2026: plan, 2025: { co2: {}, mix: [plan.mix[0]] } } });
  const wp = E.yearSummary(E.withPlans(sp, NOW), 2026, NOW);
  assert.strictEqual(`${pts(wp.forecast)}:${pts(wp.actual)}:${wp.cost.all.total}:${wp.statusForecast}`, `${pts(sc.total)}:${pts(sc.withWhatIfs.actual)}:${sc.cost.total}:FTL`);
  assert.strictEqual(`${wp.rows.filter(x => x.planned).length}:${wp.reached.forecastBy.FTL}`, '9:Planner');
  // extra segments count on 31 December: from that day on they no longer count, in the planner as on the dashboard
  for (const [y, now] of [[2026, noon('2026-12-31')], [2025, NOW]]) {
    const s = E.planScenario(sp, y, sp.plans[y], now), w = E.yearSummary(E.withPlans(sp, now), y, now);
    assert.strictEqual(`${pts(w.forecast)}|${pts(s.total)}|${s.mix.map(m => m.n)}|${s.cost.mix}`, `${pts(s.base.forecast)}|${pts(s.base.forecast)}|${s.mix.map(() => 0)}|0`);
  }
  assert.strictEqual(`${sp.flights.length}:${sp.flights.find(f => f.id === 'a').co2Level}`, '2:large');   // the state itself is unchanged
  // trains in the mix: continental, no booster, QP capped
  const rail = E.planScenario(st, 2026, { ...S.newPlan(), mix: [{ count: 30, kind: 'RAIL', haul: 'intercontinental', cls: 'Business', co2Level: 'xlarge', cost: 0 }] }, NOW);
  assert.strictEqual(rail.mix[0].e.qp, 40);
  assert.strictEqual(E.effective(rail.total, 'SEN', rules).qp, 300 + 500);
  // "fill the gap"
  const t0 = { p: 0, qp: 0, hon: 0, qpRail: 0, honRail: 0 };
  const need = (t, key, haul, cls) => E.segmentsNeeded(t, key, { haul, cls, co2Level: 'none' }, 2026, rules).n;
  assert.strictEqual(need(t0, 'FTL', 'intercontinental', 'Business'), 4);           // 650 P / 200
  assert.strictEqual(need(t0, 'HON', 'intercontinental', 'Economy'), Infinity);     // no HON in Economy
  assert.strictEqual(need({ ...t0, p: 650, qp: 325 }, 'FTL', 'continental', 'Economy'), 0);
  assert.strictEqual(need({ ...t0, p: 700, qp: 400, qpRail: 300 }, 'FTL', 'continental', 'Economy'), 4);   // 100 + 160 QP count: 65 missing
  assert.strictEqual(pts(E.segmentsNeeded(t0, 'FTL', { haul: 'continental', cls: 'Business', co2Level: 'medium' }, 2026, rules).e), '48,48,48');
  assert.strictEqual(Object.values(E.gap({ ...t0, p: 600, qp: 400 }, 'FTL', rules)).join(','), '50,0');
}

/* ---------- store: normalize, parse, file name ---------- */
{
  // saved rules are taken value by value; non-numbers and unknown keys are ignored, negative values are 0 (no migrations: a stored 300 stays 300)
  const ru = state({ settings: { rules: { co2: { small: { p: 7 } }, thresholds: { FTL: { p: '700', qp: 'x' } }, railCaps: { FTL: -100 }, honClasses: ['First', 'Bogus'], extra: 1 } } }).settings.rules;
  assert.strictEqual(`${ru.co2.small.p},${ru.co2.small.qp},${ru.thresholds.FTL.p},${ru.thresholds.FTL.qp},${ru.railCaps.FTL}`, '7,5,700,325,0');   // never below 0
  assert.strictEqual(`${ru.honClasses.join('+')}:${'extra' in ru}`, 'First:false');
  // points per segment: only years that differ from the default are kept, so the default is never saved
  {
    const own = [{ from: '2027-01-01', points: {} }, { from: '2027-05-30', points: { continental: { Economy: 25 } } }];
    const pby = (rulesIn, flights = []) => state({ settings: { rules: rulesIn }, flights }).settings.rules.pointsByYear;
    const keep = pby({ pointsByYear: { 2027: own, 2028: [{ from: '2028-01-01', points: {} }], 1999: own, x: own } });
    assert.strictEqual(`${Object.keys(keep)}:${JSON.stringify(keep[2027])}`, '2027:[{"from":"2027-01-01","points":{}},{"from":"2027-05-30","points":{"continental":{"Economy":25}}}]');
    assert.strictEqual(JSON.stringify(S.empty().settings.rules.pointsByYear), '{}');
    // older data had one table for all years (rules.points): equal to the default it is dropped; one that differs
    // becomes the own table of each year with flights before 2027 (a year's own periods win; not 1999, which the app doesn't accept)
    const flights = ['1999-05-01', '2025-05-01', '2026-05-01', '2026-08-01', '2027-05-01'].map(date => S.newFlight(date));
    const legacy = (points, more) => pby({ points, ...more }, flights);
    assert.strictEqual(JSON.stringify(legacy(MM.POINTS_TABLES[0].points)), '{}');
    assert.strictEqual('points' in state({ settings: { rules: { points: MM.POINTS_TABLES[0].points } } }).settings.rules, false);
    const old = legacy({ intercontinental: { First: '300' } }, { pointsByYear: { 2026: [{ from: '2026-01-01', points: { intercontinental: { First: 350 } } }] } });
    assert.strictEqual(Object.entries(old).map(([y, ps]) => `${y}:${JSON.stringify(ps)}`).join('|'),
      '2025:[{"from":"2025-01-01","points":{"intercontinental":{"First":300}}}]|2026:[{"from":"2026-01-01","points":{"intercontinental":{"First":350}}}]');
    assert.strictEqual(Object.keys(legacy({ intercontinental: { First: 300 } }, { pointsByYear: { 2026: [{ from: '2026-01-01', points: {} }] } })).join(), '2025');
  }
  // IDs end up in HTML and selectors: unsafe and repeated ones are replaced; invalid entries are dropped
  const rawCache = { 'LH1 2026-01-01': null, 'LH2 2026-01-01': { date: '2026-01-01', fetchedAt: '2026-01-01T10:00:00.000Z', status: 'notfound' },
      LH3: { status: 'ok' },   // saved before lookups had a date
      'LH4 2026-01-01': { date: '2026-01-02', fetchedAt: '2026-01-01T10:00:00.000Z', status: 'notfound' }, 'LH5 2026-01-01': { date: '2026-01-01', fetchedAt: 1, status: 'notfound' },
      'LH6 2026-01-01': { date: '2026-01-01', fetchedAt: '2026-01-01T10:00:00.000Z', status: 'ok', response: { flightroute: { origin: 'FRA' } } },
      'LH7 2026-01-01': { date: '2026-01-01', fetchedAt: '2026-01-01T10:00:00.000Z', status: 'pending' } };
  const st = state({
    settings: { currency: 'XYZ', memberNumber: '992 000-123 456 789' },
    flights: [{ id: 'x"><b>', date: '2026-01-01', flightNo: 'LH2' }, { id: 'ok-1', date: '2026-02-01', route: { origin: 'FRA' }, routeLookup: { flightNo: 'LH1', date: 5 } },
      { id: 'ok-1', date: '2026-03-01' }, { date: 'yesterday' }, { date: '2026-02-30' }],
    adjustments: [{ date: '2026-13' }, { date: '2026-04-01', p: 5 }], stays: [{ nights: 2 }],
    apiCache: rawCache,
    plans: { 2025: { co2: { 'ok-1': { level: 'small', cost: 5 } }, mix: [{ count: '2', kind: 'X' }, { count: 1e9 }, { id: 'm', kind: 'RAIL', cls: 'First', co2Level: 'large' }, { id: 'm' }] } },   // what-if for a 2026 flight in 2025
  });
  assert.ok(/^[\w-]+$/.test(st.flights[0].id) && st.flights[0].id !== 'x"><b>');
  assert.ok(st.flights[2].id !== 'ok-1' && st.plans['2025'].mix[3].id !== 'm');
  // so are names every object has: "constructor" would read Object as a what-if of an empty plan
  const named = state({ flights: ['__proto__', 'constructor'].map(id => lhBiz({ id })) }).flights;
  assert.strictEqual(named.map(f => `${f.id in Object.prototype}:${E.co2WhatIf(f, S.newPlan(), NOW)}`).join(), 'false:null,false:null');
  assert.strictEqual(`${st.flights.length}:${st.flights[1].id}:${st.adjustments.length}:${st.stays.length}:${Object.keys(st.apiCache)}:${st.settings.currency}`, '3:ok-1:1:0:LH2 2026-01-01:EUR');
  // corrections and stays keep only their own fields, as whole numbers (a correction can be negative) and text
  const odd = state({ adjustments: [{ date: '2026-04-01', p: '-12.4', qp: '1e400', hon: {}, remark: 7, extra: 1 }], stays: [{ date: '2026-04-02', nights: -3, hotel: { x: 1 } }] });
  assert.strictEqual(JSON.stringify([odd.adjustments[0], odd.stays[0]].map(({ id, ...x }) => x)),
    '[{"date":"2026-04-01","p":-12,"qp":0,"hon":0,"remark":"7"},{"date":"2026-04-02","hotel":"","nights":0,"remark":""}]');
  // invalid cached lookups are dropped even when a flight uses them (not only by the prune)
  const used = state({ flights: ['LH1', 'LH2', 'LH4', 'LH5', 'LH6', 'LH7'].map(n => ({ date: '2026-01-01', flightNo: n })), apiCache: rawCache });
  assert.strictEqual(Object.keys(used.apiCache).join(), 'LH2 2026-01-01');
  assert.strictEqual(`${st.flights[1].route}:${st.flights[1].routeLookup}`, 'null:null');   // a route without airports, a lookup with a number for a date
  const mix = st.plans['2025'].mix;
  assert.strictEqual(`${Object.keys(st.plans['2025'].co2).length}:${mix[0].count}:${mix[0].kind}`, '0:2:LHG');
  assert.strictEqual(`${mix[2].cls}:${mix[2].co2Level}`, 'Business:none');   // trains: 1st class at most, no booster
  assert.strictEqual(mix[1].count, S.MAX_MIX_COUNT);   // the Planner switch makes a flight of each extra segment
  // as the dialog saves them: trains in 2nd or 1st class without upgrades or overrides, and a CO₂ cost only with a booster on a flight
  const fx = state({ flights: [{ date: '2026-01-01', transport: 'rail', bookedClass: 'First', upgradeClass: 'First', upgradeType: 'bid', upgradeCost: 50,
    earnClassOverride: 'First', co2Level: 'large', co2Cost: 9 }, { date: '2026-01-01', co2Level: 'none', co2Cost: 9 }, { date: '2026-01-01', co2Level: 'small', co2Cost: 9 }] }).flights;
  assert.strictEqual(`${fx[0].bookedClass}:${fx[0].upgradeClass}:${fx[0].earnClassOverride}:${E.cost(fx[0], 0).total}:${fx.map(f => f.co2Cost).join(',')}`, 'Economy:Economy:auto:0:0,0,9');
  // costs are numbers ≥ 0; a CO₂ what-if of None is no what-if
  const mc = state({ flights: [{ id: 'c', date: '2026-01-01', flightCost: -5, upgradeCost: 'abc', co2Level: 'small', co2Cost: '12.5' }, lhBiz({ id: 'd' })],
    plans: { 2026: { co2: { d: { level: 'none', cost: 50 } } } } });
  assert.strictEqual(`${['flightCost', 'upgradeCost', 'co2Cost'].map(k => mc.flights[0][k])}:${JSON.stringify(mc.plans['2026'].co2)}`, '0,0,12.5:{}');
  // flight choices outside the allowed values get a new flight's defaults (the upgrade class: the booked class)
  const choices = ['transport', 'bookedClass', 'upgradeClass', 'co2Level', 'haulOverride', 'earningGroup', 'earnClassOverride', 'upgradeType'];
  const bad = state({ flights: [{ date: '2026-01-01', ...Object.fromEntries(choices.map(k => [k, 'x'])), bookedClass: 'Business' }] }).flights[0];
  assert.strictEqual(choices.map(k => bad[k]).join(','), 'flight,Business,Business,none,auto,auto,auto,');
  // the upgrade type 'voucher' of older versions is read as 'miles' (S.parse and loading saved data both normalize)
  const vf = { date: '2026-01-01', bookedClass: 'Economy', upgradeClass: 'Business', upgradeType: 'voucher' };
  assert.strictEqual(state({ flights: [vf] }).flights[0].upgradeType, 'miles');
  // payment details: a paid date only as an ISO date, an amount reimbursed ≥ 0 and only on a business trip (null: all of the fare)
  const badExpense = { paidOn: '2026-02-30', reimbursed: '12', business: 'yes', receipt: ' r ' };
  const ex = state({ flights: [{ date: '2026-01-01', ...upgraded, co2Level: 'small', upgradePaidOn: '2026/01/02', co2PaidOn: '2026-01-03',
    upgradePaidBy: 'boss', co2PaidBy: 'employer', expense: badExpense }], settings: { expenses: { enabled: 'yes', co2Business: false } } });
  const tf = ex.flights[0], expenseTxt = (t) => [t.paidOn, t.business, t.reimbursed, t.award, 'receipt' in t].join('|');
  assert.strictEqual(`${tf.upgradePaidOn}|${tf.co2PaidOn}|${tf.upgradePaidBy}|${tf.co2PaidBy}|${expenseTxt(tf.expense)}`, '|2026-01-03|personal|employer||false||false|false');
  assert.strictEqual(expenseTxt(state({ flights: [flight({ bookingCode: 'X' })], bookings: { X: { fare: 1, expense: { ...badExpense, business: true } } } }).bookings.X.expense), '|true|12|false|false');
  // the type, cost and payment details of an upgrade or a booster only with one, as the dialog saves them
  // (e.g. a Premium Economy fare upgraded to Business, changed into a Business fare)
  const paid = { upgradeType: 'fixed-online', upgradeCost: 640, upgradePaidOn: '2026-01-02', upgradePaidBy: 'employer', co2PaidOn: '2026-01-03', co2PaidBy: 'employer' };
  const np = state({ flights: [{ date: '2026-01-01', bookedClass: 'Business', upgradeClass: 'Business', ...paid }] }).flights[0];
  assert.strictEqual(Object.keys(paid).map(k => np[k]).join(), ',0,,personal,,personal');
  // only a flight's own fields are kept: an imported asFlown would replace the flight in every calculation (E.yearSummary)
  const af = state({ flights: [{ date: '2026-01-01', flightNo: 'LH1', asFlown: { bookedClass: 'First', flightCost: 99999 }, extra: 1 }] }).flights[0];
  assert.strictEqual(`${'asFlown' in af}:${'extra' in af}:${Object.keys(af).length === Object.keys(S.newFlight()).length}`, 'false:false:true');
  // a flight's text fields are text: a number becomes one, anything else empty (string methods run on them)
  const tx = state({ flights: [{ date: '2026-01-01', flightNo: 400, bookingCode: 123, operatingFlightNo: null, notes: { a: 1 } }] }).flights[0];
  assert.strictEqual(['flightNo', 'bookingCode', 'operatingFlightNo', 'notes'].map(k => `${typeof tx[k]}:${tx[k]}`).join(), 'string:400,string:123,string:,string:');
  assert.strictEqual(`${JSON.stringify(ex.settings.expenses)}:${JSON.stringify(state().settings.expenses)}`, '{"enabled":false}:{"enabled":false}');
  // booking codes are normalised and fares never negative; an implausible starting status year is dropped
  const bk = state({ flights: [flight({ bookingCode: 'AB1' })], bookings: { 'ab 1': { fare: -5 } }, settings: { startStatus: { status: 'SEN', year: 1 } } });
  assert.strictEqual(`${Object.keys(bk.bookings).join()}:${bk.bookings.AB1.fare}:${bk.settings.startStatus.year}`, 'AB1:0:null');
  // the Miles & More number (digits only) names the .json file
  assert.strictEqual(S.fileName(st), 'miles-and-more-992000123456789.json');
  assert.ok(/^miles-and-more-status-\d{4}-\d{2}-\d{2}\.json$/.test(S.fileName(state())));
  // parse: other files and the old format (version 1) are refused
  assert.throws(() => S.parse(JSON.stringify({ format: 'mm-status-tracker', version: 1, flights: [] })), /older version/);
  assert.throws(() => S.parse(JSON.stringify({ format: 'other', version: 2 })), /Not a Miles/);
  assert.throws(() => S.parse(JSON.stringify({ version: 2 })), /Not a Miles/);
  // saved data the app can't read is copied aside, since the first save overwrites it
  const stored = { 'mm-status-tracker:v1': JSON.stringify({ format: 'mm-status-tracker', version: 1 }) };
  const storage = { getItem: (k) => stored[k] ?? null, setItem: (k, v) => { stored[k] = v; } };
  assert.throws(() => S.load(storage), /older version/);
  assert.strictEqual(stored[S.UNREADABLE_KEY], stored['mm-status-tracker:v1']);
  stored['mm-status-tracker:v1'] = JSON.stringify(S.empty());
  assert.strictEqual(`${S.load(storage).flights.length}:${S.load({ getItem: () => null })}`, '0:null');
  // a saved file loads back unchanged: demo data plus stays, a scenario, starting status, number and AeroDataBox key
  const rich = S.demo(), f0 = rich.flights.find(f => E.canBoost(f) && !E.hasBooster(f));   // a what-if needs a flight without a booster
  Object.assign(rich.settings, { startStatus: { status: 'SEN', year: 2025 }, memberNumber: '992000123456789', aerodataboxKey: 'ab12cd34', aerodataboxVia: 'apimarket' });
  rich.stays.push(S.newStay(f0.date));
  const u0 = rich.flights.find(f => E.canUpgrade(f) && f.date.slice(0, 4) === f0.date.slice(0, 4));   // and one that can be upgraded
  rich.plans[f0.date.slice(0, 4)] = { co2: { [f0.id]: { level: 'small', cost: 5 } }, upgrade: { [u0.id]: { cls: E.upgradeClasses(u0)[0], cost: 0 } }, mix: [S.newMixRow()] };
  assert.strictEqual(JSON.stringify(S.parse(JSON.stringify(rich))), JSON.stringify(rich));
}

/* ---------- Content-Security-Policy (index.html): the app's own code only, data only to the route APIs ---------- */
{
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(read('index.html'))[1];
  const origins = (urls) => urls.map(u => new URL(u).origin).sort().join(' ');
  assert.strictEqual(origins(csp.match(/https:\/\/[^\s;]+/g)), origins([A.ADSBDB, ...Object.values(A.ADB_VIA).map(v => v.base)]));
  // it blocks inline scripts, style attributes and event handler attributes: none in the page or the markup built in js/
  for (const f of ['index.html', 'js/app.js', 'js/charts.js']) assert.ok(!/<script>|\sstyle=|\son[a-z]+=/.test(read(f)), f);
}

/* ---------- flight times: kept per flight number and date, flights sorted by departure in UTC ---------- */
{
  const times = (flightNo, date, depUtc) => ({ flightNo, date, provider: 'aerodatabox', aircraft: 'Airbus A350-900', reg: 'D-AIXA',
    dep: { scheduled: { utc: `${date}T${depUtc}Z`, local: `${date}T${depUtc}+00:00` }, terminal: 1 },
    arr: { scheduled: { utc: `${date}T23:00Z`, local: `${date}T18:00-05:00` } } });
  const a = flight({ id: 'a', flightNo: 'LH400', date: '2026-03-01', times: times('LH400', '2026-03-01', '18:00') });
  const b = flight({ id: 'b', flightNo: 'LH401', date: '2026-03-01', times: times('LH401', '2026-03-01', '06:00') });
  const c = flight({ id: 'c', flightNo: 'LH402', date: '2026-03-01' });                                          // no times: last
  const d = flight({ id: 'd', flightNo: 'LH403', date: '2026-02-28', times: times('LH403', '2026-02-28', '23:00') });
  const st = state({ flights: [c, a, b, d] });
  assert.strictEqual(E.yearSummary(st, 2026, NOW).rows.map(r => r.f.id).join(''), 'dbac');
  assert.strictEqual(`${st.flights[1].times.dep.terminal}:${st.flights[1].times.arr.scheduled.local}`, '1:2026-03-01T18:00-05:00');   // normalized
  assert.strictEqual(E.flightTimes({ ...st.flights[1], date: '2026-03-02' }), null);       // looked up for another date ...
  assert.strictEqual(E.flightTimes({ ...st.flights[1], flightNo: 'LH9' }), null);          // ... or number
  // a codeshare's times of its operating flight (via) are its own only while that is its operating flight
  const cs = { ...st.flights[1], flightNo: 'UA9', operatingFlightNo: 'LH400', times: { ...st.flights[1].times, flightNo: 'UA9', via: 'LH400' } };
  assert.strictEqual([cs, { ...cs, operatingFlightNo: 'LH401' }, { ...cs, operatingFlightNo: '' }, { ...cs, times: { ...cs.times, via: undefined } }]
    .map(f => !!E.flightTimes(f)).join(), 'true,false,false,true');
  assert.strictEqual(state({ flights: [{ ...a, times: { ...a.times, dep: { scheduled: { utc: 'soon' } } } }] }).flights[0].times, null);   // invalid times are dropped
}

/* ---------- flown from the scheduled departure (in UTC, so time zones don't matter), else after its date ---------- */
{
  // from Tokyo on its local date, 12 May, at 07:00 JST: 22:00 UTC on 11 May, still 11 May in Europe
  const nrt = lhBiz({ id: 'nrt', flightNo: 'LH715', date: '2026-05-12',
    times: { flightNo: 'LH715', date: '2026-05-12', provider: 'aerodatabox', dep: { scheduled: { utc: '2026-05-11T22:00Z', local: '2026-05-12T07:00+09:00' } } } });
  const st = state({ flights: [...Array.from({ length: 10 }, (_, i) => lhBiz({ id: `m${i}`, date: `2026-05-${String(i + 1).padStart(2, '0')}` })), nrt] });
  const f = st.flights[10];
  assert.strictEqual(['2026-05-11T21:59Z', '2026-05-11T22:00Z'].map(t => E.isPlanned(f, new Date(t))).join(), 'true,false');
  // without times (or with those of another date) by the date in the browser's time zone: flown from that day on
  assert.strictEqual([[{ ...f, date: '2026-05-13' }, noon('2026-05-12')], [flight({ date: TODAY }), NOW], [flight({ date: '2026-06-16' }), NOW]].map(([x, now]) => E.isPlanned(x, now)).join(), 'true,false,true');
  // flights of one day by departure as moments (an edited .json may give an offset instead of Z), those without times last
  const at = (id, utc) => ({ ...f, id, times: { ...f.times, dep: { scheduled: { utc, local: utc } } } });
  assert.strictEqual([{ ...f, id: 'x', times: null }, at('y', '2026-05-11T22:30Z'), at('z', '2026-05-12T00:00+02:00')].sort(E.byDeparture).map(x => x.id).join(), 'z,y,x');
  // once departed it counts as flown, also for Extra Benefits: its Senator milestone (11 segments, see above) is unlocked
  const flown = (t) => {
    const now = new Date(t), h = E.history(st, 2026, now).find(x => x.year === 2026);
    const m = E.extraBenefits(st, h, now).find(b => b.key === 'SEN').milestones[0].actual;
    return `${h.rows.filter(r => !r.planned).length}:${m ? m.date : '-'}`;
  };
  assert.strictEqual(`${flown('2026-05-11T21:00Z')} ${flown('2026-05-11T22:30Z')}`, '10:- 11:2026-05-12');
}

/* ---------- route lookup (adsbdb, AeroDataBox) with a stubbed fetch ---------- */
async function apiTests() {
  const st = state();
  const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
  const route = { flightroute: { origin: { iata_code: 'FRA', country_iso_name: 'DE' }, destination: { iata_code: 'JFK', country_iso_name: 'US' } } };
  const calls = [], D = TODAY, at = { now: new Date(`${TODAY}T10:00:00Z`) };   // a flight today, without a key: adsbdb
  respond = (url) => { calls.push(url.split('/').pop()); return url.endsWith('/UA9414') ? reply(404, { response: 'unknown callsign' }) : reply(200, { response: route }); };
  let res = await A.lookup(st, 'UA9414', D, at);
  assert.strictEqual(`${res.status}:${calls.join(',')}`, 'ok:UA9414,UAL9414');   // ICAO fallback
  res = await A.lookup(st, 'UA9414', D, at);
  assert.strictEqual(`${res.fromCache}:${calls.length}`, 'true:2');               // cached: no new request
  assert.strictEqual(A.airport(st, 'JFK').country, 'US');                         // airports from cached routes ...
  assert.strictEqual(A.airport(st, 'AUS').city, 'Austin');                        // ... or from the airport table
  respond = () => reply(200, { response: { flightroute: { callsign: 'LH9' } } });
  assert.strictEqual((await A.lookup(st, 'LH9', D, at)).status, 'notfound');         // a route needs both airports
  respond = () => reply(429, null);
  assert.strictEqual((await A.lookup(st, 'LH400', D, at)).status, 'error');       // rate limit: not cached as "not found"
  respond = () => reply(404, { response: 'unknown callsign' });
  assert.strictEqual((await A.lookup(st, 'LH400', D, at)).status, 'notfound');    // an error is asked again
  respond = () => reply(200, { response: route });
  assert.strictEqual((await A.lookup(st, 'LH400', D, at)).fromCache, true);       // "not found" is final ...
  assert.strictEqual((await A.lookup(st, 'LH400', D, { ...at, force: true })).status, 'ok');   // ... until forced
  respond = () => { throw new Error('offline'); };
  res = await A.lookup(st, 'LH400', D, { ...at, force: true });
  assert.strictEqual(`${res.status}:${A.cached(st, 'LH400', D).status}`, 'error:ok');   // a failed forced lookup keeps the answer

  // codeshares: the operating flight is asked first (the codeshare number is often unknown), then the flight number;
  // an error is not final
  let asked = [];
  respond = (url) => { asked.push(url.split('/').pop()); return url.endsWith('/LH488') ? reply(200, { response: route }) : reply(404, { response: 'unknown callsign' }); };
  const op = await A.resolveRoute(st, 'UA1', 'LH488', D, at);
  assert.strictEqual(`${op.entry.status}:${op.via}:${op.route.via}:${op.resolved}:${op.route.origin.iata}`, 'ok:LH488:LH488:LH488:FRA');
  assert.strictEqual(asked.join(), 'LH488');                                    // the codeshare number is not asked
  asked = [];
  respond = (url) => { asked.push(url.split('/').pop()); return url.endsWith('/UA3') ? reply(200, { response: route }) : reply(404, { response: 'unknown callsign' }); };
  const own = await A.resolveRoute(st, 'UA3', 'LH477', D, at);                   // the operating flight is unknown
  assert.strictEqual(`${own.entry.status}:${own.via}:${own.route.via}:${own.resolved}`, 'ok:undefined:undefined:UA3');
  assert.strictEqual(asked.join(), 'LH477,DLH477,UA3');
  assert.strictEqual(A.lookupInfo(own.entry, 'UA3', own.via, 'LH477').operating, 'LH477');   // the dialog says it fell back
  respond = (url) => { if (url.endsWith('/LH499')) throw new Error('offline'); return reply(404, { response: 'unknown callsign' }); };
  const failed = await A.resolveRoute(st, 'UA2', 'LH499', D, at);
  assert.strictEqual(`${failed.entry.status}:${failed.route}:${failed.resolved}:${(await A.resolveRoute(st, 'UA2', null, D, at)).entry.status}`, 'error:null:null:notfound');
  respond = (url) => (url.endsWith('/LH4') ? reply(500, null) : reply(429, null));   // a server error, then the quota
  assert.strictEqual((await A.resolveRoute(st, 'UA4', 'LH4', D, at)).entry.failure.reason, 'quota');   // a failure that repeats is told

  // lookups are cached per flight date. adsbdb ignores the date, so an answer from another schedule season is
  // provisional and asked again once the flight's season has started (LH1966: MUC–OLB in summer, MUC–BER in winter).
  const fr = (dest) => ({ flightroute: { origin: { iata_code: 'MUC', country_iso_name: 'DE' }, destination: { iata_code: dest, country_iso_name: dest === 'OLB' ? 'IT' : 'DE' } } });
  const s2 = state();
  let dest = 'OLB';
  calls.length = 0;
  respond = (url) => { calls.push(url); return url.endsWith('/DLH1966') ? reply(200, { response: fr(dest) }) : reply(404, { response: 'unknown callsign' }); };
  const summer = new Date('2026-07-01T10:00:00Z'), october = new Date('2026-10-18T10:00:00Z'), winter = new Date('2026-10-26T10:00:00Z');
  const jul = await A.resolveRoute(s2, 'LH1966', null, '2026-07-10', { now: summer });
  assert.strictEqual(`${jul.route.destination.iata}:${A.otherSeason(jul.entry, '2026-07-10')}`, 'OLB:false');
  const nov = await A.lookup(s2, 'LH1966', '2026-11-17', { now: october });
  assert.strictEqual(`${nov.fromCache}:${calls.length}:${Object.keys(s2.apiCache).join('|')}`, 'false:4:LH1966 2026-07-10|LH1966 2026-11-17');   // its own key
  assert.strictEqual(`${A.otherSeason(nov, '2026-11-17')}:${A.isProvisional(nov, '2026-11-17', '', noon('2026-10-18'))}`, 'true:false');   // summer answer, winter flight
  assert.strictEqual((await A.lookup(s2, 'LH1966', '2026-11-17', { now: october })).fromCache, true);   // not asked again before winter
  dest = 'BER';
  const info = A.lookupInfo(nov, 'LH1966');
  assert.strictEqual(`${A.isProvisional(info, '2026-11-17', '', noon('2026-10-25'))}:${info.date}`, 'true:2026-11-17');   // f.routeLookup tells too
  const again = await A.resolveRoute(s2, 'LH1966', null, '2026-11-17', { now: winter });                    // winter has started
  assert.strictEqual(`${again.entry.fromCache}:${again.route.destination.iata}:${A.otherSeason(again.entry, '2026-11-17')}`, 'false:BER:false');
  assert.strictEqual((await A.lookup(s2, 'LH1966', '2026-07-10', { now: winter })).fromCache, true);   // a past summer flight keeps its answer
  assert.strictEqual(A.cacheKey('lh1966', '2026-11-17'), 'LH1966 2026-11-17');
  assert.strictEqual(`${A.isCacheKey('LH1966 2026-11-17')}:${A.isCacheKey('4Y123 2026-01-01')}:${A.isCacheKey('LH1966')}`, 'true:true:false');

  // with an AeroDataBox key: the route on the date first, adsbdb when it knows no such flight or fails
  const adbAp = (iata, city, cc) => ({ iata, name: `${city} Airport`, municipalityName: city, countryCode: cc, location: { lat: 1, lon: 2 } });
  const adbFlight = { number: 'LH 1966', airline: { name: 'Lufthansa' }, departure: { airport: adbAp('MUC', 'Munich', 'DE') }, arrival: { airport: adbAp('BER', 'Berlin', 'DE') } };
  const s3 = state({ settings: { aerodataboxKey: ' secret ' } }), heads = [];   // the key from the settings (spaces dropped)
  let adb = () => reply(200, [adbFlight]);
  calls.length = 0;
  respond = (url, opts) => {
    calls.push(url.replace(/^https:\/\/([^/]+).*?([^/]+)$/, '$1 $2'));
    if (url.includes('aerodatabox')) { heads.push(opts.headers['X-RapidAPI-Key']); return adb(); }
    return reply(200, { response: fr('OLB') });
  };
  const k = { now: october };
  const byDate = await A.resolveRoute(s3, 'LH1966', null, '2026-11-17', k);
  assert.strictEqual(`${byDate.route.destination.iata}:${byDate.route.destination.city}:${byDate.route.provider}:${heads}`, 'BER:Berlin:aerodatabox:secret');
  assert.strictEqual(`${calls}:${A.otherSeason(byDate.entry, '2026-11-17')}`, 'aerodatabox.p.rapidapi.com 2026-11-17?dateLocalRole=Departure:false');   // date-exact, no adsbdb
  assert.strictEqual(A.airport(s3, 'BER').city, 'Berlin');                                       // airports from its answers too
  // called directly or via API.Market instead of via RapidAPI: same path, their host and key header
  assert.strictEqual(`${s3.settings.aerodataboxVia}:${state({ settings: { aerodataboxVia: 'other' } }).settings.aerodataboxVia}`, 'rapidapi:rapidapi');   // the default, also for older files
  const sd = state({ settings: { aerodataboxKey: 'mkt', aerodataboxVia: 'apimarket' } }), sent = [], viaRapid = respond;
  respond = (url, opts) => { sent.push(`${url} ${JSON.stringify(opts.headers)}`); return adb(); };
  assert.strictEqual((await A.lookup(sd, 'LH1966', '2026-11-17', k)).provider, 'aerodatabox');
  assert.strictEqual(sent.join(), 'https://prod.api.market/api/v1/aedbx/aerodatabox/flights/number/LH1966/2026-11-17?dateLocalRole=Departure {"Accept":"application/json","x-api-market-key":"mkt"}');
  sd.apiCache = {};   // a forced refresh of the times goes the same way
  await A.refreshTimes(sd, 'LH1966', '2026-11-17', k);
  assert.ok(sent[1].startsWith('https://prod.api.market/') && sent[1].includes('x-api-market-key'));
  Object.assign(sd, { apiCache: {} }).settings.aerodataboxVia = 'direct';
  await A.lookup(sd, 'LH1966', '2026-11-17', k);
  assert.strictEqual(sent[2], 'https://api.aerodatabox.com/flights/number/LH1966/2026-11-17?dateLocalRole=Departure&apiKey=mkt {"Accept":"application/json"}');   // no preflight
  // a failure that repeats for every flight says why, and is not cached: blocked (CORS, offline), key rejected, quota
  respond = (url) => { if (url.includes('aerodatabox')) throw new TypeError('Failed to fetch'); return reply(200, { response: fr('OLB') }); };
  sd.apiCache = {};
  const blocked = await A.lookup(sd, 'LH1966', '2026-11-17', k);   // adsbdb still answers
  assert.strictEqual(`${blocked.status}:${blocked.failure.provider}:${blocked.failure.reason}:${/^blocked or unreachable \(network or CORS\)/.test(blocked.adbError)}`, 'ok:AeroDataBox:network:true');
  respond = () => { throw new TypeError('Failed to fetch'); };
  sd.apiCache = {};
  const offline = await A.resolveRoute(sd, 'UA9', 'LH1966', '2026-11-17', k);
  assert.strictEqual(`${offline.entry.status}:${offline.entry.failure.provider}:${offline.entry.failure.reason}:${Object.keys(sd.apiCache).length}`, 'error:adsbdb:network:0');   // not cached, the codeshare number not asked
  respond = (url) => url.includes('aerodatabox') ? reply(401, null) : reply(200, { response: fr('OLB') });
  assert.strictEqual((await A.lookup(sd, 'LH1966', '2026-11-17', k)).failure.message, 'key rejected (HTTP 401) – is it a key from AeroDataBox?');
  assert.strictEqual(`${A.isRapidApiKey('0123456789msh0123456789abcdefp1a2b3cjsn0123456789ab')}:${A.isRapidApiKey('0123456789abcdef')}`, 'true:false');
  respond = () => reply(429, null);
  const s5 = state(), had = { date: D, fetchedAt: '2026-06-01T10:00:00.000Z', status: 'error', error: 'HTTP 500' };
  s5.apiCache[A.cacheKey('LH7', D)] = had;
  assert.strictEqual(`${(await A.lookup(s5, 'LH7', D, at)).failure.reason}:${A.cached(s5, 'LH7', D).error}`, 'quota:HTTP 500');   // the earlier answer stays
  respond = () => reply(500, null);
  assert.strictEqual(`${(await A.lookup(s5, 'LH7', D, at)).failure}:${A.cached(s5, 'LH7', D).error}`, 'undefined:HTTP 500');   // a server error is cached as before
  respond = viaRapid;
  // its route is for the date it was asked for: a flight moved to the summer is flagged and asked again
  assert.strictEqual(`${A.lookupSeason(byDate.entry)}:${A.isProvisional(A.lookupInfo(byDate.entry, 'LH1966'), '2026-07-10', 'secret', noon('2026-10-18'))}`, 'W26:true');
  adb = () => reply(204, null);
  const none = await A.lookup(s3, 'LH1967', '2026-11-17', k);                                       // no such flight: adsbdb
  assert.strictEqual(`${none.provider}:${none.adbTried}:${none.adbNote}:${none.response.flightroute.destination.iata_code}`, 'undefined:true:no such flight on that date:OLB');
  assert.strictEqual(A.isProvisional(none, '2026-11-17', 'secret', noon('2026-10-18')), false);          // asked once, not again
  assert.strictEqual(A.lookupInfo(none, 'LH1967').adbNote, 'no such flight on that date');           // the dialog says why
  adb = () => reply(400, { message: 'date out of range' });
  assert.strictEqual((await A.lookup(s3, 'LH1969', '2028-01-01', k)).adbNote, 'date not available: date out of range');
  // a plan's date range: learned from its 400 answer, per way of calling; older dates are then not asked (they cost units)
  const s6 = state({ settings: { aerodataboxKey: 'own', aerodataboxVia: 'direct' } });
  let asks6 = 0;
  respond = (url) => {
    if (!url.includes('aerodatabox')) return reply(404, { response: 'unknown callsign' });
    asks6++;
    return reply(400, { message: 'Specified date-time \'01.03.2026 00:00\' must not be earlier than 180 day(s) ago. Please consider upgrading your plan.' });
  };
  const old = await A.lookup(s6, 'LH10', '2026-03-01', k);
  assert.strictEqual(`${old.adbNote}:${old.adbVia}:${s6.settings.aerodataboxLimits.direct.pastDays}:${asks6}`, 'older than your AeroDataBox plan allows (180 days):direct:180:1');
  assert.strictEqual(`${A.outsidePlan(s6.settings, '2026-04-20', noon('2026-10-18'))}|${A.outsidePlan(s6.settings, '2026-04-21', noon('2026-10-18'))}`, 'older than your AeroDataBox plan allows (180 days)|');
  assert.strictEqual((await A.lookup(s6, 'LH11', '2026-02-01', k)).adbNote, 'older than your AeroDataBox plan allows (180 days)');
  assert.strictEqual(`${asks6}:${A.timesCalls(s6, 'LH12', null, '2026-02-01', noon('2026-10-18'))}:${A.timesCalls(s6, 'LH12', null, '2026-10-01', noon('2026-10-18'))}`, '1:0:1');   // not asked, not counted
  const notAsked = await A.refreshTimes(s6, 'LH10', '2026-03-01', { now: new Date(october.getTime() + 6 * 60000) });   // nor refreshed, and no wait starts
  assert.strictEqual(`${notAsked.note}:${asks6}:${A.cached(s6, 'LH10', '2026-03-01').refreshedAt}`, 'older than your AeroDataBox plan allows (180 days):1:undefined');
  assert.strictEqual(JSON.stringify(S.parse(JSON.stringify(s6)).settings.aerodataboxLimits), '{"direct":{"pastDays":180}}');   // saved in the .json
  assert.strictEqual(A.whyNoTimes('no such flight on that date'), 'AeroDataBox doesn\'t know this flight on that date');
  // a note saved with AeroDataBox's own words (never asked again) says it the same way; other notes lose their full stop
  assert.strictEqual(A.whyNoTimes('date not available: Specified date-time \'01.03.2026 00:00\' must not be earlier than 180 day(s) ago. Please consider upgrading your plan.'), 'older than your AeroDataBox plan allows (180 days)');
  assert.strictEqual(A.whyNoTimes('date not available: Server busy.'), 'AeroDataBox: date not available: Server busy');
  s6.settings.aerodataboxVia = 'rapidapi';   // another way may have another plan: those dates may be asked again
  A.forgetPlanNotes(s6);
  assert.strictEqual(`${A.cached(s6, 'LH10', '2026-03-01').adbTried}:${A.outsidePlan(s6.settings, '2026-02-01', noon('2026-10-18'))}:${A.timesCalls(s6, 'LH10', null, '2026-03-01', noon('2026-10-18'))}`, 'undefined::1');
  s6.settings.aerodataboxVia = 'direct';
  s6.settings.aerodataboxLimits.rapidapi = { futureDays: 30 };
  A.forgetPlanNotes(s6, true);   // a new key forgets what the plans allowed, on every way of calling
  assert.strictEqual(`${A.outsidePlan(s6.settings, '2026-02-01', noon('2026-10-18'))}:${JSON.stringify(s6.settings.aerodataboxLimits)}`, ':{}');
  // a date further ahead than the plan allows is not asked until it moves into the plan's range
  const s8 = state({ settings: { aerodataboxKey: 'own' } }), nov20 = { now: new Date('2026-11-20T10:00:00Z') };
  respond = (url) => url.includes('aerodatabox') ? reply(400, { message: 'Specified date must not be later than 30 day(s) from now.' }) : reply(404, { response: 'unknown callsign' });
  const ahead = await A.lookup(s8, 'LH14', '2026-12-10', { now: winter });   // 45 days after 26 Oct
  assert.strictEqual(`${ahead.adbNote}:${s8.settings.aerodataboxLimits.rapidapi.futureDays}:${A.timesCalls(s8, 'LH14', null, '2026-12-10', noon('2026-10-26'))}:${A.timesCalls(s8, 'LH14', null, '2026-12-10', noon('2026-11-20'))}`,
    'further ahead than your AeroDataBox plan allows (30 days):30:0:1');
  respond = (url) => url.includes('aerodatabox') ? reply(200, [adbFlight]) : reply(404, null);
  assert.strictEqual((await A.lookup(s8, 'LH14', '2026-12-10', nov20)).provider, 'aerodatabox');
  // AeroDataBox is asked at most once per A.adbGap, also by lookups at the same time
  const sentAt = [];
  respond = () => { sentAt.push(Date.now()); return reply(200, [adbFlight]); };
  A.adbGap = 40;
  await Promise.all(['LH15', 'LH16'].map(no => A.lookup(s8, no, '2026-11-01', k)));
  A.adbGap = 0;
  assert.ok(sentAt.length === 2 && sentAt[1] - sentAt[0] >= 30, `${sentAt}`);
  // an answer without an arrival time (e.g. a diverted flight, UA520 SAN–SFO) keeps the departure, with arr null, also in a saved file
  respond = (url) => url.includes('aerodatabox') ? reply(200, [{ ...adbFlight, departure: { ...adbFlight.departure, scheduledTime: { utc: '2026-11-17 06:15Z', local: '2026-11-17 07:15+01:00' } } }]) : reply(404, null);
  const noArr = await A.lookup(s6, 'LH13', '2026-11-17', k), tNoArr = A.timesFromCache(noArr, 'LH13');
  assert.strictEqual(`${noArr.provider}:${tNoArr.dep.scheduled.utc}:${tNoArr.arr}:${S.normalizeTimes(tNoArr).arr}`, 'aerodatabox:2026-11-17T06:15Z:null:null');
  assert.strictEqual(S.normalizeTimes({ ...tNoArr, arr: { scheduled: null } }).arr, null);   // as saved before this
  respond = viaRapid;
  adb = () => reply(200, [{ ...adbFlight, arrival: { airport: { name: 'Somewhere' } } }]);
  assert.strictEqual((await A.lookup(s3, 'LH1970', '2026-11-17', k)).adbNote, 'no route in its answer');
  adb = () => reply(429, null);
  const quota = await A.lookup(s3, 'LH1968', '2026-11-17', k);                                     // quota: adsbdb, ask again later
  assert.strictEqual(`${quota.status}:${quota.adbError}:${quota.failure.reason}:${A.isProvisional(quota, '2026-11-17', 'secret', noon('2026-10-18'))}`, 'ok:quota or rate limit reached (HTTP 429):quota:true');
  // AeroDataBox failed and adsbdb doesn't know the flight: no final answer, so it is asked (and counted) again
  respond = (url) => { calls.push(url); return url.includes('aerodatabox') ? reply(429, null) : reply(404, { response: 'unknown callsign' }); };
  const lost = await A.lookup(s3, 'LH1971', '2026-11-17', k);
  assert.strictEqual(`${lost.status}:${lost.failure.reason}:${A.settled(lost, 'secret')}:${A.settled(lost, '')}:${A.timesCalls(s3, 'LH1971', null, '2026-11-17', noon('2026-10-18'))}`, 'notfound:quota:false:true:1');
  respond = viaRapid;
  adb = () => reply(200, [adbFlight]);
  assert.strictEqual((await A.lookup(s3, 'LH1971', '2026-11-17', k)).provider, 'aerodatabox');
  // a forced lookup while AeroDataBox fails keeps its date-exact answer, without asking adsbdb
  respond = (url) => { calls.push(url); return url.includes('aerodatabox') ? reply(429, null) : reply(404, { response: 'unknown callsign' }); };
  calls.length = 0;
  const keptAdb = await A.lookup(s3, 'LH1971', '2026-11-17', { ...k, force: true });
  assert.strictEqual(`${keptAdb.provider}:${keptAdb.fromCache}:${keptAdb.failure.reason}:${keptAdb.adbFailed}:${calls.length}:${A.cached(s3, 'LH1971', '2026-11-17').provider}`,
    'aerodatabox:true:quota:quota or rate limit reached (HTTP 429):1:aerodatabox');
  // … also when AeroDataBox gives no route, e.g. a date that is now outside the plan's range (not asked)
  s3.settings.aerodataboxLimits.rapidapi = { pastDays: 1 };
  calls.length = 0;
  const outside = await A.lookup(s3, 'LH1971', '2026-11-17', { now: new Date('2026-11-20T10:00:00Z'), force: true });
  assert.strictEqual(`${outside.provider}:${outside.adbFailed}:${calls.length}:${A.cached(s3, 'LH1971', '2026-11-17').provider}`,
    'aerodatabox:older than your AeroDataBox plan allows (1 days):0:aerodatabox');
  s3.settings.aerodataboxLimits = {};
  respond = viaRapid;
  // an adsbdb answer from another season is asked again as soon as a key is set
  adb = () => reply(200, [adbFlight]);
  s2.apiCache['LH1966 2026-11-17'] = nov;                                                            // the summer answer again
  s2.settings.aerodataboxKey = 'secret';
  const withKey = await A.lookup(s2, 'LH1966', '2026-11-17', k);
  assert.strictEqual(`${withKey.fromCache}:${withKey.provider}`, 'false:aerodatabox');
  // so is adsbdb's "not found" of the same season: AeroDataBox may know the flight
  s2.apiCache['LH20 2026-10-20'] = { date: '2026-10-20', fetchedAt: '2026-10-01T10:00:00.000Z', status: 'notfound', response: null };
  assert.strictEqual(`${A.timesCalls(s2, 'LH20', null, '2026-10-20', noon('2026-10-18'))}:${(await A.lookup(s2, 'LH20', '2026-10-20', k)).provider}`, '1:aerodatabox');

  // times and aircraft: AeroDataBox gives them with the route (adsbdb knows none), in UTC and local time
  assert.strictEqual(`${A.isoTime('2026-11-17 06:15Z')}|${A.isoTime('2026-11-17 07:15+0100')}|${A.isoTime('2026-11-17T07:15:00-05:30')}|${A.isoTime('07:15')}`,
    '2026-11-17T06:15Z|2026-11-17T07:15+01:00|2026-11-17T07:15-05:30|null');
  const timed = { ...adbFlight, aircraft: { reg: 'D-AINA', model: 'Airbus A320 NEO' },
    departure: { ...adbFlight.departure, scheduledTime: { utc: '2026-11-17 06:15Z', local: '2026-11-17 07:15+01:00' }, terminal: '2' },
    arrival: { ...adbFlight.arrival, scheduledTime: { utc: '2026-11-17 07:20Z', local: '2026-11-17 08:20+01:00' }, revisedTime: { utc: '2026-11-17 07:31Z', local: '2026-11-17 08:31+01:00' } } };
  const s4 = state({ settings: { aerodataboxKey: 'secret' } });
  adb = () => reply(200, [timed]);
  calls.length = 0;
  const lk = await A.resolveRoute(s4, 'LH1966', null, '2026-11-17', k);
  const t = A.timesFromCache(lk.entry, 'LH1966', lk.via);
  assert.strictEqual(`${calls.length}:${t.dep.scheduled.utc}:${t.dep.scheduled.local}:${t.dep.terminal}:${t.arr.revised.utc}:${t.aircraft}:${t.reg}:${t.flightNo} ${t.date}`,
    '1:2026-11-17T06:15Z:2026-11-17T07:15+01:00:2:2026-11-17T07:31Z:Airbus A320 NEO:D-AINA:LH1966 2026-11-17');   // one request for route and times, of the lookup's date
  // at most how many requests a flight's times take (what "Refresh flight data" says it costs): a codeshare up to 2
  assert.strictEqual([A.timesCalls(s4, 'LH1966', null, '2026-11-17', noon('2026-10-18')), A.timesCalls(s4, 'LH8', null, '2026-11-17', noon('2026-10-18')),
    A.timesCalls(s4, 'UA8', 'LH8', '2026-11-17', noon('2026-10-18')), A.timesCalls(s4, 'UA8', 'LH1966', '2026-11-17', noon('2026-10-18'))].join(), '0,1,2,0');
  // a cached route without times (adsbdb, or AeroDataBox before times were kept) asks AeroDataBox once more, and only it
  s4.apiCache['LH1966 2026-11-17'] = { ...nov, adbTried: undefined };   // adsbdb, summer route
  s4.apiCache['LH1967 2026-11-17'] = { date: '2026-11-17', fetchedAt: '2026-10-18T10:00:00.000Z', provider: 'aerodatabox', status: 'ok', response: { flightroute: { ...fr('BER').flightroute } } };
  assert.strictEqual(`${A.timesCalls(s4, 'LH1967', null, '2026-11-17', noon('2026-10-18'))}:${A.timesCalls(state(), 'LH1967', null, '2026-11-17')}`, '1:0');   // not without a key
  adb = () => reply(429, null);
  calls.length = 0;
  const kept = await A.lookup(s4, 'LH1967', '2026-11-17', k);
  assert.strictEqual(`${calls.length}:${kept.provider}:${kept.response.flightroute.destination.iata_code}:${A.wantsTimes(kept, 'secret')}`, '1:aerodatabox:BER:true');   // the route stays, asked again later
  adb = () => reply(204, null);
  await A.lookup(s4, 'LH1967', '2026-11-17', k);
  assert.strictEqual(`${A.cached(s4, 'LH1967', '2026-11-17').adbTried}:${A.timesCalls(s4, 'LH1967', null, '2026-11-17', noon('2026-10-18'))}`, 'true:0');   // no such flight: not again
  adb = () => reply(200, [timed]);
  const added = await A.resolveRoute(s4, 'LH1966', null, '2026-11-17', k);
  assert.strictEqual(`${added.route.destination.iata}:${!!A.timesFromCache(added.entry)}`, 'BER:true');
  // several routes for one number on a date (a flight with a stop): all are kept, the flight's airports pick one
  const leg = (from, to, dep) => ({ ...timed, departure: { airport: adbAp(from, from, 'DE'), scheduledTime: { utc: `2026-11-17 ${dep}Z`, local: `2026-11-17 ${dep}+00:00` } },
    arrival: { airport: adbAp(to, to, 'DE'), scheduledTime: { utc: '2026-11-17 23:00Z', local: '2026-11-17 23:00+00:00' } } });
  adb = () => reply(200, [leg('MUC', 'HAM', '06:00'), leg('HAM', 'SYL', '09:00'), leg('MUC', 'HAM', '06:00')]);   // one listed twice
  const two = await A.resolveRoute(s4, 'LH2', null, '2026-11-17', k);
  assert.strictEqual(`${A.legs(two.entry).map(l => l.origin.iata_code + l.destination.iata_code)}:${two.leg}:${two.route.destination.iata}`, 'MUCHAM,HAMSYL:0:HAM');
  const second = await A.resolveRoute(s4, 'LH2', null, '2026-11-17', { ...k, route: { origin: { iata: 'HAM' }, destination: { iata: 'SYL' } } });
  assert.strictEqual(`${second.entry.fromCache}:${second.leg}:${second.route.origin.iata}:${A.timesFromCache(second.entry, 'LH2', undefined, second.leg).dep.scheduled.utc}`,
    'true:1:HAM:2026-11-17T09:00Z');
  assert.strictEqual(A.airport(s4, 'SYL').city, 'SYL');   // airports of every leg

  // a forced refresh of the times: AeroDataBox only, at most once per 5 minutes per number and date
  const t0 = new Date('2026-11-17T05:00:00Z'), later = (min) => ({ now: new Date(t0.getTime() + min * 60000) });
  s4.apiCache['LH5 2026-11-17'] = { date: '2026-11-17', fetchedAt: t0.toISOString(), provider: 'aerodatabox', status: 'ok', response: { flightroute: A.legs(lk.entry)[0] } };
  calls.length = 0;
  assert.strictEqual((await A.refreshTimes(s4, 'LH5', '2026-11-17', later(4))).note, 'refreshed less than 5 minutes ago');
  adb = () => reply(200, [{ ...timed, departure: { ...timed.departure, revisedTime: { utc: '2026-11-17 06:45Z', local: '2026-11-17 07:45+01:00' } } }]);
  const fresh = await A.refreshTimes(s4, 'LH5', '2026-11-17', later(5));
  assert.strictEqual(`${calls.length}:${fresh.note}:${A.timesFromCache(fresh.entry, 'LH5').dep.revised.utc}`, '1::2026-11-17T06:45Z');
  adb = () => reply(429, null);
  await assert.rejects(A.refreshTimes(s4, 'LH5', '2026-11-17', later(11)));
  assert.strictEqual(`${(await A.refreshTimes(s4, 'LH5', '2026-11-17', later(12))).note}:${calls.length}:${A.cached(s4, 'LH5', '2026-11-17').provider}`,
    'refreshed less than 5 minutes ago:2:aerodatabox');   // a failed request counts too, and the answer stays
  assert.strictEqual((await A.refreshTimes(state(), 'LH5', '2026-11-17')).note, 'no AeroDataBox key');

  // codeshare: the operating flight's times
  calls.length = 0;
  const cs = await A.resolveRoute(s4, 'UA9', 'LH1966', '2026-11-17', k);
  assert.strictEqual(`${calls.length}:${A.timesFromCache(cs.entry, 'UA9', cs.via).via}`, '0:LH1966');

  // what a flight keeps of a lookup: its times, and the lookup and route unless the route was typed in
  const csf = flight({ flightNo: 'UA9', operatingFlightNo: 'LH1966', date: '2026-11-17' });
  A.applyLookup(csf, cs);
  assert.strictEqual(`${csf.route.via}:${csf.times.via}:${csf.routeLookup.flightNo}:${csf.routeLookup.operating}:${csf.routeLookup.via}`, 'LH1966:LH1966:UA9:LH1966:LH1966');
  const typed = flight({ flightNo: 'UA9', operatingFlightNo: 'LH1966', date: '2026-11-17', route: { ...fraJfk, source: 'manual' } });
  A.applyLookup(typed, cs);
  assert.strictEqual(`${typed.route.source}:${typed.routeLookup}:${typed.times.dep.scheduled.utc}`, 'manual:null:2026-11-17T06:15Z');
}

module.exports = apiTests().then(() => console.log('engine tests passed'));
