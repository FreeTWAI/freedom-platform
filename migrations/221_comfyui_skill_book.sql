-- The public submission keeps its original publication and provenance.
INSERT INTO skill_publications(book_id) VALUES ('web-comfyui') ON CONFLICT DO NOTHING;
