CREATE TABLE member_card_cases (
  case_id uuid PRIMARY KEY,
  community_id uuid NOT NULL REFERENCES communities(community_id) ON DELETE CASCADE,
  owner_user_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  request_hash text NOT NULL,
  requester_name text NOT NULL CHECK (char_length(requester_name) BETWEEN 1 AND 80),
  requester_email text NOT NULL CHECK (char_length(requester_email) BETWEEN 3 AND 200),
  message text NOT NULL CHECK (char_length(message) BETWEEN 10 AND 3000),
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','closed')),
  notification_status text NOT NULL CHECK (notification_status IN ('pending','sent','unavailable')),
  notification_attempts integer NOT NULL DEFAULT 0,
  notification_after timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX member_card_cases_owner ON member_card_cases(owner_user_id,created_at DESC,case_id);
CREATE INDEX member_card_cases_delivery ON member_card_cases(notification_after) WHERE notification_status='pending';
