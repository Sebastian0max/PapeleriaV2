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
