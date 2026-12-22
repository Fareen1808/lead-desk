-- Preserve historical duplicate submission IDs for auditing.
CREATE TABLE lead_submission_id_conflicts (
  lead_id INTEGER PRIMARY KEY REFERENCES leads(id),
  submission_id TEXT NOT NULL,
  canonical_lead_id INTEGER NOT NULL REFERENCES leads(id)
);

INSERT INTO lead_submission_id_conflicts (
  lead_id,
  submission_id,
  canonical_lead_id
)
SELECT leads.id,
       leads.submission_id,
       duplicates.canonical_id
FROM leads
JOIN (
  SELECT submission_id, MIN(id) AS canonical_id
  FROM leads
  WHERE submission_id IS NOT NULL
  GROUP BY submission_id
  HAVING COUNT(*) > 1
) AS duplicates
ON leads.submission_id = duplicates.submission_id
WHERE leads.id <> duplicates.canonical_id;

-- Retain all lead records and their relationships.
UPDATE leads
SET submission_id = NULL
WHERE id IN (
  SELECT lead_id FROM lead_submission_id_conflicts
);

CREATE UNIQUE INDEX idx_leads_submission_id
ON leads(submission_id);