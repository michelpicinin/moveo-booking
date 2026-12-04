-- MOVEO yoga booking schema. Idempotent: safe to run on every deploy.
create extension if not exists pgcrypto;

create table if not exists classes (
  id           uuid primary key default gen_random_uuid(),
  title        text not null,
  instructor   text not null,
  starts_at    timestamptz not null,
  duration_min int not null default 60 check (duration_min > 0),
  capacity     int not null check (capacity > 0),
  location     text not null default 'MOVEO Belair',
  cancelled    boolean not null default false,
  created_at   timestamptz not null default now()
);
create index if not exists classes_starts_at on classes (starts_at);

create table if not exists customers (
  id         uuid primary key default gen_random_uuid(),
  email      text,            -- null for walk-ins who give no email
  name       text not null,
  created_at timestamptz not null default now()
);
create unique index if not exists customers_email on customers (lower(email));

-- 10-session cards
create table if not exists cards (
  id                uuid primary key default gen_random_uuid(),
  code              text not null unique,
  customer_id       uuid not null references customers(id),
  credits_total     int not null,
  credits_used      int not null default 0,
  status            text not null default 'pending' check (status in ('pending','active','expired_checkout','refunded')),
  amount_cents      int not null,
  expires_at        timestamptz,
  checkout_ref      text unique,
  payment_ref       text,
  created_at        timestamptz not null default now(),
  activated_at      timestamptz,
  check (credits_used >= 0 and credits_used <= credits_total)
);

create table if not exists bookings (
  id               uuid primary key default gen_random_uuid(),
  code             text not null unique,
  class_id         uuid not null references classes(id),
  customer_id      uuid not null references customers(id),
  status           text not null check (status in ('pending','confirmed','cancelled','expired')),
  kind             text not null check (kind in ('dropin','card','walkin','trial')),
  card_id          uuid references cards(id),
  amount_cents     int not null default 0,
  checkout_ref     text,
  payment_ref      text,
  hold_expires_at  timestamptz,
  checked_in_at    timestamptz,
  refunded         boolean not null default false,
  created_at       timestamptz not null default now(),
  cancelled_at     timestamptz
);
create index if not exists bookings_class on bookings (class_id);
create index if not exists bookings_checkout on bookings (checkout_ref);
-- one live booking per person per class
create unique index if not exists bookings_one_per_person
  on bookings (class_id, customer_id) where status in ('pending','confirmed');

-- v0.2: free trial class (upgrade existing databases)
alter table bookings drop constraint if exists bookings_kind_check;
alter table bookings add constraint bookings_kind_check check (kind in ('dropin','card','walkin','trial'));

-- v0.3: how a walk-in paid at the studio (card terminal or cash)
alter table bookings add column if not exists onsite_payment text
  check (onsite_payment in ('card','cash'));

create table if not exists processed_events (
  id         text primary key,
  created_at timestamptz not null default now()
);

-- v0.4: massages & facial treatments (one-to-one appointments with a therapist)
create table if not exists treatments (
  id           uuid primary key default gen_random_uuid(),
  slug         text not null unique,
  category     text not null check (category in ('massage','facial')),
  name         jsonb not null,                  -- {"en": "...", "fr": "...", "de": "..."}
  description  jsonb not null default '{}'::jsonb,
  duration_min int not null check (duration_min > 0),
  buffer_min   int not null default 15 check (buffer_min >= 0),  -- cleanup time after, not bookable
  price_cents  int not null check (price_cents >= 0),
  active       boolean not null default true,
  sort         int not null default 0,
  created_at   timestamptz not null default now()
);

create table if not exists practitioners (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  bio        jsonb not null default '{}'::jsonb,
  active     boolean not null default true,
  sort       int not null default 0,
  created_at timestamptz not null default now()
);

-- Which therapist offers which treatment
create table if not exists practitioner_treatments (
  practitioner_id uuid not null references practitioners(id) on delete cascade,
  treatment_id    uuid not null references treatments(id) on delete cascade,
  primary key (practitioner_id, treatment_id)
);

-- Weekly working hours, wall-clock time in the studio's time zone. weekday: 1 = Monday … 7 = Sunday
create table if not exists practitioner_hours (
  id              uuid primary key default gen_random_uuid(),
  practitioner_id uuid not null references practitioners(id) on delete cascade,
  weekday         int not null check (weekday between 1 and 7),
  start_time      time not null,
  end_time        time not null,
  check (end_time > start_time)
);
create index if not exists practitioner_hours_p on practitioner_hours (practitioner_id, weekday);

-- Holidays, breaks, physio patients booked elsewhere…
create table if not exists practitioner_time_off (
  id              uuid primary key default gen_random_uuid(),
  practitioner_id uuid not null references practitioners(id) on delete cascade,
  starts_at       timestamptz not null,
  ends_at         timestamptz not null,
  note            text,
  created_at      timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index if not exists practitioner_time_off_p on practitioner_time_off (practitioner_id, starts_at);

create table if not exists appointments (
  id              uuid primary key default gen_random_uuid(),
  code            text not null unique,
  treatment_id    uuid not null references treatments(id),
  practitioner_id uuid not null references practitioners(id),
  customer_id     uuid not null references customers(id),
  starts_at       timestamptz not null,
  ends_at         timestamptz not null,
  blocks_until    timestamptz not null,           -- ends_at + cleanup buffer
  status          text not null check (status in ('pending','confirmed','cancelled','expired')),
  payment_mode    text not null check (payment_mode in ('online','onsite')),
  amount_cents    int not null,
  checkout_ref    text,
  payment_ref     text,
  hold_expires_at timestamptz,
  onsite_payment  text check (onsite_payment in ('card','cash')),
  paid_at         timestamptz,
  arrived_at      timestamptz,
  refunded        boolean not null default false,
  phone           text,
  notes           text,
  created_at      timestamptz not null default now(),
  cancelled_at    timestamptz,
  check (ends_at > starts_at and blocks_until >= ends_at)
);
create index if not exists appointments_practitioner on appointments (practitioner_id, starts_at);
create index if not exists appointments_checkout on appointments (checkout_ref);
create index if not exists appointments_starts on appointments (starts_at);
