-- =====================================================================================
-- HUOMA AKWETELIER STORE  ·  run ONCE in Supabase > SQL Editor
-- Run it AFTER supabase.sql (the waitlist). It never changes or deletes waitlist data.
-- Safe to re-run: every statement checks before creating.
-- =====================================================================================

create extension if not exists pgcrypto;

-- ---------- Catalogue ----------
create table if not exists public.collections (
  slug text primary key,
  name text not null,
  tagline text,
  badge text,                       -- e.g. MADE FOR YOU / IN STOCK
  image_url text,
  sort int not null default 0
);

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  collection text not null references public.collections(slug) on update cascade,
  tagline text,                     -- short line shown on shop cards
  description text,
  price integer not null check (price >= 0),          -- whole naira, e.g. 185000
  made_to_order boolean not null default false,      -- true = "Made for you" (bespoke)
  stock integer check (stock is null or stock >= 0), -- null = no limit
  lead_time text,                   -- e.g. "4 weeks"
  colours jsonb not null default '[]'::jsonb,         -- [{"name":"Ivory","hex":"#EAE5D1"}]
  sizes text[] not null default '{}',                -- {XS,S,M,L,XL}
  custom_measure boolean not null default false,     -- offers "My measurement"
  images text[] not null default '{}',
  featured boolean not null default false,
  status text not null default 'draft' check (status in ('active','draft','archived')),
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists products_collection_idx on public.products(collection);

create table if not exists public.delivery_methods (
  id text primary key,
  name text not null,
  description text,
  fee integer not null default 0 check (fee >= 0),
  international boolean not null default false,
  active boolean not null default true,
  sort int not null default 0
);

-- ---------- Orders ----------
create sequence if not exists public.order_seq start 480;

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default ('HA-' || lpad(nextval('public.order_seq')::text, 5, '0')),
  reference text not null unique,                   -- Paystack reference
  email text not null,
  whatsapp text not null,
  full_name text not null,
  country text not null default 'Nigeria',
  state text, city text, street text,
  delivery_method text, delivery_name text,
  delivery_fee integer not null default 0,
  subtotal integer not null,
  total integer not null,
  currency text not null default 'NGN',
  channel text,                                     -- card / bank_transfer
  marketing boolean not null default false,
  status text not null default 'pending' check (status in
    ('pending','paid','confirmed','in_production','ready','shipped','delivered','cancelled','refunded','failed')),
  paid_at timestamptz,
  tracking text,
  admin_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists orders_email_idx on public.orders(lower(email));
create index if not exists orders_status_idx on public.orders(status, created_at desc);

create table if not exists public.order_items (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  name text not null,
  collection text,
  image text,
  colour text,
  size text,                                        -- XS..XL or "My measurement"
  measurements jsonb,
  unit_price integer not null,
  qty integer not null check (qty between 1 and 20),
  made_to_order boolean not null default false,
  lead_time text
);
create index if not exists order_items_order_idx on public.order_items(order_id);

