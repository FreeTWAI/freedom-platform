ALTER TABLE shares
  ADD COLUMN public_listed_at timestamptz NULL,
  ADD COLUMN listing_prompt_eligible boolean NOT NULL DEFAULT true;
ALTER TABLE users
  ADD COLUMN share_listing_prompt_decided_at timestamptz NULL;

CREATE INDEX shares_public_wall
  ON shares (community_id, created_at DESC, share_id DESC)
  WHERE state = 'published' AND public_listed_at IS NOT NULL;
