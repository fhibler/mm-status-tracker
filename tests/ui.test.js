/* Tests of the app's UI, run by tests/browser.html after the engine tests (they need a DOM, so not in CI's Node run): the
   Settings editor for points per segment, and route lookups in the flight dialog. The real index.html and js/ run in an
   iframe whose localStorage is an in-memory stand-in (the data this browser keeps for the app stays untouched) and whose
   fetch is stubbed. `assert` and `get` come from tests/browser.html. */
const unexpected = [];   // requests nothing stubbed: api.js turns a failed fetch into an answer, so they are counted
let respond = (url) => { unexpected.push(url); throw new Error('unexpected fetch'); };
/** The app in an iframe, started on `view` with the data that `data(MM)` gives. */
const openApp = (data, view) => {
  const frame = document.createElement('iframe');
  frame.style.display = 'none';
  document.body.appendChild(frame);
  const win = frame.contentWindow, doc = win.document;
  const mem = new Map();
  Object.defineProperty(win, 'localStorage', { value: {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k),
  } });
  win.fetch = async (url, opts) => respond(url, opts);
  doc.body.innerHTML = new DOMParser().parseFromString(get('index.html'), 'text/html').body.innerHTML;   // its scripts don't run
  for (const f of ['data.js', 'airports.js', 'engine.js', 'api.js', 'store.js', 'charts.js']) win.eval(get(`js/${f}`));
  win.MM.api.adbGap = 0;   // no wait between AeroDataBox requests
  win.MM.store.persist({ ...win.MM.store.empty(), ...data(win.MM) });
  mem.set('mm-status-tracker:view', view);
  win.eval(get('js/app.js'));
  return { frame, win, doc };
};
/** Resolves once `cond()` holds (e.g. a lookup has finished), or after a few seconds: the assertions that follow tell. */
const until = async (cond) => {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise(r => setTimeout(r, 20));
};

/* ---------- Settings: points per segment ---------- */
const { frame, win, doc } = openApp((MM) => ({ flights: [MM.store.newFlight('2027-03-01')] }), 'settings');   // a flight in 2027, so the year can be picked
const S = win.MM.store;
const year = doc.getElementById('yearSelect');
year.value = '2027';
year.dispatchEvent(new win.Event('change'));

const card = () => doc.getElementById('ptsCard');
const el = (sel) => card().querySelector(sel);
const change = (sel, value) => { const i = el(sel); i.value = value; i.dispatchEvent(new win.Event('change')); };
/** What is saved for 2027 (S.load reads it back as the app would). */
const saved = () => JSON.stringify(S.load().settings.rules.pointsByYear[2027] || null);
/** What the card shows: its state, whether Reset shows, and each period's last day with its intercontinental Business. */
const shown = () => [el('#ptsState').textContent, el('[data-pts-reset]').hidden ? 'no reset' : 'reset',
  ...[...card().querySelectorAll('.period:has(table)')].map((p, i) => `until ${p.querySelectorAll('input[disabled]')[i ? 0 : 1].value}: `
    + p.querySelector(`[data-pts="${i}.intercontinental.Business"]`).value)].join(' | ');
const toast = () => doc.getElementById('toast').textContent;
const OWN = 'own values for 2027 | reset';

