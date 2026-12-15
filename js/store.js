/* State, persistence (localStorage autosave + .json save/load), the expense report's CSV and demo data. */
(function () {
  const S = (MM.store = {});
  const E = MM.engine;
  const LS_KEY = 'mm-status-tracker:v1';   // not the file format version: renaming it would lose the data saved in browsers
  const FORMAT = 'mm-status-tracker';
  const VERSION = 2;   // file format; older data (version 1) is refused by S.parse
  const clone = (o) => JSON.parse(JSON.stringify(o));

  S.uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

  S.empty = () => ({
    format: FORMAT, version: VERSION,
    settings: { rules: clone(MM.DEFAULT_RULES), currency: 'EUR', startStatus: { status: 'NONE', year: null }, memberNumber: '', aerodataboxKey: '', aerodataboxVia: 'rapidapi', aerodataboxLimits: {},
      expenses: { enabled: false } },   // the optional expense report (E.expenseReport)
    flights: [],
    bookings: {},      // booking code -> { fare, expense }: one fare per booking, counted once on one of its segments (E.fareHolders), and its payment details (S.newExpense)
    adjustments: [],   // manual point corrections from the account statement
    stays: [],         // Marriott Bonvoy hotel stays (Points only, capped per year)
    plans: {},         // planner scenarios per calendar year: { "2026": { co2: { flightId: { level, cost } }, upgrade: { flightId: { cls, cost } }, mix: [row] } }
    apiCache: {},
  });

  /**
   * Payment details of a booking's fare (or of a segment's own fare without a booking code), for the expense report
   * (E.expenseReport): the date it was paid ('' = not entered yet), whether it is a business trip, what the employer
   * reimbursed of the fare on one (null = all of it; see E.fareReimbursed; the rest is personal) and whether it is
   * an award booking (the fare is the cash part paid).
   */
  S.newExpense = () => ({ paidOn: '', business: false, reimbursed: null, award: false });

  S.newFlight = (date) => ({
    id: S.uid(), bookingCode: '', date: date || E.todayISO(), transport: 'flight',   // 'flight' | 'rail' | 'bus'
    flightNo: '', operatingFlightNo: '',
    earningGroup: 'auto', bookedClass: 'Economy', upgradeClass: 'Economy', upgradeType: '',   // see MM.UPGRADE_TYPES
    flightCost: 0, upgradeCost: 0, co2Level: 'none', co2Cost: 0,
    // expense report: when the upgrade and the CO₂ compensation were paid ('' = with the booking's fare) and who paid them (MM.PAID_BY)
    upgradePaidOn: '', upgradePaidBy: 'personal', co2PaidOn: '', co2PaidBy: 'personal',
    expense: S.newExpense(),   // the fare's payment details, used without a booking code (like flightCost)
    earnClassOverride: 'auto', haulOverride: 'auto', route: null, routeLookup: null, times: null, includeInPlan: true, notes: '',
  });

  /** Manual correction as shown on the Miles & More account statement (values may be negative). */
  S.newAdjustment = (date) => ({ id: S.uid(), date: date || E.todayISO(), p: 0, qp: 0, hon: 0, remark: '' });

  /** One row of a planned mix of extra segments (see MM.engine.planScenario); cost = estimated cost per segment. */
  S.newMixRow = (o) => ({ id: S.uid(), count: 2, kind: 'LHG', haul: 'continental', cls: 'Business', co2Level: 'none', cost: 0, ...o });
  /**
   * Makes a row of the mix valid: trains are continental, in a train class, without booster; Lufthansa Group continental
   * flights in Economy or Business (see E.cabins; First becomes Business, Premium Economy Economy). Changes the row and returns it.
   */
  S.fitMixRow = (row) => {
    if (row.kind === 'RAIL') {
      row.haul = 'continental'; row.co2Level = 'none';
      if (!(row.cls in MM.RAIL_CLASSES)) row.cls = 'Business';
    } else {
      row.cls = E.fitCabin(row.haul, row.kind, row.cls);
    }
    return row;
  };

  /** Marriott Bonvoy stay; date = check-out date (the stay is credited when it is completed). */
  S.newStay = (date) => ({ id: S.uid(), date: date || E.todayISO(), hotel: '', nights: 2, remark: '' });

  /** Miles & More number: digits only (cards show it in groups, e.g. "992 000 123 456 789"). */
  S.memberNumber = (v) => String(v || '').replace(/\D/g, '').slice(0, 20);
  /** An API key as typed, without spaces and other characters keys don't have (AeroDataBox, API.Market and RapidAPI keys are hex-like); '' when unset. */
  S.apiKey = (v) => String(v || '').replace(/[^\w-]/g, '').slice(0, 200);

  /** "miles-and-more-992000123456789.json" with a Miles & More number, else "miles-and-more-status-2026-10-16.json". */
  S.fileName = (state) => {
    const n = S.memberNumber(state.settings.memberNumber);
    return n ? `miles-and-more-${n}.json` : `miles-and-more-status-${E.todayISO()}.json`;
  };

  /**
   * Adds or replaces a flight. `fare` and `expense` (S.newExpense) belong to the whole booking when the flight has a booking code
   * (shared by all segments with that code), else to the flight itself.
   */
  S.saveFlight = (state, flight, fare, expense) => {
    const k = E.bookingKey(flight.bookingCode);
    const f = { ...flight, bookingCode: k, flightCost: k ? 0 : fare, expense: k ? S.newExpense() : expense };
    if (k) state.bookings[k] = { fare, expense };
    const i = state.flights.findIndex(x => x.id === f.id);
    i >= 0 ? (state.flights[i] = f) : state.flights.push(f);
    prune(state);
    return f;
  };
  S.deleteFlight = (state, id) => {
    state.flights = state.flights.filter(f => f.id !== id);
    prune(state);
  };
  /** A flight's booster fields without a booster, as the dialog saves them: no cost and no payment details. */
  const NO_BOOSTER = { co2Level: 'none', co2Cost: 0, co2PaidOn: '', co2PaidBy: 'personal' };
  /** Removes the CO₂ compensation (booster, its cost and payment details) from a flight, which unlocks it in the planner. */
  S.removeBooster = (state, id) => {
    const f = state.flights.find(x => x.id === id);
    if (f) Object.assign(f, NO_BOOSTER);
    prune(state);
    return f;
  };

  /**
   * How long a cached lookup that no flight uses is kept (ms; see prune): long enough for one made in the flight dialog
   * of a flight not saved yet.
   */
  S.CACHE_KEEP = 7 * 864e5;

  /** An empty planner scenario for one calendar year (see MM.engine.planScenario). */
  S.newPlan = () => ({ co2: {}, upgrade: {}, mix: [] });

  /**
   * Drops bookings without segments, CO₂ what-ifs for flights that no longer exist, moved to another year, no
   * longer take a booster (see E.canBoost) or have one (locked), and upgrade what-ifs for flights that no longer exist,
   * moved, can't take one (see E.canUpgrade: e.g. upgraded, which locks them) or whose cabin isn't above the booked
   * one any more, since the planner neither shows nor resets those. Also drops cached lookups (state.apiCache) that no
   * flight uses (its number or its operating flight's on its date) and that are older than S.CACHE_KEEP, e.g. those of
   * deleted or re-dated flights; a lookup without a valid time counts as old.
   */
  const prune = (state) => {
    const now = Date.now();
    const used = new Set(state.flights.map(f => E.bookingKey(f.bookingCode)).filter(Boolean));
    for (const k of Object.keys(state.bookings)) if (!used.has(k)) delete state.bookings[k];
    const asked = new Set(state.flights.flatMap(f => [E.parseFlightNo(f.flightNo), E.operating(f)].filter(Boolean).map(p => MM.api.cacheKey(p.iata, f.date))));
    for (const [k, c] of Object.entries(state.apiCache)) if (!asked.has(k) && !(Date.parse(c.fetchedAt) > now - S.CACHE_KEEP)) delete state.apiCache[k];
    const yearOf = new Map(state.flights.filter(f => E.canBoost(f) && !E.hasBooster(f)).map(f => [f.id, f.date.slice(0, 4)]));
    for (const [y, p] of Object.entries(state.plans)) for (const id of Object.keys(p.co2)) if (yearOf.get(id) !== y) delete p.co2[id];
    const upgradable = new Map(state.flights.filter(E.canUpgrade).map(f => [f.id, f]));
    for (const [y, p] of Object.entries(state.plans)) {
      for (const [id, o] of Object.entries(p.upgrade)) {
        const f = upgradable.get(id);
        if (!f || f.date.slice(0, 4) !== y || !E.upgradeClasses(f).includes(o.cls)) delete p.upgrade[id];
      }
    }
    return state;
  };

  /* ---------- normalize: fills missing fields with defaults and drops invalid entries ---------- */
  const isObj = (x) => !!x && typeof x === 'object';
  /**
   * IDs end up in HTML attributes and CSS selectors, so only simple ones are kept, and they key the planner's what-ifs
   * (plain objects), so none that every object has ("__proto__", "constructor"); a repeated one gets a new ID.
   */
  const safeIds = () => {
    const seen = new Set();
    return (id) => {
      const ok = typeof id === 'string' && /^[\w-]{1,40}$/.test(id) && !(id in Object.prototype) && !seen.has(id) ? id : S.uid();
      seen.add(ok);
      return ok;
    };
  };
  /**
   * The entries with a real ISO date, each with only the fields of a new one (`make`: e.g. no asFlown, see
   * E.whatIfFlight), those it lacks filled in.
   */
  const list = (xs, make) => {
    const safeId = safeIds();
    return (Array.isArray(xs) ? xs : []).filter(x => isObj(x) && E.parseDate(x.date) === x.date).map((x) => {
      const d = make(x.date);
      return { ...Object.fromEntries(Object.keys(d).map(k => [k, x[k] !== undefined ? x[k] : d[k]])), id: safeId(x.id) };
    });
  };

  /** Allowed values of a flight's choice fields; others get a new flight's default (upgradeClass: the booked class). */
  const FLIGHT_CHOICES = {
    transport: ['flight', 'rail', 'bus'],
    earningGroup: ['auto', ...Object.keys(MM.GROUP_LABEL)],
    haulOverride: ['auto', 'continental', 'intercontinental'],
    bookedClass: MM.CLASSES,
    upgradeClass: MM.CLASSES,
    earnClassOverride: ['auto', ...MM.CLASSES],
    upgradeType: ['', ...Object.keys(MM.UPGRADE_TYPES)],
    co2Level: MM.CO2_LEVELS,
    upgradePaidBy: Object.keys(MM.PAID_BY),
    co2PaidBy: Object.keys(MM.PAID_BY),
  };
  const str = (x, max) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, max) : null);
  const amount = (x) => Math.max(0, +x || 0);
  /** An ISO date, or '' for anything else (e.g. a payment date not entered yet). */
  const isoOrEmpty = (x) => (E.parseDate(x) === x ? x : '');
  const normalizeExpense = (t) => {
    const x = isObj(t) ? t : {};
    const business = x.business === true;
    return { paidOn: isoOrEmpty(x.paidOn), business, reimbursed: business && x.reimbursed != null ? amount(x.reimbursed) : null, award: x.award === true };
  };
  const time = (t) => (isObj(t) && MM.api.isoTime(t.utc) && MM.api.isoTime(t.local) ? { utc: MM.api.isoTime(t.utc), local: MM.api.isoTime(t.local) } : null);
  const movement = (m) => {
    if (!isObj(m) || !time(m.scheduled)) return null;
    const out = { scheduled: time(m.scheduled) };
    if (time(m.revised)) out.revised = time(m.revised);
    const term = typeof m.terminal === 'number' ? String(m.terminal) : str(m.terminal, 10);
    if (term) out.terminal = term;
    return out;
  };
  /** Looked-up times of a flight (MM.api.timesFromCache) with valid times, or null. */
  S.normalizeTimes = (t) => {
    if (!isObj(t) || !E.parseFlightNo(t.flightNo) || E.parseDate(t.date) !== t.date || !movement(t.dep)) return null;
    return { flightNo: t.flightNo, date: t.date, via: str(t.via, 8) || undefined, provider: str(t.provider, 20), fetchedAt: str(t.fetchedAt, 30),
      dep: movement(t.dep), arr: movement(t.arr), aircraft: str(t.aircraft, 60), reg: str(t.reg, 12) };
  };
  /** A route with both airports (as looked up, or typed in), or null. */
  const route = (r) => (isObj(r) && isObj(r.origin) && isObj(r.destination) ? r : null);
  /** What a flight remembers about its lookup (MM.api.lookupInfo: strings and flags only), or null. */
  const routeLookup = (lk) => (isObj(lk) && Object.values(lk).every(v => v == null || ['string', 'boolean'].includes(typeof v)) ? lk : null);
  /** A cached lookup for the date of its key, with what reading it relies on: its time, status and routes (MM.api.legs). */
  const cacheEntry = (k, c) => MM.api.isCacheKey(k) && isObj(c) && c.date === k.slice(-10) && typeof c.fetchedAt === 'string'
    && ['ok', 'notfound', 'error'].includes(c.status) && MM.api.legs(c).every(route);
  /** Text: a number in an edited .json becomes text, anything else ''. */
  const text = (x) => (['string', 'number'].includes(typeof x) ? String(x) : '');
  /** A whole number, as the dialogs save them: anything else in an edited .json (text, Infinity) is 0. */
  const whole = (x) => (Number.isFinite(+x) ? Math.round(+x) : 0);
  /** A flight as list() gives it (only its own fields), with valid values. */
  const normalizeFlight = (f) => {
    const d = S.newFlight(f.date);
    for (const k of ['bookingCode', 'flightNo', 'operatingFlightNo', 'notes']) f[k] = text(f[k]);
    f.route = route(f.route);
    f.routeLookup = routeLookup(f.routeLookup);
    f.times = S.normalizeTimes(f.times);
    if (f.upgradeType === 'voucher') f.upgradeType = 'miles';   // older versions had them apart (MM.UPGRADE_TYPES)
    for (const [k, ok] of Object.entries(FLIGHT_CHOICES)) if (!ok.includes(f[k])) f[k] = k === 'upgradeClass' ? f.bookedClass : d[k];
    // as the dialog saves them: trains in 2nd or 1st class; trains and buses without the flight-only fields
    if (f.transport === 'rail' && !(f.bookedClass in MM.RAIL_CLASSES)) f.bookedClass = 'Economy';
    if (f.transport !== 'flight') {
      Object.assign(f, { operatingFlightNo: '', upgradeClass: f.bookedClass, earnClassOverride: 'auto', haulOverride: 'auto', co2Level: 'none' });
    }
    for (const k of ['flightCost', 'upgradeCost', 'co2Cost']) f[k] = amount(f[k]);   // like the fares of bookings
    // as the dialog saves them: the type, cost and payment details of an upgrade or a booster only with one
    if (!E.isUpgraded(f)) Object.assign(f, { upgradeType: '', upgradeCost: 0, upgradePaidOn: '', upgradePaidBy: 'personal' });
    if (!E.hasBooster(f)) Object.assign(f, NO_BOOSTER);
    f.upgradePaidOn = isoOrEmpty(f.upgradePaidOn);
    f.co2PaidOn = isoOrEmpty(f.co2PaidOn);
    f.expense = normalizeExpense(f.expense);
    return f;
  };
  /** A point correction or a Marriott stay as list() gives it, with valid values (a correction can be negative). */
  const normalizeAdjustment = (x) => ({ ...x, p: whole(x.p), qp: whole(x.qp), hon: whole(x.hon), remark: text(x.remark) });
  const normalizeStay = (x) => ({ ...x, hotel: text(x.hotel), nights: Math.max(0, whole(x.nights)), remark: text(x.remark) });

  /** Calendar years the app accepts, e.g. for the starting status. */
  S.validYear = (y) => Number.isInteger(y) && y >= 2000 && y <= 2100;

  /**
   * Saved rules over the defaults, value by value: only numbers ≥ 0 are taken (no NaN from partial files, no negative
   * caps or thresholds, as Settings allows none), unknown keys are dropped.
   */
  const mergeRules = (d, r) => Object.fromEntries(Object.entries(d).map(([k, v]) => {
    const x = isObj(r) ? r[k] : undefined;
    if (Array.isArray(v)) return [k, Array.isArray(x) ? MM.CLASSES.filter(c => x.includes(c)) : v];   // honClasses
    if (isObj(v)) return [k, mergeRules(v, x)];
    return [k, x !== null && x !== '' && Number.isFinite(+x) ? Math.max(0, +x) : v];
  }));

  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  /**
   * The periods of points per segment of calendar year `year` (rules.pointsByYear) as they are saved: inside the
   * year, sorted by start, one per start date, the first from 1 January (so they cover the whole year), neighbours with
   * the same values joined, and of each period only the values that differ from the year's default (E.defaultPoints),
   * so a later correction of the default reaches the others (E.pointPeriods fills them in). Takes periods with all
   * their values (the Settings editor, older data) or only some; values that aren't numbers ≥ 0 are the default (like
   * mergeRules). null when that is the default all year, which is not saved.
   */
  S.pointPeriods = (year, raw) => {
    const def = E.defaultPoints(year), out = [];
    const list = (Array.isArray(raw) ? raw : [])
      .filter(p => isObj(p) && typeof p.from === 'string' && E.parseDate(p.from) === p.from && +p.from.slice(0, 4) === year)
      .sort((a, b) => a.from.localeCompare(b.from));
    for (const p of list) {
      const points = mergeRules(def, p.points), last = out[out.length - 1];
      if (last && (last.from === p.from || same(last.points, points))) continue;
      out.push({ from: p.from, points });
    }
    if (!out.length) return null;
    out[0].from = `${year}-01-01`;
    if (out.length === 1 && same(out[0].points, def)) return null;
    const changed = (points) => Object.fromEntries(Object.entries(points)
      .map(([h, t]) => [h, Object.fromEntries(Object.entries(t).filter(([c, v]) => v !== def[h][c]))])
      .filter(([, t]) => Object.keys(t).length));
    return out.map(p => ({ from: p.from, points: changed(p.points) }));
  };
  /** Sets (or, with null, resets to the default) the periods of points per segment of a year in the rules (S.pointPeriods). */
  S.setPointPeriods = (rules, year, periods) => {
    const ps = S.pointPeriods(year, periods);
    if (ps) rules.pointsByYear[year] = ps; else delete rules.pointsByYear[year];
  };
  /**
   * Own periods of points per segment by year. Older data had one table for all years (rules.points): one that differs
   * from the default becomes the own table of each year with flights before the 2027 table (temporary, until the data
   * has been re-saved; one equal to the default is just dropped). Periods saved with all their values (before only the
   * differing ones were kept) are reduced to those that differ (S.pointPeriods).
   */
  const normalizePointsByYear = (rules, flights) => {
    const out = {}, seen = new Set();
    const add = (y, raw) => { if (!seen.has(y)) S.setPointPeriods({ pointsByYear: out }, y, raw); seen.add(y); };
    for (const [y, ps] of Object.entries(isObj(rules) && isObj(rules.pointsByYear) ? rules.pointsByYear : {})) {
      if (/^\d{4}$/.test(y) && S.validYear(+y)) add(+y, ps);
    }
    if (isObj(rules) && isObj(rules.points)) {
      for (const y of new Set(flights.map(f => +f.date.slice(0, 4)))) {
        if (S.validYear(y) && E.defaultPoints(y) === MM.POINTS_TABLES[0].points) add(y, [{ from: `${y}-01-01`, points: rules.points }]);
      }
    }
    return out;
  };

  /** Most extra segments of one row of a plan's mix: the Planner switch makes a flight of each (E.withPlans). */
  S.MAX_MIX_COUNT = 999;   // "Fill the gap" can ask for 150 (HON Circle in continental Business)
  /** A mix row's count as typed or saved: a whole number from 0 to S.MAX_MIX_COUNT. */
  S.mixCount = (v) => Math.min(S.MAX_MIX_COUNT, Math.max(0, Math.round(+v || 0)));

  const normalizePlans = (raw) => {
    const out = {};
    for (const [y, p] of Object.entries(isObj(raw) ? raw : {})) {
      if (!/^\d{4}$/.test(y) || !isObj(p)) continue;
      // what-ifs per flight ID (prune drops those for flights that can't take them); fromEntries keeps a "__proto__" ID a plain key
      const whatIfs = (x, ok, field) => Object.fromEntries(Object.entries(isObj(x) ? x : {})
        .filter(([, o]) => isObj(o) && ok.includes(o[field]))
        .map(([id, o]) => [id, { [field]: o[field], cost: amount(o.cost) }]));
      const co2 = whatIfs(p.co2, MM.CO2_LEVELS.filter(l => l !== 'none'), 'level');
      const upgrade = whatIfs(p.upgrade, MM.CLASSES, 'cls');
      const safeId = safeIds();
      const mix = (Array.isArray(p.mix) ? p.mix : []).filter(isObj).map(r => S.fitMixRow(S.newMixRow({
        id: safeId(r.id), count: S.mixCount(r.count),
        kind: Object.keys(MM.MIX_KIND).includes(r.kind) ? r.kind : 'LHG',
        haul: r.haul === 'intercontinental' ? 'intercontinental' : 'continental',
        cls: MM.CLASSES.includes(r.cls) ? r.cls : 'Economy',
        co2Level: MM.CO2_LEVELS.includes(r.co2Level) ? r.co2Level : 'none',
        cost: amount(r.cost),
      })));
      out[y] = { co2, upgrade, mix };
    }
    return out;
  };

  S.normalize = (raw) => {
    const s = S.empty();
    if (!isObj(raw)) return s;
    const set = isObj(raw.settings) ? raw.settings : {};
    s.settings.rules = mergeRules(MM.DEFAULT_RULES, set.rules);
    if (MM.CURRENCIES.includes(set.currency)) s.settings.currency = set.currency;
    s.settings.memberNumber = S.memberNumber(set.memberNumber);
    s.settings.aerodataboxKey = S.apiKey(set.aerodataboxKey);
    s.settings.aerodataboxVia = MM.api.adbVia(set.aerodataboxVia);
    // the date range of the plan per way of calling AeroDataBox, learned from its answers (MM.api.outsidePlan)
    for (const [via, l] of Object.entries(isObj(set.aerodataboxLimits) ? set.aerodataboxLimits : {})) {
      if (MM.api.adbVia(via) !== via || !isObj(l)) continue;
      const lim = Object.fromEntries(['pastDays', 'futureDays'].map(k => [k, l[k]]).filter(([, d]) => Number.isInteger(d) && d > 0 && d <= 5000));
      if (Object.keys(lim).length) s.settings.aerodataboxLimits[via] = lim;
    }
    const ex = isObj(set.expenses) ? set.expenses : {};
    s.settings.expenses = { enabled: ex.enabled === true };
    if (isObj(set.startStatus) && MM.STATUS_ORDER.includes(set.startStatus.status)) {
      const y = +set.startStatus.year;
      s.settings.startStatus = { status: set.startStatus.status, year: S.validYear(y) ? y : null };
    }
    s.apiCache = Object.fromEntries(Object.entries(isObj(raw.apiCache) ? raw.apiCache : {}).filter(([k, c]) => cacheEntry(k, c)));
    s.flights = list(raw.flights, S.newFlight).map(normalizeFlight);
    s.settings.rules.pointsByYear = normalizePointsByYear(set.rules, s.flights);
    s.adjustments = list(raw.adjustments, S.newAdjustment).map(normalizeAdjustment);
    s.stays = list(raw.stays, S.newStay).map(normalizeStay);
    for (const [k, b] of Object.entries(isObj(raw.bookings) ? raw.bookings : {})) {
      if (E.bookingKey(k)) s.bookings[E.bookingKey(k)] = { fare: amount(isObj(b) && b.fare), expense: normalizeExpense(isObj(b) && b.expense) };
    }
    s.plans = normalizePlans(raw.plans);
    return prune(s);
  };

  /** Parses saved data (a .json file or localStorage). Throws for other files and for the old format (version 1). */
  S.parse = (text) => {
    const raw = JSON.parse(text);
    if (!isObj(raw) || raw.format !== FORMAT) throw new Error('Not a Miles & More Status Tracker file.');
    if (!(+raw.version >= VERSION)) throw new Error('This data was saved by an older version of the tracker and can no longer be loaded.');
    return S.normalize(raw);
  };

  /** Where S.load keeps a copy of saved data it can't read, which the next save would overwrite. */
  S.UNREADABLE_KEY = `${LS_KEY}:unreadable`;
  /**
   * Data saved in this browser, or null. Throws like S.parse for old or broken data, after copying it to
   * S.UNREADABLE_KEY. `storage` (localStorage) is for tests.
   */
  S.load = (storage) => {
    let txt = null;
    try { txt = (storage || localStorage).getItem(LS_KEY); } catch { /* storage blocked */ }
    try {
      return txt ? S.parse(txt) : null;
    } catch (err) {
      try { (storage || localStorage).setItem(S.UNREADABLE_KEY, txt); } catch { /* storage full or blocked */ }
      throw err;
    }
  };
  /** Saves to localStorage; false when that isn't possible (storage full, or blocked in private mode). */
  S.persist = (state) => {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); return true; } catch { return false; }
  };

  /** Hands the browser a file to save. */
  const download = (name, text, type) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  };

  S.exportJSON = (state) => {
    const data = { ...state, format: FORMAT, version: VERSION, savedAt: new Date().toISOString() };
    download(S.fileName(state), JSON.stringify(data, null, 2), 'application/json');
  };

  /* ---------- expense report as CSV (German conventions, for a spreadsheet) ---------- */
  const COST_ITEM_DE = { fare: 'Flugpreis', upgrade: 'Upgrade', co2: 'CO₂-Kompensation' };
  const deDate = (iso) => iso.split('-').reverse().join('.');
  const deAmount = (v) => v.toFixed(2).replace('.', ',');
  /**
   * A CSV cell: quoted when it holds a separator, a quote or a line break; text a spreadsheet would run as a formula
   * (starting with =, +, -, @, a tab or a carriage return) is defused.
   */
  const cell = (v) => {
    const t = typeof v === 'number' ? deAmount(v) : /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  /** "14.04.2026 LH430 MUC–ORD" for each segment of a booking. */
  const flightsDe = (flights) => flights.map(f => [deDate(f.date), f.flightNo,
    f.route && f.route.origin && f.route.destination ? `${f.route.origin.iata}–${f.route.destination.iata}` : ''].filter(Boolean).join(' ')).join(', ');
  /**
   * The expense report (E.expenseReport) as CSV: semicolons, decimal commas, DD.MM.YYYY dates, UTF-8 with a byte order mark so
   * that Excel reads it right; one row per cost item or, with `collapse`, one per booking, and a total.
   */
  S.expenseCsv = (report, collapse, currency) => {
    const head = ['Bezahlt am', 'Buchungscode', 'Flüge', 'Geschäftsreise', ...(collapse ? [] : ['Posten']),
      ...['Kosten', 'Arbeitgeber', 'Persönlich'].map(h => `${h} (${currency})`)];
    const money = (t) => E.EXPENSE_AMOUNTS.map(k => t[k]);
    const rows = report.bookings.flatMap(b => {
      const base = [b.code, flightsDe(b.flights), b.expense.business ? 'ja' : 'nein'];
      if (collapse) return [[deDate(b.paidOn), ...base, ...money(b.total)]];
      return b.items.map(it => [deDate(it.paidOn), ...base, COST_ITEM_DE[it.kind] + (it.kind === 'fare' && b.expense.award ? ' (Prämienflug, Zuzahlung)' : ''),
        ...money(it)]);
    });
    const total = ['Summe', '', '', '', ...(collapse ? [] : ['']), ...money(report.total)];
    return '\ufeff' + [head, ...rows, total].map(r => r.map(cell).join(';')).join('\r\n') + '\r\n';
  };
  /** File name of the expense report's CSV: reisekosten-flug-2026.csv, or reisekosten-flug-2026-03.csv for a month. */
  S.expenseCsvName = (report) => `reisekosten-flug-${report.year}${report.month ? `-${String(report.month).padStart(2, '0')}` : ''}.csv`;
  S.exportExpenseCsv = (report, collapse, currency) => download(S.expenseCsvName(report), S.expenseCsv(report, collapse, currency), 'text/csv;charset=utf-8');

  S.importFile = (file) => file.text().then(S.parse);

  /* ---------- demo data (routes pre-cached, so no API calls are needed) ---------- */
  const AP = {
    FRA: ['Frankfurt am Main Airport', 'Frankfurt am Main', 'DE', 'Germany', 50.03333, 8.57056, 'EDDF'],
    MUC: ['Munich Airport', 'Munich', 'DE', 'Germany', 48.35378, 11.7861, 'EDDM'],
    JFK: ['John F Kennedy International Airport', 'New York', 'US', 'United States', 40.6398, -73.7789, 'KJFK'],
    ZRH: ['Zurich Airport', 'Zurich', 'CH', 'Switzerland', 47.4647, 8.54917, 'LSZH'],
    VIE: ['Vienna International Airport', 'Vienna', 'AT', 'Austria', 48.1103, 16.5697, 'LOWW'],
    BKK: ['Suvarnabhumi Airport', 'Bangkok', 'TH', 'Thailand', 13.6811, 100.747, 'VTBS'],
    LHR: ['London Heathrow Airport', 'London', 'GB', 'United Kingdom', 51.4706, -0.461941, 'EGLL'],
    BRU: ['Brussels Airport', 'Brussels', 'BE', 'Belgium', 50.9014, 4.48444, 'EBBR'],
    SFO: ['San Francisco International Airport', 'San Francisco', 'US', 'United States', 37.619, -122.375, 'KSFO'],
    SIN: ['Singapore Changi Airport', 'Singapore', 'SG', 'Singapore', 1.35019, 103.994, 'WSSS'],
  };
  const apResp = (k) => {
    const a = AP[k];
    return { iata_code: k, icao_code: a[6], name: a[0], municipality: a[1], country_iso_name: a[2], country_name: a[3], latitude: a[4], longitude: a[5], elevation: 0 };
  };

  S.demo = () => {
    const s = S.empty();
    const today = E.todayISO();
    const plan = [
      // [monthOffsetFromToday, flightNo, from, to, booked, upgrade, bid (else miles / eVoucher), fare (added to the booking), upgradeCost, co2, co2Cost (≈ lufthansa.com price), pnr]
      [-14, 'LH400', 'FRA', 'JFK', 'Economy', 'Business', true, 780, 650, 'medium', 108, 'K7XQ2P'],
      [-14, 'LH401', 'JFK', 'FRA', 'Economy', 'Economy', false, 0, 0, 'none', 0, 'K7XQ2P'],
      [-9, 'LX318', 'ZRH', 'LHR', 'Economy', 'Economy', false, 189, 0, 'none', 0, 'R2MM8D'],
      [-9, 'LX325', 'LHR', 'ZRH', 'Economy', 'Business', false, 0, 0, 'none', 0, 'R2MM8D'],
      [-7, 'LH2032', 'MUC', 'FRA', 'Economy', 'Economy', false, 99, 0, 'small', 2.4, 'P9TT4A'],
      [-6, 'OS101', 'VIE', 'FRA', 'Business', 'Business', false, 420, 0, 'large', 21.4, 'B44XKL'],
      [-5, 'SN2903', 'BRU', 'FRA', 'Economy', 'Economy', false, 130, 0, 'none', 0, 'HM2K1Q'],
      [-4, 'LH772', 'FRA', 'BKK', 'Premium Economy', 'Premium Economy', false, 1350, 0, 'xlarge', 290, 'ZZ81PL'],
      [-3, 'TG920', 'BKK', 'FRA', 'Economy', 'Economy', false, 0, 0, 'none', 0, 'ZZ81PL'],
      [-1, 'LH454', 'FRA', 'SFO', 'Business', 'Business', false, 2890, 0, 'medium', 159, 'Q1W2E3'],
      [-1, 'LH455', 'SFO', 'FRA', 'Business', 'First', true, 0, 1200, 'medium', 209, 'Q1W2E3'],
      [1, 'LH778', 'FRA', 'SIN', 'Business', 'Business', false, 3100, 0, 'large', 366, 'PLAN01'],
      [1, 'LH779', 'SIN', 'FRA', 'Business', 'Business', false, 0, 0, 'large', 366, 'PLAN01'],
      [2, 'LH400', 'FRA', 'JFK', 'Business', 'Business', false, 2450, 0, 'xlarge', 333, 'PLAN02'],
      [2, 'LX38', 'ZRH', 'SFO', 'Business', 'Business', false, 2200, 0, 'medium', 163, 'PLAN03'],
    ];
    // Dates in UTC, so the month offset and the ISO date don't depend on the time zone.
    const isoUTC = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
    const [ty, tm] = today.split('-').map(Number);
    plan.forEach(([mo, no, from, to, bc, uc, bid, fc, uco, co2, co2c, pnr], i) => {
      const date = isoUTC(ty, tm - 1 + mo, Math.min(27, 3 + (i * 5) % 25));
      const p = E.parseFlightNo(no);
      const resp = { flightroute: { callsign: no, callsign_iata: no, airline: { name: p.airline.name, iata: p.code, icao: p.airline.icao }, origin: apResp(from), destination: apResp(to) } };
      const key = MM.api.cacheKey(no, date);
      // as if looked up on the flight date, so no route shows as provisional (A.otherSeason)
      s.apiCache[key] = { date, fetchedAt: `${date}T12:00:00.000Z`, status: 'ok', response: resp };
      const f = { ...S.newFlight(date), flightNo: no, bookingCode: pnr,
        bookedClass: bc, upgradeClass: uc, upgradeType: uc === bc ? '' : bid ? 'bid' : 'miles',
        upgradeCost: uco, co2Level: co2, co2Cost: co2c };
      s.bookings[pnr] = { fare: ((s.bookings[pnr] || {}).fare || 0) + fc, expense: S.newExpense() };
      f.route = MM.api.routeFromCache(s.apiCache[key]);
      f.routeLookup = MM.api.lookupInfo({ ...s.apiCache[key], fromCache: true }, no);
      s.flights.push(f);
    });
    // One statement correction, 10 days after the LX318 segment.
    const lx = s.flights.find(f => f.flightNo === 'LX318');
    const [ly, lm, ld] = lx.date.split('-').map(Number);
    s.adjustments.push({ ...S.newAdjustment(isoUTC(ly, lm - 1, ld + 10)), p: 20, qp: 20, hon: 0, remark: 'Statement: retro credit for missing LX segment' });
    // Expense report (off until switched on in Settings): each booking paid 3 weeks before its first segment; two business
    // trips, one reimbursed in full by the employer and one in part, and one booking whose paid date is still missing.
    const trips = { K7XQ2P: null, Q1W2E3: 2000 };
    for (const [pnr, b] of Object.entries(s.bookings)) {
      const [y, m, d] = s.flights.find(f => f.bookingCode === pnr).date.split('-').map(Number);
      Object.assign(b.expense, { paidOn: pnr === 'HM2K1Q' ? '' : isoUTC(y, m - 1, d - 21), business: pnr in trips, reimbursed: pnr in trips ? trips[pnr] : null });
    }
    return s;
  };
})();
