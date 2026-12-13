/* Tests of the Settings editor for points per segment, run by tests/browser.html after the engine tests (they need a
   DOM, so not in CI's Node run). The real index.html and js/ run in an iframe whose localStorage is an in-memory stand-in:
   the data this browser keeps for the app stays untouched. `assert` and `get` come from tests/browser.html. */
const frame = document.createElement('iframe');
frame.style.display = 'none';
document.body.appendChild(frame);
const win = frame.contentWindow, doc = win.document;
const mem = new Map();
Object.defineProperty(win, 'localStorage', { value: {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k),
} });
doc.body.innerHTML = new DOMParser().parseFromString(get('index.html'), 'text/html').body.innerHTML;   // its scripts don't run
for (const f of ['data.js', 'airports.js', 'engine.js', 'api.js', 'store.js', 'charts.js']) win.eval(get(`js/${f}`));
const S = win.MM.store;
S.persist({ ...S.empty(), flights: [S.newFlight('2027-03-01')] });   // a flight in 2027, so the year can be picked
mem.set('mm-status-tracker:view', 'settings');
win.eval(get('js/app.js'));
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
frame.remove();
