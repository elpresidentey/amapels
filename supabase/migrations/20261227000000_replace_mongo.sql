-- Replace MongoDB-backed journal posts and customer sign-in challenges with
-- Supabase tables. Safe to re-run: every statement is idempotent.
--
-- 1. blog_posts              — replaces the Mongo `blogposts` collection
-- 2. customer_login_challenges — replaces the Mongo `customerloginchallenges`
--                                collection (ephemeral one-time codes)

-- ---------------------------------------------------------------------------
-- 1. Journal posts
-- ---------------------------------------------------------------------------
create table if not exists public.blog_posts (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  slug text not null unique,
  content text not null,
  excerpt text not null default '',
  author text not null default 'AMAPELS',
  category text not null default 'News',
  image text not null default '',
  tags text[] not null default '{}',
  published boolean not null default false,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.blog_posts is
  'Journal posts. RLS is enabled with no anon policies; server routes use the service role key.';
comment on column public.blog_posts.slug is
  'URL-safe unique slug; /journal/<slug> URLs stay stable across migrations.';

create index if not exists blog_posts_published_idx
  on public.blog_posts (published, published_at desc, created_at desc);
create index if not exists blog_posts_category_idx
  on public.blog_posts (category);

-- Fill published_at when a post is first published (matches the old Mongoose hook).
create or replace function public.blog_posts_set_published_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.published and new.published_at is null then
    new.published_at = now();
  end if;
  return new;
end;
$$;

drop trigger if exists blog_posts_set_published_at on public.blog_posts;
create trigger blog_posts_set_published_at
before insert or update on public.blog_posts
for each row execute function public.blog_posts_set_published_at();

create or replace function public.blog_posts_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists blog_posts_touch_updated_at on public.blog_posts;
create trigger blog_posts_touch_updated_at
before update on public.blog_posts
for each row execute function public.blog_posts_touch_updated_at();

-- ---------------------------------------------------------------------------
-- 2. Customer sign-in challenges (one-time email codes)
-- ---------------------------------------------------------------------------
create table if not exists public.customer_login_challenges (
  email text primary key,
  name text not null,
  code_hash text not null,
  attempts integer not null default 0 check (attempts >= 0),
  last_sent_at timestamptz not null default now(),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint customer_login_challenges_email_lowercase check (email = lower(email))
);

comment on table public.customer_login_challenges is
  'Short-lived hashed one-time codes for customer email sign-in. RLS is enabled with no anon policies; server routes use the service role key.';

create index if not exists customer_login_challenges_expires_idx
  on public.customer_login_challenges (expires_at);

-- ---------------------------------------------------------------------------
-- 3. Lock down new tables (service role only, same pattern as orders)
-- ---------------------------------------------------------------------------
alter table public.blog_posts enable row level security;
alter table public.customer_login_challenges enable row level security;

revoke all privileges on table public.blog_posts from anon, authenticated;
revoke all privileges on table public.customer_login_challenges from anon, authenticated;
