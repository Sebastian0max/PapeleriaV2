# Despliegue en Cloudflare

Destino único: **un solo Worker de Cloudflare sirve la página y la API**, y la base de datos queda en **Supabase PostgreSQL** vía Hyperdrive. La API vive bajo `/api/*` en el mismo dominio que la página: sin CORS entre dominios y sin URL externa de API configurada en el frontend.

No se despliega nada en producción sin tu aprobación.

## 1. Preparar Supabase

1. Confirma que el proyecto está **Active**. Si estaba pausado, reactívalo y espera a que vuelva a estar activo: con la base pausada, el Worker no conecta y `/api/health` con base puede fallar.
2. Haz respaldo o snapshot antes de tocar nada.
3. Si no conoces la contraseña de la base, restablécela en **Settings → Database → Reset database password** y copia la nueva clave en ese momento. No se vuelve a mostrar.
4. Anota estos datos sin pegarlos en el repositorio:
   - `PROJECT_REF`: el identificador de tu proyecto.
   - Password de la base.
   - `tenant_id`: en SQL Editor ejecuta `select id from tenants limit 1;`

## 2. Entrar a Cloudflare

En tu terminal, dentro de `cloudflare-spike/`:

```bash
npm install
npx wrangler login
```

Se abre el navegador para autorizar. Si el intercambio del código falla por DNS/IPv6 en tu máquina, reintenta con:

```bash
NODE_OPTIONS='--dns-result-order=ipv4first' npx wrangler login
```

Confirma la sesión con:

```bash
npx wrangler whoami
```

## 3. Crear Hyperdrive hacia Supabase

Prueba las cadenas en este orden y detente en la primera que pase `/api/ping-db` y `/api/tenant-isolation` ya desplegado:

1. **Directa**: `db.<PROJECT_REF>.supabase.co:5432`, usuario `postgres`.
2. **Pooler en modo sesión**: `<REGION>.pooler.supabase.com:5432`, usuario `postgres.<PROJECT_REF>`.
3. **Pooler de transacciones**: `<REGION>.pooler.supabase.com:6543`, usuario `postgres.<PROJECT_REF>`, solo si fallan las anteriores.

La primera en una línea, con tus datos reales:

```bash
npx wrangler hyperdrive create papeleria-supabase --connection-string "postgresql://postgres:TU_CLAVE@db.TU_REF.supabase.co:5432/postgres?sslmode=require" --sslmode require --caching-disabled --update-config
```

Esto pone el ID del Hyperdrive en `cloudflare-spike/wrangler.toml`. La cadena real nunca va al repositorio.

### Cómo reconocer cada error

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| `ENOTFOUND`, `EHOSTUNREACH`, `ECONNREFUSED` o timeout a `db.<ref>.supabase.co:5432` | La directa solo resuelve por IPv6 o no es alcanzable desde Hyperdrive | Pasa al pooler de sesión `5432` |
| `password authentication failed for user "postgres"` en el pooler | En pooler el usuario debe ser `postgres.<PROJECT_REF>`, no solo `postgres` | Corrige el usuario de la cadena |
| `password authentication failed` también en la directa | Password incorrecta o restablecida | Restablece/copia la password actual y actualiza Hyperdrive |
| Errores de SSL/certificado | Falta exigir SSL | Usa `?sslmode=require` y `--sslmode require` |
| `prepared statement "..." does not exist` solo en `6543` | El pooler transaccional no conserva prepared statements entre clientes | El spike usa `prepare: false`; si sigue en la API real, vuelve a sesión `5432` |
| `pass:false` en `/api/tenant-isolation` | Caché de Hyperdrive tapando consultas | Crea/actualiza con `--caching-disabled` |

### Cambiar la cadena sin recrear todo

```bash
# Cadena 2: pooler sesión
npx wrangler hyperdrive update <HYPERDRIVE_ID> --connection-string "postgresql://postgres.<PROJECT_REF>:<PASSWORD>@<REGION>.pooler.supabase.com:5432/postgres?sslmode=require" --sslmode require --caching-disabled

# Cadena 3: pooler transacciones (solo si falla la 2)
npx wrangler hyperdrive update <HYPERDRIVE_ID> --connection-string "postgresql://postgres.<PROJECT_REF>:<PASSWORD>@<REGION>.pooler.supabase.com:6543/postgres?sslmode=require" --sslmode require --caching-disabled

npx wrangler deploy
curl https://papeleria-api-spike.TU_SUBDOMINIO.workers.dev/api/ping-db
curl https://papeleria-api-spike.TU_SUBDOMINIO.workers.dev/api/tenant-isolation
```

