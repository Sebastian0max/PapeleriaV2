import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";

const prefix = process.argv[2] || "antes";
const base = "http://127.0.0.1:5173";
const outDir = new URL("../docs/capturas/", import.meta.url).pathname;
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
async function context(width) {
  return browser.newContext({
    viewport: width === 390 ? { width: 390, height: 844 } : { width: 1200, height: 900 },
    isMobile: width === 390,
    hasTouch: width === 390
  });
}
async function shot(page, rol, pantalla, ancho) {
  await page.screenshot({ path: `${outDir}${prefix}-${rol}-${pantalla}-${ancho}.png` });
}
async function closeModal(page) {
  const cancel = page.getByRole("button", { name: /Cancelar/i }).first();
  if (await cancel.count()) await cancel.click().catch(() => {});
  await page.waitForTimeout(300);
}
async function login(page, usuario) {
  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByLabel(/Usuario/).fill(usuario);
  await page.getByLabel(/Password|Contraseña/).fill("clave123");
  await page.getByRole("button", { name: /Entrar/i }).click();
  await page.waitForTimeout(1200);
}

for (const ancho of [1200, 390]) {
  {
    const ctx = await context(ancho);
    const page = await ctx.newPage();
    await page.goto(base, { waitUntil: "networkidle" });
    await shot(page, "vendedor", "login", ancho);
    await ctx.close();
  }
  {
    const ctx = await context(ancho);
    const page = await ctx.newPage();
    await login(page, "vendedor");
    await shot(page, "vendedor", "vender", ancho);
    await page.getByRole("button", { name: "Ventas de hoy" }).click();
    await page.waitForTimeout(600);
    await shot(page, "vendedor", "ventas-hoy", ancho);
    await page.getByRole("button", { name: "Vender" }).click();
    await page.waitForTimeout(400);
    await shot(page, "vendedor", "vender-sin-stock", ancho);
    await ctx.close();
  }
  {
    const ctx = await context(ancho);
    const page = await ctx.newPage();
    await login(page, "admin");
    await shot(page, "admin", "vender", ancho);

    await page.getByRole("button", { name: "Inventario" }).click();
    await page.waitForTimeout(600);
    await shot(page, "admin", "inventario", ancho);

    const nuevo = page.getByRole("button", { name: /Producto nuevo/i }).first();
    if (await nuevo.count()) {
      await nuevo.click();
      await page.waitForTimeout(400);
      await shot(page, "admin", "producto-nuevo", ancho);
      await closeModal(page);
    }

    const llego = page.getByRole("button", { name: /Llegó mercancía/i }).first();
    if (await llego.count()) {
      await llego.click();
      await page.waitForTimeout(400);
      await shot(page, "admin", "llego-mercancia", ancho);
      await closeModal(page);
    }

    await page.getByRole("button", { name: "Historial" }).click();
    await page.waitForTimeout(800);
    await shot(page, "admin", "historial", ancho);

    const ventasTab = page.getByRole("button", { name: "Ventas", exact: true }).first();
    if (await ventasTab.count()) {
      await ventasTab.click();
      await page.waitForTimeout(600);
    }
    const anular = page.getByRole("button", { name: /Anular venta/i }).first();
    if (await anular.count()) {
      await anular.click();
      await page.waitForTimeout(400);
      await shot(page, "admin", "historial-anular", ancho);
      await closeModal(page);
    }

    const canceladas = page.getByRole("button", { name: /Canceladas/i }).first();
    if (await canceladas.count()) {
      await canceladas.click();
      await page.waitForTimeout(600);
      const restaurar = page.getByRole("button", { name: /Restaurar/i }).first();
      if (await restaurar.count()) {
        await restaurar.click();
        await page.waitForTimeout(400);
        await shot(page, "admin", "historial-restaurar", ancho);
        await closeModal(page);
      }
    }

    await page.getByRole("button", { name: "Ganancias" }).click();
    await page.waitForTimeout(900);
    await shot(page, "admin", "ganancias", ancho);

    await page.getByRole("button", { name: "Más" }).click();
    await page.waitForTimeout(500);
    await shot(page, "admin", "mas", ancho);
    for (const seccion of ["Usuarios", "Roles", "Importación", "Exportación", "Papelera", "Ayuda"]) {
      const button = page.getByRole("button", { name: seccion, exact: true }).first();
      if (await button.count()) {
        await button.click();
        await page.waitForTimeout(700);
        await shot(page, "admin", `mas-${seccion.toLowerCase()}`, ancho);
      }
    }
    await ctx.close();
  }
}

{
  const ctx = await context(1200);
  const page = await ctx.newPage();
  await page.route("**/api/**", (route) => route.abort());
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.getByLabel(/Usuario/).fill("admin").catch(() => {});
  await shot(page, "admin", "sin-conexion", 1200);
  await ctx.close();
}

await browser.close();
console.log(`CAPTURAS_OK ${prefix}`);
