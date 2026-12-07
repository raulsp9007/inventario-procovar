import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, X, Search, Plus, Package, Phone, ChevronRight, Users } from "lucide-react";
import { getRegistryStats } from "./customerRegistry";
import { cubanPhoneLocalPart } from "./customerHelpers";
import { searchCustomers, searchProducts, productInfo, customerInfo } from "./globalSearch";
import { formatDateShort, todayStr } from "./dateUtils";
import { formatCUP, formatUSD } from "./money";

// Lupa del encabezado: pantalla de búsqueda con clientes y productos. Cada resultado trae sus acciones directas (Pedido / Ficha) y al
// tocar la fila se abre su ficha ahí mismo, con sus acciones.

const field = { fontFamily: "inherit", color: "var(--text)" };
const smallBtn = (primary) => ({
  display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 4, height: 32, padding: "0 11px", borderRadius: 8, cursor: "pointer",
  fontSize: 12.5, fontWeight: 700, whiteSpace: "nowrap", fontFamily: "inherit",
  border: primary ? "none" : "1px solid var(--border-strong)", background: primary ? "var(--ink)" : "var(--surface)", color: primary ? "var(--cream)" : "var(--text)",
});

function Initials({ name }) {
  const letters = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
  return (
    <div aria-hidden="true" style={{ width: 34, height: 34, borderRadius: "50%", background: "var(--chip-bg)", border: "1px solid var(--border-warn)", color: "var(--orange-text)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12.5, fontWeight: 700, flexShrink: 0 }}>
      {letters}
    </div>
  );
}

function ProductSwatch({ product }) {
  return <div aria-hidden="true" style={{ width: 34, height: 34, borderRadius: 8, background: product.color || "var(--border)", display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", flexShrink: 0 }}><Package size={16} strokeWidth={2} /></div>;
}

function Stat({ label, value }) {
  return (
    <div style={{ background: "var(--surface-subtle)", border: "1px solid var(--border)", borderRadius: 8, padding: "7px 10px", minWidth: 0 }}>
      <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{label}</div>
      <div style={{ fontSize: 14, fontWeight: 700, fontVariantNumeric: "tabular-nums", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{value}</div>
    </div>
  );
}

export default function SearchOverlay({ customers, movements, products, stock, prices, exchangeRate, showPrices = true, onClose, onNewOrder, onOpenCustomer, onOpenProduct }) {
  const [query, setQuery] = useState("");
  const [detail, setDetail] = useState(null); // { type: "customer", name } | { type: "product", code }
  const inputRef = useRef(null);
  const today = todayStr();

  useEffect(() => {
    if (inputRef.current) inputRef.current.focus();
  }, []);

  useEffect(() => {
    function onKey(e) {
      if (e.key !== "Escape") return;
      if (detail) setDetail(null);
      else onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detail, onClose]);

  const rows = useMemo(() => getRegistryStats(customers, movements, products), [customers, movements, products]);
  const foundCustomers = useMemo(() => searchCustomers(rows, query), [rows, query]);
  const foundProducts = useMemo(() => searchProducts(products, query), [products, query]);
  const hasQuery = query.trim() !== "";

  const detailCustomer = detail && detail.type === "customer" ? rows.find((r) => r.customerName === detail.name) : null;
  const detailProduct = detail && detail.type === "product" ? products.find((p) => p.code === detail.code) : null;
  const customerData = useMemo(() => (detailCustomer ? customerInfo(movements, detailCustomer.customerName) : null), [detailCustomer, movements]);
  const productData = useMemo(
    () => (detailProduct ? productInfo({ movements, product: detailProduct, stock, prices, exchangeRate, today }) : null),
    [detailProduct, movements, stock, prices, exchangeRate, today],
  );

  function goBack() {
    if (detail) setDetail(null);
    else onClose();
  }

  return (
    <div role="dialog" aria-label="Búsqueda" style={{ position: "fixed", inset: 0, zIndex: 90, background: "var(--bg)", overflowY: "auto", fontFamily: "inherit", color: "var(--text)" }}>
      <div style={{ position: "sticky", top: 0, zIndex: 1, background: "var(--bg)", padding: "calc(12px + env(safe-area-inset-top, 0px)) 12px 10px", borderBottom: "1px solid var(--border)" }}>
        <div style={{ maxWidth: 880, margin: "0 auto", display: "flex", alignItems: "center", gap: 8 }}>
          <button type="button" onClick={goBack} aria-label={detail ? "Volver a los resultados" : "Cerrar búsqueda"} style={{ ...smallBtn(false), width: 40, height: 40, padding: 0, flexShrink: 0 }}>
            <ArrowLeft size={18} strokeWidth={2.2} />
          </button>
          <div style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 8, height: 40, border: "1px solid var(--border-strong)", borderRadius: 10, background: "var(--surface)", padding: "0 10px" }}>
            <Search size={16} strokeWidth={2} color="var(--text-muted)" aria-hidden="true" />
            <input
              ref={inputRef}
              type="text"
              aria-label="Buscar"
              placeholder="Cliente, negocio, teléfono o producto"
              value={query}
              onChange={(e) => { setQuery(e.target.value); setDetail(null); }}
              style={{ ...field, flex: 1, minWidth: 0, border: "none", outline: "none", background: "transparent", fontSize: 14 }}
            />
            {hasQuery && (
              <button type="button" onClick={() => { setQuery(""); setDetail(null); if (inputRef.current) inputRef.current.focus(); }} aria-label="Borrar búsqueda" style={{ display: "flex", background: "none", border: "none", padding: 4, cursor: "pointer", color: "var(--text-muted)" }}>
                <X size={16} strokeWidth={2.2} />
              </button>
            )}
          </div>
        </div>
      </div>

      <div style={{ maxWidth: 880, margin: "0 auto", padding: "12px 12px 40px" }}>
        {!hasQuery && (
          <div style={{ textAlign: "center", color: "var(--text-muted)", fontSize: 13.5, padding: "40px 16px", lineHeight: 1.5 }}>
            Escribe un nombre, negocio, teléfono, código o producto.
          </div>
        )}

        {hasQuery && !detail && foundCustomers.length === 0 && foundProducts.length === 0 && (
          <div style={{ textAlign: "center", color: "var(--text-muted)", fontSize: 13.5, padding: "40px 16px" }}>
            Nada coincide con «{query.trim()}».
          </div>
        )}

        {hasQuery && !detail && foundCustomers.length > 0 && (
          <section aria-label="Clientes" style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-muted)", letterSpacing: "0.06em", margin: "0 4px 6px" }}>CLIENTES</div>
            <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, overflow: "hidden" }}>
              {foundCustomers.map((c, i) => (
                <div key={c.customerName} data-search-customer={c.customerName} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderTop: i === 0 ? "none" : "1px solid var(--hairline)" }}>
                  <button
                    type="button"
                    onClick={() => setDetail({ type: "customer", name: c.customerName })}
                    aria-label={`Ficha de ${c.customerName}`}
                    style={{ ...field, flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 10, background: "none", border: "none", padding: 0, cursor: "pointer", textAlign: "left" }}
                  >
                    <Initials name={c.customerName} />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: "block", fontSize: 14, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.customerName}</span>
                      <span style={{ display: "block", fontSize: 12, color: "var(--text-muted)", lineHeight: 1.35 }}>
                        {[c.businessName, c.code, c.lastPurchaseDate ? `última compra ${formatDateShort(c.lastPurchaseDate)}` : "sin pedidos"].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  </button>
                  <button type="button" onClick={() => onNewOrder(c.customerName)} aria-label={`Nuevo pedido para ${c.customerName}`} style={smallBtn(true)}>
                    <Plus size={14} strokeWidth={2.4} />Pedido
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {hasQuery && !detail && foundProducts.length > 0 && (
          <section aria-label="Productos">
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-muted)", letterSpacing: "0.06em", margin: "0 4px 6px" }}>PRODUCTOS</div>
            <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, overflow: "hidden" }}>
              {foundProducts.map((p, i) => (
                <div key={p.code} data-search-product={p.code} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderTop: i === 0 ? "none" : "1px solid var(--hairline)" }}>
                  <button
                    type="button"
                    onClick={() => setDetail({ type: "product", code: p.code })}
                    aria-label={`Ficha de ${p.name}`}
                    style={{ ...field, flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 10, background: "none", border: "none", padding: 0, cursor: "pointer", textAlign: "left" }}
                  >
                    <ProductSwatch product={p} />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: "block", fontSize: 14, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name}</span>
                      <span style={{ display: "block", fontSize: 12, color: "var(--text-muted)" }}>{p.short} · existencia {stock[p.code] || 0}</span>
                    </span>
                    <ChevronRight size={16} strokeWidth={2} color="var(--text-faint)" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {detailCustomer && customerData && (
          <article aria-label={`Ficha de ${detailCustomer.customerName}`} style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: 14 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
              <Initials name={detailCustomer.customerName} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 16, fontWeight: 700 }}>{detailCustomer.customerName}</div>
                {detailCustomer.businessName && <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>{detailCustomer.businessName}</div>}
              </div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8, marginBottom: 12 }}>
              <Stat label="Pedidos" value={customerData.orderCount} />
              <Stat label="Última compra" value={customerData.lastDate ? formatDateShort(customerData.lastDate) : "—"} />
              <Stat label="Favorito" value={(products.find((p) => p.code === detailCustomer.favoriteProductCode) || {}).short || "—"} />
              <Stat label="Código" value={detailCustomer.code || "—"} />
            </div>
            {detailCustomer.phone && (
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13.5, marginBottom: 12, fontVariantNumeric: "tabular-nums" }}>
                <Phone size={14} strokeWidth={2} color="var(--text-muted)" aria-hidden="true" />+53 {cubanPhoneLocalPart(detailCustomer.phone)}
              </div>
            )}
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-muted)", letterSpacing: "0.06em", marginBottom: 4 }}>ÚLTIMOS PEDIDOS</div>
            {customerData.recent.length === 0 && <div style={{ fontSize: 13, color: "var(--text-muted)", padding: "6px 0 10px" }}>Todavía no tiene pedidos.</div>}
            {customerData.recent.map((o) => (
              <div key={o.orderId} data-search-order={o.orderId} style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "7px 0", borderTop: "1px solid var(--hairline)", fontSize: 13 }}>
                <span style={{ fontWeight: 600 }}>{formatDateShort(o.date)}</span>
                <span style={{ color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {o.lines.map((l) => `${l.qty} ${(products.find((p) => p.code === l.code) || {}).short || l.code}`).join(", ")}
                </span>
              </div>
            ))}
            <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
              <button type="button" onClick={() => onNewOrder(detailCustomer.customerName)} style={{ ...smallBtn(true), flex: 1, height: 40, fontSize: 13.5 }}>
                <Plus size={15} strokeWidth={2.4} />Nuevo pedido
              </button>
              <button type="button" onClick={() => onOpenCustomer(detailCustomer.customerName)} style={{ ...smallBtn(false), flex: 1, height: 40, fontSize: 13.5 }}>
                <Users size={15} strokeWidth={2} />Abrir en Clientes
              </button>
            </div>
          </article>
        )}

        {detailProduct && productData && (
          <article aria-label={`Ficha de ${detailProduct.name}`} style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: 14 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
              <ProductSwatch product={detailProduct} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 16, fontWeight: 700 }}>{detailProduct.name}</div>
                <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>{detailProduct.short}{detailProduct.format ? ` · ${detailProduct.format}` : ""}</div>
              </div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8, marginBottom: 12 }}>
              <Stat label="Existencia" value={`${productData.stock} uds`} />
              <Stat label="Vendido hoy" value={`${productData.soldToday} uds`} />
              <Stat label="Últimos 7 días" value={`${productData.sold7} uds`} />
              <Stat label="Precio" value={!showPrices ? "—" : productData.priceUsd == null ? "Sin definir" : productData.priceCup != null ? formatCUP(productData.priceCup) : formatUSD(productData.priceUsd)} />
            </div>
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-muted)", letterSpacing: "0.06em", marginBottom: 4 }}>QUIÉN MÁS LO COMPRA</div>
            {productData.buyers.length === 0 && <div style={{ fontSize: 13, color: "var(--text-muted)", padding: "6px 0 10px" }}>Todavía nadie lo ha pedido.</div>}
            {productData.buyers.map((b) => (
              <div key={b.name} data-search-buyer={b.name} style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "7px 0", borderTop: "1px solid var(--hairline)", fontSize: 13 }}>
                <span style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{b.name}</span>
                <span style={{ color: "var(--text-muted)", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{b.qty} uds · {b.times} {b.times === 1 ? "pedido" : "pedidos"}</span>
              </div>
            ))}
            <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
              <button type="button" onClick={() => onOpenProduct(detailProduct.code)} style={{ ...smallBtn(true), flex: 1, height: 40, fontSize: 13.5 }}>
                <Package size={15} strokeWidth={2} />Ver en Productos
              </button>
            </div>
          </article>
        )}
      </div>
    </div>
  );
}
