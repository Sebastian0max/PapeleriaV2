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

Hay un spike versionado en `cloudflare-spike/` con solo cuatro rutas:

- `GET /api/health` → `{ "ok": true, "service": "papeleria-api-spike" }`
- `GET /api/ping-db` → ejecuta `SELECT 1` dentro de una transacción con `set_config('app.tenant_id', ..., true)` y un login de prueba con bcrypt; devuelve tiempos de conexión, transacción, hash/compare bcrypt y total.
- `GET /api/tenant-isolation` → confirma que el `set_config` de una transacción/petición no se filtra a la siguiente: debe devolver `pass: true`, `leakedTenantSettingBeforeSecondSet: ""`.
- `GET /api/sale-10` → venta simulada de 10 productos en una transacción con consultas en bloque (5 sentencias en la transacción).

No migres más rutas hasta tener las medidas reales de este spike desplegado en workers.dev.

### Qué cadena de conexión usar, en este orden

Prueba las cadenas en este orden exacto y detente en la primera que pase `/api/ping-db` y `/api/tenant-isolation`:

1. **Conexión directa de Supabase** — `db.<PROJECT_REF>.supabase.co:5432`, usuario `postgres`. Es la opción que indica la guía de Hyperdrive de Cloudflare.
2. **Pooler en modo sesión** — `<REGION>.pooler.supabase.com:5432`, usuario `postgres.<PROJECT_REF>`.
3. **Pooler de transacciones** — `<REGION>.pooler.supabase.com:6543`, usuario `postgres.<PROJECT_REF>`, solo si las dos anteriores fallan.

El pooler transaccional queda tercero porque reutiliza conexiones entre clientes y no garantiza estado de sesión; nuestro `set_config(..., true)` es local a la transacción y el spike usa `prepare: false`, pero aun así prefierelo solo como fallback.

No pegues la cadena real en el repo, chats ni logs. Ejecútala solo en tu terminal. Agrega `--caching-disabled` al crear/actualizar Hyperdrive para este spike: sin eso, un `SELECT` puede venir de caché de Hyperdrive y enmascarar tiempos o el valor de `current_setting`.

### Cómo reconocer cada error

| Síntoma en `/api/ping-db` o en logs de `wrangler` | Causa probable | Qué hacer |
|---|---|---|
| `ENOTFOUND`, `EHOSTUNREACH`, `ECONNREFUSED` o timeout al conectar a `db.<ref>.supabase.co:5432` | La directa solo resuelve por IPv6 o no es alcanzable desde Hyperdrive | Pasa al pooler de sesión `5432` |
| `password authentication failed for user "postgres"` **en el pooler** | Usuario del pooler incompleto: en pooler debe ser `postgres.<PROJECT_REF>`, no solo `postgres` | Corrige la cadena del pooler: usuario `postgres.<PROJECT_REF>` |
| `password authentication failed` también en la directa | Password incorrecta o fue restablecida en Supabase | Restablece/copia la password actual de la base y actualiza Hyperdrive |
| `SSL` / `certificate verify failed` / `server does not support SSL` | Falta exigir SSL o la cadena no lo pide | Usa `?sslmode=require` en la cadena y `--sslmode require` al crear/actualizar Hyperdrive |
| `prepared statement "..." does not exist` solo en el pooler `6543` | El pooler transaccional no conserva prepared statements entre clientes | Ya estás en fallback: el spike usa `prepare: false`; si persiste en la API real, vuelve al pooler de sesión `5432` |
| `tenantSetting` vacío en `/api/ping-db` pero `pass:false` en `/api/tenant-isolation` | La caché de Hyperdrive o el fallback de `DATABASE_URL` están tapando la consulta real | Crea/actualiza Hyperdrive con `--caching-disabled` y revisa que no estés pegándole al `wrangler dev` local sino al `workers.dev` desplegado |

### Recrear el Hyperdrive con otra cadena

Si una cadena falla, no pelees con la misma config: actualiza el mismo Hyperdrive a la siguiente cadena.

```bash
cd cloudflare-spike

# Opción A: actualizar el ID existente a la cadena 2 (pooler sesión)
npx wrangler hyperdrive update <HYPERDRIVE_ID> \
  --connection-string "postgresql://postgres.<PROJECT_REF>:<PASSWORD>@<REGION>.pooler.supabase.com:5432/postgres?sslmode=require" \
  --sslmode require --caching-disabled

# Opción B: actualizar a la cadena 3 (pooler transacciones) solo si la 2 falla
npx wrangler hyperdrive update <HYPERDRIVE_ID> \
  --connection-string "postgresql://postgres.<PROJECT_REF>:<PASSWORD>@<REGION>.pooler.supabase.com:6543/postgres?sslmode=require" \
  --sslmode require --caching-disabled

npx wrangler deploy
curl https://papeleria-api-spike.<TU_SUBDOMINIO>.workers.dev/api/ping-db
curl https://papeleria-api-spike.<TU_SUBDOMINIO>.workers.dev/api/tenant-isolation
```

