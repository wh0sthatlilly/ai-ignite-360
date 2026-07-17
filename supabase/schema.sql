-- supabase/schema.sql
-- AI Ignite 360 core tables. Run via Supabase CLI (see SETUP_POWERSHELL.md).

create table if not exists profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  first_name text not null,
  last_name text not null,
  email text unique not null,
  referral_opt_in boolean default false,
  referral_code text unique,
  created_at timestamptz default now()
);

create table if not exists payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references profiles(id) on delete cascade,
  amount_gbp numeric not null default 20,
  status text not null check (status in ('pending','confirmed','failed','refunded')),
  paystack_reference text unique,
  created_at timestamptz default now()
);

create table if not exists referrals (
  id uuid primary key default gen_random_uuid(),
  referrer_id uuid references profiles(id) on delete cascade,
  referred_user_id uuid references profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','paid','refunded','failed')),
  created_at timestamptz default now(),
  paid_at timestamptz,
  unique (referred_user_id) -- one referral credit per new user, prevents double-counting
);

-- Wallet only ever changes via server-side functions/webhooks, never direct client writes.
create table if not exists wallets (
  user_id uuid primary key references profiles(id) on delete cascade,
  balance_gbp numeric not null default 0,
  updated_at timestamptz default now()
);

create table if not exists reward_tiers_unlocked (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references profiles(id) on delete cascade,
  tier_id text not null, -- matches RewardTier.id in lib/referrals.ts
  unlocked_at timestamptz default now(),
  unique (user_id, tier_id)
);

-- View: paid referral count per user (source of truth for tier logic)
create or replace view paid_referral_counts as
select referrer_id as user_id, count(*) as paid_count
from referrals
where status = 'paid'
group by referrer_id;

-- Row Level Security
alter table profiles enable row level security;
alter table payments enable row level security;
alter table referrals enable row level security;
alter table wallets enable row level security;
alter table reward_tiers_unlocked enable row level security;

create policy "Users read own profile" on profiles for select using (auth.uid() = id);
create policy "Users read own payments" on payments for select using (auth.uid() = user_id);
create policy "Users read own referrals" on referrals for select using (auth.uid() = referrer_id);
create policy "Users read own wallet" on wallets for select using (auth.uid() = user_id);
create policy "Users read own tiers" on reward_tiers_unlocked for select using (auth.uid() = user_id);

-- Called by the Paystack webhook (service role only) to credit a referral reward.
-- Using a function keeps balance updates atomic and stops race conditions
-- if two webhook events land at nearly the same time.
create or replace function increment_wallet_balance(target_user_id uuid, amount numeric)
returns void as $$
begin
  insert into wallets (user_id, balance_gbp, updated_at)
  values (target_user_id, amount, now())
  on conflict (user_id)
  do update set balance_gbp = wallets.balance_gbp + amount, updated_at = now();
end;
$$ language plpgsql security definer;

-- Note: inserts/updates to payments, referrals, wallets, reward_tiers_unlocked
-- should go through a service-role server function (Stripe webhook handler),
-- never directly from the client. This is what stops users from faking
-- paid referrals to unlock the £15 credit early.
