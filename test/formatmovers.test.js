'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { emailFor } = require('../src/formatmovers');

const base = {
  days: 4, minPct: 25, minUsd: 1, oldDay: '2026-12-01', newDay: '2026-12-05',
  history: { firstDay: '2026-11-27', lastDay: '2026-12-05', days: 6 },
  usdSgd: 1.29, costs: { shippingSgd: 0.4, taxRate: 0.1 },
};
const card = (name, oldUsd, newUsd, extra = {}) => ({
  name, oldUsd, newUsd, newSgd: 9.99, changePct: Math.round(((newUsd - oldUsd) / oldUsd) * 1000) / 10,
  ckUrl: 'https://www.cardkingdom.com/x', compareUrl: `https://example.test/?card=${encodeURIComponent(name)}`, ...extra,
});

test('movers email lists Standard and Commander movers, up and down', () => {
  const e = emailFor({
    ...base,
    standard: [card('Up Card', 4, 6)],
    commander: [card('Down <Card>', 10, 7, { edhrecRank: 12 })],
  });
  assert.match(e.subject, /1 Standard, 1 Commander \(25%\+ since 2026-12-01\)/);
  assert.match(e.html, /▲ 50\.0%/);
  assert.match(e.html, /▼ 30\.0%/);
  assert.match(e.html, /Down &lt;Card&gt;/, 'names are escaped');
  assert.match(e.html, /EDHREC #12/);
  assert.match(e.text, /\+50\.0%  Up Card  US\$4\.00 -> US\$6\.00/);
  assert.match(e.text, /-30\.0%  Down <Card>/);
  assert.deepEqual([e.standard, e.commander], [1, 1]);
});

test('movers email says when nothing moved or there is no history yet', () => {
  const none = emailFor({ ...base, standard: [], commander: [] });
  assert.match(none.subject, /nothing moved 25%\+/);
  assert.match(none.html, /No card moved 25% or more/);
  const fresh = emailFor({ ...base, oldDay: null, newDay: '2026-11-27', history: { firstDay: '2026-11-27', lastDay: '2026-11-27', days: 1 }, standard: [], commander: [] });
  assert.match(fresh.html, /Only 1 day of prices saved so far/);
});
