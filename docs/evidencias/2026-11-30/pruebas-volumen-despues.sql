-- H11 · Medición DESPUÉS de la actualización 001, con los mismos datos y consultas.
\pset tuples_only on
\pset format unaligned
\set VERBOSITY terse

ANALYZE;
\echo
\echo '-- H11 · DESPUÉS: índices de la actualización 001'
SELECT verificacion.medir(etiqueta, sql) FROM verificacion.consultas ORDER BY orden;
SELECT verificacion.medir_insercion(5000);

\echo
\echo '-- H11 · Índices que quedan en las tablas medidas (sin llaves primarias)'
SELECT '   ' || tablename || ': ' || indexname || ' (' || substring(indexdef FROM 'USING [a-z]+ \(([^)]*)\)') || ')'
       || CASE WHEN indexdef LIKE '% WHERE %' THEN ' solo filas con ' || substring(indexdef FROM ' WHERE \((.*)\)$') ELSE '' END
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename IN ('publicaciones', 'pedidos', 'detalle_pedido', 'lotes_perecederos', 'zonas_cobertura', 'usuarios')
  AND indexname NOT LIKE '%_pkey'
ORDER BY tablename, indexname;
