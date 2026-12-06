# Runbook — migraciones de producción con GitHub Actions

**Objetivo:** aplicar las migraciones de Prisma a la base de producción desde un
workflow manual, con aprobación y sin guardar la clave de la base en el
repositorio ni en la máquina de nadie.

> Estado: 2026-12-05. Cubre el hallazgo D7 del barrido (las migraciones de
> producción eran manuales: `render.yaml` no define `preDeployCommand` en el plan
> gratuito y el CI solo migra la base de pruebas). El workflow es
> `.github/workflows/migrar-produccion.yml`, llamado **«Migrar producción (Prisma)»**.

Este documento no reemplaza a los otros runbooks:

- Primer aprovisionamiento de la base (rol, extensión PostGIS, schema): `docs/runbook-despliegue-postgres.md` §1.
- Recuperación si la base no responde: `docs/runbook-recuperacion-supabase.md`.
- Despliegue de frontend y API: `docs/despliegue.md`.

---

## 1. Qué hace el workflow

1. Exige que corra desde `main` y que exista el secreto `DATABASE_URL_MIGRACIONES`
   en el ambiente `production`. Si falta algo, termina en rojo sin tocar la base.
2. Enmascara el host de la base en el log (el repositorio y sus logs son públicos).
3. Instala las dependencias (con reintentos) y ejecuta, en `apps/api`:
   `npm run prisma:deploy` (`prisma migrate deploy`) y después
   `npm run prisma:status` (`prisma migrate status`).
4. Usa `DATABASE_SCHEMA=agroconnect`, igual que `render.yaml`. Prisma 7 toma el
   schema de esa variable y descarta el `?schema=` de la URL: sin ella migraría
   en `public`.

`migrate deploy` solo aplica las migraciones pendientes: no compara el esquema
con `schema.prisma`, no resetea nada y no necesita base sombra. `migrate status`
sale con código 1 si queda alguna migración sin aplicar, si el historial de la
base divergió de la carpeta `prisma/migrations` o si hay una migración fallida.

## 2. Preparación única (acción humana, fuera del repositorio)

Se hace una vez, en GitHub → Settings → Environments:

1. Crear el ambiente **`production`** (si el workflow corre antes, GitHub lo crea
   sin reglas).
2. En *Deployment branches and tags*, elegir *Selected branches and tags* y
   agregar `main`. Así ningún workflow de otra rama puede leer sus secretos.
3. Activar *Required reviewers* con al menos una persona distinta de quien lanza
   el workflow, y *Prevent self-review*. Para repositorios públicos está
   disponible en el plan gratuito.
4. Crear los secretos **del ambiente** (*Environment secrets*):
   - `DATABASE_URL_MIGRACIONES`: ver §3.
   - `VERCEL_TOKEN`: lo usa el job `deploy` de `ci.yml`, que ya declara
     `environment: production`. Crear un token nuevo en Vercel, guardarlo aquí y
     **borrar el secreto de repositorio** con el mismo nombre; mientras exista,
     GitHub lo usa cuando el ambiente no tiene uno propio y la protección no sirve.
5. Seguimiento: `verify-vercel-token.yml` lee `secrets.VERCEL_TOKEN` sin declarar
   ambiente; al borrar el secreto de repositorio dejará de encontrarlo y habrá que
   agregarle `environment: production`.

## 3. El secreto `DATABASE_URL_MIGRACIONES`

```text
postgresql://<rol_migrador>:<clave>@<host>:5432/<base>?sslmode=require
```

- **Conexión directa**, puerto 5432. No uses un pooler en modo transacción: las
  migraciones necesitan una sesión estable (con Supabase, la URL directa o el
  *Session pooler*).
- **Rol con permisos de DDL** sobre el schema `agroconnect` (crear y alterar
  tablas, índices, funciones y triggers). El rol de la API no debe tener esos
  permisos: `docs/runbook-despliegue-postgres.md` §9 pide una cuenta de aplicación
  sin `SUPERUSER` y usar la cuenta de administración solo para migrar.
- La base ya debe tener la extensión PostGIS y el schema `agroconnect`: el
  workflow no los crea.
- No pegues la clave en ningún otro sitio. Si se filtra, rótala en el proveedor y
  reemplaza el secreto.

## 4. Procedimiento

**Antes de ejecutar**