-- ---------- Content, messages, customers, analytics ----------
create table if not exists public.site_content (
  key text primary key,          -- home, story, contact, shop, policies, confirmed, waitlist, settings
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.inquiries (
  id bigint generated always as identity primary key,
  full_name text not null,
  email text not null,
  piece text,
  message text not null,
  status text not null default 'new' check (status in ('new','replied','closed')),
  created_at timestamptz not null default now()
);

create table if not exists public.subscribers (
  email text primary key,
  source text,
  subscribed boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  whatsapp text,
  marketing boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  full_name text not null,
  country text not null default 'Nigeria',
  state text, city text, street text not null,
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.events (
  id bigint generated always as identity primary key,
  type text not null,
  path text,
  product_id uuid,
  session text,
  created_at timestamptz not null default now()
);
create index if not exists events_time_idx on public.events(created_at desc);

-- keep updated_at fresh
create or replace function public.touch() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists products_touch on public.products;
create trigger products_touch before update on public.products for each row execute function public.touch();
drop trigger if exists orders_touch on public.orders;
create trigger orders_touch before update on public.orders for each row execute function public.touch();
drop trigger if exists content_touch on public.site_content;
create trigger content_touch before update on public.site_content for each row execute function public.touch();

-- Shop-page tabs: the design shows All pieces + three collections. Others still appear in the homepage carousel.
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'collections' and column_name = 'shop_tab') then
    alter table public.collections add column shop_tab boolean not null default false;
    update public.collections set shop_tab = true where slug in ('bespoke', 'ready-to-wear', 'mesh-accessories');
  end if;
end $$;

-- ---------- Row level security ----------
alter table public.collections enable row level security;
alter table public.products enable row level security;
alter table public.delivery_methods enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.site_content enable row level security;
alter table public.inquiries enable row level security;
alter table public.subscribers enable row level security;
alter table public.profiles enable row level security;
alter table public.addresses enable row level security;
alter table public.events enable row level security;

-- the admins table + is_admin() come from supabase.sql (waitlist). Admins may also manage the admin list.
drop policy if exists "admins manage admins" on public.admins;
create policy "admins manage admins" on public.admins for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "admins read waitlist" on public.waitlist;
create policy "admins read waitlist" on public.waitlist for select to authenticated using (public.is_admin());
drop policy if exists "admins delete waitlist" on public.waitlist;
create policy "admins delete waitlist" on public.waitlist for delete to authenticated using (public.is_admin());

do $$ declare t text; begin
  foreach t in array array['collections','products','delivery_methods','orders','order_items','site_content','inquiries','subscribers','events'] loop
    execute format('drop policy if exists "admin all" on public.%I', t);
    execute format('create policy "admin all" on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t);
  end loop;
end $$;

drop policy if exists "public read" on public.collections;
create policy "public read" on public.collections for select using (true);
drop policy if exists "public read active" on public.products;
create policy "public read active" on public.products for select using (status = 'active');
drop policy if exists "public read active" on public.delivery_methods;
create policy "public read active" on public.delivery_methods for select using (active);
drop policy if exists "public read" on public.site_content;
create policy "public read" on public.site_content for select using (true);

-- customers see their own orders (signed in with the same email they used at checkout)
drop policy if exists "own orders" on public.orders;
create policy "own orders" on public.orders for select to authenticated
  using (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));
drop policy if exists "own order items" on public.order_items;
create policy "own order items" on public.order_items for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id and lower(o.email) = lower(coalesce(auth.jwt() ->> 'email', ''))));

drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "admin read profiles" on public.profiles;
create policy "admin read profiles" on public.profiles for select to authenticated using (public.is_admin());
drop policy if exists "own addresses" on public.addresses;
create policy "own addresses" on public.addresses for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------- API access ----------
-- Since 30 Oct 2026 Supabase no longer exposes new tables to the website automatically (all projects).
-- These grants switch them on. Row level security above still decides which rows each person can see or change.
grant usage on schema public to anon, authenticated, service_role;
grant select on public.collections, public.products, public.delivery_methods, public.site_content to anon;
grant select, insert, update, delete on
  public.collections, public.products, public.delivery_methods, public.site_content,
  public.orders, public.order_items, public.inquiries, public.subscribers,
  public.profiles, public.addresses, public.events, public.admins, public.waitlist
  to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
grant execute on function public.is_admin() to anon, authenticated;

