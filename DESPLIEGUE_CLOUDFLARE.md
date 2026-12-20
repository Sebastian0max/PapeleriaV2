# Despliegue en Cloudflare

Objetivo final: un solo Worker de Cloudflare sirve el frontend como static assets y la API bajo `/api/*`, en el mismo dominio. La base de datos sigue en Supabase PostgreSQL vía Hyperdrive. Render y Vercel se mantienen hasta confirmar que el Worker funciona.

Este documento deja primero el **Paso 0** listo para usar sin migrar rutas: frontend actual como static assets de un Worker, apuntando al backend que hoy corre en Render. No se despliega nada desde el repositorio sin tu permiso.

## Paso 0 — Frontend actual en Cloudflare, backend todavía en Render

Estado del repo para este paso:

- `frontend/.env.production` ya define `VITE_API_URL=https://papeleria-backend-rq7r.onrender.com`.
- `frontend/worker.js` sirve los static assets con el binding `ASSETS`.
- `frontend/wrangler.toml` configura el Worker `papeleria-frontend`, `compatibility_flags = ["nodejs_compat"]` y `not_found_handling = "single-page-application"`.

### Lo que debes hacer tú en Cloudflare

1. Crear una cuenta/proyecto de Workers si aún no existe.
2. Dar acceso al repositorio o desplegar desde tu máquina con Wrangler autenticado.
3. Confirmar el dominio final del frontend publicado.
4. En Render, definir `CORS_ORIGINS` con ese dominio exacto de Cloudflare, sin barra final. Ejemplo:

```text
CORS_ORIGINS=https://papeleria-frontend.<tu-subdominio>.workers.dev
```

### Comandos locales (no ejecutados como despliegue en esta fase)

```bash
npm run build --prefix frontend
npx --prefix frontend wrangler dev
npx --prefix frontend wrangler deploy
```

`wrangler` no es dependencia del proyecto; `npx` lo descarga al ejecutar. Si prefieres instalación fija, agrégalo como devDependency en una fase posterior.

### Verificación del Paso 0

1. Abre la URL publicada por Cloudflare.
2. Inicia sesión.
3. Confirma que las peticiones van a Render (`VITE_API_URL`) y que no hay error de CORS en consola/red.
4. Haz una venta pequeña de prueba.

## Prueba en la nube antes de migrar rutas — Worker mínimo + Hyperdrive

Hay un spike versionado en `cloudflare-spike/` con solo dos rutas:

- `GET /api/health` → `{ "ok": true, "service": "papeleria-api-spike" }`
- `GET /api/ping-db` → ejecuta `SELECT 1` dentro de una transacción con `set_config('app.tenant_id', ..., true)` y un login de prueba con bcrypt; devuelve tiempos de conexión, transacción, hash/compare bcrypt y total.

No migres más rutas hasta tener las medidas reales de este spike desplegado en workers.dev.

### Qué cadena de conexión usar: pooler transaccional

Para Hyperdrive usa la cadena del **pooler transaccional** de Supabase (normalmente puerto `6543`, host `*.pooler.supabase.com`), no la directa `5432`, salvo que la directa sea alcanzable y la uses conscientemente en modo sesión.

Por qué:

- Hyperdrive ya agrupa conexiones hacia el origen; el pooler de Supabase garantiza alcance IPv4 y límites de conexiones en proyectos serverless.
- Nuestro uso es por request con transacción corta; `set_config(..., true)` es local a la transacción, así que no depende de estado de sesión.
- El spike usa `postgres.js` con `prepare: false`, compatible con pooling transaccional.

No pegues la cadena real en el repo, chats ni logs. Ejecútala solo en tu terminal.

### Comandos exactos para crear Hyperdrive y desplegar el spike

En la cuenta de Supabase, abre **Connect** y copia la URI del pooler transaccional. Si necesitas el tenant real para la prueba, en SQL Editor ejecuta:

```sql
select id from tenants where subdomain = 'app';
```

En tu terminal:

```bash
cd cloudflare-spike
npm install
npx wrangler login

npx wrangler hyperdrive create papeleria-supabase \
  --connection-string "postgresql://postgres.<PROJECT_REF>:<PASSWORD>@<REGION>.pooler.supabase.com:6543/postgres?sslmode=require" \
  --update-config
```

