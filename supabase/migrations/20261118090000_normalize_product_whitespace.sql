-- Clean whitespace in product copy
--
-- Product descriptions were written with blank lines, trailing spaces and
-- occasional double spaces; some names also end with a space. This trims the
-- noise while keeping intentional paragraph breaks and bullet lists.
--
-- Safe to run more than once. Run it in the Supabase SQL editor.

WITH cleaned AS (
  SELECT
    id,
    btrim(regexp_replace(name, '\s+', ' ', 'g')) AS new_name,
    CASE
      WHEN description IS NULL THEN NULL
      ELSE btrim(
        regexp_replace(
          regexp_replace(
            regexp_replace(
              regexp_replace(description, E'\r\n?', E'\n', 'g'),
              '[ \t]+', ' ', 'g'
            ),
            E'[ \t]*\n[ \t]*', E'\n', 'g'
          ),
          E'\n{3,}', E'\n\n', 'g'
        ),
        E' \t\r\n'
      )
    END AS new_description
  FROM products
)
UPDATE products AS p
SET name = c.new_name,
    description = c.new_description
FROM cleaned AS c
WHERE p.id = c.id
  AND (
    p.name IS DISTINCT FROM c.new_name
    OR p.description IS DISTINCT FROM c.new_description
  );

-- Verification: both queries should return no rows.
SELECT id, name
FROM products
WHERE name <> btrim(name) OR name ~ '\s{2,}';

SELECT id, name
FROM products
WHERE description IS NOT NULL
  AND (
    description <> btrim(description)
    OR description ~ '[^\S\n]{2,}'
    OR description ~ E'\n{3,}'
    OR description ~ E'[ \t]+\n'
    OR description ~ E'\n[ \t]+'
  );