Si el ID quedó mal creado:

```bash
npx wrangler hyperdrive delete <HYPERDRIVE_ID>
npx wrangler hyperdrive create papeleria-supabase --connection-string "postgresql://postgres:<PASSWORD>@db.<PROJECT_REF>.supabase.co:5432/postgres?sslmode=require" --sslmode require --caching-disabled --update-config
npx wrangler deploy
```

## 4. Desplegar el spike y medir en el plan gratis

El spike versionado está en `cloudflare-spike/` con cuatro rutas: `/api/health`, `/api/ping-db`, `/api/tenant-isolation` y `/api/sale-10`. No se migra ninguna ruta más hasta tener estas medidas reales.

Despliega:

```bash
npx wrangler deploy
```

La primera vez te pide elegir un subdominio `workers.dev`. Al terminar te muestra la dirección del Worker. Si da error por la línea `[limits]` de `cpu_ms`, bórrala de `wrangler.toml` y repite.

Guarda los secretos de la prueba (te pide el valor al ejecutarlos):

```bash
npx wrangler secret put SPIKE_TENANT_ID
npx wrangler secret put SPIKE_TEST_PASSWORD
```

- `SPIKE_TENANT_ID`: el `id` de tu empresa.
- `SPIKE_TEST_PASSWORD`: una clave inventada solo para medir bcrypt, no una clave real.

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

Entrégame el JSON de `/api/ping-db` de las primeras y las últimas llamadas, el de `/api/tenant-isolation`, y las líneas de `wrangler tail` que muestren CPU o errores. Lo que más importa: si alguna dice `Worker exceeded resource limits` o `exceededCpu`.

Al terminar la medición, borra el spike:

```bash
npx wrangler delete
npx wrangler hyperdrive delete ID_DEL_HYPERDRIVE
```

## 5. Presupuesto gratis: 10 ms de CPU por petición

En el plan gratis, cada petición tiene **10 ms de CPU**. Esperar a la base de datos no cuenta; sí cuenta el JavaScript que corre. Cada ruta nueva se mide con `wrangler tail` y en el dashboard: si pasa de 10 ms, se reporta con la causa antes de seguir.

- `/api/ping-db` con bcrypt: el local midió ~115–140 ms de CPU para hash/compare coste 10. En la nube gratis debe esperarse el error **1102** de forma consistente, aunque una petición aislada a veces pase por tolerancia ocasional.
- `/api/sale-10`: la venta en bloque ejecuta **5 consultas en la transacción** sin importar cuántos productos tenga. Casi todo su tiempo es espera a la base, no CPU.

Subrequests en gratis: 50 externos y 1.000 internos por petición. Hyperdrive tiene además cuota diaria propia de 100.000 consultas. Por diseño, cada ruta se mantiene en 50 sentencias o menos.

### Excel en el navegador

La lectura y generación del Excel se hacen en el navegador con `xlsx`: importar envía filas JSON al Worker; exportar recibe JSON del Worker y genera el archivo en el navegador. La vista previa y la confirmación de importación siguen validando en el servidor. Así el Worker no parsea binarios Excel.

### Contraseñas: bcrypt no cabe en gratis

No se cambia el sistema de claves sin aprobación.

PBKDF2 “recortado para caber en 10 ms” **no** es una alternativa aceptable. OWASP recomienda PBKDF2-HMAC-SHA256 con **600.000 iteraciones** (SHA-512: 220.000). En sencillo: cada iteración es una vuelta extra de trabajo al comprobar la clave; más vueltas hace más lento a quien intente adivinar claves si roba la base. Para entrar en 10 ms habría que bajar a decenas de miles de iteraciones (~30.000–50.000), unas **12–20 veces menos** que OWASP. Eso no es equivalente: es bajar la protección para adaptarse al plan. Incluso 100.000 iteraciones ya ronda ~20 ms de CPU en Workers.

Alternativas a decidir antes de migrar el login:

