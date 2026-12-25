-- Catalog listing only. The author hosts the source and course demo.
INSERT INTO skill_publications(book_id) VALUES ('training-system') ON CONFLICT DO NOTHING;
