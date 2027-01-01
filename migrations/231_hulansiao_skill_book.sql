-- Record the first catalog publication without changing any existing publication date.
INSERT INTO skill_publications(book_id) VALUES ('hulansiao') ON CONFLICT DO NOTHING;
