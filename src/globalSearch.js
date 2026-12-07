import { addDaysStr } from "./dateUtils";
import { dailySales } from "./dailySales";
import { getCustomerOrders, getProductBuyers } from "./customerHelpers";
import { isCommittedMovement } from "./orderHelpers";

// Búsqueda general (lupa del encabezado): clientes por nombre, negocio, código o teléfono, y productos por nombre, abreviatura o código.
// Sin acentos ni mayúsculas; cada palabra escrita tiene que aparecer en algún dato (así "sol bod" encuentra "Bodega Sol").

export function normalizeSearch(text) {
  return String(text || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

function tokensOf(query) {
  return normalizeSearch(query).split(/\s+/).filter(Boolean);
}

// 0 = el nombre empieza con lo escrito, 1 = alguna palabra empieza con la primera palabra escrita, 2 = solo aparece adentro.
function rank(fields, query) {
  const q = normalizeSearch(query);
  if (fields[0] && fields[0].startsWith(q)) return 0;
  const first = q.split(/\s+/)[0];
  const wordStart = fields.some((f) => f.split(/[\s\-_.]+/).some((w) => w.startsWith(first)));
  return wordStart ? 1 : 2;
}

function matchesAll(haystack, tokens) {
  return tokens.every((t) => haystack.includes(t));
}

// rows = getRegistryStats(...): [{ customerName, businessName, phone, code, lastPurchaseDate, ... }]
export function searchCustomers(rows, query, limit = 6) {
  const tokens = tokensOf(query);
  if (tokens.length === 0) return [];
  return rows
    .map((row) => {
      const name = normalizeSearch(row.customerName);
      const business = normalizeSearch(row.businessName);
      const code = normalizeSearch(row.code);
      const phone = String(row.phone || "").replace(/\D/g, "");
      const haystack = `${name} ${business} ${code} ${phone}`;
      if (!matchesAll(haystack, tokens)) return null;
      return { row, score: rank([name, business, code], query) };
    })
    .filter(Boolean)
    .sort((a, b) => a.score - b.score || (b.row.lastPurchaseDate || "").localeCompare(a.row.lastPurchaseDate || "") || a.row.customerName.localeCompare(b.row.customerName))
    .slice(0, limit)
    .map((x) => x.row);
}

export function searchProducts(products, query, limit = 6) {
  const tokens = tokensOf(query);
  if (tokens.length === 0) return [];
  return products
    .filter((p) => !p.archived)
    .map((p, index) => {
      const name = normalizeSearch(p.name);
      const short = normalizeSearch(p.short);
      const code = normalizeSearch(p.code);
      if (!matchesAll(`${name} ${short} ${code}`, tokens)) return null;
      return { product: p, index, score: rank([name, short, code], query) };
    })
    .filter(Boolean)
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .slice(0, limit)
    .map((x) => x.product);
}

// Datos de la ficha de un producto: existencia, precio, ventas de hoy y de los últimos 7 días, y quién más lo compra.
export function productInfo({ movements, product, stock, prices, exchangeRate, today }) {
  const sold7 = dailySales(movements, product.code, addDaysStr(today, -6), today);
  const soldToday = movements
    .filter((m) => m.code === product.code && m.type === "venta" && m.date === today && isCommittedMovement(m))
    .reduce((sum, m) => sum + m.qty, 0);
  const priceUsd = prices && prices[product.code] > 0 ? prices[product.code] : null;
  const buyers = Array.from(getProductBuyers(movements, product.code).entries())
    .map(([name, b]) => ({ name, qty: b.qty, times: b.times, lastDate: b.lastDate }))
    .sort((a, b) => b.qty - a.qty || b.lastDate.localeCompare(a.lastDate))
    .slice(0, 3);
  return {
    stock: stock[product.code] || 0,
    priceUsd,
    priceCup: priceUsd != null && exchangeRate > 0 ? Math.round(priceUsd * exchangeRate * 100) / 100 : null,
    soldToday,
    sold7: sold7.reduce((sum, d) => sum + d.units, 0),
    buyers,
  };
}

// Datos de la ficha de un cliente: cuántos pedidos tiene, el último y los 3 más recientes.
export function customerInfo(movements, customerName) {
  const orders = getCustomerOrders(movements, customerName);
  return { orderCount: orders.length, lastDate: orders[0] ? orders[0].date : "", recent: orders.slice(0, 3) };
}
