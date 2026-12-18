import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Boxes,
  Download,
  FileText,
  Loader2,
  LogOut,
  PackagePlus,
  Search,
  ShoppingCart,
  Trash2,
  TrendingUp,
  Upload,
  Users,
  RotateCcw,
  Clock
} from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { normalizeRoleId } from "./role-id.js";
import { hasPermission, normalizePermissionKey, permissionKey, permissionParts } from "./permissions.js";
import "./styles.css";

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(error, errorInfo) {
    console.error("[ErrorBoundary]", error, errorInfo);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="fatal-error">
          <p>Ocurrió un problema. Recarga la página e intenta de nuevo.</p>
        </div>
      );
    }
    return this.props.children;
  }
}

const API_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:4000";
const ACTIONS = ["ver", "crear", "editar", "eliminar"];

function normalizePath(p) { return "/" + p.replace(/^\/+/, "").replace(/\/+$/, ""); }

function friendlyErrorMessage(err, fallback) {
  const msg = err && err.message ? String(err.message) : "";
  if (!msg || msg === "Failed to fetch" || msg === "NetworkError when attempting to fetch resource." || msg.includes("NetworkError") || msg.includes("fetch")) {
    return "No se pudo conectar con el servidor. Revisa tu conexión e intenta de nuevo.";
  }
  if (/^Error del servidor \(5\d\d\)$/.test(msg) || msg === "Error de servidor") {
    return "Ocurrió un problema en el servidor. Intenta de nuevo en un momento.";
  }
  return msg || fallback;
}

