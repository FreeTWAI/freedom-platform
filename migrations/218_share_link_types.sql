ALTER TABLE shares ADD COLUMN link_type text;
ALTER TABLE shares ADD CONSTRAINT shares_link_type CHECK (link_type IS NULL OR (kind='link' AND link_type IN ('event','game','product')));

CREATE OR REPLACE FUNCTION shares_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'shares are retained'; END IF;
  IF ROW(NEW.share_id,NEW.community_id,NEW.kind,NEW.canonical_key,NEW.repo_id,NEW.ref_table,NEW.ref_id,NEW.first_sharer_user_id,NEW.created_at,NEW.link_type)
    IS DISTINCT FROM ROW(OLD.share_id,OLD.community_id,OLD.kind,OLD.canonical_key,OLD.repo_id,OLD.ref_table,OLD.ref_id,OLD.first_sharer_user_id,OLD.created_at,OLD.link_type)
    THEN RAISE EXCEPTION 'share identity is immutable'; END IF;
  RETURN NEW;
END $$;
