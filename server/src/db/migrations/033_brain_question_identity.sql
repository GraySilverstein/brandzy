-- 033: remember which question the Brain asked last.
--
-- Without the question id the Brain can only match a reply by its prose, which
-- breaks the moment a user switches language. Storing the id (alongside the
-- prose) means an answer can be attributed to the exact question that produced
-- it, so a correction lands on the right fact and a language switch keeps the
-- conversation's place.

ALTER TABLE brain_turns ADD COLUMN next_question_id TEXT;

-- Answers already given, so the Brain can prove it does not re-ask them.
CREATE INDEX IF NOT EXISTS idx_brain_turns_question ON brain_turns(organization_id, next_question_id);
