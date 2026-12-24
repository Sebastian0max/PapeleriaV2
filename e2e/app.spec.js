import { test, expect } from "@playwright/test";

async function login(page, usuario) {
  await page.goto("/");
  await page.getByLabel(/Usuario/).fill(usuario);
  await page.getByLabel(/Contraseña|Password/).fill("clave123");
  await page.getByRole("button", { name: /Entrar/i }).click();
  await expect(page.getByRole("button", { name: "Salir" })).toBeVisible();
}

test("vendedor vende y ve Ventas de hoy sin costos ni exportar", async ({ page }) => {
  await login(page, "vendedor");

  await expect(page.getByRole("button", { name: "Ganancias" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Exportar/i })).toHaveCount(0);

  await page.getByPlaceholder(/Buscar producto/).fill("Lapicero");
  await page.getByRole("button", { name: "Agregar" }).first().click();
  await page.getByPlaceholder(/Buscar producto/).fill("Cuaderno");
  await expect(page.getByText("pocas unidades")).toBeVisible();
  await page.getByRole("button", { name: "Agregar" }).first().click();

  await page.getByRole("button", { name: /Confirmar venta/i }).click();
  await expect(page.getByText(/Venta registrada/)).toBeVisible();

  await page.getByRole("button", { name: "Ventas de hoy" }).click();
  await expect(page.getByRole("cell", { name: "Lapicero" }).first()).toBeVisible();
  await expect(page.getByRole("cell", { name: "Cuaderno" }).first()).toBeVisible();
  await expect(page.getByText(/Costo/)).toHaveCount(0);
});

test("administrador crea producto, registra llegada, anula y ve Ganancias", async ({ page }) => {
  await login(page, "admin");

  await page.getByRole("button", { name: "Inventario" }).click();
  await page.getByRole("button", { name: /Producto nuevo/i }).click();
  await page.locator('input[name="nombre"]').fill("Lapicero e2e");
  await page.locator('input[name="cantidad_stock"]').fill("4");
  await page.locator('input[name="costo"]').fill("200");
  await page.locator('input[name="precio"]').fill("1200");
  await page.getByRole("button", { name: /Guardar/i }).first().click();
  await expect(page.getByText("Lapicero e2e")).toBeVisible();

  const row = page.locator("tr, .row", { hasText: "Lapicero e2e" }).first();
  await row.getByRole("button", { name: /Llegó mercancía/i }).click();
  await page.locator('input[name="restock_qty"]').fill("5");
  await page.getByRole("button", { name: /Agregar al inventario/i }).click();
  await expect(page.getByText(/Se agregaron 5 unidades/)).toBeVisible();

  await page.getByRole("button", { name: "Historial" }).click();
  await page.getByRole("button", { name: "Ventas", exact: true }).click();
  await page.getByRole("button", { name: /Anular venta/i }).first().click();
  await page.getByLabel(/Contraseña de administrador/).fill("clave123");
  await page.getByRole("button", { name: /Confirmar anulación/i }).click();
  await expect(page.getByText(/Movimiento anulado/)).toBeVisible();

  await page.getByRole("button", { name: "Ganancias" }).click();
  await expect(page.getByRole("heading", { name: "Ganancias" })).toBeVisible();
  await expect(page.getByText("Lapicero")).toBeVisible();

  const lapiceroRow = page.locator("tr", { hasText: "Lapicero" }).first();
  await expect(lapiceroRow).toContainText(/80,0\s*%/);
  const cantidadCell = lapiceroRow.locator("td").nth(3);
  const cantidadText = (await cantidadCell.innerText()).trim();
  expect(cantidadText.length).toBeGreaterThan(0);
  expect(cantidadText).toMatch(/^\d+$/);
  expect(Number(cantidadText)).toBeGreaterThan(0);

  await expect(page.getByText("Costo", { exact: true }).first()).toBeVisible();
  const money = async (label) => {
    const card = page.locator(".gain-card", { hasText: label }).first();
    const text = await card.innerText();
    return Number(text.replace(/[^\d,.-]/g, "").replace(/\./g, "").replace(",", "."));
  };
  const ganancia = await money("Ganancia");
  const ingresos = await money("Ingresos");
  const costo = await money("Costo");
  expect(costo).toBeGreaterThan(0);
  expect(ingresos - costo).toBe(ganancia);

  await expect(page.getByText("Evolución diaria")).toHaveCount(0);
  await page.getByRole("button", { name: "Semana" }).click();
  await expect(page.getByText("Evolución diaria")).toBeVisible();
});

test("celular 390px: Vender sin desborde y confirmar visible", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "vendedor");

  await expect(page.getByRole("button", { name: /Confirmar venta/i })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);

  await page.getByPlaceholder(/Buscar producto/).fill("Lapicero");
  await page.getByRole("button", { name: "Agregar" }).first().click();
  await expect(page.getByRole("button", { name: /Confirmar venta/i })).toBeVisible();
});
