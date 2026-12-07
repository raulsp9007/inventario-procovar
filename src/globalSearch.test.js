import { describe, it, expect } from "vitest";
import { normalizeSearch, searchCustomers, searchProducts, productInfo, customerInfo } from "./globalSearch";

const rows = [
  { customerName: "María González", businessName: "Bodega Sol", phone: "5353551234", code: "C-0412", lastPurchaseDate: "2026-10-20" },
  { customerName: "Marcos Pérez", businessName: "", phone: "5352229999", code: "", lastPurchaseDate: "2026-10-28" },
  { customerName: "Ana Ruiz", businessName: "Cafetería Marina", phone: "", code: "A-77", lastPurchaseDate: "" },
  { customerName: "Luis Cabrera", businessName: "Kiosco El Sol", phone: "5355550000", code: "", lastPurchaseDate: "2026-10-01" },
];

const products = [
  { code: "P500", name: "Parranda 500ml", short: "P-500" },
  { code: "M330", name: "Malta Guajira 330ml", short: "M-330" },
  { code: "VIEJO", name: "Marca vieja", short: "Vieja", archived: true },
];

describe("normalizeSearch", () => {
  it("quita acentos y mayúsculas", () => expect(normalizeSearch("  MARÍA Pérez ")).toBe("maria perez"));
  it("vacío o nulo da texto vacío", () => { expect(normalizeSearch(null)).toBe(""); expect(normalizeSearch(undefined)).toBe(""); });
});

describe("searchCustomers", () => {
  it("sin texto no devuelve nada", () => {
    expect(searchCustomers(rows, "")).toEqual([]);
    expect(searchCustomers(rows, "   ")).toEqual([]);
  });
  it("busca por nombre sin importar acentos ni mayúsculas", () => {
    expect(searchCustomers(rows, "MARIA").map((r) => r.customerName)).toEqual(["María González"]);
  });
  it("las coincidencias que empiezan con lo escrito van primero, y entre ellas la compra más reciente", () => {
    expect(searchCustomers(rows, "mar").map((r) => r.customerName)).toEqual(["Marcos Pérez", "María González", "Ana Ruiz"]);
  });
  it("busca por negocio", () => {
    expect(searchCustomers(rows, "sol").map((r) => r.customerName)).toEqual(["María González", "Luis Cabrera"]);
  });
  it("todas las palabras escritas tienen que aparecer, en cualquier orden", () => {
    expect(searchCustomers(rows, "sol bodega").map((r) => r.customerName)).toEqual(["María González"]);
    expect(searchCustomers(rows, "sol ana")).toEqual([]);
  });
  it("busca por código del cliente", () => {
    expect(searchCustomers(rows, "a-77").map((r) => r.customerName)).toEqual(["Ana Ruiz"]);
  });
  it("busca por teléfono, con o sin el 53", () => {
    expect(searchCustomers(rows, "3551234").map((r) => r.customerName)).toEqual(["María González"]);
    expect(searchCustomers(rows, "53 5222").map((r) => r.customerName)).toEqual(["Marcos Pérez"]);
  });
  it("respeta el límite", () => {
    expect(searchCustomers(rows, "a", 2)).toHaveLength(2);
  });
  it("sin coincidencias, lista vacía", () => expect(searchCustomers(rows, "zzz")).toEqual([]));
});

describe("searchProducts", () => {
  it("busca por nombre, abreviatura o código", () => {
    expect(searchProducts(products, "parranda").map((p) => p.code)).toEqual(["P500"]);
    expect(searchProducts(products, "m-330").map((p) => p.code)).toEqual(["M330"]);
    expect(searchProducts(products, "p500").map((p) => p.code)).toEqual(["P500"]);
  });
  it("busca por medida", () => {
    expect(searchProducts(products, "330").map((p) => p.code)).toEqual(["M330"]);
  });
  it("no muestra los archivados", () => expect(searchProducts(products, "vieja")).toEqual([]));
  it("sin texto no devuelve nada", () => expect(searchProducts(products, "")).toEqual([]));
});

describe("productInfo", () => {
  const sale = (id, code, qty, date, over = {}) => ({
    id, code, type: "venta", qty, date, timestamp: `${date}T10:00:00.000Z`, unitPrice: 1, orderId: `o-${id}`, customerName: "Ana Ruiz",
    bucket: "hoy", sent: false, ...over,
  });
  const movements = [
    sale("1", "P500", 10, "2026-10-30"),
    sale("2", "P500", 5, "2026-10-28"),
    sale("3", "P500", 7, "2026-10-20"), // fuera de los 7 días
    sale("4", "P500", 3, "2026-10-30", { customerName: "Luis Cabrera" }),
    sale("5", "M330", 99, "2026-10-30"),
  ];
  const info = productInfo({ movements, product: products[0], stock: { P500: 480 }, prices: { P500: 1.2 }, exchangeRate: 120, today: "2026-10-30" });

  it("existencia y precio en USD y CUP", () => {
    expect(info.stock).toBe(480);
    expect(info.priceUsd).toBe(1.2);
    expect(info.priceCup).toBe(144);
  });
  it("ventas de hoy y de los últimos 7 días, solo de ese producto", () => {
    expect(info.soldToday).toBe(13);
    expect(info.sold7).toBe(18);
  });
  it("quién más lo compra, de más a menos", () => {
    expect(info.buyers.map((b) => [b.name, b.qty])).toEqual([["Ana Ruiz", 22], ["Luis Cabrera", 3]]);
  });
  it("sin precio ni existencia cargados", () => {
    const empty = productInfo({ movements: [], product: products[1], stock: {}, prices: {}, exchangeRate: 0, today: "2026-10-30" });
    expect(empty).toMatchObject({ stock: 0, priceUsd: null, priceCup: null, soldToday: 0, sold7: 0, buyers: [] });
  });
});

describe("customerInfo", () => {
  const m = (orderId, date) => ({ id: `m-${orderId}`, code: "P500", type: "venta", qty: 1, date, timestamp: `${date}T10:00:00.000Z`, orderId, customerName: "Ana Ruiz" });
  it("cuenta pedidos y trae los 3 más recientes", () => {
    const info = customerInfo([m("a", "2026-10-01"), m("b", "2026-10-05"), m("c", "2026-10-09"), m("d", "2026-10-12")], "Ana Ruiz");
    expect(info.orderCount).toBe(4);
    expect(info.lastDate).toBe("2026-10-12");
    expect(info.recent.map((o) => o.orderId)).toEqual(["d", "c", "b"]);
  });
  it("sin pedidos", () => {
    expect(customerInfo([], "Ana Ruiz")).toEqual({ orderCount: 0, lastDate: "", recent: [] });
  });
});
