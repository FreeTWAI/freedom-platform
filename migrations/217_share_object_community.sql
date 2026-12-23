CREATE TABLE share_group_members (
  share_id uuid NOT NULL, community_id uuid NOT NULL, user_id uuid NOT NULL REFERENCES users,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','left')),
  joined_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (share_id, user_id),
  FOREIGN KEY (share_id, community_id) REFERENCES shares(share_id, community_id)
);
CREATE INDEX share_group_members_active ON share_group_members(share_id, joined_at, user_id) WHERE state='active';
CREATE TABLE share_forum_posts (
  post_id uuid PRIMARY KEY, share_id uuid NOT NULL, community_id uuid NOT NULL,
  parent_post_id uuid REFERENCES share_forum_posts,          -- NULL = topic, else a reply to that topic
  author_user_id uuid NOT NULL REFERENCES users,
  title text, body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz, removed_by_user_id uuid REFERENCES users,
  FOREIGN KEY (share_id, community_id) REFERENCES shares(share_id, community_id),
  CHECK ((parent_post_id IS NULL) = (title IS NOT NULL)),
  CHECK (title IS NULL OR char_length(title) BETWEEN 1 AND 120),
  CHECK (char_length(body) BETWEEN 1 AND 6000),
  CHECK ((removed_at IS NULL) = (removed_by_user_id IS NULL))
);
CREATE INDEX share_forum_topics ON share_forum_posts(share_id, created_at DESC, post_id) WHERE parent_post_id IS NULL;
CREATE INDEX share_forum_replies ON share_forum_posts(parent_post_id, created_at, post_id) WHERE parent_post_id IS NOT NULL;
CREATE INDEX share_forum_author_day ON share_forum_posts(author_user_id, created_at);
