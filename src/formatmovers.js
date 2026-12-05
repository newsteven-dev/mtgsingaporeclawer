'use strict';

/**
 * Price movers for cards played in Standard and Commander, for the movers email.
 *
 * 1. Once per Card Kingdom price list (checked hourly) the server saves each card's cheapest
 *    Card Kingdom Near Mint non-foil price, for:
 *      - every Standard-legal card (from Scryfall), and
 *      - the most played Commander cards (top COMMANDER_TOP by EDHREC rank, via Scryfall).
 *    Basic lands are left out. Nobody publishes Card Kingdom's price history, so movers start
 *    from the first day this runs.
 * 2. The report compares the latest list with the one EMAIL_DAYS days earlier (or the earliest
 *    saved, while there is less history) and lists cards that moved at least MIN_PCT percent,
 *    up or down. Cards under MIN_USD at both ends are ignored to keep tiny-price noise out.
 */

const db = require('./db');
const cardkingdom = require('./cardkingdom');
const { getJson, TtlCache } = require('./util');

const API = 'https://api.scryfall.com';
const HEADERS = { 'User-Agent': 'MTGSGPriceCompare/1.0', Accept: 'application/json' };
const COMMANDER_TOP = 2000;
const EMAIL_DAYS = 4;
const MIN_PCT = 25;
const MIN_USD = 1;
const TOP_N = 25;
const KEEP_DAYS = 30;
const SITE = process.env.PUBLIC_URL || 'https://mtg-sg-price-compare.onrender.com';

const reportCache = new TtlCache(10 * 60 * 1000);
const cardsCache = new TtlCache(20 * 60 * 60 * 1000); // format lists change rarely: refresh about daily
let lastSaved = null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** GET from Scryfall, waiting and retrying if it says we're going too fast (HTTP 429). */
async function getPolitely(url) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await getJson(url, { headers: HEADERS });
    } catch (err) {
      if (!/429/.test(err.message) || attempt >= 4) throw err;
      await sleep(5000 * (attempt + 1));
    }
  }
}

/** Card names (with EDHREC rank) from a Scryfall search, following pages up to `max` cards. */
async function scryfallNames(q, max = Infinity) {
  const out = [];
  let url = `${API}/cards/search?${new URLSearchParams({ q, order: 'edhrec', unique: 'cards' })}`;
  while (url && out.length < max) {
    const res = await getPolitely(url);
    for (const c of res.data || []) out.push({ name: c.name, rank: c.edhrec_rank || null });
    url = res.has_more ? res.next_page : null;
    if (url) await sleep(250); // Scryfall asks for 50-100 ms between requests; stay well under
  }
  return out.slice(0, max);
}

/** The cards to track: name -> { formats, rank }. */
async function trackedCards() {
  const hit = cardsCache.get('cards');
  if (hit) return hit;
  // One search after the other, so Scryfall sees a steady trickle of requests.
  const standard = await scryfallNames('f:standard game:paper -type:basic');
  const commander = await scryfallNames('f:commander game:paper -type:basic', COMMANDER_TOP);
  const cards = new Map();
  const add = (c, format) => {
    const cur = cards.get(c.name) || { formats: [], rank: c.rank };
    if (!cur.formats.includes(format)) cur.formats.push(format);
    cards.set(c.name, cur);
  };
  standard.forEach((c) => add(c, 'standard'));
  commander.forEach((c) => add(c, 'commander'));
  cardsCache.set('cards', cards);
  return cards;
}

