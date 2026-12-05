# MTG SG Price Compare

Type a Magic: The Gathering card name and compare its singles prices across seven Singapore stores:

| Store | How prices are read |
| --- | --- |
| [Agora Hobby](https://agorahobby.com/) | Server-rendered store search page (`/store/search?category=mtg`) |
| [MTG Asia](https://mtg-asia.com/) | The same public inventory query the storefront's search box makes |
| [Mox & Lotus](https://moxandlotus.sg/) | The storefront's JSON product search (`/api/products?search=`) |
| [The TCG Marketplace](https://thetcgmarketplace.com/) | The storefront's product filter API (`:3501/product/filter`), lowest seller price |
| [Grey Ogre Games](https://www.greyogregames.com/) | Shopify search results (`title:"<card>"`), per-condition variants |
| [Flagship Games](https://www.flagshipgames.sg/) | Shopify search for in-stock products, then each product's Shopify JSON for per-condition prices (stock counts aren't published) |
| [Games Haven](https://www.gameshaventcg.com/) | Same BinderPOS storefront as Grey Ogre: search results with per-condition prices and stock |

Card-name autocomplete and card details (image, type line, USD reference price) come from the
[Scryfall API](https://scryfall.com/docs/api). Every card also links to its
[Gatherer](https://gatherer.wizards.com/) page. (Gatherer has no public API, so Scryfall supplies the suggestions.)

## Run it

Requires Node.js 20.12 or newer.

```bash
npm install
```

```bash
npm start
```

Then open http://localhost:3000. Add `?card=Lightning%20Bolt` to the URL to link straight to a card.

## Most played in Commander

At the bottom of the main page, the 8 cards in the most Commander decks overall (basic lands left out), ranked by
EDHREC rank as published by Scryfall (`legal:commander game:paper -type:basic`, `order=edhrec`). Each card shows its
cheapest printing's TCGplayer market price ("from", via Scryfall's `prefer:usd-low`) and Card Kingdom's cheapest
in-stock Near Mint non-foil copy, both converted to S$. Clicking a card compares it across the Singapore stores, and
each links to its EDHREC page. The list is cached for 6 hours. EDHREC itself isn't scraped: its terms forbid
automated requests, so the ranking comes from Scryfall's data.

## Top 5 in the last 4 sets

Before a search (it is hidden once results are shown), at the bottom of the main page, below the most played cards, the page shows the top 5 cards of each of the last 4 Magic sets (the most recent paper
expansion or core sets on Scryfall), one row per set with the newest at the top. On phones each row scrolls sideways.
One switch ranks every row by:

- **By price**: highest TCGplayer market price.
- **Most played**: lowest EDHREC rank, i.e. played in the most Commander decks.
- **Card Kingdom**: highest Card Kingdom Near Mint price among the set's regular printings (non-foil, no special
  versions; Card Kingdom lists those under a separate "Variants" edition), with how many NM copies it has.

Prices are TCGplayer market prices in USD, which Scryfall publishes, shown with an S$ estimate. Click a card to compare
it across the Singapore stores, or follow its TCGplayer link. Results are cached for 6 hours.

TCGplayer's own "trending" list isn't used: it's only available from TCGplayer's internal site API, which isn't
meant for other apps, and TCGplayer's public API is closed to new developers.

## Export to CSV

After searching a card, visitors can download the results as CSV files (they open in Excel, Google Sheets or Numbers):

- **All listings → Export CSV:** every store listing matching the current filters (not just the 10 on screen): card,
  store, listing, set, set code, condition, finish, price (SGD), in stock, stock, link and when it was checked.
- **Card Kingdom prices → Export CSV:** every version matching its filters, one row per condition, with USD and SGD prices.

The files are built in the visitor's browser (`public/csv.js`), so nothing extra is sent or stored. They start with a
UTF-8 byte-order mark so Excel shows accents and "S$" correctly, and text that a spreadsheet would treat as a formula
(starting with `=`, `+`, `-` or `@`) is prefixed with an apostrophe so it can't run.

## Card Kingdom prices

Each card page also shows what [Card Kingdom](https://www.cardkingdom.com/) **sells** every version of the card for
(edition, variation, foil or non-foil), with the price and stock for each condition. Versions Card Kingdom has sold out
of are hidden by default.

- Card Kingdom grades cards NM, EX, VG and G, roughly the same as NM, LP, MP and HP at the Singapore stores.
  The **From** column is the cheapest condition that's in stock.
- The headline shows Card Kingdom's cheapest in-stock copy and how the cheapest Singapore copy compares.
  When the set names match, it also compares the same printing and condition as the cheapest Singapore copy.
- Prices come from Card Kingdom's public daily price list (`api.cardkingdom.com/api/v2/pricelist`, about 68 MB).
  The server streams it once, keeps a slim copy in memory (about 220 MB of RAM), and refreshes it every 6 hours.
  The first Card Kingdom lookup after the server starts takes a few seconds.
- USD prices (Card Kingdom and TCGplayer) are shown in S$ as they would cost here: converted with the daily
  rate from [Frankfurter](https://frankfurter.dev), plus 10% tax, plus S$0.40 shipping per card
  (S$ = US$ x rate x 1.10 + 0.40). Set `USD_SGD_RATE` to use a fixed rate instead. The tax and shipping are
  set in `src/cardkingdom.js` (`TAX_RATE`, `SHIPPING_SGD`). The price movers report compares Singapore
  listings with these S$ prices.

## Price history (Supabase)

Every fresh price check is saved to Supabase, so the app can chart how each store's cheapest
in-stock price for a card changes over time and list recently tracked cards on the home page.

1. Copy `.env.example` to `.env`.
2. In the Supabase dashboard for the `mtgsingaporeclawer` project, open **Project Settings → API Keys**,
   create or copy a **secret key** (`sb_secret_...`) and paste it as `SUPABASE_SECRET_KEY`.
3. Restart the app. The console prints `Price history: saving to Supabase`.

The secret key stays on the server and is never sent to the browser. Without it the app still
works; price history is just turned off.

The database schema is in `supabase/migrations/` and is already applied to the project:

- `price_snapshots`: one row per card and store check, with the cheapest in-stock price overall, non-foil and foil.
- `price_listings`: the in-stock listings captured with each snapshot.
- `card_price_daily` (view): the cheapest price per card, store and day (Singapore time).
- `trending_cards` (view): cards checked in the last 30 days, with the cheapest price now and 7 days ago.

All tables have Row Level Security turned on with no public policies, so only the server's secret key can read or write them.
Results are cached for 10 minutes, so a card searched repeatedly is saved at most once per store every 10 minutes.

## Sign in with GitHub: captured searches

`/login.html` signs you in with your GitHub account (through Supabase Auth). Once signed in,
`/searches.html` shows every search captured so far: a list of cards tracked, and a search log where
each row expands to show what every store had at that moment (in-stock count, cheapest prices and listings).
**Top searches** ranks the 20 most searched cards per day or per month, as a bar chart or a table.
The main page has no visible sign-in button: go to `/login.html` directly. Once you are signed in, the top-right corner
shows **Captured searches** and **Log out**, and the main page also shows **Recently tracked cards** and each card's
**Price history**. Signed out, those stay hidden (the server refuses that data without a valid sign-in), while the live
price comparison keeps working for everyone.

Only the GitHub accounts whose **verified email** is listed in `ADMIN_EMAILS` can see this data. If `ADMIN_EMAILS`
is empty, the GitHub usernames in `ADMIN_GITHUB_USERS` (default `newsteven-dev`) decide instead. Set `ADMIN_EMAILS`
in the Render dashboard (**Environment** tab) rather than in the repo, so the address isn't published. The server
checks every request with Supabase, so another GitHub user who signs in just sees "not allowed".

### One-time setup

1. **Create a GitHub OAuth app.** On GitHub go to **Settings → Developer settings → OAuth Apps → New OAuth App**.
   - Application name: `MTG SG Price Compare`
   - Homepage URL: your site, e.g. `https://mtg-sg-price-compare.onrender.com`
   - Authorization callback URL: `https://dlkknzbftscwktzzpwcn.supabase.co/auth/v1/callback`

   Click **Register application**, then **Generate a new client secret**. Keep the Client ID and the secret.
2. **Turn on GitHub in Supabase.** In the Supabase dashboard open **Authentication → Sign In / Providers → GitHub**,
   switch it on, paste the Client ID and Client Secret, and save.
3. **Allow the redirect back to the app.** In **Authentication → URL Configuration**, set **Site URL** to your site,
   and add these under **Redirect URLs**:
   - `https://mtg-sg-price-compare.onrender.com/**` (your Render address)
   - `http://localhost:3000/**` (for running it on your computer)
4. Make sure the server has `SUPABASE_PUBLISHABLE_KEY` set. It's already in `render.yaml` and `.env.example`.

## Price movers report

The captured searches page has a **Price movers** section for the newest set:

- **Movers:** the 5 cards whose Card Kingdom Near Mint price changed most over the last 7 days (up or down),
  ignoring cards under US$1.
- **Singapore comparison:** each card's cheapest in-stock copy at every store, with its price as a % of Card Kingdom's.
- **Under 50% of Card Kingdom:** in-stock Singapore listings of the set's own printing (not older reprints) priced below
  half of Card Kingdom's price for the same condition (NM vs NM, LP vs EX, MP vs VG, HP vs G), converted to S$.

Card Kingdom doesn't publish price history, so the server saves the newest set's prices in the `set_card_prices`
table, checking hourly. Each saved day is labelled with the **date of the Card Kingdom price list** it came from
(Card Kingdom publishes one list a day, around 06:00 US Eastern, about 7 pm in Singapore), so every saved day is a
different list. Movers appear once there are two days of prices and
become a full 7-day comparison after a week; until then the section compares the set's 5 most valuable cards.
If a day is ever missed (for example the server was down, or Card Kingdom couldn't be reached), movers compare
against the oldest saved day within the last 7. The report's store lookups use the 10-minute price cache and are not
saved as searches.

## Standard and Commander price movers email

Every 4 days an email lists the cards played in **Standard** and **Commander** whose Card Kingdom Near Mint price
moved **25% or more** (up or down) since 4 days before.

- **Which cards:** every Standard-legal card, plus the 2,000 most played Commander cards by EDHREC rank (both from
  Scryfall, refreshed daily). Basic lands are left out, and so are cards under US$3 at both ends, to keep tiny-price
  noise out.
- **Which price:** each card's cheapest Near Mint non-foil printing at Card Kingdom, in stock or not, so a cheap
  printing selling out doesn't look like a price jump.
- **History:** the server saves these prices once per Card Kingdom price list (checked hourly) to the
  `format_card_prices` table, keeping 30 days. Card Kingdom publishes no price history, so it starts from
  27 Nov 2026. While there is less than 4 days of history, the email compares with the earliest day saved.
- **Endpoints (public, prices only, cached 10 minutes):** `GET /api/format-movers[?days=4&min=25]` returns the movers
  as JSON; `GET /api/format-movers/email` returns the same as an email (`subject`, `html`, `text`).
- **Sending:** a Claude scheduled task runs every 4 days, reads `/api/format-movers/email` and sends it from the
  owner's Gmail to the owner. The recipient lives only in that scheduled task, not in this repository.

## Search locations

Each saved search records the searcher's **approximate location**, shown in the captured searches report
(a Location column in the search log and a **Searches by location** table).

- It's worked out on the server from the visitor's IP address with offline databases bundled in the app, so
  visitors' addresses are never sent to another service, and the **IP address itself is never stored**:
  only city or district, region and country.
  - IPv4 visitors: city or district (e.g. "Singapore (Geylang)"), from [DB-IP Lite](https://db-ip.com) (CC BY 4.0).
  - IPv6 visitors: country only, from geo-whois-asn-country (CC0). DB-IP's IPv6 city file would push the app past
    the 512 MB of Render's Starter plan.
- The site sits behind Cloudflare, so the visitor's address is read from the `CF-Connecting-IP` header.
  The per-visitor search limit uses the same address.
- The main page says that searches are saved with an approximate location. Set `SEARCH_LOCATION=off` to turn it off.
- `npm start` caps Node's memory (`--max-old-space-size=300`) so memory use stays well under 512 MB on Render,
  including while the Card Kingdom price list refreshes.

## Google and other search engines

The server fills in each page's search-engine metadata (`src/seo.js`), so crawlers see it without running scripts:

- **Main page:** title, description, canonical URL, Open Graph and Twitter tags for link previews (with
  `og-image.png`), and structured data (`WebSite` with a `SearchAction`, so Google knows `/?card=<name>` is a search).
- **Card pages:** links like `/?card=Lightning%20Bolt` get their own title ("Lightning Bolt price in Singapore: compare 7
  stores"), description and canonical URL, so individual cards can show up in search results.
- **`/robots.txt`:** allows the site but keeps `/login.html`, `/searches.html` and `/api/admin/` out. Those pages also
  carry `noindex`. The public `/api/` stays crawlable because Google needs it to render a card page's prices.
- **`/sitemap.xml`:** the main page plus card pages for the newest sets' top cards.
- **Crawler searches aren't saved:** when Google (or a link-preview bot) renders a card page, its store lookups aren't saved
  as searches, so they don't appear in the captured searches report.
- **Icons:** `favicon.svg`, `favicon-32.png`, `apple-touch-icon.png` and a web app manifest.

### Get the site into Google

1. Go to [Google Search Console](https://search.google.com/search-console), click **Add property** and choose
   **URL prefix**: `https://mtg-sg-price-compare.onrender.com/`.
2. Choose the **HTML tag** method. Google shows a tag like `<meta name="google-site-verification" content="abc123..." />`.
   Copy only the `content` value.
3. In Render, open the service's **Environment** tab, add `GOOGLE_SITE_VERIFICATION` with that value and save
   (Render restarts the app), then click **Verify** in Search Console.
4. In Search Console, open **Sitemaps** and submit `sitemap.xml`. Use **URL inspection → Request indexing** on the main
   page to speed things up. Google usually lists a new site within a few days to a couple of weeks.

If you move to your own domain, set `SITE_URL` to it so canonical URLs and the sitemap use the new address.

## Put it on the internet (Render)

The repo includes a `render.yaml`, so [Render](https://render.com) can set everything up from it.

1. Sign up at https://render.com with your GitHub account.
2. Click **New → Blueprint**, choose the `mtgsingaporeclawer` repository and click **Connect**.
3. Render reads `render.yaml` and asks for `SUPABASE_SECRET_KEY`. Paste your `sb_secret_...` key and click **Apply**.
4. After a few minutes the app is live at an address like `https://mtg-sg-price-compare.onrender.com`.
   Render redeploys automatically every time `main` changes.

Notes:

- The service runs on Render's **Starter** plan (`plan: starter` in `render.yaml`): always on, with 512 MB of memory.
  The app is sized for that: about 300 MB normally and about 350 MB at peak, while the Card Kingdom price list refreshes.
  Render's free plan would also work, but it sleeps after about 15 minutes without visitors (the next visit then takes
  30–60 seconds), and daily price snapshots for the movers report would be missed while it sleeps.
- The service runs in Render's Singapore region, close to the shops.
- Each visitor is limited to about 40 card searches per 10 minutes (`SEARCHES_PER_10_MIN`) so the public site can't be used to flood the shops.

Any host that runs Node.js works the same way: build with `npm ci`, start with `npm start`, and set the
`SUPABASE_URL` and `SUPABASE_SECRET_KEY` environment variables.

## How it works

- `public/` is the web page. While you type, it asks `/api/autocomplete` for suggestions (debounced; ↑/↓, Tab and Enter work).
- A search for an **exact card name** (e.g. "Lightning Bolt", or a double-faced card by its full or front name)
  shows only that card's listings. Only when no card has that exact name, or no store lists that card, is the search
  **broad**: every card whose name contains all the words (for "bolt": Lightning Bolt, Rift Bolt, Bolt Bend, …),
  with a note saying so. A **Card** filter lists each matching card with its in-stock count to
  narrow down, and picking one there also loads its picture and Card Kingdom prices. Picking a suggestion searches that
  card. Searches need at least 3 letters.
- The page sends one `/api/prices?store=<id>&name=<search>` request per store in parallel, so each store's tile fills in
  as soon as that store answers. Each listing comes back with a `card` field (its card name without set, foil or
  language tags) used by the Card filter and the CSV export.
- `src/stores/*.js` holds one adapter per shop. Each returns listings shaped like
  `{ title, set, setCode, condition, finish, price, stock, inStock, url, image }`.
  Listing titles are matched against the search words (`titleMatchesQuery`); Card Kingdom and the price movers
  report still match exact card names (`titleMatchesCard`).
- Results are cached in memory for 10 minutes (`CACHE_MINUTES`). The **Refresh prices** button skips the cache.

### API

| Endpoint | Description |
| --- | --- |
| `GET /api/stores` | Configured stores |
| `GET /api/autocomplete?q=bolt` | Card-name suggestions (Scryfall) |
| `GET /api/card?name=Lightning%20Bolt` | Card details (Scryfall) |
| `GET /api/prices?store=agora&name=Lightning%20Bolt[&refresh=1]` | Listings at one store (fresh results are saved to Supabase) |
| `GET /api/format-movers[?days=4&min=25]` | Standard and Commander cards whose Card Kingdom NM price moved 25%+ over 4 days |
| `GET /api/format-movers/email` | The same as an email: subject, HTML and plain text |
| `GET /api/most-played` | The 8 most played Commander cards (EDHREC rank via Scryfall) with TCGplayer and Card Kingdom prices |
| `GET /api/latest-sets?rank=price\|played\|ck` | Top 5 of every one of the last 4 sets, one row per set |
| `GET /api/latest-set?rank=price\|played\|ck&set=fra` | Top 5 cards of one of the last 4 sets (TCGplayer price, EDHREC popularity, or Card Kingdom price); lists the 4 sets |
| `GET /api/cardkingdom?name=Lightning%20Bolt` | Card Kingdom retail prices and stock for every version and condition |
| `GET /api/history?name=Lightning%20Bolt&days=90` | Daily cheapest price per store (signed-in allowlisted user only) |
| `GET /api/trending` | Recently tracked cards with price change vs 7 days ago (signed-in allowlisted user only) |
| `GET /api/config` | Public sign-in settings (Supabase URL and publishable key) |
| `GET /api/admin/searches?q=&limit=&offset=` | Captured searches and cards (signed-in allowlisted user only) |
| `GET /api/admin/movers` | Price movers of the newest set vs the Singapore stores (signed-in allowlisted user only) |
| `GET /api/admin/top?period=day\|month&start=YYYY-MM-DD` | Top 20 searched cards for a day or month (signed-in allowlisted user only) |
| `GET /api/admin/snapshots?ids=1,2` | Store snapshots and listings for one search (signed-in allowlisted user only) |

Store ids: `agora`, `mtgasia`, `moxandlotus`, `tcgmarketplace`, `greyogre`, `flagship`, `gameshaven`.

After a search that matches one card exactly, that card's picture and details come first, right below the
search bar. **All listings** follows (first, for a broad search like "bolt"), then the **Cheapest per store**
boxes, Card Kingdom prices and price history.

The **Cheapest per store** boxes are ordered by price: the store with the cheapest in-stock copy comes first,
then stores still loading, then stores with nothing in stock or that couldn't be reached.

### Configuration (environment variables)

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `SUPABASE_URL` | none | Supabase project URL (turns on price history) |
| `SUPABASE_SECRET_KEY` | none | Supabase secret or service_role key, server only |
| `SUPABASE_PUBLISHABLE_KEY` | none | Supabase publishable key, used by the GitHub sign-in page |
| `ADMIN_EMAILS` | none | Verified GitHub emails allowed to see captured searches (comma-separated); when set, decides access |
| `ADMIN_GITHUB_USERS` | `newsteven-dev` | GitHub usernames allowed to see captured searches, used only when `ADMIN_EMAILS` is empty |
| `CACHE_MINUTES` | `10` | How long price results are cached |
| `SITE_URL` | `https://mtg-sg-price-compare.onrender.com` | Public address used in canonical URLs, the sitemap and link previews |
| `GOOGLE_SITE_VERIFICATION` | none | Google Search Console HTML-tag verification code |
| `SEARCH_LOCATION` | on | Set to `off` to stop saving searchers' approximate location |
| `SEARCHES_PER_10_MIN` | `40` | Card searches allowed per visitor every 10 minutes |
| `USD_SGD_RATE` | daily rate | Fixed USD to SGD rate for Card Kingdom prices |
| `TCG_API_URL` | `https://thetcgmarketplace.com:3501/` | TCG Marketplace API base |
| `TCG_MTG_CATEGORY_ID` | auto-detected | Skip the category lookup |
| `MTGASIA_APP_ID` | value from the site | MTG Asia storefront app id |

## Tests

```bash
npm test
```

The tests cover the parsers and name matching using small HTML/JSON fixtures, so they need no network access.

## Notes

- Prices are in SGD as each store lists them. Stores change their sites, so an adapter may break and need updating; when that happens its tile shows the error and a link to search the store directly.
- Please use this tool reasonably. It makes a few requests per store per search and caches results to keep load on the shops light.
