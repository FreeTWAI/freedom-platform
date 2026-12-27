CREATE TABLE email_login_codes (
  flow_hash text PRIMARY KEY CHECK (flow_hash ~ '^[0-9a-f]{64}$'),
  email_hash text NOT NULL CHECK (email_hash ~ '^[0-9a-f]{64}$'),
  code_hash text NOT NULL CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  attempts smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT statement_timestamp() + interval '10 minutes',
  consumed_at timestamptz,
  CHECK (expires_at = created_at + interval '10 minutes'),
  CHECK (attempts < 5 OR consumed_at IS NOT NULL)
);
CREATE INDEX email_login_codes_expiry ON email_login_codes (expires_at, flow_hash);
