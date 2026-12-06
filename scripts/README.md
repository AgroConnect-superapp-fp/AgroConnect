# Scripts operativos — AgroConnect

Herramientas de auditoría, trazabilidad y verificación. Se versionan desde el
2026-11-02 para que los hallazgos sean reproducibles y revisables en PR.

| Script | Propósito | Uso |
|---|---|---|
| `security-audit.mjs` | Gate de seguridad: bloquea critical y high fuera de la allowlist (las moderate/low solo se reportan) | `node scripts/security-audit.mjs api` |
| `diagnose-production.mjs` | Diagnóstico de producción: Vercel, liveness, readiness, CORS, CSRF, login y DNS de Supabase | `npm run diagnose:prod` |
| `notion-add-jira-note.mjs` | Insertó en el root de Notion la nota del 2026-11-02 sobre Jira suspendido. Ya no aplica: Jira está operativo y el script volvería a escribir esa nota | solo histórico; no ejecutar |
| `build_traceability_matrix.py` | Genera las matrices RF↔CU↔HU | `python3 scripts/build_traceability_matrix.py` |
| `normalize_moscow.py` | Normaliza prioridades MoSCoW en Notion | requiere `NOTION_AGROCONNECT_TOKEN` |
| `update_notion_modules.py` | Sincroniza los 17 módulos con Notion | requiere `NOTION_AGROCONNECT_TOKEN` |
| `notion_cleanup.py` | Limpieza de páginas/duplicados en Notion | requiere `NOTION_AGROCONNECT_TOKEN` |
| `jira_client.py` | Cliente mínimo de Jira Cloud (API v3: búsqueda JQL y lectura de incidencias) | requiere `JIRA_*` |
| `fix-property-images.sql` | Curación de imágenes del marketplace (PT-EVD-01) | `psql "$DATABASE_URL" -f ...` |
| `audit-admin-users.sql` | Revisa cuentas administradoras creadas en la ventana expuesta | `psql "$DATABASE_URL" -f ...` |
| `verify-supabase-rls.sql` | Verifica RLS y privilegios en Supabase | `psql "$SUPABASE_DATABASE_URL" -f ...` |
| `adapt-identity-use-cases.mjs` | Adaptación puntual de casos de uso (migración) | solo histórico |
| `evidence-session.mjs` | Evidencia de la sesión por cookies. **Obsoleto:** no verifica el correo (el login responde 403 hasta verificarlo) ni envía `X-Requested-With` (el API lo rechaza con 403) | no usar |

## Reglas

- Nunca escribir credenciales en los scripts ni en los argumentos: usar
  variables de entorno (`DATABASE_URL`, `NOTION_AGROCONNECT_TOKEN`, `JIRA_*`).
- Los scripts de escritura (`normalize_moscow.py`, `update_notion_modules.py`,
  `notion_cleanup.py`, `fix-property-images.sql`) requieren revisión humana
  antes de ejecutarse contra producción.
- Los scripts SQL de auditoría son de solo lectura por defecto; los `UPDATE`
  están comentados y deben habilitarse tras validar la lista.

## Base de datos local (Docker)

- `db-clean-install.sh`: crea `agroconnect_clean`, aplica las 13 migraciones Prisma y verifica estado.
- `db-backup.sh`: genera `backups/*.dump` con checksum SHA-256.
- `db-restore.sh backups/archivo.dump`: restaura en `agroconnect_restore_check` y verifica tablas.

Evidencia: `docs/evidencias/sql/clean-install-docker-2026-11-27.txt` y `docs/evidencias/sql/backup-restore-docker-2026-11-27.txt`.
