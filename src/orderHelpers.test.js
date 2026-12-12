import { describe, it, expect } from "vitest";
import { orderMatchesText, foldText } from "./orderHelpers";

describe("foldText", () => {
  it("pasa a minúsculas", () => expect(foldText("JOSÉ")).toBe("jose"));
  it("quita tildes", () => expect(foldText("Pérez")).toBe("perez"));
  it("tolera null/undefined", () => {
    expect(foldText(null)).toBe("");
    expect(foldText(undefined)).toBe("");
  });
});

describe("orderMatchesText", () => {
  const order = { customerName: "José Pérez", businessName: "Joyería Los Pérez" };

  it("término vacío muestra todo", () => {
    expect(orderMatchesText(order, "")).toBe(true);
    expect(orderMatchesText(order, "   ")).toBe(true);
    expect(orderMatchesText(order, null)).toBe(true);
  });

  it("coincide por nombre de cliente (con y sin tildes)", () => {
    expect(orderMatchesText(order, "jose")).toBe(true);
    expect(orderMatchesText(order, "José")).toBe(true);
    expect(orderMatchesText(order, "perez")).toBe(true);
    expect(orderMatchesText(order, "Pérez")).toBe(true);
  });

  it("coincide por nombre de negocio (con y sin tildes)", () => {
    expect(orderMatchesText(order, "joyeria")).toBe(true);
    expect(orderMatchesText(order, "Joyería")).toBe(true);
    expect(orderMatchesText(order, "los perez")).toBe(true);
  });

  it("no distingue mayúsculas", () => {
    expect(orderMatchesText(order, "JOSE")).toBe(true);
    expect(orderMatchesText(order, "jOsE")).toBe(true);
  });

  it("no coincide con texto ajeno", () => {
    expect(orderMatchesText(order, "marta")).toBe(false);
    expect(orderMatchesText(order, "xyz")).toBe(false);
  });

  it("pedido sin negocio no rompe", () => {
    const o = { customerName: "Ana" };
    expect(orderMatchesText(o, "ana")).toBe(true);
    expect(orderMatchesText(o, "xyz")).toBe(false);
  });

  it("pedido sin cliente no rompe", () => {
    const o = { businessName: "Bodega" };
    expect(orderMatchesText(o, "bodega")).toBe(true);
    expect(orderMatchesText(o, "xyz")).toBe(false);
  });
});
