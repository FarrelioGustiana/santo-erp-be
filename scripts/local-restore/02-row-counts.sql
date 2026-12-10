-- Prints "schema.table | rows" for every restored table, in the same format
-- as the backup's 00-row-counts.txt. Counts only; no row data is read out.
SELECT table_schema || '.' || table_name || ' | ' ||
       (xpath('/row/c/text()',
              query_to_xml(format('SELECT count(*) AS c FROM %I.%I', table_schema, table_name),
                           false, true, '')))[1]::text
FROM information_schema.tables
WHERE table_type = 'BASE TABLE'
  AND (table_schema = 'public' OR (table_schema = 'auth' AND table_name = 'users'))
ORDER BY 1;
