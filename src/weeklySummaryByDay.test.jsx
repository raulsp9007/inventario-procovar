import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import WeeklySummary from "./WeeklySummary";

// Resumen semanal: cada producto se puede abrir y muestra sus ventas día por día (de lunes a hoy). Hoy fijo: viernes 2026-10-30 (la
// semana empieza el lunes 2026-10-26).

const products = [
  { code: "P500", name: "Parranda 500ml", short: "P-500", color: "#C77A2E", hl: 0.005, format: "Sixpack" },
  { code: "M330", name: "Malta 330ml", short: "M-330", color: "#6A4C93", hl: 0.0033, format: "Sixpack" },
];
const sale = (code, date, qty, over = {}) => ({
  id: `m-${code}-${date}-${qty}`, code, type: "venta", qty, date, timestamp: `${date}T12:00:00.000Z`, unitPrice: 100, unitHl: 0.03,
  orderId: `o-${code}-${date}-${qty}`, customerName: "Ana", bucket: "hoy", sent: false, ...over,
});

const movements = [
  sale("P500", "2026-10-26", 10), sale("P500", "2026-10-28", 20), sale("P500", "2026-10-30", 5),
  sale("P500", "2026-10-19", 8), // semana anterior
  sale("P500", "2026-10-31", 40, { bucket: "manana" }), // reserva sin enviar: no cuenta
  sale("M330", "2026-10-27", 12), sale("M330", "2026-10-29", 3),
];

function renderSummary(over = {}) {
  return render(
    <WeeklySummary products={products} movements={movements} cumulativeHl={0} exchangeRate={0} commissionPercent={0} showPrices onCommissionPercentChange={() => {}} {...over} />,
  );
}
const toggle = (short) => screen.getByRole("button", { name: `Ver por día ${short}` });
const dayList = (short) => document.querySelector(`[data-day-breakdown="${short}"]`);
const rowsOf = (short) => [...dayList(short).querySelectorAll("[data-day-row]")].map((r) => `${r.getAttribute("data-day-row")}|${r.querySelector("[data-day-units]").textContent}`);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-30T09:00:00"));
});

afterEach(() => vi.useRealTimers());

describe("Resumen semanal: ventas de cada producto por día", () => {
  it("al principio los días están cerrados (la lista no se llena de números)", () => {
    renderSummary();
    expect(dayList("P-500")).toBeNull();
    expect(toggle("P-500").getAttribute("aria-expanded")).toBe("false");
  });

  it("al abrir un producto muestra cada día de lunes a hoy, con las unidades (los días sin venta, en 0)", () => {
    renderSummary();
    fireEvent.click(toggle("P-500"));
    expect(toggle("P-500").getAttribute("aria-expanded")).toBe("true");
    expect(rowsOf("P-500")).toEqual([
      "2026-10-26|10", "2026-10-27|0", "2026-10-28|20", "2026-10-29|0", "2026-10-30|5",
    ]);
  });

  it("los días suman lo mismo que el total del producto en la semana", () => {
    renderSummary();
    fireEvent.click(toggle("P-500"));
    const sum = rowsOf("P-500").reduce((s, r) => s + Number(r.split("|")[1]), 0);
    expect(sum).toBe(35);
    expect(screen.getByText("35 uds")).toBeTruthy();
  });

  it("no cuenta la reserva para mañana sin enviar ni la semana anterior", () => {
    renderSummary();
    fireEvent.click(toggle("P-500"));
    expect(rowsOf("P-500").some((r) => r.startsWith("2026-10-31") || r.startsWith("2026-10-19"))).toBe(false);
  });

  it("marca el día de hoy", () => {
    renderSummary();
    fireEvent.click(toggle("P-500"));
    const today = dayList("P-500").querySelector('[data-day-row="2026-10-30"]');
    expect(within(today).getByText("Hoy")).toBeTruthy();
    expect(dayList("P-500").querySelector('[data-day-row="2026-10-26"]').textContent).not.toContain("Hoy");
  });

  it("con precios visibles, cada día muestra su ingreso en CUP", () => {
    renderSummary();
    fireEvent.click(toggle("P-500"));
    const wednesday = dayList("P-500").querySelector('[data-day-row="2026-10-28"]');
    expect(wednesday.textContent).toMatch(/2[.,\s]?000/); // 20 uds x 100 CUP, con el separador de miles que use el formato
    expect(wednesday.textContent).toContain("CUP");
  });

  it("con los precios ocultos solo muestra unidades", () => {
    renderSummary({ showPrices: false });
    fireEvent.click(toggle("P-500"));
    expect(dayList("P-500").textContent).not.toMatch(/CUP/);
    expect(rowsOf("P-500")).toHaveLength(5);
  });

  it("cada producto se abre por separado", () => {
    renderSummary();
    fireEvent.click(toggle("P-500"));
    expect(dayList("M-330")).toBeNull();
    fireEvent.click(toggle("M-330"));
    expect(rowsOf("M-330")).toEqual([
      "2026-10-26|0", "2026-10-27|12", "2026-10-28|0", "2026-10-29|3", "2026-10-30|0",
    ]);
    expect(dayList("P-500")).toBeTruthy();
  });

  it("volver a tocar lo cierra", () => {
    renderSummary();
    fireEvent.click(toggle("P-500"));
    fireEvent.click(toggle("P-500"));
    expect(dayList("P-500")).toBeNull();
    expect(toggle("P-500").getAttribute("aria-expanded")).toBe("false");
  });

  it("el lunes solo hay un día para mostrar", () => {
    vi.setSystemTime(new Date("2026-10-26T09:00:00"));
    renderSummary();
    fireEvent.click(toggle("P-500"));
    expect(rowsOf("P-500")).toEqual(["2026-10-26|10"]);
  });

  it("el domingo muestra la semana completa, de lunes a domingo", () => {
    vi.setSystemTime(new Date("2026-11-01T09:00:00"));
    renderSummary();
    fireEvent.click(toggle("P-500"));
    expect(rowsOf("P-500").map((r) => r.split("|")[0])).toEqual([
      "2026-10-26", "2026-10-27", "2026-10-28", "2026-10-29", "2026-10-30", "2026-10-31", "2026-11-01",
    ]);
  });
});
