import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import InventoryApp from "./InventoryApp";
import { PRODUCT_GOAL_CODES, productSoldToday } from "./goals";

// Metas por producto (Productos > Metas de venta): un anillo por cada Malta 1500ml, Malta 330ml,
// Cerveza 1500ml, Cerveza 500ml y Cerveza 330ml, con lo vendido (enviado) hoy de ese producto.

const STORAGE_KEY = "procovar-inventario-v1";

const allProducts = [
  { code: "P1500", name: "Parranda 1500ml", short: "P-1500", color: "#C77A2E", hl: 0.015, format: "Sixpack" },
  { code: "P500", name: "Parranda 500ml", short: "P-500", color: "#C77A2E", hl: 0.005, format: "Sixpack" },
  { code: "P330", name: "Parranda 330ml", short: "P-330", color: "#C77A2E", hl: 0.0033, format: "Sixpack" },
  { code: "M330", name: "Malta Guajira 330ml", short: "M-330", color: "#274E37", hl: 0.0033, format: "Sixpack" },
  { code: "M1500", name: "Malta Guajira 1500ml", short: "M-1500", color: "#274E37", hl: 0.015, format: "Sixpack" },
  { code: "VODKA", name: "Vodka", short: "Vodka", color: "#6B4C9A", hl: 0.005, format: "Sixpack" },
];

function sale(id, code, qty, over = {}) {
  return {
    id: `m-${id}`, code, type: "venta", qty, unitPrice: 100, unitHl: 0.01, date: "2026-09-21",
    timestamp: `2026-09-21T0${id}:00:00.000Z`, orderId: `o${id}`, orderSeq: id, customerName: `Cliente ${id}`,
    businessName: "", customerPhone: "5353551234", isDelivery: false, note: "",
    bucket: "hoy", sent: true, confirmed: false, sentToCustomer: false, ...over,
  };
}

function seed({ products = allProducts, movements = [], extra = {} } = {}) {
  localStorage.setItem("procovar-active-tab", "stock");
  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    products, movements, customers: [], orderSeqPerDay: true, lastBackupAt: new Date().toISOString(),
    stock: { P1500: 400, P500: 400, P330: 400, M330: 400, M1500: 400, VODKA: 50 },
    prices: { P1500: 1, P500: 1, P330: 1, M330: 1, M1500: 1, VODKA: 1 }, pricesAreUsd: true, exchangeRate: 100,
    productFormats: [{ code: "Sixpack", units: 6 }],
    hlPerFormatMigrated: true, goalProductsMigrated: true,
    ...extra,
  }));
}

const stored = () => JSON.parse(localStorage.getItem(STORAGE_KEY));
const NAMES = { M1500: "Malta 1500ml", M330: "Malta 330ml", P1500: "Cerveza 1500ml", P500: "Cerveza 500ml", P330: "Cerveza 330ml" };

beforeEach(() => {
  localStorage.clear();
  Element.prototype.scrollIntoView = () => {};
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-09-21T09:00:00"));
});

afterEach(() => vi.useRealTimers());

describe("productSoldToday", () => {
  const rows = [sale(1, "P500", 7), sale(2, "P500", 3), sale(3, "M330", 9), sale(4, "P500", 50, { type: "ajuste" })];
  it("suma las ventas del producto, no las de otros ni los ajustes", () => {
    expect(productSoldToday(rows, "P500")).toBe(10);
    expect(productSoldToday(rows, "M330")).toBe(9);
    expect(productSoldToday(rows, "P330")).toBe(0);
  });
  it("los cinco productos de las metas, en orden", () => {
    expect(PRODUCT_GOAL_CODES.map((g) => g.code)).toEqual(["M1500", "M330", "P1500", "P500", "P330"]);
  });
});

describe("Productos: metas por producto", () => {
  it("muestra un anillo por cada uno de los cinco productos", async () => {
    seed();
    render(<InventoryApp />);
    for (const name of Object.values(NAMES)) {
      expect(await screen.findByRole("img", { name: `${name}: 0 sin meta` })).toBeTruthy();
    }
    expect(screen.queryByRole("img", { name: /Vodka/ })).toBeNull();
  });

  it("el avance es lo vendido (enviado) hoy de ese producto", async () => {
    seed({
      movements: [
        sale(1, "P500", 30), sale(2, "P500", 12, { sent: false, bucket: "hoy" }), // sin enviar: no cuenta
        sale(3, "M330", 8), sale(4, "P500", 99, { date: "2026-09-20" }), // ayer: no cuenta
      ],
      extra: { productGoals: { P500: 60 } },
    });
    render(<InventoryApp />);
    expect(await screen.findByRole("img", { name: `${NAMES.P500}: 30 de 60 (50%)` })).toBeTruthy();
    expect(screen.getByRole("img", { name: `${NAMES.M330}: 8 sin meta` })).toBeTruthy();
  });

  it("fijar la meta de un producto la guarda, sin tocar las otras", async () => {
    seed({ extra: { productGoals: { M330: 20 } } });
    render(<InventoryApp />);
    fireEvent.click(await screen.findByRole("button", { name: `Fijar meta de ${NAMES.P1500}` }));
    const input = screen.getByLabelText(NAMES.P1500);
    fireEvent.change(input, { target: { value: "45" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(stored().productGoals).toEqual({ M330: 20, P1500: 45 }));
  });

  it("vaciar la meta de un producto la quita", async () => {
    seed({ extra: { productGoals: { P500: 60, M330: 20 } } });
    render(<InventoryApp />);
    fireEvent.click(await screen.findByRole("button", { name: `Cambiar meta de ${NAMES.P500}` }));
    const input = screen.getByLabelText(NAMES.P500);
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(stored().productGoals).toEqual({ M330: 20 }));
  });

  it("las metas por producto no cambian las generales", async () => {
    seed({ extra: { dailyBlisterGoal: 200, productGoals: { P500: 60 } } });
    render(<InventoryApp />);
    await screen.findByRole("img", { name: `${NAMES.P500}: 0 de 60 (0%)` });
    expect(stored().dailyBlisterGoal).toBe(200);
  });

  it("no muestra el anillo de un producto que no existe o está archivado", async () => {
    seed({ products: allProducts.map((p) => (p.code === "P330" ? { ...p, archived: true } : p)).filter((p) => p.code !== "M330") });
    render(<InventoryApp />);
    await screen.findByRole("img", { name: `${NAMES.P500}: 0 sin meta` });
    expect(screen.queryByRole("img", { name: new RegExp(NAMES.P330) })).toBeNull();
    expect(screen.queryByRole("img", { name: new RegExp(NAMES.M330) })).toBeNull();
  });

  it("datos guardados antes de esto (sin productGoals) cargan sin meta", async () => {
    seed();
    render(<InventoryApp />);
    expect(await screen.findByRole("img", { name: `${NAMES.M1500}: 0 sin meta` })).toBeTruthy();
  });
});
