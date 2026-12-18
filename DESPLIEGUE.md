# Despliegue — Papelería

Este documento describe el despliegue del backend en Render y del frontend en Cloudflare Pages. No despliegues sin respaldo de la base de datos.

## 0. Antes de publicar, en este orden

1. **Respaldo de Supabase.** Haz respaldo o snapshot de la base de producción. Si el proyecto está pausado, reactívalo primero y revisa si ese era el problema del `/health`.
2. **Logs de Render.** Pega el último error de arranque/deploy, sin contraseñas ni la URL de la base. El código nuevo no arregla por sí solo un servidor que no responde: al arrancar se ejecuta la migración antes de `listen`, así que si Postgres está pausado o inaccesible, el proceso nunca llega a escuchar y `/health` no responde.
3. **Variables en Render.** Define `JWT_SECRET`, `DEFAULT_ADMIN_PASSWORD` solo si la base está vacía, y `CORS_ORIGINS` con el dominio exacto de Cloudflare Pages.
4. **Orden de despliegue.** Despliega primero el backend y después el frontend.
5. **Prueba real pequeña.** Antes de dar acceso a empleados, haz una venta real pequeña (por ejemplo, un lapicero), anúlala/restaura si aplica y confirma stock, “Ventas de hoy” e Historial.

Después corre las pruebas locales:

```bash
npm test --prefix core
npm run build --prefix frontend
```

Anota el commit que vas a desplegar:

```bash
git log --oneline -1
```

## 1. Backend en Render

Servicio esperado: `papeleria-backend`.

Configuración recomendada del servicio:

- **Root Directory:** `core`
- **Build Command:** `npm install`
- **Start Command:** `npm start`
- **Node:** `>=18`

El backend detecta PostgreSQL cuando existe `SUPABASE_DATABASE_URL`. Al arrancar ejecuta la migración idempotente y luego escucha en `PORT`/`0.0.0.0`.

### Variables de entorno en Render

| Variable | Obligatoria | Descripción |
|---|---:|---|
| `SUPABASE_DATABASE_URL` | Sí | Cadena de conexión PostgreSQL/Supabase. También se acepta `DATABASE_URL` si no defines la primera. |
| `JWT_SECRET` | Sí | Secreto largo y aleatorio para firmar sesiones. Si lo cambias, las sesiones abiertas dejan de servir. |
| `CORS_ORIGINS` | Sí | Orígenes permitidos del frontend, separados por comas y sin barra final. Ejemplo: `https://papeleria.pages.dev` |
| `DEFAULT_ADMIN_PASSWORD` | Solo en el primer arranque con DB vacía | Clave del primer admin. Si no la defines, el sistema genera una aleatoria y la escribe **una sola vez** en el log de arranque. Después de creado el admin, esta variable ya no cambia la clave. |
| `DEFAULT_ADMIN_USERNAME` | No | Usuario del primer admin. Por defecto: `admin`. |
| `PG_SSL` | No | Por defecto se usa SSL con `rejectUnauthorized: false`. Usa `PG_SSL=0` solo para una base local sin SSL. |
| `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` | Según tu servicio actual | Están declaradas en `render.yaml`; déjalas si tu servicio actual las usa para respaldos/utilidades. |

Notas:

- Sin `CORS_ORIGINS`, el navegador bloqueará llamadas del frontend publicado hacia Render.
- Revisa en el log de Render: `Postgres migration completed successfully` y `[startup] Postgres schema & seed complete.`
- Si en el primer arranque ves `[bootstrap] Contraseña inicial para ...`, copia esa clave de inmediato; no se vuelve a mostrar.

### Verificación del backend

```bash
curl https://TU-SERVICIO.onrender.com/health
```

Debe responder algo como:

```json
{"ok":true}
```

## 2. Frontend en Cloudflare Pages

Proyecto de Pages conectado al mismo repositorio.

Configuración recomendada:

- **Root Directory:** `frontend`
- **Framework preset:** Vite
- **Build command:** `npm run build`
- **Build output directory:** `dist`
- **Variable de entorno:** `VITE_API_URL=https://TU-SERVICIO.onrender.com`

Importante: `VITE_API_URL` se incrusta en tiempo de build. Si la cambias en Cloudflare, debes crear un nuevo despliegue.

No uses `frontend/.env.production` con secretos: en producción solo debe contener la URL pública del backend si decides versionarla.

## 3. Prueba rápida después de desplegar

1. Abre la URL de Cloudflare Pages.
2. Entra como administrador.
3. Vende un producto con dos o más productos y confirma que descuenta stock una sola vez.
4. En “Ventas de hoy” deben aparecer filas separadas por producto vendido.
5. En Inventario revisa “Pocas unidades” y “Agotados”.
6. En Historial prueba “Anular venta” y luego “Restaurar” con una venta de prueba.
7. En Ganancias revisa Día, Semana y Mes. Si hay ventas viejas sin costo guardado, debe aparecer el aviso de ganancia estimada.
8. Entra como vendedor y confirma que ve productos, puede vender y ve “Ventas de hoy”, pero no ve costos ni Ganancias.

## 4. Cómo volver atrás

### Frontend

En Cloudflare Pages, entra al proyecto → **Deployments** y usa **Rollback** al despliegue anterior, o vuelve a desplegar el commit anterior.

### Backend

En Render, usa **Manual Deploy** y despliega el commit anterior estable, o despliega `master` si ese era el estado bueno conocido.

### Base de datos

La migración de esta rama es aditiva en lo importante: crea tablas/índices si faltan, crea el esquema `app`, agrega `ventas_detalle.costo_unitario` con respaldo en `0`, y siembra permisos/roles. Por eso, volver el código atrás normalmente es compatible con los datos.

Si hubo un problema de datos:

1. Detén el servicio web en Render para evitar escrituras nuevas.
2. Restaura el respaldo/snapshot tomado antes del despliegue.
3. Vuelve a desplegar el commit anterior.
4. Revisa `/health` y haz la prueba rápida del paso 3.

### Si cambiaste secretos

- Si cambiaste `JWT_SECRET`, los usuarios tendrán que volver a entrar.
- Si cambiaste `CORS_ORIGINS`, el frontend debe quedar dentro de la lista y luego reconstruir Pages si también cambiaste su dominio.
- `DEFAULT_ADMIN_PASSWORD` solo afecta cuando la base está vacía y se crea el primer admin.