`--update-config` reemplaza el placeholder `REPLACE_WITH_HYPERDRIVE_ID` en `cloudflare-spike/wrangler.toml` por el ID creado. No subas ese archivo si tu flujo lo deja con datos sensibles; el ID no es secreto, pero la cadena sí vive solo en Hyperdrive, no en el repo.

Configura los secretos/valores de la prueba:

```bash
npx wrangler secret put SPIKE_TENANT_ID
npx wrangler secret put SPIKE_TEST_PASSWORD
```

- `SPIKE_TENANT_ID`: el UUID anterior.
- `SPIKE_TEST_PASSWORD`: una clave de prueba desechable solo para medir bcrypt en el spike. No la uses como clave real de un usuario.

Despliega y prueba:

```bash
npx wrangler dev
# en otra terminal, con el dev local:
curl http://127.0.0.1:8788/api/health
curl http://127.0.0.1:8788/api/ping-db

npx wrangler deploy
curl https://papeleria-api-spike.<TU_SUBDOMINIO>.workers.dev/api/health
curl https://papeleria-api-spike.<TU_SUBDOMINIO>.workers.dev/api/ping-db
```

Pásame solo el JSON de `/api/ping-db` (sin secretos). Con esos tiempos decidimos si seguimos con Workers o pasamos a Containers.

### Si se filtra un secreto

- **Secreto de Worker (`wrangler secret`)**: rota de inmediato con otro `wrangler secret put <NOMBRE>` y redespliega/prueba. Para `JWT_SECRET`, asumir que todas las sesiones quedan invalidadas.
- **Cadena de Hyperdrive o password de Supabase**: trátala como comprometida aunque la borres del repo. Restablece la contraseña de la base en Supabase y actualiza Hyperdrive:

```bash
npx wrangler hyperdrive update <HYPERDRIVE_ID> \
  --connection-string "postgresql://postgres.<PROJECT_REF>:<NUEVO_PASSWORD>@<REGION>.pooler.supabase.com:6543/postgres?sslmode=require"
npx wrangler deploy
curl https://papeleria-api-spike.<TU_SUBDOMINIO>.workers.dev/api/ping-db
```

- **Si se filtró `JWT_SECRET`**: `npx wrangler secret put JWT_SECRET` con un valor nuevo y largo; todos tendrán que volver a entrar.

## Objetivo final — Un solo Worker

Cuando se apruebe la Fase B:

- El Worker expondrá la API bajo `/api/*` y servirá el frontend desde el mismo origen.
- El frontend usará rutas relativas (`/api/...`) y no dependerá de `VITE_API_URL` externo.
- La conexión a Supabase se hará por el binding de Hyperdrive.
- Los secretos irán con `wrangler secret put`, nunca en el repo: `JWT_SECRET` y, solo para base vacía, `DEFAULT_ADMIN_PASSWORD`.
- Render y Vercel se retiran solo después de validar el Worker en producción.

## Fuera de la v1 del Worker

- **Fotos de productos:** no disponibles en la v1 del Worker. Revisión previa: el frontend actual no usa subida de fotos ni renderiza `imagen_url`/thumbnails; el backend Fastify sí tiene `POST /productos/:id/imagen`, pero la UI actual no lo expone.
- **PDFs:** no disponibles en la v1 del Worker. Revisión previa: el frontend actual no tiene botones de exportación PDF; solo Excel. En el Worker, cualquier ruta PDF debe responder un error claro: `No disponible`.

## Variables y secretos por entorno

### Render (mientras siga vivo)

- `SUPABASE_DATABASE_URL`
- `JWT_SECRET`
- `CORS_ORIGINS` con el dominio de Cloudflare
- `DEFAULT_ADMIN_PASSWORD` solo si la base está vacía

### Cloudflare Worker final

- Hyperdrive configurado hacia Supabase PostgreSQL.
- Secretos con `wrangler secret put`: `JWT_SECRET`, `DEFAULT_ADMIN_PASSWORD` si aplica.
- Sin secretos en `wrangler.toml` ni en el repositorio.

## Cómo volver atrás

- **Paso 0:** vuelve a publicar el frontend anterior en Vercel o despliega el commit anterior; el backend sigue en Render.
- **Worker final:** si falla, mantén Render/Vercel activos y apunta el dominio otra vez al servicio anterior. No borres Render/Vercel hasta cerrar la validación.
- **Base de datos:** esta migración no requiere cambiar el esquema de Supabase para el Paso 0. En la Fase B, cualquier migración debe ser probada antes sobre PostgreSQL local.
