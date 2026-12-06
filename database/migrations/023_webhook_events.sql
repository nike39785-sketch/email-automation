create table if not exists public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'brevo',
  provider_event_id text not null,
  event_type text not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  processing_error text,
  payload jsonb not null default '{}'::jsonb,
  unique (provider, provider_event_id)
);
