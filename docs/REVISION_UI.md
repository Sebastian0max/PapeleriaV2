# Revisión de interfaz

Revisión manual sobre capturas reales (Playwright, datos locales de prueba). No se ejecutaron scripts de las skills: el detector automatizado de Impeccable no está instalado, así que la crítica es manual/declarada degradada y la auditoría se hizo leyendo capturas y código. `papeleria-ui` no existe como skill en esta sesión; se usaron `frontend-ui-engineering`, `impeccable-critique` e `impeccable-audit` por su nombre.

Capturas base: `docs/capturas/antes-*.png` (vendedor y administrador, 1200 px y 390 px).

## Hallazgos por gravedad

### P1 — Encabezado con el rol duplicado
Se ve “vendedor · vendedor” / “admin · admin” bajo el título y además el rol arriba a la derecha. Confunde y desperdicia espacio móvil.
Corrección: mostrar usuario y rol una sola vez.

### P1 — “Más” abre vacío
Al entrar a Más no hay ninguna sección seleccionada: se ve “Selecciona una sección para ver su contenido.”
Corrección: abrir directamente en la primera sección disponible (Usuarios).

### P1 — Vender en celular: confirmar no queda fijo y el precio se desalinea
En 390 px el bloque “Venta actual”/total/“Confirmar venta” queda en el flujo normal: con una lista larga habría que hacer scroll para confirmar. Además el precio queda pegado al borde junto a “Agregar”, con alineación irregular.
Corrección: barra de confirmación fija abajo en móvil, con espacio inferior en la lista para que no tape productos, y precio alineado en su propia columna.

### P1 — “Pocas unidades” no se avisa en Vender
Inventario sí marca “Pocas unidades”, pero en Vender un producto con 2 unidades (mínimo 5) solo dice “Quedan 2”, igual que uno sano.
Corrección: mostrar el aviso “pocas unidades” también en Vender cuando aplica el mínimo efectivo.

### P2 — Textos que explican cómo funciona
Sobran frases bajo los títulos, entre otras:
- “Busca un producto y agrégalo a la venta.”
- “Productos con pocas unidades o agotados aparecen primero.”
- “Elige una sección. Cada una carga solo cuando la abres.”
- “Ventas y movimientos. Puedes anular una venta o restaurarla con contraseña de administrador.”
- “Resumen del periodo seleccionado.”

Corrección: quitar las explicaciones; dejar títulos y controles.

### P2 — Historial muestra fechas crudas y formato EE. UU.
Las filas y el modal muestran `2026-12-23T02:11:10.351Z`; los filtros de fecha se ven como `mm/dd/yyyy` en una interfaz en español.
Corrección: formatear fecha/hora en `America/Bogota` con formato corto legible y poner `lang="es"` en los inputs de fecha.

### P2 — Estados vacíos y errores mejorables
- Sin conexión: el error solo aparece tras enviar el formulario; la captura inicial no mostraba ningún aviso. El texto actual es largo (“No se pudo conectar con el servidor. Revisa tu conexión e intenta de nuevo.”).
- Papelera vacía: “La papelera esta vacía.” (sin tilde) y subtítulo explicativo.
- Sin stock en Vender: el producto agotado se ve, pero el mensaje al intentar agregarlo es “está agotado” en vez de “No quedan unidades de X”.

Corrección: textos cortos pedidos: “Sin conexión. Intenta de nuevo”, “No hay productos”, “No quedan unidades de {nombre}”.

### P2 — Botones táctiles chicos en móvil
En Inventario 390 px, “Llegó mercancía” se ve bajo los 44 px recomendados. Hay que asegurar mínimo 44 px en botones táctiles (sin agrandar visualmente los de escritorio).

### P3 — Accesibilidad por verificar en código
Foco visible visible en modal de anulación (correcto), botones con nombre en su mayoría. Pendiente tras corregir: que todo botón tenga alto ≥44 px en móvil, foco visible consistente (`:focus-visible`) y etiquetas asociadas a inputs (login y formularios usan etiqueta envolvente; se mantiene).

## Lo que ya está bien

- Vendedor no ve costos, Ganancias ni Exportar en su navegación.
- Ventas de hoy lista una fila por producto vendido con hora, cantidad y total de línea.
- Contraste general en escritorio se lee bien; la gráfica de Ganancias muestra la fecha como `12-22`.

## Correcciones aplicadas

- Textos explicativos bajo títulos eliminados en Vender, Inventario, Historial, Ganancias, Más, Usuarios, Papelera y login.
- “Más” abre directamente en la primera sección disponible (Usuarios para el administrador); ya no hay pantalla vacía.
- Encabezado: el usuario aparece una vez en la marca y el rol una vez en la píldora superior. Ya no se duplica el rol.
- Vender en celular: el total y “Confirmar venta” quedan fijos abajo con espacio inferior en la página para no tapar la lista; precio y botón “Agregar” alineados en la misma fila; botones táctiles de 44 px (`btn-small`, agregar, cantidades).
- “Pocas unidades” también se muestra en Vender cuando el stock no supera el mínimo efectivo (el configurado o 5 si es 0).
- Estados y errores breves: “No hay productos”, “Sin conexión. Intenta de nuevo”, “No quedan unidades de {nombre}” y “La papelera está vacía.”.
- Historial: fechas formateadas en `America/Bogota` (`22/12/2026, 22:15`) en filas y modal, en vez del ISO crudo. Los inputs de fecha llevan `lang="es"`, aunque Chromium puede seguir mostrando su formato regional según el idioma del navegador.
- Accesibilidad: foco visible también para enlaces (`:focus-visible`), alto mínimo 44 px en controles táctiles; las etiquetas de formularios se mantienen envolviendo cada input.

Capturas de verificación: `docs/capturas/despues-*.png` (mismas pantallas y tamaños que `antes-*.png`).

## Pendiente conocido

- CPU real en la nube: se mide al desplegar el spike; en local solo hay tiempos de pared.
- Lector de pantalla real y contraste medido con herramientas: no disponibles en este entorno; la accesibilidad se revisó visualmente y en código. El detector automático de Impeccable no se ejecutó (sin scripts instalados, por decisión expresa).
- El formato visual de los inputs `type="date"` depende del navegador/idioma del sistema operativo, aun con `lang="es"`.
- `papeleria-ui` no existe como skill en esta sesión; se trabajó con `frontend-ui-engineering` e Impeccable (crítica/auditoría) por su nombre.