-- ---------- Public functions (the only way anonymous visitors can write) ----------
create or replace function public.send_inquiry(p_name text, p_email text, p_piece text, p_message text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if length(trim(coalesce(p_name,''))) < 2 or coalesce(p_email,'') !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     or length(trim(coalesce(p_message,''))) < 2 or length(p_message) > 4000 then
    raise exception 'invalid details';
  end if;
  -- simple flood guard: max 5 messages per email per hour
  if (select count(*) from inquiries where lower(email) = lower(trim(p_email)) and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'too many messages';
  end if;
  insert into inquiries (full_name, email, piece, message)
  values (trim(p_name), lower(trim(p_email)), nullif(trim(coalesce(p_piece,'')), ''), trim(p_message));
end $$;

create or replace function public.subscribe(p_email text, p_source text default 'newsletter')
returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce(p_email,'') !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'invalid email'; end if;
  insert into subscribers (email, source) values (lower(trim(p_email)), left(p_source, 40))
  on conflict (email) do update set subscribed = true;
end $$;

create or replace function public.set_marketing(p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_email text := lower(auth.jwt() ->> 'email');
begin
  if auth.uid() is null or v_email is null then raise exception 'not signed in'; end if;
  insert into profiles (user_id, marketing) values (auth.uid(), p_on)
  on conflict (user_id) do update set marketing = excluded.marketing;
  insert into subscribers (email, source, subscribed) values (v_email, 'account', p_on)
  on conflict (email) do update set subscribed = excluded.subscribed;
end $$;

create or replace function public.track(p_type text, p_path text default null, p_product uuid default null, p_session text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_type not in ('page_view','product_view','add_to_bag','begin_checkout','purchase','search','favourite') then return; end if;
  insert into events (type, path, product_id, session) values (p_type, left(p_path, 200), p_product, left(p_session, 64));
end $$;

grant execute on function public.send_inquiry, public.subscribe, public.track to anon, authenticated;
grant execute on function public.set_marketing to authenticated;

-- ---------- Payment settlement (only the Edge Functions may call this) ----------
create or replace function public.mark_order_paid(p_reference text, p_amount_kobo bigint, p_channel text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_total int;
begin
  select id, total into v_id, v_total from orders where reference = p_reference and status in ('pending','failed') for update;
  if v_id is null then return false; end if;                 -- unknown or already settled: do nothing
  if p_amount_kobo < v_total::bigint * 100 then raise exception 'amount mismatch'; end if;
  update orders set status = 'paid', paid_at = now(), channel = coalesce(p_channel, channel) where id = v_id;
  update products p set stock = greatest(p.stock - i.qty, 0)
    from order_items i where i.order_id = v_id and i.product_id = p.id and p.stock is not null and not i.made_to_order;
  if (select marketing from orders where id = v_id) then
    insert into subscribers (email, source) select lower(email), 'checkout' from orders where id = v_id
    on conflict (email) do update set subscribed = true;
  end if;
  return true;
end $$;
revoke execute on function public.mark_order_paid from public, anon, authenticated;
grant execute on function public.mark_order_paid to service_role;

-- ---------- Analytics for the admin Overview ----------
create or replace function public.admin_stats(p_days int default 30)
returns jsonb language plpgsql security definer set search_path = public as $$
declare since timestamptz := now() - make_interval(days => greatest(p_days, 1)); r jsonb;
begin
  if not is_admin() then raise exception 'not allowed'; end if;
  with paid as (
    select * from orders where status not in ('pending','failed','cancelled','refunded') and paid_at >= since
  )
  select jsonb_build_object(
    'revenue', coalesce((select sum(total) from paid), 0),
    'orders', (select count(*) from paid),
    'aov', coalesce((select round(avg(total)) from paid), 0),
    'to_fulfil', (select count(*) from orders where status in ('paid','confirmed','in_production','ready')),
    'visitors', (select count(distinct session) from events where type = 'page_view' and created_at >= since),
    'page_views', (select count(*) from events where type = 'page_view' and created_at >= since),
    'funnel', jsonb_build_object(
      'product_view', (select count(distinct session) from events where type = 'product_view' and created_at >= since),
      'add_to_bag', (select count(distinct session) from events where type = 'add_to_bag' and created_at >= since),
      'begin_checkout', (select count(distinct session) from events where type = 'begin_checkout' and created_at >= since),
      'purchase', (select count(distinct session) from events where type = 'purchase' and created_at >= since)),
    'daily', coalesce((select jsonb_agg(d order by d->>'day') from (
        select jsonb_build_object('day', to_char(g::date, 'YYYY-MM-DD'),
          'revenue', coalesce((select sum(total) from paid where paid_at::date = g::date), 0),
          'orders', (select count(*) from paid where paid_at::date = g::date),
          'visitors', (select count(distinct session) from events where type = 'page_view' and created_at::date = g::date)) d
        from generate_series(since::date, now()::date, interval '1 day') g) x), '[]'::jsonb),
    'top_products', coalesce((select jsonb_agg(t) from (
        select i.name, sum(i.qty) as qty, sum(i.qty * i.unit_price) as revenue
        from order_items i join paid o on o.id = i.order_id group by i.name order by revenue desc limit 5) t), '[]'::jsonb),
    'most_viewed', coalesce((select jsonb_agg(t) from (
        select p.name, count(*) as views from events e join products p on p.id = e.product_id
        where e.type = 'product_view' and e.created_at >= since group by p.name order by views desc limit 5) t), '[]'::jsonb),
    'low_stock', coalesce((select jsonb_agg(t) from (
        select name, stock from products where status = 'active' and not made_to_order and stock is not null and stock <= 3 order by stock) t), '[]'::jsonb),
    'waitlist_total', (select count(*) from waitlist),
    'waitlist_new', (select count(*) from waitlist where created_at >= since),
    'subscribers', (select count(*) from subscribers where subscribed),
    'inquiries_new', (select count(*) from inquiries where status = 'new')
  ) into r;
  return r;
end $$;
grant execute on function public.admin_stats to authenticated;

-- ---------- Image storage (admin uploads, public read) ----------
insert into storage.buckets (id, name, public) values ('media', 'media', true) on conflict (id) do nothing;
drop policy if exists "media public read" on storage.objects;
create policy "media public read" on storage.objects for select using (bucket_id = 'media');
drop policy if exists "media admin write" on storage.objects;
create policy "media admin write" on storage.objects for insert to authenticated with check (bucket_id = 'media' and public.is_admin());
drop policy if exists "media admin update" on storage.objects;
create policy "media admin update" on storage.objects for update to authenticated using (bucket_id = 'media' and public.is_admin());
drop policy if exists "media admin delete" on storage.objects;
create policy "media admin delete" on storage.objects for delete to authenticated using (bucket_id = 'media' and public.is_admin());

-- ---------- Order journey (customer tracking page) ----------
-- "Cloth confirmed" step, the time each step was reached, and an estimated dispatch window set in the admin.
alter table public.orders add column if not exists status_times jsonb not null default '{}'::jsonb;
alter table public.orders add column if not exists dispatch_from date;
alter table public.orders add column if not exists dispatch_to date;
alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders add constraint orders_status_check check (status in
  ('pending','paid','confirmed','in_production','ready','shipped','delivered','cancelled','refunded','failed'));

create or replace function public.orders_stamp_status() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    new.status_times := coalesce(new.status_times, '{}'::jsonb) || jsonb_build_object(new.status, now());
  end if;
  return new;
end $$;
drop trigger if exists orders_stamp_status on public.orders;
create trigger orders_stamp_status before insert or update of status on public.orders
  for each row execute function public.orders_stamp_status();

-- Orders paid before this existed: record when they were paid
update public.orders set status_times = status_times || jsonb_build_object('paid', paid_at)
  where paid_at is not null and not (status_times ? 'paid');

-- ---------- Symbol colours and fabric-only pieces ----------
-- Symbol colours: a second, required choice with its own name (e.g. the lion head on Odogwu).
-- Fabric only: no sizes or measurements; a fabric details table is shown instead.
alter table public.products add column if not exists accents_enabled boolean not null default false;
alter table public.products add column if not exists accent_label text;
alter table public.products add column if not exists accents jsonb not null default '[]'::jsonb;
alter table public.products add column if not exists fabric_only boolean not null default false;
alter table public.products add column if not exists fabric_details jsonb not null default '[]'::jsonb;
alter table public.order_items add column if not exists accent text;
alter table public.order_items add column if not exists accent_label text;
-- Guard rails the admin cannot save around
alter table public.products drop constraint if exists products_accents_ok;
alter table public.products add constraint products_accents_ok check (
  not accents_enabled or (jsonb_array_length(accents) > 0 and length(trim(coalesce(accent_label, ''))) > 0));
update public.products set sizes = '{}', custom_measure = false where fabric_only and (custom_measure or cardinality(sizes) > 0);
alter table public.products drop constraint if exists products_fabric_ok;
alter table public.products add constraint products_fabric_ok check (
  not fabric_only or (not custom_measure and cardinality(sizes) = 0));

-- ---------- Starter data (edit everything from /admin) ----------
insert into public.collections (slug, name, tagline, badge, image_url, sort, shop_tab) values
  ('bespoke', 'Bespoke', 'One-of-one forms, made after your order is confirmed.', 'Made for you', '/seed/loom.jpg', 1, true),
  ('ready-to-wear', 'Ready-to-Wear', 'Considered pieces available now for quick dispatch.', 'In stock', '/seed/hat.jpg', 2, true),
  ('mesh-accessories', 'Mesh & Accessories', 'Finishing pieces, ready for delivery without the wait.', 'In stock', '/seed/mesh.jpg', 3, true)
on conflict (slug) do nothing;

-- PLACEHOLDER FEES: change them in /admin > Delivery before you go live
insert into public.delivery_methods (id, name, description, fee, international, sort) values
  ('lagos', 'Within Lagos', '2-3 working days', 5000, false, 1),
  ('nigeria', 'Within Nigeria', '3-6 working days', 10000, false, 2),
  ('international', 'International', '6-10 working days', 60000, true, 3)
on conflict (id) do nothing;

-- Sample pieces are saved as DRAFT so nothing fake goes live. Edit, add photos and prices, then Publish in /admin.
insert into public.products (slug, name, collection, tagline, description, price, made_to_order, stock, lead_time, colours, sizes, custom_measure, images, featured, status, sort) values
  ('nne-column-dress', 'Nne Column Dress', 'bespoke', 'One-of-one forms, made after your order is confirmed.',
   'A softened column shape interrupted by a handwoven Akwete panel. Each pattern placement is singular to the cloth.',
   0, true, null, '4 weeks',
   '[{"name":"Ivory","hex":"#EAE5D1"},{"name":"Ink black","hex":"#161616"},{"name":"Oxblood","hex":"#5C1A14"},{"name":"Royal blue","hex":"#1B4A9A"},{"name":"Gold","hex":"#B48A2A"},{"name":"Forest green","hex":"#2B4A36"},{"name":"Navy blue","hex":"#0E1531"}]',
   '{XS,S,M,L,XL}', true, '{/hero.png,/seed/nne-full.jpg}', true, 'draft', 1),
  ('udo-woven-jacket', 'Udo Woven Jacket', 'ready-to-wear', 'Considered pieces available now for quick dispatch.',
   'A cropped jacket cut from handwoven Akwete, lined and finished for everyday wear.',
   0, false, 5, '1-2 working days',
   '[{"name":"Oxblood","hex":"#5C1A14"},{"name":"Ink black","hex":"#161616"}]',
   '{XS,S,M,L,XL}', false, '{/seed/hat.jpg,/seed/udo2.jpg}', true, 'draft', 2),
  ('oma-mesh-carryall', 'Oma Mesh Carryall', 'mesh-accessories', 'Finishing pieces, ready for delivery without the wait.',
   'A woven mesh accessory in carnival colour, finished by hand.',
   0, false, 3, '1-2 working days', '[]', '{}', false, '{/seed/mesh2.jpg,/seed/mesh.jpg}', true, 'draft', 3)
on conflict (slug) do nothing;

-- Tell the website API about new columns straight away
notify pgrst, 'reload schema';
