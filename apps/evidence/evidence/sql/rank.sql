WITH terms AS (
    SELECT websearch_to_tsquery('english', %(words)s) AS q,
           websearch_to_tsquery('english', nullif(%(focus)s,'')) AS focus,
           websearch_to_tsquery('english', nullif(%(concepts)s,'')) AS concepts
), lexical AS (
    SELECT id, row_number() OVER (ORDER BY
        (coalesce(lexemes @@ focus,false)::int + coalesce(lexemes @@ concepts,false)::int) DESC,
        coalesce(lexemes @@ focus,false) DESC,
        ts_rank_cd(lexemes, q, 2) DESC, id) AS r
    FROM kb.passages, terms
    WHERE version = %(version)s AND lexemes @@ q
    ORDER BY r LIMIT 30
), dense AS (
    SELECT id, row_number() OVER (ORDER BY embedding <=> %(embedding)s::vector, id) AS r
    FROM kb.passages
    WHERE version = %(version)s
    ORDER BY r LIMIT 30
)
SELECT p.id, source_id, anchor, passage, lexical.r, dense.r
FROM dense FULL JOIN lexical USING (id)
JOIN kb.passages p ON p.id = coalesce(dense.id, lexical.id) AND p.version = %(version)s
ORDER BY p.id
