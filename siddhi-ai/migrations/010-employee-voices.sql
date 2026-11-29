-- 010 — per-employee voice assignment
ALTER TABLE siddhi_employees ADD COLUMN IF NOT EXISTS voice_id text NOT NULL DEFAULT 'edge:hi-IN-SwaraNeural';
ALTER TABLE siddhi_employees ADD COLUMN IF NOT EXISTS voice_lang text NOT NULL DEFAULT 'hi';

UPDATE siddhi_employees SET voice_id='edge:hi-IN-SwaraNeural', voice_lang='hi' WHERE slug IN ('samyama','garima');
UPDATE siddhi_employees SET voice_id='edge:en-IN-NeerjaNeural', voice_lang='en' WHERE slug IN ('anima','laghima','prapti');
UPDATE siddhi_employees SET voice_id='edge:hi-IN-MadhurNeural', voice_lang='hi' WHERE slug IN ('kalki','mahima');
UPDATE siddhi_employees SET voice_id='edge:hi-IN-SwaraNeural', voice_lang='hi' WHERE slug IN ('prakamya','ishitva');
UPDATE siddhi_employees SET voice_id='edge:en-IN-NeerjaNeural', voice_lang='en' WHERE slug IN ('vashitva');
