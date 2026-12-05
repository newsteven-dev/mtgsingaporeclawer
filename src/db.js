'use strict';

/**
 * Price history storage in Supabase (via its REST API, no extra dependency).
 *
 * Needs SUPABASE_URL and SUPABASE_SECRET_KEY (a `sb_secret_...` key or the legacy
 * service_role key). These stay on the server; the browser never sees them.
 * Without them, price tracking is simply turned off.
 */

const { http } = require('./util');

const URL_BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';

const enabled = Boolean(URL_BASE && KEY);

function headers(extra = {}) {
  const h = {
    apikey: KEY,
    'Content-Type': 'application/json',
    Accept: 'application/json',
    // Supabase refuses secret keys from browser-like User-Agents, so identify as a server app.
    'User-Agent': 'mtg-sg-price-compare-server/1.0',
    ...extra,
  };
  // Legacy JWT keys also go in Authorization; new sb_secret_ keys only use the apikey header.
  if (KEY.startsWith('eyJ')) h.Authorization = `Bearer ${KEY}`;
  return h;
}

async function rest(path, opts = {}) {
  const res = await http(`${URL_BASE}/rest/v1/${path}`, { ...opts, headers: headers(opts.headers) });
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

/** Store one store's results for a card. Only fresh (non-cached) fetches should be recorded. */
async function recordSnapshot(cardName, store, listings, location = null) {
  if (!enabled) return null;
  const slim = listings.map(({ title, set, setCode, condition, finish, price, stock, inStock, url }) => ({
    title, set, setCode, condition, finish, price, stock, inStock, url,
  }));
  const body = { p_card_name: cardName, p_store: store, p_listings: slim };
  // Only the approximate place (city/district, region, country) is sent, never the IP address.
  if (location) body.p_location = { city: location.city || '', region: location.region || '', country: location.country || '' };
  return rest('rpc/record_price_snapshot', { method: 'POST', body: JSON.stringify(body) });
}

/** Daily cheapest in-stock price per store for a card, oldest first. */
async function history(cardName, days = 90) {
  if (!enabled) return [];
  const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const q = new URLSearchParams({
    select: 'store,day,min_price,min_price_nonfoil,min_price_foil,in_stock_count',
    card_key: `eq.${cardName.toLowerCase()}`,
    day: `gte.${since}`,
    order: 'day.asc',
  });
  return rest(`card_price_daily?${q}`);
}

/** Recently searched cards with current cheapest price and change vs a week ago. */
async function trending(limit = 12) {
  if (!enabled) return [];
  const q = new URLSearchParams({
    select: 'card_name,checks_30d,last_checked,cheapest_now,cheapest_store,cheapest_7d_ago',
    order: 'last_checked.desc',
    limit: String(limit),
  });
  return rest(`trending_cards?${q}`);
}

/* ---------- Signed-in "captured searches" page ---------- */

/** Escape a value for a PostgREST ilike filter. */
const likeValue = (s) => `*${String(s).replace(/[*,()]/g, ' ').trim()}*`;

/** Searches, newest first. Each row groups the store checks made together for one card. */
async function searchEvents({ limit = 50, offset = 0, q = '' } = {}) {
  if (!enabled) return [];
  const params = new URLSearchParams({
    select: 'card_name,searched_at,stores_checked,stores,snapshot_ids,in_stock_listings,cheapest,cheapest_store,location_city,location_region,location_country',
    order: 'searched_at.desc',
    limit: String(limit),
    offset: String(offset),
  });
  if (q) params.set('card_name', `ilike.${likeValue(q)}`);
  return rest(`search_events?${params}`);
}

/** Searches per location (country, region, city), most first. */
async function searchLocations(limit = 50) {
  if (!enabled) return [];
  return rest(`search_locations?select=country,region,city,searches,cards,last_searched&order=searches.desc,last_searched.desc&limit=${limit}`);
}

/** Every card searched so far, most recent first. */
async function capturedCards() {
  if (!enabled) return [];
  return rest('captured_cards?select=card_name,searches,first_searched,last_searched,cheapest_last_24h&order=last_searched.desc&limit=1000');
}

/** Store snapshots with their in-stock listings, for one search's detail view. */
async function snapshotsWithListings(ids) {
  if (!enabled || !ids.length) return [];
  const params = new URLSearchParams({
    select: 'id,store,captured_at,listing_count,in_stock_count,min_price,min_price_nonfoil,min_price_foil,price_listings(title,set_name,set_code,condition,finish,price,stock,url)',
    id: `in.(${ids.join(',')})`,
    order: 'store.asc',
  });
  return rest(`price_snapshots?${params}`);
}

/** Days or months that have searches, newest first, with search and card counts. */
async function searchPeriods(period) {
  if (!enabled) return [];
  return rest('rpc/search_periods', { method: 'POST', body: JSON.stringify({ p_period: period }) });
}

/** Most searched cards in one day or month (Singapore time). */
async function topSearchedCards(period, start, limit = 20) {
  if (!enabled) return [];
  return rest('rpc/top_searched_cards', { method: 'POST', body: JSON.stringify({ p_period: period, p_start: start, p_limit: limit }) });
}

/* ---------- Daily set prices (for price movers) ---------- */

/** Save one day's prices for a set's cards (insert or update, so re-running a day is safe). */
async function upsertSetPrices(rows) {
  if (!enabled || !rows.length) return null;
  return rest('set_card_prices?on_conflict=day,set_code,card_name', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(rows),
  });
}

/** Biggest Card Kingdom price changes in a set over the last `days` days. */
async function setPriceMovers(setCode, days = 7, limit = 5) {
  if (!enabled) return [];
  return rest('rpc/set_price_movers', { method: 'POST', body: JSON.stringify({ p_set_code: setCode, p_days: days, p_limit: limit }) });
}

/** First and last day of saved prices for a set. */
async function setPriceDays(setCode) {
  if (!enabled) return null;
  const rows = await rest('rpc/set_price_days', { method: 'POST', body: JSON.stringify({ p_set_code: setCode }) });
  return (rows && rows[0]) || null;
}

/** Save Standard/Commander card prices (one row per day and card). */
async function upsertFormatPrices(rows) {
  if (!enabled || !rows.length) return null;
  return rest('format_card_prices?on_conflict=day,card_name', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(rows),
  });
}

/** Drop format prices older than `keepDays` days. */
async function pruneFormatPrices(keepDays = 60) {
  if (!enabled) return null;
  const cutoff = new Date(Date.now() - keepDays * 86400000).toISOString().slice(0, 10);
  return rest(`format_card_prices?day=lt.${cutoff}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
}

/** Cards in a format ('standard' or 'commander') that moved at least minPct percent over `days` days. */
async function formatPriceMovers(format, days, minPct, minUsd, limit) {
  if (!enabled) return [];
  return rest('rpc/format_price_movers', {
    method: 'POST',
    body: JSON.stringify({ p_format: format, p_days: days, p_min_pct: minPct, p_min_usd: minUsd, p_limit: limit }),
  });
}

/** First and last day of saved format prices. */
async function formatPriceDays() {
  if (!enabled) return null;
  const rows = await rest('rpc/format_price_days', { method: 'POST', body: '{}' });
  return (rows && rows[0]) || null;
}

module.exports = {
  enabled,
  upsertFormatPrices,
  pruneFormatPrices,
  formatPriceMovers,
  formatPriceDays,
  upsertSetPrices,
  setPriceMovers,
  setPriceDays,
  recordSnapshot,
  history,
  trending,
  searchEvents,
  capturedCards,
  snapshotsWithListings,
  searchPeriods,
  topSearchedCards,
  searchLocations,
};
