/* Pure calculation logic: airline parsing, haul detection, points, status, forecasts, the optional expense report. */
(function () {
  const E = (MM.engine = {});

  /** The date of the moment `d` in the browser's time zone (ISO). Functions that depend on the time take `now` (a Date). */
  E.todayISO = (d = new Date()) => {
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };

  /**
   * IATA schedule season of an ISO date: 'S26' (summer, from the last Sunday of March) or 'W26' (winter, from the
   * last Sunday of October until the next summer). Airlines plan their routes per season, so a flight number can fly
   * another route in the other season (LH1966: MUC–OLB in summer, MUC–BER in winter).
   */
  E.iataSeason = (iso) => {
    const y = +iso.slice(0, 4);
    const lastSunday = (m) => {   // m: 3 = March, 10 = October; the 31st minus its weekday
      const d = new Date(Date.UTC(y, m - 1, 31));
      return `${y}-${String(m).padStart(2, '0')}-${String(31 - d.getUTCDay()).padStart(2, '0')}`;
    };
    const d = iso.slice(0, 10), yy = (n) => String(n % 100).padStart(2, '0');
    if (d < lastSunday(3)) return `W${yy(y - 1)}`;
    return d < lastSunday(10) ? `S${yy(y)}` : `W${yy(y)}`;
  };

  /** "LH 400", "lh400", "4Y123", "DLH400" -> { code, number, iata, airline } */
  E.parseFlightNo = (raw) => {
    const s = String(raw || '').toUpperCase().replace(/[\s-]/g, '');
    let m = s.match(/^([A-Z]{3})(\d{1,4}[A-Z]?)$/);
    if (m) {
      const iata = Object.keys(MM.AIRLINES).find(k => MM.AIRLINES[k].icao === m[1]);
      if (iata) return { code: iata, number: m[2], iata: iata + m[2], airline: MM.AIRLINES[iata] };
    }
    m = s.match(/^([A-Z0-9]{2})(\d{1,4}[A-Z]?)$/);
    if (!m || /^\d\d$/.test(m[1])) return null;
    return { code: m[1], number: m[2], iata: m[1] + m[2], airline: MM.AIRLINES[m[1]] || null };
  };

  /** Airline of the flight number: from MM.AIRLINES, else the name adsbdb gave for this number, else its code. */
  E.airlineName = (f) => {
    const p = E.parseFlightNo(f.flightNo);
    return (p && p.airline && p.airline.name) || (f.route && !f.route.via && f.route.airlineName) || (p && p.code) || '–';
  };

  /** Date field text (YYYY/MM/DD, also with - or . or without separators) -> ISO date, or '' if it is no real date. */
  E.parseDate = (txt) => {
    const m = String(txt || '').trim().match(/^(\d{4})[/.\-]?(\d{1,2})[/.\-]?(\d{1,2})$/);
    if (!m) return '';
    const iso = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    const d = new Date(iso + 'T00:00:00Z');
    return !isNaN(d) && d.toISOString().slice(0, 10) === iso ? iso : '';
  };

  /**
   * Looked-up times and aircraft of a flight (f.times, see MM.api.timesFromCache), or null when it has none or they
   * were looked up for another flight number or date, or came from an operating flight (via) that is no longer its own.
   */
  E.flightTimes = (f) => {
    const t = f.times, op = t && t.via && E.operating(f);
    return f.transport === 'flight' && t && t.date === f.date && t.flightNo === f.flightNo && (!t.via || (op && op.iata === t.via)) ? t : null;
  };
  /** Scheduled departure of a flight in UTC ("2026-11-17T06:15Z"), or '' without looked-up times. */
  E.depUtc = (f) => { const t = E.flightTimes(f); return t ? t.dep.scheduled.utc : ''; };
  /**
   * Flights and trains by date, then by departure (as moments: a time from an edited .json may carry an offset instead
   * of Z); those without times last on their date.
   */
  E.byDeparture = (a, b) => {
    const x = E.depUtc(a), y = E.depUtc(b);
    return a.date.localeCompare(b.date) || (x && y ? Date.parse(x) - Date.parse(y) : !x - !y);
  };

  /**
   * Money field text -> amount ≥ 0; 0 if empty or no number. A comma or a point is the decimal separator ("9,11"
   * and "9.11" are 9.11); with both, the last one is (1.234,56 and 1,234.56). Alone, it groups thousands when it
   * occurs more than once (1.000.000) or has exactly three digits after it (1,200 and 1.200 are 1200, as the app shows
   * amounts), since amounts have at most two decimals. Spaces, apostrophes and currency signs are ignored.
   */
  E.parseAmount = (txt) => {
    const s = String(txt ?? '').replace(/[^\d.,-]/g, '');
    if (!/^-?[\d.,]*\d[\d.,]*$/.test(s)) return 0;
    let dec = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));
    const alone = !(s.includes(',') && s.includes('.'));
    if (dec >= 0 && alone && (s.indexOf(s[dec]) !== dec || s.length - dec === 4)) dec = -1;   // 1.000.000, 1,200
    const int = (dec < 0 ? s : s.slice(0, dec)).replace(/[.,]/g, ''), frac = dec < 0 ? '' : s.slice(dec + 1);
    const n = Number(`${int || 0}.${frac || 0}`);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };

  /** Operating carrier of a codeshare (from f.operatingFlightNo), or null. */
  E.operating = (f) => {
    const p = f.operatingFlightNo ? E.parseFlightNo(f.operatingFlightNo) : null;
    return p ? { ...p, name: (p.airline && p.airline.name) || p.code } : null;
  };

  /** SWISS code-share LX8000–8499 operated by Edelweiss (WK): earns like SWISS (Miles & More FAQ). */
  E.isEdelweissCodeshare = (f) => {
    const p = E.parseFlightNo(f.flightNo), op = E.operating(f);
    const n = p ? parseInt(p.number, 10) : NaN;
    return !!p && p.code === 'LX' && n >= 8000 && n <= 8499 && !!op && op.code === 'WK';
  };

  /**
   * Earning group: explicit override, else the operating airline ("Points are credited for flights operated
   * by …"), so LH9246 operated by United earns Points only and UA9414 operated by Lufthansa earns like Lufthansa.
   * Without an operator, or with one that isn't in MM.AIRLINES, the marketing airline decides.
   * Exception: LX8000–8499 operated by Edelweiss earns like SWISS. Buses (Lufthansa Express Bus) never earn.
   */
  E.earningGroup = (f) => {
    if (f.transport === 'bus') return 'NONE';
    if (f.earningGroup && f.earningGroup !== 'auto') return f.earningGroup;
    const p = E.parseFlightNo(f.flightNo);
    const mkt = p && p.airline ? p.airline.group : 'NONE';
    const op = E.operating(f);
    if (!op || !op.airline || E.isEdelweissCodeshare(f)) return mkt;
    return op.airline.group;
  };

  E.distanceKm = (a, b) => {
    if (!a || !b || a.lat == null || b.lat == null) return null;
    const R = 6371, rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
    return Math.round(2 * R * Math.asin(Math.sqrt(h)));
  };

  /** 'continental' | 'intercontinental' | null (unknown) */
  E.autoHaul = (f) => {
    const r = f.route;
    if (!r || !r.origin || !r.destination || !r.origin.country || !r.destination.country) return null;
    const a = r.origin.country, b = r.destination.country;
    if (a === b) return 'continental';                       // domestic, e.g. SEA–SFO
    const ra = MM.REGION_OF[a], rb = MM.REGION_OF[b];
    return ra && ra === rb ? 'continental' : 'intercontinental';
  };
  /** Rail and bus segments are domestic / within Europe: continental unless the airports say otherwise. */
  E.haul = (f) => (f.haulOverride && f.haulOverride !== 'auto' ? f.haulOverride
    : E.autoHaul(f) || (f.transport === 'rail' || f.transport === 'bus' ? 'continental' : null));

  /** Cabin that earns: manual override, else the upgrade class (fixed price online or bid upgrade), else the booked class. */
  E.earningClass = (f) => {
    if (f.earnClassOverride && f.earnClassOverride !== 'auto') return f.earnClassOverride;
    return E.upgradeEarns(f) && f.upgradeClass ? f.upgradeClass : f.bookedClass;
  };

  /** The flight was upgraded: its upgrade class differs from the booked one (the dialog only allows a higher one). */
  E.isUpgraded = (f) => f.upgradeClass !== f.bookedClass;

  /** Cabin actually flown: the upgrade class, whatever the upgrade type or earnClassOverride. */
  E.flownClass = (f) => f.upgradeClass || f.bookedClass;

  /**
   * True when the flight's saved CO₂ cost is just the price model's estimate for its booster in any cabin (paid for,
   * flown, booked or earning), i.e. not typed in: it may then be refreshed, e.g. after the upgrade was entered.
   */
  E.co2CostIsEstimate = (f) => +f.co2Cost > 0 && [E.co2Class(f), E.flownClass(f), f.bookedClass, E.earningClass(f)]
    .some(c => { const e = E.co2PriceEstimate(f, f.co2Level, c); return !!e && e.cost === +f.co2Cost; });

  /** Upgrades paid online before check-in (fixed price, bid) earn in the upgraded class; airport, miles / eVoucher and operational ones don't. */
  E.upgradeEarns = (f) => !!(MM.UPGRADE_TYPES[f.upgradeType] || {}).earnsUpgrade;

  /** CO₂ compensation boosters (and their cost) exist for flights only, not for trains or buses. */
  E.hasBooster = (f) => f.transport === 'flight' && f.co2Level !== 'none';
  /** Flights for which the planner offers CO₂ what-ifs: a booster changes their Points. A flight with a booster is
      locked there (no what-ifs) until its compensation is removed (S.removeBooster). */
  E.canBoost = (f) => f.transport === 'flight' && E.earningGroup(f) !== 'NONE';
  /** Flights for which the planner offers upgrade what-ifs: like E.canBoost, not upgraded yet (an upgraded flight is
      locked there; change its upgrade in the flight dialog) and with a cabin above the booked one (E.upgradeClasses). */
  E.canUpgrade = (f) => E.canBoost(f) && !E.isUpgraded(f) && E.upgradeClasses(f).length > 0;
  /** Cabins a flight of this haul and earning group can have: Lufthansa Group continental flights only Economy and Business. */
  E.cabins = (haul, group) => (haul === 'continental' && group === 'LHG' ? MM.CONTINENTAL_CLASSES : MM.CLASSES);
  /** `cls` if a flight of this haul and group has it (E.cabins), else the nearest cabin it has: First becomes Business, Premium Economy Economy. */
  E.fitCabin = (haul, group, cls) => (E.cabins(haul, group).includes(cls) ? cls : cls === 'First' ? 'Business' : 'Economy');
  /** Cabins a flight can be upgraded to in the planner: the ones above its booked class that it has (see E.cabins). */
  E.upgradeClasses = (f) => E.cabins(E.haul(f), E.earningGroup(f)).filter(c => MM.CLASSES.indexOf(c) > MM.CLASSES.indexOf(f.bookedClass));
  /** Upgrade type of a planner what-if: a paid upgrade, which earns in the upgraded cabin (see E.upgradeEarns). */
  E.WHATIF_UPGRADE = 'fixed-online';

  /* ---------- points per segment by flight date ---------- */
  /** The default points table of calendar year `year` (MM.POINTS_TABLES; before the first one, the first). */
  E.defaultPoints = (year) => (MM.POINTS_TABLES.filter(t => t.from <= year).pop() || MM.POINTS_TABLES[0]).points;
  /**
   * The periods of points per segment of a calendar year with all their values: its own (rules.pointsByYear, which
   * keeps only the values that differ) over the year's default, else the default all year.
   */
  E.pointPeriods = (rules, year) => {
    const def = E.defaultPoints(year), own = rules.pointsByYear[year];
    if (!own) return [{ from: `${year}-01-01`, points: def }];
    return own.map(p => ({ from: p.from, points: Object.fromEntries(Object.keys(def).map(h => [h, { ...def[h], ...p.points[h] }])) }));
  };
  /** Last day of period i: the day before the next period starts, else 31 December. */
  E.periodEnd = (periods, i) => (i + 1 < periods.length ? E.dayBefore(periods[i + 1].from) : `${periods[i].from.slice(0, 4)}-12-31`);
  /** The points table ({ continental, intercontinental } per cabin) that applies on `date`. */
  E.pointsTable = (rules, date) => {
    const ps = E.pointPeriods(rules, +date.slice(0, 4));
    return (ps.filter(p => p.from <= date).pop() || ps[0]).points;
  };

  /**
   * Points earned for one segment, incl. CO2 booster, by the points table of its date (E.pointsTable).
   * transport: 'flight' (default), 'rail' (Austrian AIRail, Lufthansa Express Rail, SWISS Air Rail – earns like
   * a flight, but QP/HON count towards a status only up to rules.railCaps; no CO₂ booster), 'bus' (Lufthansa Express
   * Bus – no credit).
   */
  E.earn = (f, rules) => {
    const haul = E.haul(f);
    const group = E.earningGroup(f);
    const cls = E.earningClass(f);
    const rail = f.transport === 'rail';
    const zero = { p: 0, qp: 0, hon: 0, haul, group, cls, rail, unknown: !haul };
    if (!haul || group === 'NONE') return zero;
    const per = E.pointsTable(rules, f.date)[haul][cls];
    const base = {
      p: per,
      qp: group === 'LHG' ? per : 0,
      hon: group === 'LHG' && rules.honClasses.includes(cls) ? per : 0,
    };
    const b = (E.hasBooster(f) && rules.co2[f.co2Level]) || { p: 0, qp: 0, hon: 0 };
    return {
      p: Math.round(base.p * (1 + b.p / 100)),
      qp: Math.round(base.qp * (1 + b.qp / 100)),
      hon: Math.round(base.hon * (1 + b.hon / 100)),
      haul, group, cls, rail, unknown: false,
    };
  };

  /**
   * Whether an item is still ahead at the moment `now`: a flight with looked-up times until its scheduled departure
   * (E.depUtc, in UTC, so the airport's and the browser's time zones don't matter), anything else while its date is
   * after today in the browser's time zone.
   */
  E.isPlanned = (f, now = new Date()) => {
    const dep = E.depUtc(f);
    return dep ? Date.parse(dep) > now.getTime() : f.date > E.todayISO(now);
  };
  /** A flight counts in the forecast when it is flown, or planned and not left out of it (includeInPlan). */
  E.inForecast = (f, now = new Date()) => !E.isPlanned(f, now) || f.includeInPlan !== false;

  /** Booking codes are compared in upper case without spaces. */
  E.bookingKey = (code) => String(code || '').toUpperCase().replace(/\s/g, '');
  /** The booking (state.bookings: { fare, expense }) of flight f, or undefined without a booking code or entry. */
  E.booking = (state, f) => state.bookings[E.bookingKey(f.bookingCode)];
  /** Number of segments per booking code. */
  E.bookingSegments = (state) => {
    const n = {};
    for (const f of state.flights) { const k = E.bookingKey(f.bookingCode); if (k) n[k] = (n[k] || 0) + 1; }
    return n;
  };
  /**
   * Segment that carries the whole fare of each booking: booking code -> flight id. It is the booking's earliest
   * segment that counts (flown, or planned and in the forecast), else its earliest segment, so the fare is counted
   * once, in that segment's month and year, and isn't lost when a later segment is left out of the forecast.
   * Earliest is by departure (E.byDeparture): of segments on one day, the first one flown.
   */
  E.fareHolders = (state, now = new Date()) => {
    const counts = (f) => E.inForecast(f, now);
    const best = {};
    for (const f of state.flights) {
      const k = E.bookingKey(f.bookingCode);
      if (!k) continue;
      const b = best[k];
      if (!b || counts(f) > counts(b) || (counts(f) === counts(b) && (E.byDeparture(f, b) || f.id.localeCompare(b.id)) < 0)) best[k] = f;
    }
    const ids = {};
    for (const k of Object.keys(best)) ids[k] = best[k].id;
    return ids;
  };
  /**
   * Fare of one segment: the whole fare of its booking (state.bookings[code].fare) on the segment that carries it
   * (see E.fareHolders) and 0 on the booking's other segments, or the segment's own fare (flightCost) when it has
   * no booking code or no booking entry.
   */
  E.segmentFare = (state, f, holders = E.fareHolders(state)) => {
    const b = E.booking(state, f);
    return b ? (holders[E.bookingKey(f.bookingCode)] === f.id ? +b.fare || 0 : 0) : (+f.flightCost || 0);
  };

  /** Costs of one segment; `fare` is the fare it carries (see E.segmentFare). */
  E.cost = (f, fare) => {
    const upgrade = E.isUpgraded(f) ? (+f.upgradeCost || 0) : 0;
    const co2 = E.hasBooster(f) ? (+f.co2Cost || 0) : 0;
    return { flight: fare, upgrade, co2, total: fare + upgrade + co2 };
  };

  /**
   * Totals that count towards status `key`: QP (FTL, SEN) or HON Circle Points (HON) from rail segments
   * only count up to rules.railCaps[key]. t = { p, qp, hon, qpRail, honRail }.
   */
  E.effective = (t, key, rules) => {
    const cap = rules.railCaps[key];
    const qpRail = t.qpRail || 0, honRail = t.honRail || 0;
    return key === 'HON'
      ? { p: t.p, qp: t.qp, hon: t.hon - honRail + Math.min(honRail, cap) }
      : { p: t.p, qp: t.qp - qpRail + Math.min(qpRail, cap), hon: t.hon };
  };

  /** Highest status reached with totals t = { p, qp, hon, qpRail, honRail } (rail values are part of qp / hon). */
  E.status = (t, rules) => {
    const th = rules.thresholds;
    if (E.effective(t, 'HON', rules).hon >= th.HON.hon) return 'HON';
    if (t.p >= th.SEN.p && E.effective(t, 'SEN', rules).qp >= th.SEN.qp) return 'SEN';
    if (t.p >= th.FTL.p && E.effective(t, 'FTL', rules).qp >= th.FTL.qp) return 'FTL';
    return 'NONE';
  };
  E.rank = (s) => MM.STATUS_ORDER.indexOf(s);
  const best = (a, b) => (E.rank(a) >= E.rank(b) ? a : b);
  /** The day before an ISO date. */
  E.dayBefore = (date) => new Date(Date.parse(date) - 864e5).toISOString().slice(0, 10);

  /** A status reached in `year` is valid immediately until the end of February of the year after next. */
  E.validUntil = (year) => new Date(Date.UTC(year + 2, 2, 0)).toISOString().slice(0, 10);

  /** Starting status from the account statement (settings.startStatus) if it was earned in `year`, else 'NONE'. */
  E.statementStatus = (state, year) => {
    const s = state.settings.startStatus;
    return s.year === year ? s.status : 'NONE';
  };

  /** Calendar years that have flights, corrections or stays, plus the current year. */
  E.years = (state, now = new Date()) => {
    const items = [...state.flights, ...state.adjustments, ...state.stays];
    const ys = new Set(items.map(x => +x.date.slice(0, 4)));
    ys.add(+E.todayISO(now).slice(0, 4));
    return [...ys].sort((a, b) => a - b);
  };

  /** Manual correction (from the account statement) as earned values; may be negative. */
  E.adjustmentEarn = (a) => ({ p: Math.round(+a.p || 0), qp: Math.round(+a.qp || 0), hon: Math.round(+a.hon || 0) });

  /**
   * Marriott Bonvoy stay: rules.marriott.pointsPerStay Points (no QP / HON) for a stay of at least minNights,
   * but only until maxPointsPerYear Points from stays are reached in the calendar year (`usedSoFar`).
   * reason: 'ok' | 'short' (too few nights) | 'cap' (yearly maximum reached) | 'partial'.
   */
  E.stayEarn = (stay, rules, usedSoFar = 0) => {
    const m = rules.marriott;
    if ((+stay.nights || 0) < m.minNights) return { p: 0, qp: 0, hon: 0, reason: 'short' };
    const p = Math.max(0, Math.min(m.pointsPerStay, m.maxPointsPerYear - usedSoFar));
    return { p, qp: 0, hon: 0, reason: p === m.pointsPerStay ? 'ok' : p === 0 ? 'cap' : 'partial' };
  };

  /** Empty totals { p, qp, hon, qpRail, honRail } (rail values are part of qp / hon, see E.effective). */
  const noPoints = () => ({ p: 0, qp: 0, hon: 0, qpRail: 0, honRail: 0 });
  /** Points b minus points a (P · QP · HON). */
  const diff = (b, a) => ({ p: b.p - a.p, qp: b.qp - a.qp, hon: b.hon - a.hon });
  /** Adds n × earning e (E.earn) to totals t. */
  const addEarn = (t, e, n = 1) => {
    t.p += n * e.p; t.qp += n * e.qp; t.hon += n * e.hon;
    if (e.rail) { t.qpRail += n * e.qp; t.honRail += n * e.hon; }
  };
  /**
   * Notes `value` in out[status] for each status that totals t reach and out has no entry for yet. A negative
   * correction can take a status away again; then its entry is dropped, so `out` always matches the status at the end.
   */
  const noteReached = (t, out, value, rules) => {
    const s = E.status(t, rules);
    for (const k of MM.STATUSES) {
      if (E.rank(s) < E.rank(k)) delete out[k];
      else if (!out[k]) out[k] = value;
    }
  };

  /**
   * Walks one calendar year in date order (flights, manual corrections and Marriott stays; on the same day in
   * that order, flights by departure time: E.byDeparture). rows: flights; adjustments: corrections; stays: hotel stays;
   * events: all of them in date order.
   * Also returns totals (actual vs. incl. plan), costs (actual, plan, all), the dates on which each status held at the
   * end of the walk was (or will be) reached and, for the forecast, the item that reached it (reached.forecastBy). Items still ahead at
   * `now` (E.isPlanned) are planned. A starting status from the statement earned in this year raises statusActual / statusForecast
   * (fromStatement: it is higher than the status earned with the tracked items); it has no date in `reached`.
   * unknown: flights in the forecast that would earn but have no haul.
   * A flown flight with a planner CO₂ what-if (f.asFlown = the flight as flown, see scenarioFlight) counts as flown, and its
   * booster as a planned event on the same date (events only: { …, f, booster: true }, e and c = what it adds).
   * Each event names what it is in `by` (flight number, 'Correction' or 'Marriott Bonvoy').
   */
  E.yearSummary = (state, year, now = new Date()) => {
    const rules = state.settings.rules;
    const inYear = x => +x.date.slice(0, 4) === year;
    const ORDER = { flight: 0, adj: 1, stay: 2 };
    const items = [
      ...state.flights.filter(inYear).map(f => ({ kind: 'flight', f, date: f.date })),
      ...state.adjustments.filter(inYear).map(a => ({ kind: 'adj', a, date: a.date })),
      ...state.stays.filter(inYear).map(s => ({ kind: 'stay', s, date: s.date })),
    ].sort((x, y) => x.date.localeCompare(y.date) || ORDER[x.kind] - ORDER[y.kind] || (x.f ? E.byDeparture(x.f, y.f) : 0));
    const noCost = () => ({ flight: 0, upgrade: 0, co2: 0, total: 0 });
    const act = noPoints(), all = noPoints();
    const cost = { actual: noCost(), plan: noCost(), all: noCost() };
    const reached = { actual: {}, forecast: {}, forecastBy: {} };
    const adjTotal = { p: 0, qp: 0, hon: 0 }, stayTotal = { p: 0 };
    const rows = [], adjustments = [], stays = [], events = [];
    let unknown = 0;
    const holders = E.fareHolders(state, now);
    /** Counts an event in the forecast (if it counts) and, unless it is planned, in what was flown; `by` names it. */
    const count = (ev, by) => {
      ev.by = by;
      if (ev.counts) {
        addEarn(all, ev.e);
        for (const k of Object.keys(ev.c)) { (ev.planned ? cost.plan : cost.actual)[k] += ev.c[k]; cost.all[k] += ev.c[k]; }
        noteReached(all, reached.forecast, ev.date, rules);
        noteReached(all, reached.forecastBy, by, rules);
      }
      if (!ev.planned) {
        addEarn(act, ev.e);
        noteReached(act, reached.actual, ev.date, rules);
      }
      events.push(ev);
    };
    for (const it of items) {
      const isAdj = it.kind === 'adj', isStay = it.kind === 'stay';
      const date = it.date;
      const planned = E.isPlanned(it.f || it, now);
      const counts = isAdj || isStay || E.inForecast(it.f, now);
      const f = isAdj || isStay ? null : it.f.asFlown || it.f, fare = f && E.segmentFare(state, f, holders);
      const e = isAdj ? E.adjustmentEarn(it.a) : isStay ? E.stayEarn(it.s, rules, stayTotal.p) : E.earn(f, rules);
      const c = f ? E.cost(f, fare) : noCost();
      if (f && counts && e.unknown && e.group !== 'NONE') unknown++;
      const base = { date, e, c, planned, counts };
      const row = isAdj ? { ...base, adj: it.a } : isStay ? { ...base, stay: it.s } : { ...base, f };
      if (isAdj) { adjustments.push(row); adjTotal.p += e.p; adjTotal.qp += e.qp; adjTotal.hon += e.hon; }
      else if (isStay) { stays.push(row); stayTotal.p += e.p; }
      else rows.push(row);
      count(row, isAdj ? 'Correction' : isStay ? 'Marriott Bonvoy' : f.flightNo);
      if (f && f !== it.f) {   // the planned CO₂ booster of a flown flight (see scenarioFlight)
        const ew = E.earn(it.f, rules), cw = E.cost(it.f, fare);
        const booster = { date, e: { ...ew, ...diff(ew, e) }, c: Object.fromEntries(Object.keys(cw).map(k => [k, cw[k] - c[k]])), planned: true, counts: true, f: it.f, booster: true };
        count(booster, it.f.flightNo);
      }
    }
    const stmt = E.statementStatus(state, year), earned = E.status(act, rules);
    return {
      year, rows, adjustments, stays, events, adjTotal, stayTotal, actual: act, forecast: all, cost, reached, unknown,
      statusActual: best(earned, stmt),
      statusForecast: best(E.status(all, rules), stmt),
      fromStatement: E.rank(stmt) > E.rank(earned),
    };
  };

  /** Soft landing: one level below `s` (HON -> SEN -> FTL -> NONE). */
  E.softLanding = (s) => MM.STATUS_ORDER[Math.max(0, E.rank(s) - 1)];

  /**
   * Status timeline per calendar year (gap years filled in, so soft landings cascade).
   * carriedIn: status valid from March of `year` = status earned in year-1 (incl. its planned flights, see
   *   statusForecast) or, if year-1 does not requalify the status held then, the soft landing one level below it.
   * carriedByPlan: carriedIn is only that high thanks to planned flights in year-1.
   * held: best of carriedIn and the status earned so far in `year`.
   * downgraded: held is below the status held in year-1 (prevHeld).
   * A starting status from the account statement (settings.startStatus = { status, year }) counts as
   * earned in that year (see E.yearSummary); the timeline then starts in that year at the latest.
   * hasPrev: the timeline has a year before `year` (otherwise nothing could be carried in).
   */
  E.history = (state, untilYear, now = new Date()) => {
    const ys = E.years(state, now);
    if (untilYear && untilYear > ys[ys.length - 1]) ys.push(untilYear);
    const start = state.settings.startStatus;
    const first = start.status !== 'NONE' && start.year ? Math.min(ys[0], start.year) : ys[0];
    const out = [];
    let prevHeld = 'NONE', prev = null;
    for (let y = first; y <= ys[ys.length - 1]; y++) {
      const s = E.yearSummary(state, y, now);
      const landing = E.softLanding(prevHeld);
      const carriedIn = best(prev ? prev.statusForecast : 'NONE', landing);
      const carriedByPlan = !!prev && E.rank(carriedIn) > E.rank(best(prev.statusActual, landing));
      const held = best(carriedIn, s.statusActual);
      out.push({ ...s, carriedIn, carriedByPlan, held, prevHeld, hasPrev: y > first, downgraded: E.rank(held) < E.rank(prevHeld) });
      prevHeld = held;
      prev = s;
    }
    return out;
  };

  /**
   * Extra Benefits (MM.EXTRA_BENEFITS) in the year of history entry h (E.history). The status held changes during the
   * year: until the end of February it is the one held in the year before (h.prevHeld, or the higher one that year's
   * planned flights earn, h.carriedIn), from March the one carried in (h.carriedIn), and from the day a status is
   * earned that one if it is higher. A milestone is unlocked when the year's total in its unit (rail capped as for the
   * status, E.effective) reaches it while its status is held; the ladders of other statuses don't count. Walks
   * h.events twice: flown only, up to today or the latest flown item (actual) and incl. plan (forecast).
   * Returns per status { key, unit, total: { actual, forecast }, held: { actual, forecast } (held in the year, with
   * flown items only or incl. plan), periods: [{ from, to }] (when it is held in the forecast; to = its last day, null
   * = to the end of the year; a status passed through on one day holds for that day), milestones: [{ …milestone,
   * actual, forecast }] } with actual / forecast = { date, by } or null.
   */
  E.extraBenefits = (state, h, now = new Date()) => {
    const rules = state.settings.rules, march = `${h.year}-03-01`, stmt = E.statementStatus(state, h.year);
    const early = best(h.prevHeld, h.carriedIn);
    /** Walks the events that `counts`; milestones are unlocked up to the date `until`. */
    const walk = (counts, until) => {
      const t = noPoints(), got = {}, periods = {};
      let held = null;
      const check = (date, by) => {
        const s = best(best(date < march ? early : h.carriedIn, stmt), E.status(t, rules)), b = MM.EXTRA_BENEFITS[s];
        if (s !== held) {
          // the status held until now ends the day before, or on this day when it only began today (a second change on one day)
          if (held) { const p = periods[held][periods[held].length - 1]; p.to = p.from === date ? date : E.dayBefore(date); }
          const own = (periods[s] = periods[s] || []), last = own[own.length - 1];
          if (last && last.to >= E.dayBefore(date)) last.to = null;   // held again without a gap: one period
          else own.push({ from: date, to: null });
          held = s;
        }
        if (date > until || !b) return;
        const v = E.effective(t, s, rules)[b.unit];
        b.milestones.forEach((m, i) => { if (v >= m.at && !got[s + i]) got[s + i] = { date, by }; });
      };
      let inMarch = false;
      const toMarch = (date) => { if (!inMarch && date >= march) { inMarch = true; check(march, 'status from March'); } };
      check(`${h.year}-01-01`);   // nothing collected yet: only starts the status held
      for (const ev of h.events.filter(counts)) { toMarch(ev.date); addEarn(t, ev.e); check(ev.date, ev.by); }
      toMarch(march);
      return { got, periods, t };
    };
    const until = h.events.filter(ev => !ev.planned).reduce((d, ev) => (ev.date > d ? ev.date : d), E.todayISO(now));   // a flight can depart before its local date begins here
    const act = walk(ev => !ev.planned, until), fc = walk(ev => ev.counts, '9999-12-31');
    return MM.STATUSES.map(key => {
      const { unit, milestones } = MM.EXTRA_BENEFITS[key];
      return {
        key, unit,
        total: { actual: E.effective(act.t, key, rules)[unit], forecast: E.effective(fc.t, key, rules)[unit] },
        held: { actual: key in act.periods, forecast: key in fc.periods },
        periods: fc.periods[key] || [],
        milestones: milestones.map((m, i) => ({ ...m, actual: act.got[key + i] || null, forecast: fc.got[key + i] || null })),
      };
    });
  };

  /**
   * The next Extra Benefit of ladders (E.extraBenefits): the one forecast first that isn't unlocked yet, else the first
   * one not forecast of the status held at the end of the year ({ l: ladder, m: milestone }), or null when there is none.
   */
  E.nextExtraBenefit = (ladders) => {
    const forecast = ladders.flatMap(l => l.milestones.filter(m => m.forecast && !m.actual).map(m => ({ l, m })))
      .sort((a, b) => a.m.forecast.date.localeCompare(b.m.forecast.date));
    if (forecast.length) return forecast[0];
    const l = ladders.find(x => x.periods.some(p => !p.to)), m = l && l.milestones.find(x => !x.forecast);
    return m ? { l, m } : null;
  };

  /** What's still missing to reach a status, based on totals t. */
  E.gap = (t, key, rules) => {
    const th = rules.thresholds[key], eff = E.effective(t, key, rules);
    if (key === 'HON') return { hon: Math.max(0, th.hon - eff.hon) };
    return { p: Math.max(0, th.p - eff.p), qp: Math.max(0, th.qp - eff.qp) };
  };

  /* ---------- planner scenarios ---------- */
  /**
   * What one segment of a row of a planned mix (`count` extra segments of a kind) earns by, as a flight's fields; it
   * counts on 31 December of the plan's year.
   * kind: 'LHG' (Lufthansa Group flight), 'STAR' (Star Alliance flight, Points only) or 'RAIL' (train: continental,
   * no CO₂ booster, QP / HON capped).
   */
  const mixSegment = (row, year) => {
    const rail = row.kind === 'RAIL';
    return { date: `${year}-12-31`, transport: rail ? 'rail' : 'flight', earningGroup: row.kind === 'STAR' ? 'STAR' : 'LHG',
      haulOverride: rail ? 'continental' : row.haul, bookedClass: row.cls, upgradeClass: row.cls, co2Level: rail ? 'none' : row.co2Level };
  };
  /** The earning of one segment of a row of a planned mix of calendar year `year` (see mixSegment). */
  E.mixRowEarn = (row, year, rules) => E.earn(mixSegment(row, year), rules);

  /**
   * "Fill the gap": how many more Lufthansa Group flights of one type (seg = { haul, cls, co2Level }) close the gap
   * to status `key` on top of totals t of calendar year `year` (Infinity if they can't). e: the earning of one of them,
   * on 31 December like the planner's extra segments.
   */
  E.segmentsNeeded = (t, key, seg, year, rules) => {
    const e = E.mixRowEarn({ ...seg, kind: 'LHG' }, year, rules), g = E.gap(t, key, rules);
    const n = Math.max(0, ...Object.keys(g).map(k => (g[k] === 0 ? 0 : e[k] ? Math.ceil(g[k] / e[k]) : Infinity)));
    return { n, e };
  };

  /** Points a flight gains (or loses) with CO₂ booster `level` instead of its own. */
  E.co2Gain = (f, level, rules) => diff(E.earn({ ...f, co2Level: level }, rules), E.earn(f, rules));

  /**
   * Cabin a CO₂ booster is priced in: the cabin paid for, i.e. the upgrade class of an upgrade paid online before
   * check-in (fixed price, bid), which rebooks the ticket; the booked class with an airport, miles / eVoucher or
   * operational upgrade (lufthansa.com prices those as the ticket bought).
   */
  E.co2Class = (f) => (f.upgradeClass && E.isUpgraded(f) && E.upgradeEarns(f) ? f.upgradeClass : f.bookedClass);

  /**
   * Estimated price (EUR) of CO₂ booster `level` for flight f, from MM.CO2_PRICE: the Medium price for Business by
   * great-circle distance and haul, times the factor of the cabin paid for (E.co2Class; `cabin` overrides it), times
   * the package factor. Returns { cost, quality: 'good' | 'rough', km, cabin }, or null without a route, model data or
   * booster.
   */
  E.co2PriceEstimate = (f, level, cabin = E.co2Class(f)) => {
    const k = MM.CO2_PRICE.factor[level], haul = E.haul(f), r = f.route;
    if (!k || f.transport !== 'flight' || !haul || !r) return null;
    const m = MM.CO2_PRICE.business[haul], c = (MM.CO2_PRICE.cabin[haul] || {})[cabin];
    const km = E.distanceKm(r.origin, r.destination);
    const inside = (range) => !!range && km >= range[0] && km <= range[1];
    if (!m || !c || !km || !inside(m.rough)) return null;
    const medium = (m.form === 'sqrt' ? m.base + m.rate * Math.sqrt(km) : m.base + m.rate * km) * c.f;
    const cost = Math.round(medium * k * 100) / 100;
    return { cost, quality: inside(m.good) && !c.rough ? 'good' : 'rough', km, cabin };
  };

  /** Average CO₂ compensation cost the user paid for this booster level and haul, or null without data. */
  E.co2CostEstimate = (state, level, haul) => {
    const xs = state.flights.filter(f => f.co2Level === level && +f.co2Cost > 0 && E.haul(f) === haul).map(f => +f.co2Cost);
    return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length * 100) / 100 : null;
  };

  /**
   * The upgrade what-if of `plan` (one year's scenario) for flight f, plan.upgrade[id] = { cls, cost }, or null when f
   * can't take it: only a planned flight that can be upgraded (E.canUpgrade; a flown flight can't be upgraded any more),
   * to a cabin above the booked one that it has (E.upgradeClasses, which can change when its route is looked up).
   */
  E.upgradeWhatIf = (f, plan, now = new Date()) => {
    const u = plan.upgrade[f.id];
    return u && E.isPlanned(f, now) && E.canUpgrade(f) && E.upgradeClasses(f).includes(u.cls) ? u : null;
  };
  /**
   * The CO₂ what-if of `plan` for flight f, plan.co2[id] = { level, cost }, or null when f can't take it: a booster on a
   * flight that takes one (E.canBoost) and has none (a compensated flight is locked), until the status of its year
   * expires (E.boosterOpen).
   */
  E.co2WhatIf = (f, plan, now = new Date()) => {
    const c = plan.co2[f.id];
    return c && c.level !== 'none' && E.canBoost(f) && !E.hasBooster(f) && E.boosterOpen(f, now) ? c : null;
  };
  /** CO₂ can be compensated after the flight, and its booster still counts, until the status of the flight's year expires. */
  E.boosterOpen = (f, now = new Date()) => E.todayISO(now) <= E.validUntil(+f.date.slice(0, 4));

  /**
   * Flight f with the planner's what-ifs of `plan` applied (E.upgradeWhatIf, E.co2WhatIf); parts picks which of the two.
   * The upgrade is a paid one (E.WHATIF_UPGRADE), so the flight earns in the upgraded cabin (a manual earning class no
   * longer applies) and the booster is priced and earns there too. Each what-if is paid today (the date of `now`), when it would be bought
   * (the expense report's paid date; "Apply" saves it so). Returns f itself when nothing applies.
   */
  E.whatIfFlight = (f, plan, parts = { upgrade: true, co2: true }, now = new Date()) => {
    const u = parts.upgrade && E.upgradeWhatIf(f, plan, now), c = parts.co2 && E.co2WhatIf(f, plan, now);
    if (!u && !c) return f;
    const today = E.todayISO(now);
    return {
      ...f,
      ...(u ? { upgradeClass: u.cls, upgradeType: E.WHATIF_UPGRADE, upgradeCost: u.cost, upgradePaidOn: today, earnClassOverride: 'auto' } : {}),
      ...(c ? { co2Level: c.level, co2Cost: c.cost, co2PaidOn: today } : {}),
    };
  };

  /**
   * Flight f with the plan's what-ifs (E.whatIfFlight) as a scenario counts it: a flown flight remembers how it was
   * flown (asFlown), since its what-if (a CO₂ booster) is only planned (see E.yearSummary).
   */
  const scenarioFlight = (f, plan, parts, now) => {
    const w = E.whatIfFlight(f, plan, parts, now);
    return w === f || E.isPlanned(f, now) ? w : { ...w, asFlown: f };
  };

  /** What the plan's what-ifs for flight f add to its earning (P · QP · HON) and cost, or null when none applies. */
  E.whatIfGain = (f, plan, rules, now = new Date()) => {
    const w = E.whatIfFlight(f, plan, undefined, now);
    return w === f ? null : { add: diff(E.earn(w, rules), E.earn(f, rules)), cost: E.cost(w, 0).total - E.cost(f, 0).total };
  };

  /** Extra segments of a year's plan count on its 31 December (they have no dates), so only while that is still ahead. */
  E.mixCounts = (year, now = new Date()) => E.isPlanned({ date: `${year}-12-31` }, now);

  /**
   * What-if scenario for a calendar year, on top of the forecast (flown + planned flights, corrections, stays), built
   * in steps that each add only their own share, so the steps add up to the total:
   *  1. plan.upgrade = { flightId: { cls, cost } } – an upgrade per planned flight that isn't upgraded (an upgraded
   *     flight is locked and a flown one can't be upgraded any more, so a what-if for it is ignored), cost as typed in
   *     (never estimated)
   *  2. plan.co2 = { flightId: { level, cost } } – a CO₂ booster per existing or planned flight without one (a flight
   *     with a booster is locked, so a what-if for it is ignored), on top of the upgrades: a booster on an upgraded
   *     flight earns its share of the upgraded cabin's points (co2OnUpgrades: the part of step 2 that is only there
   *     thanks to step 1)
   *  3. plan.mix = [{ count, kind, haul, cls, co2Level, cost }] – extra segments (cost = per segment, all-in); they
   *     count on 31 December, so not once the year has ended (E.mixCounts: then n = 0)
   * Returns the year summary after each step (base = the forecast, withUpgrades, withWhatIfs = upgrades and boosters),
   * the totals with the extra segments, how many flights of the forecast take a what-if (upgrades, of them unpriced,
   * co2), what each step adds and costs, the status after each step (a starting status from the statement counts in
   * every one, see E.yearSummary) and when each status of the whole scenario is reached (see planReached).
   */
  E.planScenario = (state, year, plan, now = new Date()) => {
    const rules = state.settings.rules;
    const summary = (parts) => E.yearSummary({ ...state, flights: state.flights.map(f => scenarioFlight(f, plan, parts, now)) }, year, now);
    const base = E.yearSummary(state, year, now);
    const withUpgrades = summary({ upgrade: true });
    const withWhatIfs = summary({ upgrade: true, co2: true });
    const co2Alone = summary({ co2: true });   // only for co2OnUpgrades
    const total = { ...withWhatIfs.forecast };
    const counts = E.mixCounts(year, now);
    let mixCost = 0;
    const mix = plan.mix.map(row => {
      const n = counts ? row.count : 0, e = E.mixRowEarn(row, year, rules), cost = n * row.cost;
      addEarn(total, e, n);
      mixCost += cost;
      return { row, n, e, sum: { p: n * e.p, qp: n * e.qp, hon: n * e.hon }, cost };
    });
    const inForecast = base.rows.filter(r => r.counts).map(r => r.f);
    const upgrades = inForecast.map(f => E.upgradeWhatIf(f, plan, now)).filter(Boolean);
    const costOf = (s) => s.cost.all.total;
    const co2Step = diff(withWhatIfs.forecast, withUpgrades.forecast), co2Own = diff(co2Alone.forecast, base.forecast);
    return {
      base, withUpgrades, withWhatIfs, mix, total, reached: planReached(withWhatIfs, mix, year, rules),
      whatIfs: { upgrades: upgrades.length, unpriced: upgrades.filter(u => !u.cost).length, co2: inForecast.filter(f => E.co2WhatIf(f, plan, now)).length },
      adds: {
        planned: diff(base.forecast, base.actual), upgrades: diff(withUpgrades.forecast, base.forecast), co2: co2Step,
        co2OnUpgrades: diff(co2Step, co2Own), whatIfs: diff(withWhatIfs.forecast, base.forecast),
        mix: diff(total, withWhatIfs.forecast), total: diff(total, base.forecast),
      },
      cost: {
        upgrades: costOf(withUpgrades) - costOf(base), co2: costOf(withWhatIfs) - costOf(withUpgrades),
        mix: mixCost, extra: costOf(withWhatIfs) - costOf(base) + mixCost, total: costOf(withWhatIfs) + mixCost,
      },
      status: {
        actual: base.statusActual, forecast: base.statusForecast, withUpgrades: withUpgrades.statusForecast,
        withWhatIfs: withWhatIfs.statusForecast, total: best(E.status(total, rules), E.statementStatus(state, year)),
      },
    };
  };

  /**
   * The state with every year's planner scenario applied, for the Planner switch (dashboard and Extra Benefits): the upgrade and
   * CO₂ what-ifs apply to flights that take them (see E.whatIfFlight; locked ones keep theirs; on a flown flight the
   * booster is planned, see E.yearSummary), and each extra segment
   * of the mix becomes a planned flight on 31 Dec of its year (see E.mixCounts), flightNo 'Planner', cost = its cost
   * per segment, with every field of a flight (S.newFlight): personal and not paid yet.
   * Its totals match E.planScenario. The state itself is not changed.
   */
  E.withPlans = (state, now = new Date()) => {
    const flights = state.flights.map(f => {
      const plan = state.plans[f.date.slice(0, 4)];
      return plan ? scenarioFlight(f, plan, undefined, now) : f;
    });
    for (const [y, plan] of Object.entries(state.plans)) {
      if (!E.mixCounts(+y, now)) continue;
      for (const row of plan.mix) {
        for (let i = 0; i < row.count; i++) {
          flights.push({
            id: `plan-${y}-${row.id}-${i}`, bookingCode: '', flightNo: 'Planner', operatingFlightNo: '', ...mixSegment(row, y),
            upgradeType: '', flightCost: +row.cost || 0, upgradeCost: 0, co2Cost: 0,
            upgradePaidOn: '', upgradePaidBy: 'personal', co2PaidOn: '', co2PaidBy: 'personal',
            expense: { paidOn: '', business: false, reimbursed: null, award: false },
            earnClassOverride: 'auto', route: null, routeLookup: null, times: null, includeInPlan: true, notes: '',
          });
        }
      }
    }
    return { ...state, flights };
  };

  /**
   * Date on which each status is reached in a planner scenario: { FTL: { date, step }, … } with step 'whatif' when
   * the flights (with the upgrade and CO₂ what-ifs) reach it, 'mix' when it needs the extra segments. Those have no dates, so
   * they count on 31 December. Like E.yearSummary, a date is cleared when a negative correction takes the status
   * away again. Statuses not reached have no entry.
   */
  const planReached = (withWhatIfs, mix, year, rules) => {
    const t = noPoints(), out = {};
    for (const ev of withWhatIfs.events) {
      if (ev.counts) { addEarn(t, ev.e); noteReached(t, out, { date: ev.date, step: 'whatif' }, rules); }
    }
    for (const m of mix) { addEarn(t, m.e, m.n); noteReached(t, out, { date: `${year}-12-31`, step: 'mix' }, rules); }
    return out;
  };

  /* ---------- expense report (optional: settings.expenses.enabled) ---------- */
  const cents = (v) => Math.round(v * 100) / 100;

  /** The amounts of an expense report item or total. */
  E.EXPENSE_AMOUNTS = ['cost', 'reimbursed', 'own'];

  /** Payment details (S.newExpense) of the fare of flight f: its booking's, or its own without a booking (like E.segmentFare). */
  E.fareExpense = (state, f) => (E.booking(state, f) || f).expense;

  /**
   * The bookings of all flights: { code, fare, expense, flights } per booking, and one for each flight without a booking
   * entry (its own fare and payment details, see E.segmentFare), its segments by departure. `expense` is the object in
   * the state, so a change to it is saved.
   */
  E.bookings = (state) => {
    const out = new Map();
    for (const f of [...state.flights].sort(E.byDeparture)) {
      const code = E.bookingKey(f.bookingCode), b = E.booking(state, f), key = b ? code : `#${f.id}`;
      if (!out.has(key)) out.set(key, { code, fare: b ? b.fare : f.flightCost, expense: (b || f).expense, flights: [] });
      out.get(key).flights.push(f);
    }
    return [...out.values()];
  };

  /** What the employer reimbursed of a fare (S.newExpense): on a business trip what was entered (null: all of it), nothing on a personal trip. */
  E.fareReimbursed = (expense, fare) => (!expense.business ? 0 : expense.reimbursed == null ? fare : expense.reimbursed);

  /**
   * The costs of a booking (E.bookings) with something to report (a cost or a reimbursement): its fare and each segment's
   * upgrade and CO₂ compensation, each with the date it was paid (an upgrade or a booster without its own date was paid
   * with the fare; '' = not entered yet) and what the employer reimbursed (E.fareReimbursed; an upgrade or a booster in
   * full when the employer paid it, MM.PAID_BY): [{ kind: 'fare' | 'upgrade' | 'co2', f (the segment; null for the fare), paidOn, cost, reimbursed }].
   */
  const costItems = (b) => {
    const t = b.expense, items = [{ kind: 'fare', f: null, paidOn: t.paidOn, cost: b.fare, reimbursed: E.fareReimbursed(t, b.fare) }];
    const paid = (cost, by) => (by === 'employer' ? cost : 0);
    for (const f of b.flights) {
      if (E.isUpgraded(f)) items.push({ kind: 'upgrade', f, paidOn: f.upgradePaidOn || t.paidOn, cost: f.upgradeCost, reimbursed: paid(f.upgradeCost, f.upgradePaidBy) });
      if (E.hasBooster(f)) items.push({ kind: 'co2', f, paidOn: f.co2PaidOn || t.paidOn, cost: f.co2Cost, reimbursed: paid(f.co2Cost, f.co2PaidBy) });
    }
    return items.filter(x => x.cost > 0 || x.reimbursed > 0);
  };

  /** Bookings (E.bookings) with a cost that has no paid date: the expense report can't place it in a year, so it leaves it out. */
  E.unpaidBookings = (state) => E.bookings(state).filter(b => costItems(b).some(x => !x.paidOn));

  /** Calendar years in which a cost was paid (the years E.expenseReport has something for). */
  E.paidYears = (state) => [...new Set(E.bookings(state).flatMap(costItems).filter(x => x.paidOn).map(x => +x.paidOn.slice(0, 4)))].sort((a, b) => a - b);

  /**
   * The trips an expense report can show (E.expenseReport), by a booking of the report: all, personal ones, business ones,
   * and business ones with or without a personal part (what the employer didn't reimburse) in the year.
   */
  E.REPORT_TRIPS = {
    all: () => true,
    personal: (b) => !b.expense.business,
    business: (b) => b.expense.business,
    businessOwn: (b) => b.expense.business && b.total.own > 0,
    businessNoOwn: (b) => b.expense.business && !(b.total.own > 0),
  };

  /**
   * Expense report of the costs paid in `year` (the year paid, not the year flown), or only in its month `opts.month`
   * (1–12; the whole year without it), per booking (E.bookings) of the trips `opts.trips` (a key of E.REPORT_TRIPS; all
   * by default). Its items are the booking's costs paid in that period (see costItems), each with the personal part
   * (own: cost − reimbursed, at least 0). Returns { year, month (null for the year), bookings: [{ …booking, paidOn (its
   * first item's), items, total }], total }, by the date paid, oldest first like Activity.
   */
  E.expenseReport = (state, year, opts = {}) => {
    const month = opts.month || null, trips = E.REPORT_TRIPS[opts.trips] || E.REPORT_TRIPS.all;
    const period = month ? `${year}-${String(month).padStart(2, '0')}` : `${year}-`;
    const sum = (xs) => Object.fromEntries(E.EXPENSE_AMOUNTS.map(k => [k, cents(xs.reduce((a, x) => a + x[k], 0))]));
    const bookings = [];
    for (const b of E.bookings(state)) {
      const items = costItems(b).filter(x => x.paidOn.startsWith(period))
        .map(x => ({ ...x, own: cents(Math.max(0, x.cost - x.reimbursed)) }))
        .sort((p, q) => p.paidOn.localeCompare(q.paidOn));
      if (!items.length) continue;
      const r = { ...b, paidOn: items[0].paidOn, items, total: sum(items) };
      if (trips(r)) bookings.push(r);
    }
    bookings.sort((a, b) => a.paidOn.localeCompare(b.paidOn));
    return { year, month, bookings, total: sum(bookings.flatMap(b => b.items)) };
  };

  /**
   * The dashboard's costs of `year` by who paid them (costItems), counting what the dashboard counts: the segments in
   * the forecast (E.inForecast) and the fare of a booking with one (see E.fareHolders). Each is in the month it was paid
   * or, without a paid date, in the month of its flight (a fare: its booking's first segment in the forecast), per item
   * as E.cost names them: { months: [{ flight, upgrade, co2 }] for Jan…Dec, total }, each item { employer, personal }.
   * The employer's part is at most the cost, so the two add up to it.
   */
  E.costSplit = (state, year, now = new Date()) => {
    const items = () => ({ flight: { employer: 0, personal: 0 }, upgrade: { employer: 0, personal: 0 }, co2: { employer: 0, personal: 0 } });
    const months = Array.from({ length: 12 }, items), total = items();
    for (const b of E.bookings(state)) {
      const flights = b.flights.filter(f => E.inForecast(f, now));
      if (!flights.length) continue;
      for (const x of costItems({ ...b, flights })) {
        const date = x.paidOn || (x.f || flights[0]).date, personal = Math.max(0, x.cost - x.reimbursed);
        if (date.slice(0, 4) !== String(year)) continue;
        for (const m of [months[+date.slice(5, 7) - 1], total]) {
          const it = m[x.kind === 'fare' ? 'flight' : x.kind];
          it.employer += x.cost - personal; it.personal += personal;
        }
      }
    }
    const round = (m) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, { employer: cents(v.employer), personal: cents(v.personal) }]));
    return { months: months.map(round), total: round(total) };
  };

  /**
   * The Planner's upgrade and CO₂ what-ifs of `year` (E.upgradeWhatIf, E.co2WhatIf) on flights in the forecast
   * (E.inForecast, as E.planScenario counts them): [{ kind: 'upgrade' | 'co2', f, cost }].
   */
  E.expenseWhatIfs = (state, year, now = new Date()) => {
    const plan = state.plans[year];
    if (!plan) return [];
    return state.flights.filter(f => +f.date.slice(0, 4) === year && E.inForecast(f, now)).sort(E.byDeparture).flatMap(f => {
      const u = E.upgradeWhatIf(f, plan, now), c = E.co2WhatIf(f, plan, now);
      return [u && { kind: 'upgrade', f, cost: u.cost }, c && { kind: 'co2', f, cost: c.cost }].filter(Boolean);
    });
  };
})();
