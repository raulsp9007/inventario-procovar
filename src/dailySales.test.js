import { describe, it, expect } from "vitest";
import { dailySales } from "./dailySales";

// Ventas de un producto, día por día, en un rango de fechas (lunes a hoy en el Resumen semanal). Cuenta lo mismo que el resto del
// Resumen: ventas ya comprometidas (hoy, o de otro día ya enviadas a facturación), sin reservas ni ajustes.

const sale = (date, qty, over = {}) => ({ id: `m-${date}-${qty}`, code: "P500", type: "venta", qty, date, unitPrice: 100, bucket: "hoy", sent: false, ...over });

describe("dailySales", () => {
  it("da una fila por cada día del rango, también los días sin ventas", () => {
    const rows = dailySales([sale("2026-10-26", 10), sale("2026-10-28", 20)], "P500", "2026-10-26", "2026-10-29");
    expect(rows.map((r) => [r.date, r.units])).toEqual([["2026-10-26", 10], ["2026-10-27", 0], ["2026-10-28", 20], ["2026-10-29", 0]]);
  });

  it("suma varias ventas del mismo día, con su ingreso (cantidad por precio)", () => {
    const rows = dailySales([sale("2026-10-26", 10), sale("2026-10-26", 5, { unitPrice: 120 })], "P500", "2026-10-26", "2026-10-26");
    expect(rows).toEqual([{ date: "2026-10-26", units: 15, revenue: 10 * 100 + 5 * 120 }]);
  });

  it("solo cuenta el producto pedido y solo ventas", () => {
    const rows = dailySales(
      [sale("2026-10-26", 10), sale("2026-10-26", 99, { code: "M330" }), sale("2026-10-26", 50, { type: "ajuste" }), sale("2026-10-26", 7, { type: "entrada" })],
      "P500", "2026-10-26", "2026-10-26",
    );
    expect(rows[0].units).toBe(10);
  });

  it("no cuenta una reserva para mañana sin enviar (no es una venta todavía), pero sí la ya enviada", () => {
    const rows = dailySales(
      [sale("2026-10-27", 40, { bucket: "manana", sent: false }), sale("2026-10-27", 6, { bucket: "manana", sent: true })],
      "P500", "2026-10-26", "2026-10-27",
    );
    expect(rows.find((r) => r.date === "2026-10-27").units).toBe(6);
  });

  it("lo que cae fuera del rango no entra", () => {
    const rows = dailySales([sale("2026-10-25", 99), sale("2026-10-31", 99), sale("2026-10-26", 3)], "P500", "2026-10-26", "2026-10-30");
    expect(rows.map((r) => r.units)).toEqual([3, 0, 0, 0, 0]);
  });

  it("cruza el cambio de mes", () => {
    const rows = dailySales([sale("2026-10-31", 4), sale("2026-11-01", 6)], "P500", "2026-10-30", "2026-11-02");
    expect(rows.map((r) => [r.date, r.units])).toEqual([["2026-10-30", 0], ["2026-10-31", 4], ["2026-11-01", 6], ["2026-11-02", 0]]);
  });

  it("un rango de un solo día, o invertido, no rompe", () => {
    expect(dailySales([sale("2026-10-26", 2)], "P500", "2026-10-26", "2026-10-26")).toHaveLength(1);
    expect(dailySales([], "P500", "2026-10-27", "2026-10-26")).toEqual([]);
  });

  it("sin precio guardado, el ingreso es 0", () => {
    const rows = dailySales([sale("2026-10-26", 3, { unitPrice: undefined })], "P500", "2026-10-26", "2026-10-26");
    expect(rows[0]).toMatchObject({ units: 3, revenue: 0 });
  });
});