// the year's default: not saved, nothing to reset
assert.strictEqual(shown(), 'defaults for 2027 | no reset | until 31 Dec 2027: 200');
assert.strictEqual(el('[data-pts="0.intercontinental.Premium Economy"]').value, '120');
// a changed value is saved alone and can be reset; set back to the default, nothing is saved
change('[data-pts="0.intercontinental.Business"]', '250.4');
assert.strictEqual(saved(), '[{"from":"2027-01-01","points":{"intercontinental":{"Business":250}}}]');
assert.strictEqual(shown(), `${OWN} | until 31 Dec 2027: 250`);
change('[data-pts="0.intercontinental.Business"]', '200');
assert.strictEqual(saved(), 'null');
assert.strictEqual(shown(), 'defaults for 2027 | no reset | until 31 Dec 2027: 200');
// a new period starts with the values it splits: shown, but not saved until one of them changes
change('[name="ptsSplit"]', '2027/05/30');
el('[data-pts-split]').click();
assert.strictEqual(shown(), 'defaults for 2027 | no reset | until 29 May 2027: 200 | until 31 Dec 2027: 200');
assert.strictEqual(saved(), 'null');
change('[data-pts="1.intercontinental.Business"]', '300');
assert.strictEqual(saved(), '[{"from":"2027-01-01","points":{}},{"from":"2027-05-30","points":{"intercontinental":{"Business":300}}}]');
assert.strictEqual(shown(), `${OWN} | until 29 May 2027: 200 | until 31 Dec 2027: 300`);
// a period starts in the year, after 1 January, on a day no other one starts
for (const d of ['2026/06/01', '2027/01/01', '2027/05/30', 'x']) {
  change('[name="ptsSplit"]', d);
  el('[data-pts-split]').click();
  assert.ok(toast().startsWith('Pick a date in 2027 after 1 January'), d);
}
assert.strictEqual(shown(), `${OWN} | until 29 May 2027: 200 | until 31 Dec 2027: 300`);
// moved and removed
change('[data-pts-from="1"]', '2027/07/01');
assert.strictEqual(saved(), '[{"from":"2027-01-01","points":{}},{"from":"2027-07-01","points":{"intercontinental":{"Business":300}}}]');
assert.strictEqual(shown(), `${OWN} | until 30 Jun 2027: 200 | until 31 Dec 2027: 300`);
el('[data-pts-remove="1"]').click();
assert.strictEqual(saved(), 'null');
assert.strictEqual(shown(), 'defaults for 2027 | no reset | until 31 Dec 2027: 200');
// Reset brings back the default of every period
change('[data-pts="0.continental.Economy"]', '25');
change('[name="ptsSplit"]', '2027/09/01');
el('[data-pts-split]').click();
change('[data-pts="1.intercontinental.Business"]', '210');
assert.strictEqual(saved(), '[{"from":"2027-01-01","points":{"continental":{"Economy":25}}},{"from":"2027-09-01","points":{"continental":{"Economy":25},"intercontinental":{"Business":210}}}]');
el('[data-pts-reset]').click();
assert.strictEqual(saved(), 'null');
assert.strictEqual(`${shown()} | ${el('[data-pts="0.continental.Economy"]').value}`, 'defaults for 2027 | no reset | until 31 Dec 2027: 200 | 20');
assert.strictEqual(unexpected.join(), '');
frame.remove();