Si el ID quedó mal creado, bórralo y créalo de nuevo:

```bash
npx wrangler hyperdrive delete <HYPERDRIVE_ID>
npx wrangler hyperdrive create papeleria-supabase \
  --connection-string "postgresql://postgres:<PASSWORD>@db.<PROJECT_REF>.supabase.co:5432/postgres?sslmode=require" \
  --sslmode require --caching-disabled --update-config
npx wrangler deploy
```

### Comandos exactos para crear Hyperdrive y desplegar el spike

En tu terminal, dentro de `cloudflare-spike/`:

```bash
npm install
npx wrangler login
```

Se abre el navegador para autorizar.

Crea el Hyperdrive en una línea, con tus datos reales de Supabase (conexión directa):

```bash
npx wrangler hyperdrive create papeleria-supabase --connection-string "postgresql://postgres:TU_CLAVE@db.TU_REF.supabase.co:5432/postgres?sslmode=require" --sslmode require --caching-disabled --update-config
```

`--update-config` reemplaza el placeholder `REPLACE_WITH_HYPERDRIVE_ID` en `cloudflare-spike/wrangler.toml` por el ID creado. No subas ese archivo si tu flujo lo deja con datos sensibles; el ID no es secreto, pero la cadena sí vive solo en Hyperdrive, no en el repo.

Despliega:

```bash
npx wrangler deploy
```

La primera vez te pide elegir un subdominio `workers.dev`. Al terminar te muestra la dirección del Worker. Si da error por la línea `[limits]` de `cpu_ms`, bórrala de `wrangler.toml` y repite el despliegue.

Guarda los dos secretos (te pide el valor al ejecutarlos):

```bash
npx wrangler secret put SPIKE_TENANT_ID
npx wrangler secret put SPIKE_TEST_PASSWORD
```

- `SPIKE_TENANT_ID`: el id de tu empresa. En Supabase, SQL Editor: `select id from tenants limit 1;`
- `SPIKE_TEST_PASSWORD`: una clave inventada solo para la prueba bcrypt, no una clave real de usuario.

En una segunda terminal, mira lo que pasa en vivo:

```bash
npx wrangler tail
```

En la primera terminal, cambia tu subdominio y repite cada comando de 5 a 10 veces, incluso seguidas:

```bash
curl https://papeleria-api-spike.TU_SUBDOMINIO.workers.dev/api/health
curl https://papeleria-api-spike.TU_SUBDOMINIO.workers.dev/api/ping-db
curl https://papeleria-api-spike.TU_SUBDOMINIO.workers.dev/api/tenant-isolation
curl https://papeleria-api-spike.TU_SUBDOMINIO.workers.dev/api/sale-10
```

Pégame el JSON de `/api/ping-db` de las primeras y las últimas llamadas, el de `/api/tenant-isolation`, y las líneas de `wrangler tail` que muestren CPU o errores. Lo que más importa: si alguna dice `Worker exceeded resource limits` o `exceededCpu`.

Al terminar, borra todo:

```bash
npx wrangler delete
npx wrangler hyperdrive delete ID_DEL_HYPERDRIVE
```

### Si se filtra un secreto

- **Secreto de Worker (`wrangler secret`)**: rota de inmediato con otro `wrangler secret put <NOMBRE>` y redespliega/prueba. Para `JWT_SECRET`, asumir que todas las sesiones quedan invalidadas.
- **Cadena de Hyperdrive o password de Supabase**: trátala como comprometida aunque la borres del repo. Restablece la contraseña de la base en Supabase y actualiza Hyperdrive:

```bash
npx wrangler hyperdrive update <HYPERDRIVE_ID> \
  --connection-string "<CADENA_NUEVA_CON_NUEVO_PASSWORD>" \
  --sslmode require --caching-disabled
npx wrangler deploy
curl https://papeleria-api-spike.<TU_SUBDOMINIO>.workers.dev/api/ping-db
curl https://papeleria-api-spike.<TU_SUBDOMINIO>.workers.dev/api/tenant-isolation
```

- **Si se filtró `JWT_SECRET`**: `npx wrangler secret put JWT_SECRET` con un valor nuevo y largo; todos tendrán que volver a entrar.

## Presupuesto del plan gratis: 10 ms de CPU por petición

En Workers Free, Cloudflare limita cada petición a **10 ms de tiempo de CPU**. Esperar a la base de datos, a Hyperdrive o a una llamada externa no cuenta como CPU; sí cuenta el JavaScript ejecutado. Cada ruta nueva debe medirse en `wrangler tail` y en el dashboard de Cloudflare: si una ruta pasa de 10 ms de CPU, se reporta con la causa antes de seguir.

