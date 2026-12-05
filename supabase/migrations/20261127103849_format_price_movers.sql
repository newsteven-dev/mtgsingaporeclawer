-- Daily Card Kingdom prices for cards played in Standard and Commander, used for the
-- format price movers email (applied as migration "format_price_movers").
-- One row per Card Kingdom price list day and card: the cheapest Near Mint non-foil
-- regular price across the card's printings, in stock or not.
create table public.format_card_prices (
  day date not null,
  card_name text not null,
  formats text[] not null,          -- 'standard' and/or 'commander'
  edhrec_rank integer,
  ck_nm_usd numeric(10,2) not null,
  ck_url text,
  recorded_at timestamptz not null default now(),
  primary key (day, card_name)
);
create index format_card_prices_day_idx on public.format_card_prices (day desc);

alter table public.format_card_prices enable row level security;
-- No policies: only the service role (server) can read/write.
revoke all on public.format_card_prices from anon, authenticated;

-- Cards in a format whose price moved at least p_min_pct percent (up or down) between the
-- latest day and the last day at least p_days earlier (or the earliest day, while there is
-- less history). Cards under p_min_usd at both ends are ignored to keep tiny-price noise out.
create function public.format_price_movers(
  p_format text,
  p_days integer default 4,
  p_min_pct numeric default 25,
  p_min_usd numeric default 1,
  p_limit integer default 20
)
returns table (card_name text, edhrec_rank integer, old_day date, new_day date, old_usd numeric, new_usd numeric, change_pct numeric, ck_url text)
language sql
stable
security invoker
set search_path = ''
as $$
  with latest as (
    select max(day) as new_day from public.format_card_prices
  ),
  bounds as (
    select l.new_day,
           coalesce(
             (select max(day) from public.format_card_prices where day <= l.new_day - p_days),
             (select min(day) from public.format_card_prices)
           ) as old_day
    from latest l
  ),
  pairs as (
    select n.card_name, n.edhrec_rank, b.old_day, b.new_day, o.ck_nm_usd as old_usd, n.ck_nm_usd as new_usd, n.ck_url
    from bounds b
    join public.format_card_prices n on n.day = b.new_day and p_format = any(n.formats)
    join public.format_card_prices o on o.day = b.old_day and o.card_name = n.card_name
    where b.old_day < b.new_day and o.ck_nm_usd > 0
      and greatest(o.ck_nm_usd, n.ck_nm_usd) >= p_min_usd
  )
  select card_name, edhrec_rank, old_day, new_day, old_usd, new_usd,
         round((new_usd - old_usd) / old_usd * 100, 1) as change_pct, ck_url
  from pairs
  where abs((new_usd - old_usd) / old_usd * 100) >= p_min_pct
  order by abs((new_usd - old_usd) / old_usd) desc, new_usd desc
  limit least(greatest(coalesce(p_limit, 20), 1), 100);
$$;

-- Days of format prices saved so far.
create function public.format_price_days()
returns table (first_day date, last_day date, days bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select min(day), max(day), count(distinct day) from public.format_card_prices;
$$;

revoke all on function public.format_price_movers(text, integer, numeric, numeric, integer) from public, anon, authenticated;
revoke all on function public.format_price_days() from public, anon, authenticated;
grant execute on function public.format_price_movers(text, integer, numeric, numeric, integer) to service_role;
grant execute on function public.format_price_days() to service_role;