1. Lee el SQL de cada migración nueva en `apps/api/prisma/migrations/`. Debe ser
   compatible con la versión del API que sigue desplegada: durante unos minutos
   conviven el esquema nuevo y el código anterior. Agrega antes de quitar; separa
   en dos despliegues cualquier cambio que renombre o elimine columnas.
2. Confirma que las migraciones ya están en `main`.
3. Toma un respaldo de la base en el proveedor. No se revierten migraciones en
   caliente (`docs/runbook-despliegue-postgres.md` §8); la vuelta atrás es un
   respaldo. Objetivos vigentes: RPO 24 h y RTO 4 h (`docs/adr/0028-rpo-rto-respaldo-restauracion.md`).

**Ejecutar**

4. GitHub → Actions → **Migrar producción (Prisma)** → *Run workflow* → rama `main`.
5. Si el ambiente tiene revisores, la persona designada aprueba el despliegue a
   `production`. El job queda en espera hasta entonces.
6. Resultado esperado en el log:
   - `Secreto de conexión presente; schema destino: agroconnect`.
   - `prisma migrate deploy`: `N migrations found in prisma/migrations` y
     `All migrations have been successfully applied.`
   - `prisma migrate status`: `Database schema is up to date!`

**Después**

7. Despliega o reinicia el API si el cambio de código depende de la migración.
8. Comprueba `GET /health/ready` (200 si la base responde y el schema existe) y
   un inicio de sesión real. Los comandos están en `docs/despliegue.md`, sección
   «Verificación post-deploy».

## 5. Cuando falla

El workflow falla cerrado: un paso en rojo significa que no se debe dar por
aplicada la migración. Revisa el log del paso que cayó.

- **«Falta el secreto DATABASE_URL_MIGRACIONES»**: el secreto no está en el
  ambiente `production` (un secreto de repositorio con otro nombre no sirve).
- **«solo se ejecutan desde main»**: se lanzó desde otra rama. Vuelve a lanzarlo
  desde `main`.
- **El job no arranca y espera**: falta la aprobación del revisor del ambiente.
- **P1000, P1001, P1002 o `ENOTFOUND`**: credenciales incorrectas o base
  inaccesible. Si el host no resuelve, sigue `docs/runbook-recuperacion-supabase.md`.
- **P3005**: la base no está vacía y no tiene historial de Prisma; usa el schema
  dedicado `agroconnect` (`docs/despliegue.md`, sección «Problemas conocidos»).
- **P3009 o P3018 (migración fallida)**: no relances el workflow a ciegas; Prisma
  se negará a continuar mientras la migración fallida figure en el historial.
  Revisa en la base qué alcanzó a ejecutarse, y decide con el equipo (§6).
- **`prisma migrate status` sale 1 tras un `deploy` correcto**: el historial de la
  base y la carpeta de migraciones divergen (alguien editó una migración ya
  aplicada o aplicó cambios a mano). No sigas desplegando hasta entender la causa.

## 6. Recuperación

No se revierten migraciones en caliente. Según el daño:

1. **Corregir hacia adelante**: una migración nueva que arregle el estado, pasando
   otra vez por revisión, `main` y este workflow.
2. **Migración fallida a medias**: después de revisar el estado real de la base,
   marcarla con `prisma migrate resolve --applied <nombre>` o
   `--rolled-back <nombre>`, ejecutado por una persona autorizada con la URL del
   secreto, fuera del workflow. Documenta qué se hizo.
3. **Restaurar el respaldo** tomado en el paso 3 y redesplegar la versión anterior
   (Vercel: *Promote to Production* del deployment previo; Render: *Redeploy*).

## 7. Lo que este workflow no hace

- No crea la base, el rol ni el schema, y no activa PostGIS.
- No siembra datos ni crea administradores (`npm run create:admin`; ver
  `docs/runbook-despliegue-postgres.md` §3).
- No despliega el API. Render no ejecuta migraciones al desplegar: el orden es
  primero migrar y luego publicar el código que las necesita.
- No se ejecuta solo: es manual (`workflow_dispatch`) y cada ejecución deja un
  registro en la pestaña Actions, con la aprobación del ambiente.

## 8. Referencias

- `.github/workflows/migrar-produccion.yml` y el job `deploy` de `.github/workflows/ci.yml`.
- Prisma CLI, `migrate deploy`, `migrate status` y `migrate resolve`:
  https://www.prisma.io/docs/orm/reference/prisma-cli-reference
- Ambientes de despliegue y secretos de ambiente en GitHub Actions:
  https://docs.github.com/en/actions/concepts/workflows-and-actions/deployment-environments