### Qué esperar del spike desplegado en gratis

- `/api/ping-db` con `bcryptjs`: en local, un hash/compare con coste 10 tomó ~115–140 ms de CPU. Eso es más de diez veces el presupuesto gratis, así que en la nube debe esperarse el error **1102** (“Worker exceeded resource limits”) de forma consistente, aunque una petición aislada pueda pasar por la tolerancia ocasional de Cloudflare. No se diseña sobre esa tolerancia.
- `/api/sale-10`: una venta transaccional de 10 productos ejecuta **5 consultas dentro de la transacción** (`set_config` 1 + lectura `FOR UPDATE` 1 + encabezado 1 + `UPDATE` de stock con `unnest` 1 + `INSERT` múltiple de detalles 1), sin importar cuántos productos tenga la venta. La primera corrida suma 5 consultas de preparación de tablas del spike. El trabajo de CPU del Worker es mínimo porque casi todo el tiempo es espera a PostgreSQL/Hyperdrive.

Límite de subrequests en gratis: 50 subrequests externos por petición y 1.000 subrequests a servicios internos. Las consultas a Hyperdrive tienen su propia cuota diaria en gratis (100.000 consultas/día) y se comportan como servicio interno/binding, no como 50 `fetch()` externos; aun así, por diseño cada ruta debe mantenerse en 50 sentencias o menos por petición. La venta en bloque, con 5 sentencias en transacción, cabe de sobra en ese presupuesto.

### Excel: se mueve al navegador

La lectura y generación de archivos Excel se hacen en el frontend con `xlsx` en el navegador:

- Importación: el navegador lee el Excel/CSV y envía filas en JSON al Worker. El servidor sigue validando en la vista previa y en la confirmación (duplicados, precios, stock, permisos y reglas de negocio) antes de escribir.
- Exportación: el servidor devuelve datos en JSON; el navegador genera el `.xlsx`.

Así el Worker no parsea ni genera binarios Excel y no consume CPU de parsing en cada petición.

### bcrypt no cabe en gratis: propuesta sin cambiar claves todavía

No se cambia el sistema de claves sin aprobación.

PBKDF2 “-recortado para caber en 10 ms” **no** es una alternativa aceptable. OWASP recomienda PBKDF2-HMAC-SHA256 con **600.000 iteraciones** (SHA-512: 220.000). En sencillo: cada iteración es una vuelta extra de trabajo al comprobar la clave; más vueltas hace más lento a quien intente adivinar claves robando la base. Para bajar de 10 ms en el plan gratis habría que quedarse en el orden de **decenas de miles** de iteraciones (aprox. 30.000–50.000 según la medición en la nube), es decir, unas **12–20 veces menos** que OWASP. Eso no es equivalente: es bajar la protección para adaptarse al plan. Incluso 100.000 iteraciones ya anda alrededor de ~20 ms de CPU en Workers, por encima del límite gratis.

Opciones reales:

1. **PBKDF2 correcto (nivel OWASP) con resets forzados en el corte**: cada usuario restablece su clave y se guarda con PBKDF2 de 600.000 iteraciones. En el plan gratis eso también debe medirse y probablemente dará 1102; encaja mejor con plan de pago o con sacar la verificación del Worker.
2. **Rehash progresivo**: verificar una vez con el backend viejo y reemplazar el hash al entrar. Más cómodo, pero exige tocar el backend actual y mantener doble verificación durante la transición; en el Worker gratis la primera verificación bcrypt seguiría sin caber.
3. **Bajar rondas de bcrypt**: no recomendado. Seguiría cerca o sobre 10 ms y debilita la protección sin resolver el problema.
4. **Dejar la verificación de contraseñas fuera del Worker (Supabase Auth)**: el login, el registro, el restablecimiento y la verificación de la clave los hace Supabase Auth; el Worker solo recibe/valida el JWT de sesión y lee en PostgreSQL el rol/tenant del usuario. Cambiaría esto:
   - Ya no se guarda ni se verifica `password_hash` en nuestro Worker: desaparece el CPU de bcrypt/PBKDF2 en cada login.
   - `JWT_SECRET` propio sería reemplazado por la validación del JWT de Supabase (firma/JWKS o llamada de sesión); hay que mapear `auth.users.id` → usuario/rol/tenant de la app.
   - Alta de usuarios y resets por correo los gestiona Supabase Auth.
   - Contrapartida: dependencia de un proveedor, claims/roles a sincronizar, y las pruebas locales deben simular ese proveedor.

Recomendación: decidir entre PBKDF2 correcto fuera del presupuesto gratis, Supabase Auth, o plan de pago antes de migrar login. Hasta esa aprobación, el spike solo mide; no se toca ninguna clave.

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
