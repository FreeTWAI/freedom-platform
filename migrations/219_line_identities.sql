ALTER TABLE member_login_identities DROP CONSTRAINT member_login_identities_provider_check;
ALTER TABLE member_login_identities ADD CONSTRAINT member_login_identities_provider_check CHECK (provider IN ('google','line'));

CREATE TABLE line_webhook_events (
  event_id text PRIMARY KEY,
  received_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS line_webhook_events_received_at_idx ON line_webhook_events (received_at);
