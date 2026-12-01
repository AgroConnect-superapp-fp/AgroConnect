# ADR-028 — RPO, RTO y restauración de datos

- **Estado:** Aceptada; validada con el simulacro del 30/11/2026 (aprobación del Product Owner con la firma del informe de cierre de la auditoría)
- **Fecha:** 2026-11-26
- **Decisores:** DevOps, arquitectura, PO
- **Relacionado:** auditoría H16, ADR-026, `docs/runbook-despliegue-postgres.md`

## Contexto

La auditoría H16 exige RPO/RTO aprobados y una restauración coordinada. Existen runbooks de despliegue y recuperación, pero la restauración no se ha ensayado con datos reales en esta iteración.

## Decisión

Para el MVP se adoptan provisionalmente:

- **RPO:** 24 horas.
- **RTO:** 4 horas.
- **Retención:** 30 días de backups diarios.
- **Restauración:** ensayo trimestral en ambiente aislado, con verificación de filas, referencias y eventos.
- **Motores:** PostgreSQL/PostGIS; MongoDB solo si se activa el modelo comercial.

El RPO/RTO definitivo se revisa con el proveedor de infraestructura y el PO antes de usar datos reales.

## Consecuencias

- H16 no se cierra hasta que exista un acta de simulacro con tiempos y checksums.
- Si el proveedor no garantiza el RTO, se documenta la limitación y se ajusta el objetivo.
- La restauración de MongoDB se prueba por separado cuando exista.

## Evidencia

- `docs/runbook-despliegue-postgres.md` §8.
- `docs/runbook-recuperacion-supabase.md`.
- Simulacro del 30/11/2026 en ambiente aislado (`docs/evidencias/2026-11-30/verificacion-2026-11-30.log`, sección 9): respaldos de PostgreSQL (base y roles) y MongoDB tomados en momentos distintos, restauración de los dos motores, filas iguales en las 27 tablas, desfase de eventos detectado y corregido con `reconciliar-sync.sh --completo`, RTO medido de 11,6 s y 0 eventos perdidos.
- Respaldos programados cada 24 h con 30 días de retención: `docker-compose.staging.yml` (`staging-respaldo-pg` y `staging-respaldo-mongo`).
