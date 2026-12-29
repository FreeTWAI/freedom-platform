-- Record the first catalog publication without changing any existing publication date.
INSERT INTO skill_publications(book_id) VALUES ('control-ai-chat') ON CONFLICT DO NOTHING;
