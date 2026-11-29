-- 011 — gender-aware agent personas & voice pairing
-- Adds a gender column to siddhi_employees, seeds the builtin Astha-Siddhi,
-- and pairs each with a gender-matched English voice (owner can override in Edit Bot).
ALTER TABLE siddhi_employees ADD COLUMN IF NOT EXISTS gender text NOT NULL DEFAULT 'neutral';

UPDATE siddhi_employees SET gender='male'    WHERE slug IN ('samyama','kalki','ishitva');
UPDATE siddhi_employees SET gender='female'  WHERE slug IN ('garima','laghima','prapti','prakamya','mahima','vashitva');
UPDATE siddhi_employees SET gender='neutral' WHERE slug IN ('anima');

UPDATE siddhi_employees SET voice_id='edge:en-IN-PrabhatNeural', voice_lang='en' WHERE slug IN ('samyama','kalki','ishitva');
UPDATE siddhi_employees SET voice_id='edge:en-IN-NeerjaNeural',  voice_lang='en' WHERE slug IN ('garima','laghima','prapti','prakamya','mahima','vashitva');
UPDATE siddhi_employees SET voice_id='edge:en-IN-PrabhatNeural', voice_lang='en' WHERE slug IN ('anima');