/** Save today's Card Kingdom price list for the tracked cards (once per list). */
async function snapshotFormatPrices({ force = false } = {}) {
  if (!db.enabled) return { skipped: 'no database' };
  const day = await cardkingdom.priceListDate();
  if (!day) return { skipped: 'no Card Kingdom price list date' };
  if (!force && lastSaved === day) return { skipped: 'this price list is already saved', day };
  const cards = await trackedCards();
  const prices = await cardkingdom.cheapestNm([...cards.keys()], { inStock: false });
  const savedAt = new Date().toISOString();
  const rows = [];
  for (const [name, info] of cards) {
    const p = prices[name];
    if (!p) continue;
    rows.push({ day, card_name: name, formats: info.formats, edhrec_rank: info.rank, ck_nm_usd: p.usd, ck_url: p.url, recorded_at: savedAt });
  }
  for (let i = 0; i < rows.length; i += 1000) await db.upsertFormatPrices(rows.slice(i, i + 1000));
  await db.pruneFormatPrices(KEEP_DAYS).catch(() => null);
  lastSaved = day;
  reportCache.map.clear();
  return { saved: rows.length, tracked: cards.size, day };
}

/** Run the snapshot shortly after start and then hourly; each list is saved once. */
function scheduleSnapshots() {
  if (!db.enabled) return;
  const run = () =>
    snapshotFormatPrices()
      .then((r) => r.saved && console.log(`[format-movers] saved ${r.saved} prices for ${r.day}`))
      .catch((err) => console.error(`[format-movers] snapshot failed: ${err.message}`));
  setTimeout(run, 90 * 1000).unref(); // after the set snapshot, so they don't load at once
  setInterval(run, 60 * 60 * 1000).unref();
}