async function downloadExcel(token, path, filename, onError) {
  try {
    const base = API_URL.replace(/\/+$/, "");
    const res = await fetch(`${base}${normalizePath(path)}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) {
      const type = res.headers.get("content-type") || "";
      let msg = "";
      if (type.includes("application/json")) {
        const data = await res.json().catch(() => ({}));
        msg = data.message || "";
      } else {
        msg = (await res.text().catch(() => "")) || "";
      }
      if (!msg || res.status >= 500) {
        throw new Error(res.status >= 500 ? "Ocurrió un problema en el servidor. Intenta de nuevo en un momento." : "No se pudo completar la descarga.");
      }
      throw new Error(msg);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } catch (err) {
    const msg = friendlyErrorMessage(err, "No se pudo completar la descarga.");
    if (onError) onError(msg);
  }
}

function api(token, path, options = {}) {
  const isForm = options.body instanceof FormData;
  const hasJsonBody = options.body && !isForm;
  const base = API_URL.replace(/\/+$/, "");
  const cleanPath = normalizePath(path);
  return fetch(`${base}${cleanPath}`, {
    ...options,
    headers: {
      ...(hasJsonBody ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {})
    }
  }).then(async (res) => {
    const type = res.headers.get("content-type") || "";
    const data = type.includes("application/json") ? await res.json().catch(() => ({})) : await res.text().catch(() => "");
    if (!res.ok) {
      const serverMsg = (data && data.message) || (typeof data === "string" ? data : "");
      if (res.status >= 500) {
        throw new Error(serverMsg && !/^Error/i.test(serverMsg) ? serverMsg : "Ocurrió un problema en el servidor. Intenta de nuevo en un momento.");
      }
      throw new Error(serverMsg || "No se pudo completar la acción.");
    }
    return data;
  }).catch((err) => {
    if (err instanceof TypeError || /Failed to fetch|NetworkError/i.test(String(err.message || ""))) {
      throw new Error("No se pudo conectar con el servidor. Revisa tu conexión e intenta de nuevo.");
    }
    throw err;
  });
}

function todayBogota() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function saleDateBogota(fecha) {
  if (!fecha) return "";
  const d = new Date(String(fecha).replace(" ", "T"));
  if (Number.isNaN(d.getTime())) return String(fecha).slice(0, 10);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

function saleTimeBogota(fecha) {
  if (!fecha) return "";
  const d = new Date(String(fecha).replace(" ", "T"));
  if (Number.isNaN(d.getTime())) {
    const m = String(fecha).match(/(\d{2}:\d{2})/);
    return m ? m[1] : "";
  }
  return new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
}

function App() {
  const [session, setSession] = useState(null);
  if (!session) return <Login onLogin={setSession} />;
  return <Dashboard session={session} onLogout={() => { setSession(null); }} />;
}

function Login({ onLogin }) {
  const [usuario, setUsuario] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [slowServer, setSlowServer] = useState(false);
  const [loading, setLoading] = useState(false);
  const lockRef = useRef(false);
  const slowTimer = useRef(null);

  useEffect(() => {
    fetch(`${API_URL.replace(/\/+$/, "")}/health`).catch(() => {});
    return () => { if (slowTimer.current) clearTimeout(slowTimer.current); };
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (loading || lockRef.current) return;
    lockRef.current = true;
    setError("");
    setLoading(true);
    setSlowServer(false);
    slowTimer.current = setTimeout(() => setSlowServer(true), 4000);
    try {
      const data = await api(null, "/auth/login", {
        method: "POST",
        body: JSON.stringify({ usuario, password })
      });
      onLogin(data);
    } catch (err) {
      setError(friendlyErrorMessage(err, "No se pudo iniciar sesión."));
    } finally {
      if (slowTimer.current) clearTimeout(slowTimer.current);
      setSlowServer(false);
      setLoading(false);
      lockRef.current = false;
    }
  }

  return (
    <main className="login-shell">
      <form className="login-panel" onSubmit={submit}>
        <div className="login-brand"><Boxes size={28} /><span>Papelería</span></div>
        <h1>Ingreso</h1>
        <p className="muted">Ingresa con tu usuario y contraseña.</p>
        <label>Usuario<input name="usuario" placeholder="Usuario" value={usuario} onChange={(e) => setUsuario(e.target.value)} autoFocus autoComplete="username" /></label>
        <label>Contraseña<input name="password" placeholder="Contraseña" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>
        {error && <p className="error">{error}</p>}
        <button className="btn-primary login-btn" disabled={loading}>{loading ? "Entrando..." : "Entrar"}</button>
        {loading && slowServer && <p className="muted">Conectando con el servidor, puede tardar unos segundos la primera vez.</p>}
      </form>
    </main>
  );
}
function ConfirmModal({ isOpen, title, content, onConfirm, onCancel, busy }) {
  if (!isOpen) return null;
  return (
    <div className="modal-overlay">
      <div className="modal">
        <h3>{title}</h3>
        <p style={{ whiteSpace: "pre-line", margin: "16px 0" }}>{content}</p>
        <div className="modal-actions">
          <button className="btn-secondary" onClick={onCancel} disabled={busy}>Cancelar</button>
          <button className="danger" onClick={onConfirm} disabled={busy}>{busy ? <Loader2 size={16} className="spin" /> : null} Sí, eliminar</button>
        </div>
      </div>
    </div>
  );
}

function RevertModal({ isOpen, transaccion, onConfirm, onCancel }) {
  const [password, setPassword] = useState("");
  const [motivo, setMotivo] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (!isOpen) return null;
  const esRestaurar = transaccion?.revertida;

  async function handleConfirm() {
    if (!password) {
      setError("Debes ingresar la contraseña del administrador.");
      return;
    }
    setBusy(true);
    setError("");
    const result = await onConfirm(transaccion.id, password, motivo, esRestaurar);
    if (result.ok) {
      setPassword("");
      setMotivo("");
    } else {
      setError(result.error || "No se pudo completar la operación. Verifica la contraseña e intenta de nuevo.");
    }
    setBusy(false);
  }

  const tipoLabel = { venta: "venta", entrada: "entrada", salida: "salida", ajuste: "ajuste" }[transaccion?.tipo] || "movimiento";

  return (
    <div className="modal-overlay">
      <div className="modal">
        <h3>{esRestaurar ? "Restaurar" : "Anular"} {tipoLabel}</h3>
        <p style={{ whiteSpace: "pre-line", margin: "16px 0" }}>
          Producto: {transaccion?.producto_nombre}{"\n"}
          Cantidad: {transaccion?.cantidad} uds{"\n"}
          Tipo: {transaccion?.tipo}{"\n"}
          Fecha: {transaccion?.fecha}
        </p>
        {error && <p className="error" style={{ margin: "8px 0" }}>{error}</p>}
        <label>
          Motivo (opcional)
          <input name="motivo" placeholder="Ejemplo: se registró por error" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
        </label>
        <label style={{ marginTop: "8px" }}>
          Contraseña de administrador
          <input name="password_confirm" type="password" placeholder="Ingresa tu contraseña" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
        </label>
        <div className="modal-actions" style={{ marginTop: "16px" }}>
          <button className="btn-secondary" onClick={() => { setPassword(""); setMotivo(""); setError(""); onCancel(); }}>Cancelar</button>
          <button className="danger" onClick={handleConfirm} disabled={busy}>{busy ? (esRestaurar ? "Restaurando..." : "Anulando...") : (esRestaurar ? "Confirmar restauración" : "Confirmar anulación")}</button>
        </div>
      </div>
    </div>
  );
}

const VIEW_TITLES = {
  vender: "Vender",
  ventas: "Ventas de hoy",
  inventario: "Inventario",
  historial: "Historial",
  ganancias: "Ganancias",
  mas: "Más"
};

function Dashboard({ session, onLogout }) {
  const token = session.token;
  const role = session.user.rol;
  const isVendedor = role === "vendedor";
  const can = useCallback((key) => hasPermission(session.user, key), [session.user]);
  const canAdmin = useCallback((key) => role === "admin" && can(key), [can, role]);

  const defaultView = "vender";
  const [view, setView] = useState(defaultView);
  const [products, setProducts] = useState([]);
  const [lowStockCount, setLowStockCount] = useState(0);
  const [outOfStockCount, setOutOfStockCount] = useState(0);
  const [sales, setSales] = useState([]);
  const [report, setReport] = useState(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [saleToDelete, setSaleToDelete] = useState(null);
  const [productToDelete, setProductToDelete] = useState(null);
  const [revertTarget, setRevertTarget] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const viewRef = useRef(view);
  viewRef.current = view;
  const searchRef = useRef(search);
  searchRef.current = search;

  const notify = useCallback((m) => { setMessage(m); setTimeout(() => setMessage(""), 5000); }, []);

  const allowedViews = useMemo(() => {
    if (isVendedor) return new Set(["vender", "ventas"]);
    return new Set(["vender", "inventario", "historial", "ganancias", "mas"]);
  }, [isVendedor]);

  useEffect(() => {
    if (view === "transacciones" || view === "ventas_legacy") setView("historial");
    if (view === "config") setView("mas");
  }, [view]);

  useEffect(() => {
    if (!allowedViews.has(view)) setView(defaultView);
  }, [allowedViews, view]);

  async function confirmDeleteSale() {
    if (!saleToDelete) return;
    setDeleting(true);
    try {
      const result = await api(token, `/ventas/${saleToDelete.id}`, { method: "DELETE" });
      notify(result.message || "Venta eliminada");
      setReloadKey(k => k + 1);
    } catch (err) {
      setError(friendlyErrorMessage(err, "No se pudo eliminar la venta."));
    }
    setDeleting(false);
    setSaleToDelete(null);
  }

  async function confirmRevert(movimientoId, password, motivo, esRestaurar) {
    try {
      const endpoint = esRestaurar ? `/transacciones/${movimientoId}/restaurar` : `/transacciones/${movimientoId}/revertir`;
      const result = await api(token, endpoint, {
        method: "POST",
        body: JSON.stringify({ password, motivo: motivo || undefined })
      });
      notify(result.message || (esRestaurar ? "Movimiento restaurado" : "Movimiento anulado"));
      setRevertTarget(null);
      setReloadKey(k => k + 1);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message || "No se pudo completar la acción." };
    }
  }

  async function confirmDeleteProduct() {
    if (!productToDelete) return;
    setDeleting(true);
    try {
      const result = await api(token, `/productos/${productToDelete.id}`, { method: "DELETE" });
      notify(result.message || "Producto eliminado");
      await load();
    } catch (err) {
      setError(friendlyErrorMessage(err, "No se pudo eliminar el producto."));
    }
    setDeleting(false);
    setProductToDelete(null);
  }

  const load = useCallback(async (searchOverride) => {
    setIsLoading(true);
    try {
      const currentSearch = searchOverride !== undefined ? searchOverride : searchRef.current;
      const needProducts = can("productos:ver");
      const needSales = can("ventas:ver");
      const needReport = !isVendedor && can("reportes:ver");
      const results = await Promise.allSettled([
        needProducts ? api(token, `/productos?search=${encodeURIComponent(currentSearch)}`) : Promise.resolve(null),
        needSales ? api(token, "/ventas") : Promise.resolve(null),
        needReport ? api(token, "/reportes/stock") : Promise.resolve(null)
      ]);
      const [productResult, saleResult, reportResult] = results;
      if (productResult.status === "fulfilled" && productResult.value?.products) {
        setProducts(productResult.value.products);
        setLowStockCount(Number(productResult.value.lowStockCount || 0));
        setOutOfStockCount(Number(productResult.value.outOfStockCount || 0));
      }
      if (saleResult.status === "fulfilled" && saleResult.value?.sales) setSales(saleResult.value.sales);
      if (reportResult.status === "fulfilled" && reportResult.value) setReport(reportResult.value);
      const errors = results.filter(r => r.status === "rejected").map(r => r.reason?.message).filter(Boolean);
      setError(errors.length ? errors.join(" ") : "");
    } catch (err) {
      setError(friendlyErrorMessage(err, "No se pudo cargar la información."));
    } finally {
      setIsLoading(false);
    }
  }, [token, can, isVendedor]);

  useEffect(() => {
    if (!search) { load(""); return; }
    const t = setTimeout(() => { setIsLoading(true); load(search); }, 400);
    return () => clearTimeout(t);
  }, [search, load]);
  useEffect(() => { if (reloadKey > 0) load(); }, [reloadKey, load]);

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">P</span>
          <div>
            <h1>Papelería</h1>
            <span className="brand-user">{session.user.usuario} · {session.user.rol}</span>
          </div>
        </div>
        <nav className="tabs" aria-label="Navegación principal">
          <button className={view === "vender" ? "active" : ""} onClick={() => setView("vender")}>Vender</button>
          {isVendedor ? (
            <button className={view === "ventas" ? "active" : ""} onClick={() => setView("ventas")}>Ventas de hoy</button>
          ) : (
            <>
              <button className={view === "inventario" ? "active" : ""} onClick={() => setView("inventario")}>Inventario</button>
              <button className={view === "historial" ? "active" : ""} onClick={() => setView("historial")}>Historial</button>
              {can("reportes:ver") && <button className={view === "ganancias" ? "active" : ""} onClick={() => setView("ganancias")}>Ganancias</button>}
              <button className={view === "mas" ? "active" : ""} onClick={() => setView("mas")}>Más</button>
            </>
          )}
        </nav>
        <div className="header-actions">
          <span className="role-pill">{session.user.rol}</span>
          <button className="btn-ghost" onClick={onLogout} aria-label="Salir"><LogOut size={18} />Salir</button>
        </div>
      </header>

      {error && <p className="error banner-error">{error}</p>}
      {message && <p className="success banner-success">{message}</p>}

      {view === "vender" && (
        <VenderView token={token} products={products} canCrear={can("ventas:crear")} onDone={() => setReloadKey(k => k + 1)} />
      )}

      {view === "ventas" && isVendedor && (
        <VentasHoyView sales={sales} />
      )}

      {view === "inventario" && !isVendedor && (
        <InventarioView
          products={products}
          lowStockCount={lowStockCount}
          outOfStockCount={outOfStockCount}
          search={search}
          setSearch={setSearch}
          isLoading={isLoading}
          canAdmin={canAdmin}
          token={token}
          notify={notify}
          onProductCreated={() => { notify("Producto creado"); load(); }}
          onDone={load}
          setProductToDelete={setProductToDelete}
        />
      )}

      {view === "historial" && !isVendedor && (
        <TransaccionesView token={token} products={products} user={session.user} onRevert={setRevertTarget} canRevert={can("ventas:eliminar")} reloadKey={reloadKey} onExportError={setError} />
      )}

      {view === "ganancias" && !isVendedor && can("reportes:ver") && <Ganancias token={token} onExportError={setError} />}

      {view === "mas" && !isVendedor && (
        <Config token={token} can={can} user={session.user} onExportError={setError} onImported={(msg) => {
          if (msg) { notify(msg); }
          setSearch("");
          setReloadKey(k => k + 1);
          setView("inventario");
        }} />
      )}

      <ConfirmModal
        isOpen={!!saleToDelete}
        title="Eliminar venta"
        content={saleToDelete ? `Producto: ${saleToDelete.producto_nombre}\nCantidad: ${saleToDelete.cantidad}\nTotal: $${saleToDelete.total}\nFecha: ${saleToDelete.fecha}\n\n¿Anular esta venta? El stock será devuelto al inventario.` : ""}
        onConfirm={confirmDeleteSale}
        onCancel={() => setSaleToDelete(null)}
        busy={deleting}
      />
      <ConfirmModal
        isOpen={!!productToDelete}
        title="Eliminar producto"
        content={productToDelete ? `Producto: ${productToDelete.nombre}\nCantidad en stock: ${productToDelete.cantidad_stock}\n\n¿Eliminar este producto?` : ""}
        onConfirm={confirmDeleteProduct}
        onCancel={() => setProductToDelete(null)}
        busy={deleting}
      />
      <RevertModal
        isOpen={!!revertTarget}
        transaccion={revertTarget}
        onConfirm={confirmRevert}
        onCancel={() => setRevertTarget(null)}
      />
    </main>
  );
}
function VenderView({ token, products, canCrear, onDone }) {
  const [query, setQuery] = useState("");
  const [cart, setCart] = useState([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const byId = useMemo(() => { const m = {}; products.forEach(p => { m[String(p.id)] = p; }); return m; }, [products]);
  const filtered = useMemo(() => {
    const t = query.trim().toLowerCase();
    const list = products.filter(p => !t
      || p.nombre?.toLowerCase().includes(t)
      || (p.sku || "").toLowerCase().includes(t)
      || (p.codigo_barras || "").toLowerCase().includes(t)
      || (p.categoria || "").toLowerCase().includes(t));
    return list.slice(0, 60);
  }, [products, query]);

  function stockOf(p) { return Number(p.cantidad_stock) || 0; }
  function inCart(id) { const l = cart.find(x => String(x.id) === String(id)); return l ? l.cantidad : 0; }

  function add(p) {
    if (!canCrear || busy) return;
    const s = stockOf(p);
    if (s <= 0) { setError(`"${p.nombre}" está agotado.`); return; }
    if (inCart(p.id) + 1 > s) { setError(`Solo hay ${s} unidades de "${p.nombre}".`); return; }
    setError("");
    setCart(prev => {
      const f = prev.find(x => String(x.id) === String(p.id));
      if (f) return prev.map(x => String(x.id) === String(p.id) ? { ...x, cantidad: x.cantidad + 1 } : x);
      return [...prev, { productoId: p.id, cantidad: 1 }];
    });
  }

  function setQty(id, qty) {
    const p = byId[String(id)];
    const s = p ? stockOf(p) : 99;
    const q = Math.max(0, Math.min(Number(qty) || 0, s));
    setCart(prev => q <= 0 ? prev.filter(x => String(x.productoId) !== String(id)) : prev.map(x => String(x.productoId) === String(id) ? { ...x, cantidad: q } : x));
  }

  const total = cart.reduce((sum, l) => { const p = byId[String(l.productoId)]; return sum + (p ? Number(p.precio) * l.cantidad : 0); }, 0);
  const uds = cart.reduce((sum, l) => sum + l.cantidad, 0);

  async function confirmar() {
    if (!canCrear || cart.length === 0 || busy) return;
    for (const l of cart) {
      const p = byId[String(l.productoId)];
      if (!p) { setError("Un producto del carrito ya no existe. Actualiza la página."); return; }
      if (p.activo === 0 || p.activo === false) { setError(`"${p.nombre}" ya no está disponible.`); return; }
      if (!p.precio || Number(p.precio) <= 0) { setError(`"${p.nombre}" no tiene un precio válido.`); return; }
      if (l.cantidad > stockOf(p)) { setError(`Solo hay ${stockOf(p)} unidades de "${p.nombre}".`); return; }
    }
    setBusy(true);
    setError("");
    try {
      const result = await api(token, "/ventas", {
        method: "POST",
        body: JSON.stringify({ productos: cart.map(l => ({ productoId: l.productoId, cantidad: l.cantidad })) })
      });
      const cobrado = Number(result.total ?? total);
      const n = Number(result.items ?? uds);
      setMessage(`Venta registrada: ${n} unidades por $${cobrado.toLocaleString("es-CO")}`);
      setCart([]);
      onDone();
    } catch (err) {
      setError(err.message || "No se pudo completar la venta.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="sell-page">
      <div className="sell-layout">
        <div className="sell-catalog panel">
          <div className="panel-head">
            <div>
              <h2>Vender</h2>
              <p className="muted">Busca un producto y agrégalo a la venta.</p>
            </div>
          </div>
          <label className="search search-large" aria-label="Buscar producto">
            <Search size={20} />
            <input name="vender-buscar" placeholder="Buscar producto…" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
          </label>
          {message && <div className="toast success">{message}</div>}
          {error && <div className="toast error">{error}</div>}
          <div className="sell-list">
            {filtered.map(p => {
              const s = stockOf(p);
              const agotado = s <= 0;
              const enCarrito = inCart(p.id);
              return (
                <div className="sell-item" key={p.id}>
                  <div className="sell-item-info">
                    <strong>{p.nombre}</strong>
                    <span className="muted">Quedan {s}</span>
                  </div>
                  <div className="sell-item-right">
                    <span className="sell-price">${Number(p.precio).toLocaleString("es-CO")}</span>
                    <button className="btn-primary btn-add" disabled={!canCrear || agotado || busy || enCarrito >= s} onClick={() => add(p)}>
                      {agotado ? "Agotado" : "Agregar"}
                    </button>
                  </div>
                </div>
              );
            })}
            {filtered.length === 0 && <p className="muted empty-note">No hay productos que coincidan con la búsqueda.</p>}
          </div>
        </div>

        <aside className="cart panel" aria-label="Venta actual">
          <div className="panel-head">
            <div>
              <h2>Venta actual</h2>
              <p className="muted">{uds > 0 ? `${uds} unidad${uds === 1 ? "" : "es"}` : "Sin productos"}</p>
            </div>
          </div>
          <div className="cart-lines">
            {cart.length === 0 && <p className="muted empty-note">Agrega productos desde la lista.</p>}
            {cart.map(l => {
              const p = byId[String(l.productoId)];
              if (!p) return null;
              const lineTotal = Number(p.precio) * l.cantidad;
              return (
                <div className="cart-line" key={l.productoId}>
                  <div className="cart-name">
                    <strong>{p.nombre}</strong>
                    <small>${Number(p.precio).toLocaleString("es-CO")} c/u</small>
                  </div>
                  <div className="qty">
                    <button type="button" className="qty-btn" onClick={() => setQty(l.productoId, l.cantidad - 1)} disabled={busy} aria-label="Quitar uno">−</button>
                    <b className="qty-num">{l.cantidad}</b>
                    <button type="button" className="qty-btn" onClick={() => setQty(l.productoId, l.cantidad + 1)} disabled={busy || l.cantidad >= stockOf(p)} aria-label="Agregar uno">+</button>
                  </div>
                  <div className="cart-line-total">${lineTotal.toLocaleString("es-CO")}</div>
                </div>
              );
            })}
          </div>
          <div className="cart-footer">
            <div className="cart-total"><span>Total</span><strong>${total.toLocaleString("es-CO")}</strong></div>
            <button className="btn-primary confirm-btn" disabled={!canCrear || cart.length === 0 || busy} onClick={confirmar}>
              {busy ? <Loader2 size={20} className="spin" /> : <ShoppingCart size={20} />} {busy ? "Registrando..." : "Confirmar venta"}
            </button>
            {!canCrear && <p className="muted">No tienes permiso para registrar ventas.</p>}
          </div>
        </aside>
      </div>
    </section>
  );
}

function VentasHoyView({ sales }) {
  const today = todayBogota();
  const todays = (sales || []).filter(s => saleDateBogota(s.fecha) === today);
  const lines = todays.flatMap(s => {
    if (Array.isArray(s.detalles) && s.detalles.length > 0) {
      return s.detalles.map(d => ({
        key: `${s.id}-${d.producto_id}`,
        fecha: s.fecha,
        producto: d.producto_nombre || "Producto",
        cantidad: d.cantidad,
        total: d.subtotal
      }));
    }
    return [{
      key: String(s.id),
      fecha: s.fecha,
      producto: s.producto_nombre || "Producto",
      cantidad: s.cantidad,
      total: s.total
    }];
  });
  const total = lines.reduce((sum, line) => sum + (Number(line.total) || 0), 0);

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>Ventas de hoy</h2>
          <p className="muted">{today} · {lines.length} producto{lines.length === 1 ? "" : "s"} vendido{lines.length === 1 ? "" : "s"}</p>
        </div>
        <div className="today-total">
          <span>Total del día</span>
          <strong>${total.toLocaleString("es-CO")}</strong>
        </div>
      </div>
      {lines.length === 0 ? (
        <p className="muted empty-note">Todavía no hay ventas registradas hoy.</p>
      ) : (
        <div className="table-card">
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Hora</th>
                  <th>Producto</th>
                  <th>Cantidad</th>
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {lines.map(line => (
                  <tr key={line.key}>
                    <td>{saleTimeBogota(line.fecha)}</td>
                    <td><strong>{line.producto}</strong></td>
                    <td>{line.cantidad}</td>
                    <td>${Number(line.total || 0).toLocaleString("es-CO")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
function InventarioView({ products, lowStockCount, outOfStockCount, search, setSearch, isLoading, canAdmin, token, notify, onProductCreated, onDone, setProductToDelete }) {
  const [filter, setFilter] = useState("todos");
  const [detail, setDetail] = useState(null);
  const [showAdd, setShowAdd] = useState(false);
  const [restock, setRestock] = useState(null);
  const [restockQty, setRestockQty] = useState("");
  const [restockBusy, setRestockBusy] = useState(false);
  const [restockError, setRestockError] = useState("");

  const filtered = products.filter(p => {
    const s = Number(p.cantidad_stock) || 0;
    const m = Number(p.stock_minimo) > 0 ? Number(p.stock_minimo) : 5;
    const term = search.trim().toLowerCase();
    const matchTerm = !term
      || p.nombre?.toLowerCase().includes(term)
      || (p.categoria || "").toLowerCase().includes(term)
      || (p.codigo_barras || "").toLowerCase().includes(term)
      || String(p.id).includes(term);
    if (!matchTerm) return false;
    if (filter === "agotados") return s <= 0;
    if (filter === "bajo") return s > 0 && s <= m;
    return true;
  });

  function stockState(p) {
    const s = Number(p.cantidad_stock) || 0;
    const m = Number(p.stock_minimo) > 0 ? Number(p.stock_minimo) : 5;
    if (s <= 0) return { label: "Agotado", cls: "stock-out" };
    if (s <= m) return { label: "Pocas unidades", cls: "stock-low" };
    return { label: "Disponible", cls: "stock-ok" };
  }

  async function submitRestock(e) {
    e.preventDefault();
    if (!restock) return;
    const cantidad = Number(restockQty);
    if (!Number.isFinite(cantidad) || cantidad <= 0) {
      setRestockError("Ingresa una cantidad mayor a 0.");
      return;
    }
    setRestockBusy(true);
    setRestockError("");
    try {
      await api(token, `/productos/${restock.id}/movimientos`, {
        method: "POST",
        body: JSON.stringify({ tipo: "entrada", cantidad, nota: "Llegó mercancía" })
      });
      notify(`Se agregaron ${cantidad} unidades a "${restock.nombre}".`);
      setRestock(null);
      setRestockQty("");
      await onDone();
    } catch (err) {
      setRestockError(err.message || "No se pudo registrar la entrada.");
    } finally {
      setRestockBusy(false);
    }
  }

  return (
    <section className="inv-page">
      <div className="panel">
        <div className="panel-head">
          <div>
            <h2>Inventario</h2>
            <p className="muted">Productos con pocas unidades o agotados aparecen primero.</p>
          </div>
          {canAdmin("productos:crear") && (
            <button className="btn-primary" onClick={() => setShowAdd(s => !s)}>{showAdd ? "Cerrar" : "Producto nuevo"}</button>
          )}
        </div>

        {showAdd && canAdmin("productos:crear") && (
          <div className="add-wrap">
            <ProductForm token={token} onDone={() => { setShowAdd(false); onProductCreated(); }} />
          </div>
        )}

        <div className="toolbar">
          <div className="filter-pills">
            <button className={`pill ${filter === "todos" ? "active" : ""}`} onClick={() => setFilter("todos")}>Todos</button>
            <button className={`pill ${filter === "bajo" ? "active" : ""}`} onClick={() => setFilter("bajo")}>Pocas unidades ({lowStockCount})</button>
            <button className={`pill ${filter === "agotados" ? "active" : ""}`} onClick={() => setFilter("agotados")}>Agotados ({outOfStockCount})</button>
          </div>
          <label className="search" aria-label="Buscar por nombre o código">
            <Search size={18} />
            <input name="search" placeholder="Buscar por nombre o código…" value={search} onChange={(e) => setSearch(e.target.value)} />
            {isLoading && <span className="spinner" />}
          </label>
        </div>

        <div className="table-card">
          <div className="table-scroll">
            <table className="data-table inventory-table">
              <thead>
                <tr>
                  <th>Producto</th>
                  <th>Quedan</th>
                  <th>Precio</th>
                  <th>Estado</th>
                  <th>Acción</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => {
                  const st = stockState(p);
                  const isActive = detail && String(detail.id) === String(p.id);
                  return (
                    <tr key={p.id} className={isActive ? "active-row" : ""} onClick={() => setDetail(p)}>
                      <td>
                        <div className="cell-product">
                          <span className="name">{p.nombre}</span>
                          {(p.categoria || p.codigo_barras || p.sku) && <span className="cat">{[p.categoria, p.sku, p.codigo_barras].filter(Boolean).join(" · ")}</span>}
                        </div>
                      </td>
                      <td>{Number(p.cantidad_stock) || 0}</td>
                      <td>${Number(p.precio).toLocaleString("es-CO")}</td>
                      <td><span className={`stock-tag ${st.cls}`}>{st.label}</span></td>
                      <td>
                        {canAdmin("stock:crear") && (
                          <button className="btn-ghost btn-small" onClick={(e) => { e.stopPropagation(); setRestock(p); setRestockQty(""); setRestockError(""); }}>Llegó mercancía</button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {filtered.length === 0 && (
                  <tr><td colSpan="5" className="empty-cell">No hay productos que coincidan.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {restock && (
        <div className="modal-overlay">
          <form className="modal" onSubmit={submitRestock}>
            <h3>Llegó mercancía</h3>
            <p className="muted">{restock.nombre}. Quedan {Number(restock.cantidad_stock) || 0} unidades.</p>
            {restockError && <p className="error">{restockError}</p>}
            <label>
              Cantidad que llegó
              <input name="restock_qty" type="number" min="1" value={restockQty} onChange={(e) => setRestockQty(e.target.value)} autoFocus />
            </label>
            <div className="modal-actions">
              <button type="button" className="btn-secondary" onClick={() => setRestock(null)} disabled={restockBusy}>Cancelar</button>
              <button type="submit" className="btn-primary" disabled={restockBusy}>{restockBusy ? "Guardando..." : "Agregar al inventario"}</button>
            </div>
          </form>
        </div>
      )}

      {detail && (
        <div className="drawer-root">
          <div className="drawer-backdrop" onClick={() => setDetail(null)} />
          <aside className="detail-panel drawer" role="dialog" aria-label="Detalle de producto">
            <div className="detail-head">
              <div>
                <h3>{detail.nombre}</h3>
                <p className="muted">{detail.categoria || "Sin categoría"}</p>
              </div>
              <button className="btn-ghost btn-small" onClick={() => setDetail(null)}>Cerrar</button>
            </div>
            <DetailPanel product={detail} token={token} onDone={() => { setDetail(null); onDone(); }} onMessage={notify} can={canAdmin} onDeleteRequest={setProductToDelete} />
          </aside>
        </div>
      )}
    </section>
  );
}

function ProductForm({ token, onDone }) {
  const empty = { nombre: "", cantidad_stock: "", precio: "", costo: "" };
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const payload = {
        nombre: form.nombre,
        cantidad_stock: Number(form.cantidad_stock) || 0,
        precio: Number(form.precio) || 0,
        costo: Number(form.costo) || 0,
        stock_minimo: 0,
        codigo_barras: "",
        sku: "",
        categoria: ""
      };
      await api(token, "/productos", { method: "POST", body: JSON.stringify(payload) });
      setForm(empty);
      onDone();
    } catch (err) {
      setError(err.message || "No se pudo crear el producto.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="product-form" onSubmit={submit}>
      <label>Nombre del producto<input name="nombre" required placeholder="Ejemplo: Cuaderno rayado" value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} /></label>
      <label>Unidades<input name="cantidad_stock" required type="number" min="0" placeholder="0" value={form.cantidad_stock} onChange={(e) => setForm({ ...form, cantidad_stock: e.target.value })} /></label>
      <label>Costo<input name="costo" type="number" min="0" placeholder="0" value={form.costo} onChange={(e) => setForm({ ...form, costo: e.target.value })} /></label>
      <label>Precio<input name="precio" required type="number" min="0" placeholder="0" value={form.precio} onChange={(e) => setForm({ ...form, precio: e.target.value })} /></label>
      <button className="btn-primary" title="Agregar producto" disabled={busy}>{busy ? <Loader2 size={18} className="spin" /> : <PackagePlus size={18} />}<span className="btn-label">Guardar</span></button>
      {error && <p className="error form-error">{error}</p>}
    </form>
  );
}

function DetailPanel({ product, token, onDone, onMessage, can, onDeleteRequest }) {
  const [stock, setStock] = useState(Number(product.cantidad_stock) || 0);
  const [costo, setCosto] = useState(product.costo ?? "");
  const [precio, setPrecio] = useState(product.precio ?? "");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setStock(Number(product.cantidad_stock) || 0);
    setCosto(product.costo ?? "");
    setPrecio(product.precio ?? "");
  }, [product]);

  const costoN = Number(costo) || 0;
  const precioN = Number(precio) || 0;
  const ganancia = precioN - costoN;
  const margenPct = precioN > 0 ? (ganancia / precioN) * 100 : 0;

  async function guardar() {
    if (!can("productos:editar")) return;
    setBusy(true);
    try {
      const payload = {
        nombre: product.nombre,
        precio: Number(precio) || 0,
        costo: Number(costo) || 0,
        cantidad_stock: Number(stock) || 0
      };
      await api(token, `/productos/${product.id}`, { method: "PUT", body: JSON.stringify(payload) });
      onMessage(`Producto "${product.nombre}" actualizado.`);
      onDone();
    } catch (err) {
      onMessage(err.message || "No se pudo guardar el producto.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="detail-body">
      <div className="detail-field">
        <label>Unidades disponibles</label>
        <div className="stepper">
          <button type="button" onClick={() => setStock(Math.max(0, stock - 1))} disabled={busy || !can("productos:editar")}>−</button>
          <span className="val">{stock}</span>
          <button type="button" onClick={() => setStock(stock + 1)} disabled={busy || !can("productos:editar")}>+</button>
        </div>
      </div>
      <div className="field-price">
        <div className="detail-field">
          <label>Costo</label>
          <input className="price-input" type="number" min="0" value={costo} onChange={(e) => setCosto(e.target.value)} disabled={busy || !can("productos:editar")} />
        </div>
        <div className="detail-field">
          <label>Precio</label>
          <input className="price-input" type="number" min="0" value={precio} onChange={(e) => setPrecio(e.target.value)} disabled={busy || !can("productos:editar")} />
        </div>
      </div>
      <div className="margin-box">
        <span className="m-label">Ganancia por unidad</span>
        <span className="m-value">${ganancia.toLocaleString("es-CO")} ({margenPct.toFixed(1)}%)</span>
      </div>
      <div className="detail-actions">
        {can("productos:editar") && <button className="btn-primary" onClick={guardar} disabled={busy}>{busy ? <Loader2 size={16} className="spin" /> : "Guardar cambios"}</button>}
        {can("productos:eliminar") && <button className="btn-secondary" onClick={() => onDeleteRequest(product)} disabled={busy}>Eliminar</button>}
      </div>
    </div>
  );
}
function TransaccionesView({ token, products, user, onRevert, canRevert, reloadKey, onExportError }) {
  const [transactions, setTransactions] = useState([]);
  const [filters, setFilters] = useState({ fechaDesde: "", fechaHasta: "", producto: "" });
  const [tipoFilter, setTipoFilter] = useState("todas");
  const [loading, setLoading] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const query = new URLSearchParams();
      if (filters.fechaDesde) query.set("fechaDesde", filters.fechaDesde);
      if (filters.fechaHasta) query.set("fechaHasta", filters.fechaHasta);
      if (filters.producto) query.set("producto", filters.producto);
      if (tipoFilter === "ventas") { query.set("tipo", "venta"); query.set("revertida", "0"); }
      else if (tipoFilter === "canceladas") { query.set("revertida", "1"); }
      else { query.set("revertida", "0"); }
      query.set("limit", "200");
      const data = await api(token, `/transacciones?${query.toString()}`);
      setTransactions(data.transactions || data || []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, [tipoFilter, reloadKey]);

  const priceById = useMemo(() => {
    const m = {};
    (products || []).forEach(p => {
      const key = String(p.id);
      m[key] = Number(p.precio) || 0;
      if (p.nombre) m["n:" + p.nombre.toLowerCase()] = Number(p.precio) || 0;
    });
    return m;
  }, [products]);

  function rowTotal(t) {
    if (t.tipo !== "venta") return null;
    const unit = priceById[String(t.producto_id)] ?? priceById["n:" + String(t.producto_nombre || "").toLowerCase()] ?? 0;
    if (!unit) return null;
    return Number(t.cantidad) * unit;
  }

  const tipos = [
    { value: "todas", label: "Todas" },
    { value: "ventas", label: "Ventas" },
    { value: "canceladas", label: "Canceladas" }
  ];

  return (
    <section className="panel tx-page">
      <div className="panel-head">
        <div>
          <h2>Historial</h2>
          <p className="muted">Ventas y movimientos. Puedes anular una venta o restaurarla con contraseña de administrador.</p>
        </div>
        <button className="btn-ghost" onClick={() => downloadExcel(token, "/exportar/ventas", "ventas.xlsx", onExportError)} title="Exportar ventas"><Download size={16} /> Exportar</button>
      </div>

      <div className="filters tx-filters">
        <label>Desde<input name="tx-fecha_desde" type="date" value={filters.fechaDesde} onChange={(e) => setFilters({ ...filters, fechaDesde: e.target.value })} /></label>
        <label>Hasta<input name="tx-fecha_hasta" type="date" value={filters.fechaHasta} onChange={(e) => setFilters({ ...filters, fechaHasta: e.target.value })} /></label>
        <label>Producto<input name="tx-producto" placeholder="Buscar producto" value={filters.producto} onChange={(e) => setFilters({ ...filters, producto: e.target.value })} /></label>
        <div className="filter-actions"><button className="btn-secondary" onClick={load}>Filtrar</button></div>
      </div>

      <div className="filter-pills">
        {tipos.map(t => (
          <button key={t.value} className={`pill ${tipoFilter === t.value ? "active" : ""}`} onClick={() => setTipoFilter(t.value)}>{t.label}</button>
        ))}
      </div>

      <div className="table-card">
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Producto</th>
                <th>Movimiento</th>
                <th>Cantidad</th>
                <th>Total</th>
                {canRevert && <th>Acción</th>}
              </tr>
            </thead>
            <tbody>
              {transactions.map(t => {
                const tot = rowTotal(t);
                const tipoLabel = t.revertida ? "Cancelada" : t.tipo;
                return (
                  <tr key={t.id} className={t.revertida ? "is-reverted" : ""}>
                    <td className="tx-fecha">{t.fecha}</td>
                    <td>
                      <strong>{t.producto_nombre || "Producto"}</strong>
                      {(t.nota || t.usuario_nombre || t.motivo_reversion) && <small className="tx-meta">{[t.usuario_nombre, t.nota, t.revertida && t.motivo_reversion ? `Motivo: ${t.motivo_reversion}` : null].filter(Boolean).join(" · ")}</small>}
                    </td>
                    <td><span className={`status-pill ${t.revertida ? "status-cancelada" : `status-${t.tipo}`}`}>{tipoLabel}</span></td>
                    <td>{t.cantidad} uds</td>
                    <td>{tot != null ? `$${tot.toLocaleString("es-CO")}` : "—"}</td>
                    {canRevert && (
                      <td>
                        <button className={t.revertida ? "btn-ghost btn-small" : "danger btn-small"} onClick={() => onRevert(t)}>
                          {t.revertida ? "Restaurar" : "Anular venta"}
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
              {!loading && transactions.length === 0 && (
                <tr><td colSpan={canRevert ? 6 : 5} className="empty-cell">No hay movimientos para mostrar.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      {loading && <p className="muted">Cargando...</p>}
    </section>
  );
}
function Ganancias({ token, onExportError }) {
  const [data, setData] = useState({ products: [], totalGanancia: 0, totalIngresos: 0, costosEstimados: false });
  const [evolution, setEvolution] = useState([]);
  const [periodo, setPeriodo] = useState("dia");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      const [res, evo] = await Promise.all([
        api(token, `/reportes/ganancias?periodo=${periodo}`),
        api(token, `/reportes/ganancias/evolucion?periodo=${periodo}`)
      ]);
      setData(res);
      setEvolution(Array.isArray(evo) ? evo : []);
    } catch (err) {
      setError(err.message || "No se pudo cargar el reporte.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, [periodo]);

  const periodos = [
    { value: "dia", label: "Día" },
    { value: "semana", label: "Semana" },
    { value: "mes", label: "Mes" }
  ];

  return (
    <section className="panel gain-page">
      <div className="panel-head">
        <div>
          <h2>Ganancias</h2>
          <p className="muted">Resumen del periodo seleccionado.</p>
        </div>
        <div className="gain-tools">
          <div className="period-filters" role="tablist" aria-label="Periodo">
            {periodos.map(p => (
              <button key={p.value} className={`period-btn${periodo === p.value ? " active" : ""}`} onClick={() => setPeriodo(p.value)}>{p.label}</button>
            ))}
          </div>
          <button className="btn-ghost" onClick={() => downloadExcel(token, "/exportar/ganancias", "ganancias.xlsx", onExportError)} title="Exportar ganancias"><Download size={16} /> Exportar</button>
        </div>
      </div>

      {error && <p className="error">{error}</p>}

      {!loading && (
        <>
          <div className="gain-cards">
            <div className="gain-card">
              <span className="gain-label">Ganancia</span>
              <strong className="gain-value">${Number(data.totalGanancia || 0).toLocaleString("es-CO")}</strong>
            </div>
            <div className="gain-card">
              <span className="gain-label">Ingresos</span>
              <strong className="gain-value">${Number(data.totalIngresos || 0).toLocaleString("es-CO")}</strong>
            </div>
          </div>

          {data.costosEstimados && (
            <p className="warning-note">Algunos productos no tienen costo registrado. La ganancia puede estar estimada.</p>
          )}

          <div className="chart-box">
            <h3>Evolución diaria</h3>
            {evolution.length > 0 ? (
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={evolution} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e3e1da" />
                  <XAxis dataKey="dia" tick={{ fontSize: 11, fill: "#58605c" }} tickFormatter={(v) => String(v).slice(5)} interval="preserveStartEnd" />
                  <YAxis tick={{ fontSize: 11, fill: "#58605c" }} />
                  <Tooltip contentStyle={{ background: "#fff", border: "1px solid #e3e1da", borderRadius: "8px", fontSize: "13px" }} formatter={(v) => [`$${Number(v || 0).toLocaleString("es-CO")}`, "Ganancia"]} labelFormatter={(l) => `Día: ${l}`} />
                  <Bar dataKey="ganancia" fill="#17694a" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <p className="muted">No hay datos de evolución para este periodo.</p>
            )}
          </div>

          {data.products.length === 0 ? <p className="muted">Sin datos en este periodo.</p> : (
            <div className="table-card">
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Producto</th>
                      <th>Costo</th>
                      <th>Precio</th>
                      <th>Cantidad</th>
                      <th>Margen</th>
                      <th>Ganancia</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.products.map(p => {
                      const perdida = (p.ganancia_unitaria ?? 0) < 0;
                      return (
                        <tr key={p.id}>
                          <td><strong>{p.nombre}</strong></td>
                          <td>${Number(p.costo || 0).toLocaleString("es-CO")}</td>
                          <td>${Number(p.precio || 0).toLocaleString("es-CO")}</td>
                          <td>{p.cantidad}</td>
                          <td className={perdida ? "col-perdida" : ""}>{p.margen}%</td>
                          <td className={perdida ? "col-perdida" : "col-ganancia-total"}>${Number(p.ganancia_total || 0).toLocaleString("es-CO")}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
      {loading && <p className="muted">Cargando...</p>}
    </section>
  );
}
function Config({ token, can, user, onExportError, onImported }) {
  const [section, setSection] = useState("");
  function dl(path, filename) { downloadExcel(token, path, filename, onExportError); }

  const sections = [
    can("usuarios:ver") && { id: "usuarios", label: "Usuarios" },
    can("roles:ver") && { id: "roles", label: "Roles" },
    can("importacion:ver") && { id: "importacion", label: "Importación" },
    { id: "exportacion", label: "Exportación" },
    can("productos:eliminar") && { id: "papelera", label: "Papelera" },
    { id: "ayuda", label: "Ayuda" }
  ].filter(Boolean);

  return (
    <section className="panel cfg-page">
      <div className="panel-head">
        <div>
          <h2>Más</h2>
          <p className="muted">Elige una sección. Cada una carga solo cuando la abres.</p>
        </div>
      </div>

      <nav className="tabs cfg-menu" aria-label="Secciones de Más">
        {sections.map(item => (
          <button key={item.id} className={section === item.id ? "active" : ""} onClick={() => setSection(item.id)}>{item.label}</button>
        ))}
      </nav>

      <div className="cfg-list">
        {section === "usuarios" && can("usuarios:ver") && (
          <div className="cfg-block"><UsersPanel token={token} /></div>
        )}
        {section === "roles" && can("roles:ver") && (
          <div className="cfg-block"><RolesPanel token={token} /></div>
        )}
        {section === "importacion" && can("importacion:ver") && (
          <>
            <div className="cfg-block"><ImportPanel token={token} onImported={onImported} /></div>
            <div className="cfg-block"><ImportLogPanel token={token} /></div>
          </>
        )}
        {section === "exportacion" && (
          <div className="cfg-row">
            <span><strong>Exportar</strong><small>Descarga información en Excel.</small></span>
            <span className="cfg-exports">
              <button className="btn-ghost" onClick={() => dl("/exportar/productos", "productos.xlsx")}>Productos</button>
              <button className="btn-ghost" onClick={() => dl("/exportar/ventas", "ventas.xlsx")}>Ventas</button>
              <button className="btn-ghost" onClick={() => dl("/exportar/ganancias", "ganancias.xlsx")}>Ganancias</button>
              <button className="btn-ghost" onClick={() => dl("/exportar/reportes", "reportes.xlsx")}>Reportes</button>
            </span>
          </div>
        )}
        {section === "papelera" && can("productos:eliminar") && (
          <div className="cfg-block"><TrashPanel token={token} /></div>
        )}
        {section === "ayuda" && (
          <>
            <div className="cfg-row">
              <span><strong>{user?.usuario}</strong><small>Rol: {user?.rol}</small></span>
            </div>
            <div className="cfg-row">
              <span><strong>Manual de uso</strong><small>Guía rápida de la aplicación.</small></span>
              <button className="btn-ghost" onClick={() => window.open("/manual.html", "_blank")}><FileText size={16} /> Abrir manual</button>
            </div>
          </>
        )}
        {section === "" && <p className="muted empty-note">Selecciona una sección para ver su contenido.</p>}
      </div>
    </section>
  );
}

function ImportPanel({ token, onImported }) {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function downloadTemplate() {
    try {
      const text = await api(token, "/importaciones/plantilla");
      const blob = new Blob([text], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "plantilla-productos.csv";
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setMessage(err.message || "No se pudo descargar la plantilla.");
    }
  }

  async function importFile(event) {
    event.preventDefault();
    if (!file) return;
    setBusy(true);
    setMessage("");
    setPreview(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const data = await api(token, "/importaciones/preview", { method: "POST", body: fd });
      setPreview(data.preview);
    } catch (err) {
      setMessage(err.message || "No se pudo leer el archivo.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmImport() {
    const hasReductions = preview.actualizados.some((item) => item.disminuyeStock);
    const noQtyWarning = preview.noQuantityColumn ? "Aviso: este archivo no incluye columna de unidades. " : "";
    const text = hasReductions
      ? `${noQtyWarning}Hay productos cuyo stock bajará. ¿Confirmas la importación?`
      : `${noQtyWarning}¿Confirmas la importación?`;
    if (!window.confirm(text)) return;

    setBusy(true);
    try {
      const data = await api(token, "/importaciones/confirmar", { method: "POST", body: JSON.stringify({ token: preview.token }) });
      setPreview(null);
      setFile(null);
      await onImported(`Importación aplicada: ${data.result.created} creados, ${data.result.updated} actualizados, ${data.result.unchanged || 0} sin cambios.`);
    } catch (err) {
      setMessage(err.message || "No se pudo importar.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel sub-panel">
      <div className="panel-head">
        <div>
          <h3>Importación Excel/CSV</h3>
          <p className="muted">Carga productos desde un archivo.</p>
        </div>
        <button className="btn-ghost" type="button" onClick={downloadTemplate}><Download size={16} />Plantilla</button>
      </div>
      <form className="upload-line" onSubmit={importFile}>
        <input name="import-file" type="file" accept=".csv,.xlsx,.xls" onChange={(e) => setFile(e.target.files?.[0] || null)} />
        <button className="btn-primary" disabled={busy || !file}>{busy ? <Loader2 size={16} className="spin" /> : <Upload size={16} />}{busy ? "Procesando" : "Revisar archivo"}</button>
      </form>
      {message && <p className="error">{message}</p>}
      {preview && <ImportPreview preview={preview} onConfirm={confirmImport} busy={busy} />}
    </div>
  );
}

function ImportPreview({ preview, onConfirm, busy }) {
  const reductions = preview.actualizados.filter((item) => item.disminuyeStock).length;
  const total = preview.nuevos.length + preview.actualizados.length + preview.errores.length + (preview.unchanged || 0);
  return (
    <div className="preview">
      <div className="preview-stats">
        <span><strong>Total procesado:</strong> {total} filas</span>
        <span><strong>Sin cambios:</strong> {preview.unchanged || 0}</span>
      </div>
      {preview.noQuantityColumn && <p className="warning-note">Este archivo no incluye columna de unidades. El stock existente se mantendrá.</p>}
      {reductions > 0 && <p className="warning-note">{reductions} producto(s) quedarán con menos stock que antes.</p>}
      <h4>Nuevos ({preview.nuevos.length})</h4>
      <PreviewTable rows={preview.nuevos.map((x) => ({ row: x.rowNumber, nombre: x.nuevo.nombre, stock: x.nuevo.cantidad_stock ?? 0, precio: x.nuevo.precio ?? 0 }))} />
      <h4>Actualizados ({preview.actualizados.length})</h4>
      <PreviewTable rows={preview.actualizados.map((x) => ({ row: x.rowNumber, nombre: x.nombre, stock: `${x.anterior.cantidad_stock} -> ${x.nuevo.cantidad_stock ?? x.anterior.cantidad_stock}`, precio: `${x.anterior.precio} -> ${x.nuevo.precio ?? x.anterior.precio}`, alerta: x.disminuyeStock ? "Baja stock" : "" }))} />
      <h4>Errores ({preview.errores.length})</h4>
      <PreviewTable rows={preview.errores.map((x) => ({ row: x.rowNumber, nombre: x.row.nombre || "Fila sin nombre", stock: x.row.cantidad ?? "-", precio: x.row.precio ?? "-", alerta: x.errores.join(", ") }))} />
      <button className="btn-primary" onClick={onConfirm} disabled={busy}>{busy ? <Loader2 size={16} className="spin" /> : null}Confirmar importación</button>
    </div>
  );
}

function PreviewTable({ rows }) {
  if (rows.length === 0) return <p className="muted">Sin filas</p>;
  return <div className="mini-table">{rows.slice(0, 20).map((row, i) => <div className="mini-row" key={i}><span>#{row.row}</span><strong>{row.nombre}</strong><span>{row.stock}</span><span>{row.precio}</span><em>{row.alerta}</em></div>)}</div>;
}

function UsersPanel({ token }) {
  const [users, setUsers] = useState([]);
  const [roles, setRoles] = useState([]);
  const [form, setForm] = useState({ usuario: "", password: "", rol_id: "" });
  const [error, setError] = useState("");

  async function load() {
    try {
      const [userData, roleData] = await Promise.all([api(token, "/usuarios"), api(token, "/roles")]);
      setUsers(userData.users || []);
      setRoles(roleData.roles || []);
      if (!form.rol_id && roleData.roles?.[0]) setForm((x) => ({ ...x, rol_id: roleData.roles[0].id }));
    } catch (err) {
      setError(err.message || "No se pudieron cargar los usuarios.");
    }
  }
  useEffect(() => { load(); }, []);

  async function create(event) {
    event.preventDefault();
    setError("");
    try {
      await api(token, "/usuarios", { method: "POST", body: JSON.stringify({ ...form, rol_id: normalizeRoleId(form.rol_id) }) });
      setForm({ usuario: "", password: "", rol_id: roles[0]?.id || "" });
      load();
    } catch (err) {
      setError(err.message || "No se pudo crear el usuario.");
    }
  }

  async function deactivate(id) {
    if (!window.confirm("¿Desactivar usuario?")) return;
    try {
      await api(token, `/usuarios/${id}`, { method: "DELETE" });
      load();
    } catch (err) {
      setError(err.message || "No se pudo desactivar el usuario.");
    }
  }

  return (
    <div className="panel sub-panel">
      <div className="panel-head">
        <div><h3>Usuarios</h3><p className="muted">Crea o desactiva usuarios.</p></div>
      </div>
      {error && <p className="error">{error}</p>}
      <form className="user-form" onSubmit={create}>
        <input name="user-usuario" placeholder="Usuario" value={form.usuario} onChange={(e) => setForm({ ...form, usuario: e.target.value })} />
        <input name="user-password" placeholder="Contraseña" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        <select name="user-rol_id" value={form.rol_id} onChange={(e) => setForm({ ...form, rol_id: e.target.value })}>{roles.map((role) => <option key={role.id} value={role.id}>{role.nombre}</option>)}</select>
        <button className="btn-primary">Crear</button>
      </form>
      <div className="table simple-list">
        {users.map((user) => (
          <div className="row simple-row" key={user.id}>
            <div><strong>{user.usuario}</strong><span className="muted">{user.rol}</span></div>
            <span>{user.activo ? "Activo" : "Inactivo"}</span>
            <button className="btn-secondary" onClick={() => deactivate(user.id)}>Desactivar</button>
          </div>
        ))}
      </div>
    </div>
  );
}

function RolesPanel({ token }) {
  const [roles, setRoles] = useState([]);
  const [permissions, setPermissions] = useState([]);
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState("");

  async function load() {
    try {
      const data = await api(token, "/roles");
      setRoles(data.roles || []);
      setPermissions(data.permissions || []);
      setSelected((current) => current || data.roles?.[0] || null);
    } catch (err) {
      setError(err.message || "No se pudieron cargar los roles.");
    }
  }
  useEffect(() => { load(); }, []);

  async function save() {
    if (!selected) return;
    setError("");
    try {
      const path = selected.id ? `/roles/${selected.id}` : "/roles";
      await api(token, path, { method: selected.id ? "PUT" : "POST", body: JSON.stringify(selected) });
      setSelected(null);
      load();
    } catch (err) {
      setError(err.message || "No se pudo guardar el rol.");
    }
  }

  const modules = [...new Set(permissions.map((item) => permissionParts(item)[0]).filter(Boolean))];
  const toggle = (key) => {
    const normalizedKey = normalizePermissionKey(key);
    const current = new Set((selected.permisos || []).map(normalizePermissionKey));
    current.has(normalizedKey) ? current.delete(normalizedKey) : current.add(normalizedKey);
    setSelected({ ...selected, permisos: [...current] });
  };

  return (
    <div className="panel sub-panel">
      <div className="panel-head">
        <div><h3>Roles y permisos</h3><p className="muted">Ajusta lo que cada rol puede hacer.</p></div>
        <button className="btn-ghost" onClick={() => setSelected({ nombre: "Nuevo rol", permisos: [] })}>Nuevo rol</button>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="role-layout">
        <div className="role-list">{roles.map((role) => <button className={selected?.id === role.id ? "active" : ""} onClick={() => setSelected(role)} key={role.id}>{role.nombre}</button>)}</div>
        {selected && <div className="permissions">
          <label>Nombre del rol<input name="rol-nombre" value={selected.nombre} onChange={(e) => setSelected({ ...selected, nombre: e.target.value })} /></label>
          {modules.map((modulo) => <div className="perm-row" key={modulo}><strong>{modulo}</strong>{ACTIONS.map((accion) => {
            const key = permissionKey(modulo, accion);
            const checked = (selected.permisos || []).map(normalizePermissionKey).includes(key);
            return <label key={key}><input name={"perm-" + key} type="checkbox" checked={checked} onChange={() => toggle(key)} />{accion}</label>;
          })}</div>)}
          <button className="btn-primary" onClick={save}>Guardar rol</button>
        </div>}
      </div>
    </div>
  );
}

function ImportLogPanel({ token }) {
  const [logs, setLogs] = useState([]);
  const [filters, setFilters] = useState({ fechaDesde: "", fechaHasta: "", producto: "" });
  async function load() {
    try {
      const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString();
      const data = await api(token, `/importaciones/bitacora?${query}`);
      setLogs(data.logs || []);
    } catch (_err) {
      setLogs([]);
    }
  }
  useEffect(() => { load(); }, []);
  return (
    <div className="panel sub-panel">
      <div className="panel-head">
        <div><h3>Bitácora de importaciones</h3><p className="muted">Cambios hechos por importaciones.</p></div>
      </div>
      <div className="filters">
        <label>Desde<input name="log-fecha_desde" type="date" value={filters.fechaDesde} onChange={(e) => setFilters({ ...filters, fechaDesde: e.target.value })} /></label>
        <label>Hasta<input name="log-fecha_hasta" type="date" value={filters.fechaHasta} onChange={(e) => setFilters({ ...filters, fechaHasta: e.target.value })} /></label>
        <label>Producto<input name="log-producto" placeholder="Producto" value={filters.producto} onChange={(e) => setFilters({ ...filters, producto: e.target.value })} /></label>
        <div className="filter-actions"><button className="btn-secondary" onClick={load}>Filtrar</button></div>
      </div>
      <div className="table simple-list">
        {logs.map((log) => (
          <div className="row simple-row" key={log.id}>
            <div><strong>{log.producto_nombre}</strong><span className="muted">{log.archivo_origen} · {log.usuario_admin}</span></div>
            <span>{log.tipo_cambio}</span>
            <span className="muted">{log.fecha_hora}</span>
          </div>
        ))}
        {logs.length === 0 && <p className="muted">Sin registros.</p>}
      </div>
    </div>
  );
}

function TrashPanel({ token }) {
  const [products, setProducts] = useState([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [busyId, setBusyId] = useState(null);

  async function load() {
    try {
      const data = await api(token, "/productos/papelera");
      setProducts(data.products || []);
    } catch (err) {
      setMessage(err.message || "No se pudo cargar la papelera.");
    }
  }

  useEffect(() => { load(); }, []);

  async function restore(id) {
    setBusyId(id);
    try {
      await api(token, `/productos/${id}/restaurar`, { method: "POST" });
      setMessage("Producto restaurado.");
      load();
    } catch (err) {
      setMessage(err.message || "No se pudo restaurar.");
    } finally {
      setBusyId(null);
    }
  }

  async function purgeAll() {
    if (!window.confirm("¿Eliminar físicamente los productos en papelera con más de 7 días?")) return;
    setBusy(true);
    try {
      const result = await api(token, "/productos/purgar", { method: "POST" });
      setMessage(`Papelera purgada: ${result.purged} productos eliminados.`);
      load();
    } catch (err) {
      setMessage(err.message || "No se pudo purgar la papelera.");
    } finally {
      setBusy(false);
    }
  }

  function daysRemaining(fecha) {
    if (!fecha) return "-";
    const eliminado = new Date(fecha);
    const now = new Date();
    const diff = 7 - Math.floor((now - eliminado) / (1000 * 60 * 60 * 24));
    return diff > 0 ? `${diff} día(s)` : "Vence hoy";
  }

  return (
    <div className="panel sub-panel">
      <div className="panel-head">
        <div><h3>Papelera</h3><p className="muted">Productos eliminados que aún se pueden restaurar.</p></div>
        <button className="danger" onClick={purgeAll} disabled={busy}>{busy ? <Loader2 size={16} className="spin" /> : <Trash2 size={16} />}Purgar antiguos</button>
      </div>
      {message && <p className="muted">{message}</p>}
      {products.length === 0 ? (
        <p className="muted">La papelera está vacía.</p>
      ) : (
        <div className="table simple-list">
          {products.map((p) => (
            <div className="row trash-row" key={p.id}>
              <div>
                <strong>{p.nombre}</strong>
                <span className="trash-meta">
                  Eliminado por: {p.eliminado_por_usuario || "Desconocido"} · {p.fecha_eliminacion ? new Date(p.fecha_eliminacion).toLocaleString("es-CO") : ""}
                </span>
              </div>
              <span>{p.cantidad_stock} uds</span>
              <span className="trash-timer"><Clock size={14} />{daysRemaining(p.fecha_eliminacion)}</span>
              <div className="actions">
                <button className="btn-ghost btn-small" onClick={() => restore(p.id)} title="Restaurar" disabled={busyId === p.id}>{busyId === p.id ? <Loader2 size={16} className="spin" /> : <RotateCcw size={16} />}Restaurar</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")).render(<ErrorBoundary><App /></ErrorBoundary>);
