## Descripción

<!-- ¿Qué cambia y por qué? Contexto breve y enlace al issue/RF si aplica. -->

## Tipo de cambio

- [ ] `feat` — nueva funcionalidad
- [ ] `fix` — corrección de un defecto
- [ ] `docs` — documentación
- [ ] `chore` / `ci` / `build` — mantenimiento
- [ ] `refactor` / `perf` / `test`

## Trazabilidad (SENA)

- Módulo (M01..M17): <!-- p. ej. M02 -->
- RF / CU / HU relacionados: <!-- p. ej. RF-12 · CU#08 · HU-15 -->
- Jira (SCRUM-nn): <!-- p. ej. SCRUM-28 -->
- Evidencia (enlace o captura): <!-- prueba o resultado que respalda el cambio -->

## Verificación ejecutada

- [ ] Lint sin errores: `npm run lint -w @agroconnect/api` y `npm run lint -w agroconnect-frontend`
- [ ] Tipos sin errores: `npm run typecheck -w @agroconnect/api` y `npx tsc -b` (dentro de `frontend/`)
- [ ] Pruebas con cobertura (umbral ≥ 80 %): `npm run test:coverage -w @agroconnect/api` y `npm run test:coverage -w agroconnect-frontend`
- [ ] E2E (si aplica al cambio): `npm run test:e2e -w agroconnect-frontend`
- [ ] `npm audit --audit-level=critical` sin vulnerabilidades críticas

## Checklist

- [ ] Sin secretos ni datos sensibles en el diff (`.env` fuera de git)
- [ ] Cumple el `docs/SPEC.md` (stack, prohibiciones y convenciones)
- [ ] Cambio pequeño y revisable (o se justifica su tamaño)
- [ ] Documentación/README/CHANGELOG actualizados si aplica
- [ ] Capturas de pantalla incluidas si hay cambios visuales

## Revisión

- Revisores solicitados: <!-- usuarios de GitHub; matriz en CONTRIBUTING.md (Revisiones de código) -->
- [ ] Seguridad/autenticación/BD/contratos → 2 revisiones <!-- marcar si el cambio toca alguno de estos temas -->

> Cierre sugerido: `Closes #<issue>`