/** Cards in Standard and Commander that moved at least `minPct` percent over `days` days. */
async function report({ days = EMAIL_DAYS, minPct = MIN_PCT } = {}) {
  const key = `${days}:${minPct}`;
  const hit = reportCache.get(key);
  if (hit) return hit;
  const [standard, commander, span, fx] = await Promise.all([
    db.formatPriceMovers('standard', days, minPct, MIN_USD, TOP_N),
    db.formatPriceMovers('commander', days, minPct, MIN_USD, TOP_N),
    db.formatPriceDays(),
    cardkingdom.usdToSgd(),
  ]);
  const shape = (r) => ({
    name: r.card_name,
    edhrecRank: r.edhrec_rank,
    oldUsd: Number(r.old_usd),
    newUsd: Number(r.new_usd),
    oldSgd: cardkingdom.landedSgd(Number(r.old_usd), fx.rate),
    newSgd: cardkingdom.landedSgd(Number(r.new_usd), fx.rate),
    changePct: Number(r.change_pct),
    ckUrl: r.ck_url,
    compareUrl: `${SITE}/?card=${encodeURIComponent(r.card_name)}`,
  });
  const any = (standard || [])[0] || (commander || [])[0];
  const out = {
    days,
    minPct,
    minUsd: MIN_USD,
    oldDay: any ? any.old_day : null,
    newDay: any ? any.new_day : (span && span.last_day) || null,
    history: span ? { firstDay: span.first_day, lastDay: span.last_day, days: Number(span.days) } : null,
    standard: (standard || []).map(shape),
    commander: (commander || []).map(shape),
    usdSgd: fx.rate || null,
    costs: cardkingdom.COSTS,
    updatedAt: new Date().toISOString(),
  };
  reportCache.set(key, out);
  return out;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (n) => (n == null ? '' : `S$${Number(n).toFixed(2)}`);
const usd = (n) => `US$${Number(n).toFixed(2)}`;

/** The movers email: subject, HTML and plain-text bodies. */
function emailFor(r) {
  const total = r.standard.length + r.commander.length;
  const period = r.oldDay && r.newDay ? `${r.oldDay} to ${r.newDay}` : 'no comparison yet';
  const subject = total
    ? `MTG price movers: ${r.standard.length} Standard, ${r.commander.length} Commander (${r.minPct}%+ since ${r.oldDay})`
    : `MTG price movers: nothing moved ${r.minPct}%+ (${period})`;

  const table = (title, rows) => {
    if (!rows.length) return `<h3 style="margin:20px 0 6px">${esc(title)}</h3><p style="color:#666">No card moved ${r.minPct}% or more.</p>`;
    const tr = rows
      .map((c) => {
        const up = c.changePct > 0;
        const color = up ? '#1a7f37' : '#b3261e';
        return `<tr>
          <td style="padding:6px 8px;border-bottom:1px solid #eee"><a href="${esc(c.compareUrl)}" style="color:#1d1c1a;font-weight:600">${esc(c.name)}</a>${c.edhrecRank ? `<br><span style="color:#888;font-size:12px">EDHREC #${esc(c.edhrecRank)}</span>` : ''}</td>
          <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right;color:${color};font-weight:700">${up ? '▲' : '▼'} ${Math.abs(c.changePct).toFixed(1)}%</td>
          <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right;white-space:nowrap">${usd(c.oldUsd)} → <b>${usd(c.newUsd)}</b></td>
          <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right;white-space:nowrap">${money(c.newSgd)}</td>
          <td style="padding:6px 8px;border-bottom:1px solid #eee"><a href="${esc(c.ckUrl)}">Card Kingdom</a></td>
        </tr>`;
      })
      .join('');
    return `<h3 style="margin:20px 0 6px">${esc(title)} (${rows.length})</h3>
      <table style="border-collapse:collapse;font-size:14px;width:100%;max-width:720px">
        <thead><tr style="text-align:left;color:#666;font-size:12px">
          <th style="padding:6px 8px">Card</th><th style="padding:6px 8px;text-align:right">Change</th>
          <th style="padding:6px 8px;text-align:right">Card Kingdom NM</th><th style="padding:6px 8px;text-align:right">Now in S$</th><th></th>
        </tr></thead><tbody>${tr}</tbody></table>`;
  };

  const historyNote =
    r.history && r.history.days < 2
      ? `<p style="color:#b3261e">Only ${r.history.days} day of prices saved so far (since ${esc(r.history.firstDay)}), so there is nothing to compare yet.</p>`
      : r.history && r.oldDay && r.newDay && daysBetween(r.oldDay, r.newDay) < r.days
        ? `<p style="color:#666">Prices are only saved since ${esc(r.history.firstDay)}, so this compares ${esc(period)}.</p>`
        : '';

  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1d1c1a">
    <h2 style="margin:0 0 4px">MTG price movers</h2>
    <p style="margin:0;color:#666">Card Kingdom Near Mint prices that moved ${r.minPct}% or more, ${esc(period)}.</p>
    ${historyNote}
    ${table('Standard', r.standard)}
    ${table('Commander (top 2,000 by EDHREC rank)', r.commander)}
    <p style="color:#888;font-size:12px;margin-top:20px">Each card's price is its cheapest Near Mint non-foil printing at Card Kingdom. Cards under US$${r.minUsd} are left out.
    S$ is converted at ${r.usdSgd ? `about S$${Number(r.usdSgd).toFixed(2)} per US$1` : "the day's rate"}, plus 10% tax and S$0.40 shipping.
    Click a card to compare it at the Singapore stores. <a href="${esc(SITE)}">MTG SG Price Compare</a></p>
  </div>`;

  const line = (c) => `  ${c.changePct > 0 ? '+' : ''}${c.changePct.toFixed(1)}%  ${c.name}  ${usd(c.oldUsd)} -> ${usd(c.newUsd)} (${money(c.newSgd)})`;
  const lines = (title, rows) => [`${title}:`, ...(rows.length ? rows.map(line) : ['  none'])].join('\n');
  const text = `MTG price movers, ${period} (${r.minPct}%+ change, Card Kingdom NM)\n\n${lines('Standard', r.standard)}\n\n${lines('Commander', r.commander)}\n\n${SITE}`;
  return { subject, html, text, standard: r.standard.length, commander: r.commander.length, oldDay: r.oldDay, newDay: r.newDay };
}

function daysBetween(a, b) {
  return Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000);
}

module.exports = { snapshotFormatPrices, scheduleSnapshots, report, emailFor, trackedCards, EMAIL_DAYS, MIN_PCT };