/* ---------- flight dialog: the route is looked up again for a changed date, and "Look up route" asks AeroDataBox again ---------- */
{
  const D = '2027-01-10', ap = (iata) => ({ iata_code: iata, name: iata, municipality: iata, country_iso_name: 'DE', latitude: 50, longitude: 8 });
  // AeroDataBox knew no LH100 on D, so adsbdb's route (FRA→MUC) is kept: its last word on that date, not asked again
  const fallback = { date: D, fetchedAt: '2026-12-01T10:00:00.000Z', status: 'ok', adbTried: true, adbNote: 'no such flight on that date',
    response: { flightroute: { origin: ap('FRA'), destination: ap('MUC') } } };
  const { frame, win, doc } = openApp(({ store, api }) => ({
    settings: { ...store.empty().settings, aerodataboxKey: 'key' },
    flights: [{ ...store.newFlight(D), id: 'a', flightNo: 'LH100', route: api.routeFromCache(fallback), routeLookup: api.lookupInfo(fallback, 'LH100') }],
    apiCache: { [api.cacheKey('LH100', D)]: fallback },
  }), 'flights');
  const $ = (sel) => doc.querySelector(sel), form = $('#flightForm');
  const year = $('#yearSelect');
  year.value = '2027';
  year.dispatchEvent(new win.Event('change'));
  $('tbody tr[data-id="a"]').click();
  const route = () => `${form.origin.value}→${form.destination.value}`, info = () => $('#routeInfo').textContent;
  // a stubbed AeroDataBox (`adb`: its flights, or a status) and adsbdb (nothing known); asked lists the requests
  const asked = [];
  let adb = 204;
  const online = (url) => {
    asked.push(url.includes('aerodatabox') ? `adb ${url.split('/').slice(-2).join(' ').split('?')[0]}` : `adsbdb ${url.split('/').pop()}`);
    const body = url.includes('aerodatabox') ? adb : null, status = typeof body === 'number' ? body : url.includes('aerodatabox') ? 200 : 404;
    return { ok: status === 200, status, json: async () => body };
  };
  respond = online;
  assert.strictEqual(`${route()}:${/from adsbdb\.com/.test(info())}`, 'FRA→MUC:true');

  // another date is asked, AeroDataBox first; it has no route, so the old date's goes
  const setDate = (v) => ['input', 'change'].forEach(t => { form.date.value = v; form.date.dispatchEvent(new win.Event(t, { bubbles: true })); });
  setDate('2027/01/11');
  await until(() => /^Route not found/.test(info()));
  assert.strictEqual(`${route()}|${asked}`, '→|adb LH100 2027-01-11,adsbdb LH100,adsbdb DLH100');
  assert.ok(/^Route not found for this flight number/.test(info()), info());
  // back on D: adsbdb's route from the cache, without a request
  setDate('2027/01/10');
  await until(() => route() === 'FRA→MUC');
  assert.strictEqual(`${route()}:${asked.length}`, 'FRA→MUC:3');

  // another operating flight is asked first; it gives no route, so the flight number's (cached) stays
  const setOperating = (v) => { form.operatingFlightNo.value = v; form.operatingFlightNo.dispatchEvent(new win.Event('change', { bubbles: true })); };
  setOperating('lx 100');
  await until(() => /LX100 \(operating flight\) gave no route/.test(info()));
  assert.strictEqual(`${route()}|${asked.slice(3)}`, 'FRA→MUC|adb LX100 2027-01-10,adsbdb LX100,adsbdb SWR100');
  setOperating('');
  await until(() => /\(cached\)/.test(info()) && !/LX100/.test(info()));   // while looking up, the route shows without "(cached)"
  assert.strictEqual(`${route()}:${asked.length}:${/LX100/.test(info())}`, 'FRA→MUC:6:false');
  // offline on another date: no answer, so the route stays with the lookup it came from, which the dialog names
  respond = () => { throw new TypeError('Failed to fetch'); };
  setDate('2027/01/12');
  await until(() => /Looked up for LH100 on 2027\/01\/10\./.test(info()));
  assert.ok(/Looked up for LH100 on 2027\/01\/10\./.test(info()), info());
  assert.ok(/blocked or unreachable/.test(doc.getElementById('toast').textContent), doc.getElementById('toast').textContent);
  assert.strictEqual(route(), 'FRA→MUC');
  // the same after changes in a row, each looked up before the one before answers
  const named = () => /Looked up for LH100 on 2027\/01\/10\./.test(info());
  setDate('2027/01/13');
  setOperating('LX100');
  await until(named);
  assert.ok(named(), info());
  setOperating('');
  await until(named);
  respond = online;
  setDate('2027/01/10');   // that lookup's date again: nothing to look up
  assert.strictEqual(`${route()}:${asked.length}:${/Looked up for/.test(info())}`, 'FRA→MUC:6:false');

  // "Look up route" asks AeroDataBox again, which now knows the flight: its route for the date replaces adsbdb's
  const adbAp = (iata) => ({ iata, name: iata, municipalityName: iata, countryCode: 'DE', location: { lat: 52, lon: 13 } });
  adb = [{ number: 'LH 100', airline: { name: 'Lufthansa' }, departure: { airport: adbAp('FRA'), scheduledTime: { utc: '2027-01-10 06:00Z', local: '2027-01-10 07:00+01:00' } },
    arrival: { airport: adbAp('BER'), scheduledTime: { utc: '2027-01-10 07:10Z', local: '2027-01-10 08:10+01:00' } } }];
  asked.length = 0;
  $('#btnLookup').click();
  await until(() => route() === 'FRA→BER');
  assert.strictEqual(`${route()}|${asked}|${/from AeroDataBox for 2027\/01\/10/.test(info())}`, 'FRA→BER|adb LH100 2027-01-10|true');
  const saveFlight = async () => {
    $('#btnSaveFlight').click();
    await until(() => !$('#flightDialog').open);
    return win.MM.store.load();
  };
  const { flights, apiCache } = await saveFlight(), f = flights[0];
  assert.strictEqual(`${f.route.provider}:${f.route.destination.iata}:${f.routeLookup.adbTried}:${f.times.dep.scheduled.utc}:${apiCache['LH100 2027-01-10'].provider}`,
    'aerodatabox:BER:undefined:2027-01-10T06:00Z:aerodatabox');

  // a date typed while a lookup runs: the answer's times are those of the date asked, so they aren't kept for the new one
  $('tbody tr[data-id="a"]').click();
  let answer;
  const gate = new Promise(r => (answer = r));
  respond = async (url) => { await gate; return online(url); };
  $('#btnLookup').click();
  form.date.value = '2027/01/14';
  form.date.dispatchEvent(new win.Event('input', { bubbles: true }));   // not left yet, so not looked up yet
  answer();
  await until(() => /Looked up for LH100 on 2027\/01\/10\./.test(info()));
  const moved = (await saveFlight()).flights[0];
  assert.strictEqual(`${moved.date}:${moved.times}`, '2027-01-14:null');
  frame.remove();
}