1. **PBKDF2 correcto (nivel OWASP) con resets forzados**: cada usuario restablece su clave en el corte. En gratis también debe medirse; probablemente dé 1102.
2. **Rehash progresivo**: verificar una vez con el sistema anterior y reemplazar el hash al entrar. La primera verificación sigue sin caber en el Worker gratis.
3. **Bajar rondas de bcrypt**: no recomendado; debilita la protección y probablemente seguiría sobre 10 ms.
4. **Supabase Auth fuera del Worker**: login, registro, resets y verificación de clave los hace Supabase Auth. El Worker solo valida el JWT de sesión y lee rol/tenant de PostgreSQL; desaparece el costo de bcrypt/PBKDF2 por login. Cambios: mapear `auth.users.id` al usuario de la app, altas/resets por Supabase, claims de rol/tenant a sincronizar, y dependencia de ese proveedor.

## 6. Migrar las rutas al Worker final

Solo después de aprobar las medidas del spike:

1. Crear el Worker de API con las mismas rutas bajo `/api`, mismos permisos y mismos mensajes al usuario.
2. Conexión a Supabase por Hyperdrive, con una transacción por petición y `set_config('app.tenant_id', ..., true)` al inicio, igual que hoy.
3. Secretos y variables del Worker final:
   - `JWT_SECRET` como secreto (`npx wrangler secret put JWT_SECRET`): debe tener al menos 32 caracteres; si falta o es corto, el Worker responde un error genérico 500 y deja el detalle solo en el log.
   - `TENANT_ID` como variable normal (no secreta): en el dashboard de Cloudflare, **Settings → Variables** del Worker, o en `[vars]` de `wrangler.toml` sin valores reales de producción en el repo. Si existe, el Worker usa ese tenant; si no existe, resuelve por subdominio y responde 404 si no hay coincidencia (solo en host local usa el primer tenant).
   - `DEFAULT_ADMIN_PASSWORD` solo si la base está vacía, también con `wrangler secret put`. Sin valores en el repositorio.
4. Zona horaria `America/Bogota` para hoy, semana y mes.
5. Servir el frontend como static assets del mismo Worker; el frontend consume rutas relativas `/api/...`.
6. Fuera de la v1: fotos de productos y PDFs responden “No disponible”. El frontend actual no usa fotos ni botones PDF.

Orden de migración: infraestructura/auth → productos y stock → ventas/transacciones → reportes → usuarios/roles → importación → exportación. Cada ruta debe pasar las pruebas actuales contra el Worker (`wrangler dev`/Miniflare) y medir su CPU; si una ruta pasa de 10 ms, se reporta con la causa.

## 7. Verificación final

1. Abre el dominio del Worker y entra como administrador.
2. Haz una venta pequeña real (por ejemplo, un lapicero) y confirma stock, “Ventas de hoy” e Historial.
3. Entra como vendedor: debe ver productos, vender y “Ventas de hoy”, sin costos ni Ganancias.
4. Revisa Ganancias en Día/Semana/Mes y el aviso de costos estimados para ventas viejas.
5. Revisa los logs de `wrangler tail` sin errores `exceededCpu`.

## 8. Volver atrás

- **Worker:** redespliega el commit anterior estable o revierte a la versión anterior en el dashboard de Workers.
- **Hyperdrive:** si el problema es la cadena, vuelve a la cadena anterior con `wrangler hyperdrive update` y redespliega.
- **Secretos:** si rotaste un secreto y algo falla, vuelve a poner el valor anterior con `wrangler secret put <NOMBRE>`. Si un secreto se filtró, no vuelvas al valor filtrado: genera uno nuevo.
- **Base de datos:** si hubo daño de datos durante la prueba, detén el Worker y restaura el respaldo/snapshot tomado en el paso 1.
- **Si se filtró un secreto:** rota de inmediato con `wrangler secret put <NOMBRE>`. Para la cadena de la base: restablece la contraseña en Supabase, actualiza Hyperdrive con la cadena nueva y redespliega. Todo secreto filtrado se trata como comprometido aunque lo borres del repo.

## 9. Apagar lo viejo

Haz esto solo cuando el Worker en Cloudflare ya esté funcionando con usuarios reales:

1. Confirma que el dominio apunta al Worker y que no queda tráfico entrante a los servicios anteriores.
2. Borra el proyecto de Vercel.
3. Borra el servicio de Render.
4. Elimina cualquier variable o DNS que apuntara a esos servicios.
5. Conserva los respaldos de Supabase aunque ya no dependas de los servicios anteriores.
