import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, within, waitFor, act } from "@testing-library/react";
import InventoryApp from "./InventoryApp";

// Lupa del encabezado: busca clientes y productos; cada resultado trae sus acciones (Pedido / Ficha) y la ficha se abre ahí mismo.

const STORAGE_KEY = "procovar-inventario-v1";

const products = [
  { code: "P500", name: "Parranda 500ml", short: "P-500", color: "#C77A2E", hl: 0.005, format: "Sixpack" },
  { code: "M330", name: "Malta Guajira 330ml", short: "M-330", color: "#274E37", hl: 0.0033, format: "Sixpack" },
];
const customers = [
  { id: "c1", name: "María González", businessName: "Bodega Sol", phone: "5353551234", code: "C-0412", createdAt: "2026-09-01T10:00:00.000Z" },
  { id: "c2", name: "Marcos Pérez", businessName: "", phone: "", createdAt: "2026-09-02T10:00:00.000Z" },
];
const sale = (id, code, qty, name, date = "2026-09-21") => ({
  id: `m-${id}`, code, type: "venta", qty, unitPrice: 1, unitHl: 0.03, date, timestamp: `${date}T0${id}:00:00.000Z`, orderId: `o${id}`, orderSeq: Number(id),
  customerName: name, businessName: "", customerPhone: "", isDelivery: false, note: "", bucket: "hoy", sent: true, confirmed: false, sentToCustomer: false,
});

function seed(view = "pedidos") {
  localStorage.setItem("procovar-active-tab", view);
  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    products, customers, orderSeqPerDay: true, lastBackupAt: new Date().toISOString(),
    movements: [sale("1", "P500", 12, "María González"), sale("2", "M330", 4, "María González", "2026-09-18"), sale("3", "P500", 6, "Marcos Pérez")],
    stock: { P500: 480, M330: 100 }, prices: { P500: 1.2, M330: 1 }, pricesAreUsd: true, exchangeRate: 120,
    productFormats: [{ code: "Sixpack", units: 6 }], hlPerFormatMigrated: true, goalProductsMigrated: true,
  }));
}

const overlay = () => screen.queryByRole("dialog", { name: "Búsqueda" });

async function openSearch() {
  fireEvent.click(await screen.findByRole("button", { name: "Buscar" }));
  return screen.getByRole("textbox", { name: "Buscar" });
}

beforeEach(() => {
  localStorage.clear();
  Element.prototype.scrollIntoView = () => {};
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-09-21T09:00:00")); // lunes fijo
});

afterEach(() => vi.useRealTimers());

describe("Lupa de búsqueda", () => {
  it("el botón está en el encabezado y abre la búsqueda con el cursor listo", async () => {
    seed();
    render(<InventoryApp />);
    expect(overlay()).toBeNull();
    const input = await openSearch();
    expect(overlay()).toBeTruthy();
    expect(document.activeElement).toBe(input);
    expect(screen.getByText(/Escribe un nombre, negocio, teléfono, código o producto/)).toBeTruthy();
  });

  it("el botón de buscar es flotante: en Pedidos queda justo encima del + de Nuevo pedido", async () => {
    seed("pedidos");
    render(<InventoryApp />);
    const fab = await screen.findByRole("button", { name: "Buscar" });
    const plus = screen.getByRole("button", { name: "Nuevo pedido" });
    expect(fab.style.position).toBe("fixed");
    expect(plus.style.position).toBe("fixed");
    // El + está a 76px del borde y mide 56: el de buscar va más arriba, sin tocarlo (76 + 56 = 132 < 144).
    expect(fab.style.bottom).toContain("144px");
    expect(plus.style.bottom).toContain("76px");
    expect(fab.style.right).toBe("24px"); // centrado sobre el + (20px de borde y 56 de ancho)
  });

  it("en las otras pestañas ocupa el lugar del +", async () => {
    seed("stock");
    render(<InventoryApp />);
    const fab = await screen.findByRole("button", { name: "Buscar" });
    expect(fab.style.bottom).toContain("76px");
  });

  it("muestra clientes y productos que coinciden, cada uno con su acción directa", async () => {
    seed();
    render(<InventoryApp />);
    const input = await openSearch();
    fireEvent.change(input, { target: { value: "mar" } });
    const clientes = screen.getByRole("region", { name: "Clientes" });
    expect(within(clientes).getByText("María González")).toBeTruthy();
    expect(within(clientes).getByText("Marcos Pérez")).toBeTruthy();
    expect(within(clientes).getByRole("button", { name: "Nuevo pedido para María González" })).toBeTruthy();
    fireEvent.change(input, { target: { value: "parranda" } });
    expect(screen.queryByRole("region", { name: "Clientes" })).toBeNull();
    expect(within(screen.getByRole("region", { name: "Productos" })).getByText("Parranda 500ml")).toBeTruthy();
  });

  it("encuentra por negocio y por teléfono", async () => {
    seed();
    render(<InventoryApp />);
    const input = await openSearch();
    fireEvent.change(input, { target: { value: "bodega" } });
    expect(screen.getByText("María González")).toBeTruthy();
    fireEvent.change(input, { target: { value: "3551234" } });
    expect(screen.getByText("María González")).toBeTruthy();
  });

  it("sin coincidencias lo dice", async () => {
    seed();
    render(<InventoryApp />);
    const input = await openSearch();
    fireEvent.change(input, { target: { value: "zzzz" } });
    expect(screen.getByText(/Nada coincide con «zzzz»/)).toBeTruthy();
  });

  it("Pedido abre Nuevo pedido ya con ese cliente y cierra la búsqueda", async () => {
    seed("stock");
    render(<InventoryApp />);
    const input = await openSearch();
    fireEvent.change(input, { target: { value: "marcos" } });
    fireEvent.click(screen.getByRole("button", { name: "Nuevo pedido para Marcos Pérez" }));
    expect(overlay()).toBeNull();
    await waitFor(() => expect(screen.getByDisplayValue("Marcos Pérez")).toBeTruthy());
  });

  it("la ficha del cliente trae sus datos y los últimos pedidos", async () => {
    seed();
    render(<InventoryApp />);
    const input = await openSearch();
    fireEvent.change(input, { target: { value: "maría" } });
    fireEvent.click(screen.getByRole("button", { name: "Ficha de María González" }));
    const ficha = screen.getByRole("article", { name: "Ficha de María González" });
    expect(within(ficha).getByText("Bodega Sol")).toBeTruthy();
    expect(within(ficha).getByText("C-0412")).toBeTruthy();
    expect(within(ficha).getByText(/53551234/)).toBeTruthy();
    expect(ficha.querySelectorAll("[data-search-order]")).toHaveLength(2);
    expect(within(ficha).getByText("12 P-500")).toBeTruthy();
  });

  it("desde la ficha, Abrir en Clientes lleva a la pestaña Clientes", async () => {
    seed();
    render(<InventoryApp />);
    const input = await openSearch();
    fireEvent.change(input, { target: { value: "maría" } });
    fireEvent.click(screen.getByRole("button", { name: "Ficha de María González" }));
    fireEvent.click(screen.getByRole("button", { name: "Abrir en Clientes" }));
    expect(overlay()).toBeNull();
    // En Clientes el nombre va partido (nombre y apellidos en tramos distintos), por eso se busca en el texto de la pantalla.
    await waitFor(() => expect(document.body.textContent).toContain("González"));
    expect(localStorage.getItem("procovar-active-tab")).toBe("clientes");
  });

  it("desde la ficha, Nuevo pedido crea un pedido para ese cliente", async () => {
    seed();
    render(<InventoryApp />);
    const input = await openSearch();
    fireEvent.change(input, { target: { value: "maría" } });
    fireEvent.click(screen.getByRole("button", { name: "Ficha de María González" }));
    fireEvent.click(within(screen.getByRole("article", { name: "Ficha de María González" })).getByRole("button", { name: "Nuevo pedido" }));
    expect(overlay()).toBeNull();
    await waitFor(() => expect(screen.getByDisplayValue("María González")).toBeTruthy());
  });

  it("la ficha del producto trae existencia, ventas y quién lo compra", async () => {
    seed();
    render(<InventoryApp />);
    const input = await openSearch();
    fireEvent.change(input, { target: { value: "p-500" } });
    fireEvent.click(screen.getByRole("button", { name: "Ficha de Parranda 500ml" }));
    const ficha = screen.getByRole("article", { name: "Ficha de Parranda 500ml" });
    expect(within(ficha).getByText("480 uds")).toBeTruthy();
    expect(within(ficha).getByText("Vendido hoy").nextSibling.textContent).toBe("18 uds"); // 12 + 6
    expect(within(ficha).getByText("Últimos 7 días").nextSibling.textContent).toBe("18 uds");
    const buyers = [...ficha.querySelectorAll("[data-search-buyer]")].map((b) => b.getAttribute("data-search-buyer"));
    expect(buyers).toEqual(["María González", "Marcos Pérez"]);
  });

  it("desde la ficha del producto, Ver en Productos lleva a esa pestaña", async () => {
    seed();
    render(<InventoryApp />);
    const input = await openSearch();
    fireEvent.change(input, { target: { value: "malta" } });
    fireEvent.click(screen.getByRole("button", { name: "Ficha de Malta Guajira 330ml" }));
    fireEvent.click(screen.getByRole("button", { name: "Ver en Productos" }));
    expect(overlay()).toBeNull();
    expect(localStorage.getItem("procovar-active-tab")).toBe("stock");
  });

  describe("Ver en Productos hace scroll hasta el producto", () => {
    async function openProductSheet(query, name) {
      const input = await openSearch();
      fireEvent.change(input, { target: { value: query } });
      fireEvent.click(screen.getByRole("button", { name: `Ficha de ${name}` }));
      fireEvent.click(screen.getByRole("button", { name: "Ver en Productos" }));
    }

    it("desplaza la pantalla hasta la tarjeta de ese producto y la resalta un momento", async () => {
      const scrolled = [];
      Element.prototype.scrollIntoView = function scroll() { scrolled.push(this.getAttribute("data-product-code")); };
      seed("pedidos");
      render(<InventoryApp />);
      await openProductSheet("malta", "Malta Guajira 330ml");
      await waitFor(() => expect(document.querySelector('[data-product-code="M330"]')).toBeTruthy());
      act(() => { vi.advanceTimersByTime(150); });
      expect(scrolled).toEqual(["M330"]);
      expect(document.querySelector('[data-product-code="M330"]').getAttribute("data-product-flash")).toBe("true");
      expect(document.querySelector('[data-product-code="P500"]').getAttribute("data-product-flash")).toBeNull();
      act(() => { vi.advanceTimersByTime(3000); });
      expect(document.querySelector('[data-product-flash="true"]')).toBeNull();
    });

    it("si la lista oculta los productos en 0, ese producto aparece igual", async () => {
      Element.prototype.scrollIntoView = () => {};
      localStorage.setItem("procovar-ocultar-productos-cero", "1");
      seed("pedidos");
      const data = JSON.parse(localStorage.getItem(STORAGE_KEY));
      data.stock = { P500: 480, M330: 0 };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      render(<InventoryApp />);
      await openProductSheet("malta", "Malta Guajira 330ml");
      await waitFor(() => expect(document.querySelector('[data-product-code="M330"]')).toBeTruthy());
      // La preferencia de ocultar productos en 0 no se toca.
      expect(localStorage.getItem("procovar-ocultar-productos-cero")).toBe("1");
    });

    it("también funciona cuando la búsqueda se abre estando ya en Productos", async () => {
      Element.prototype.scrollIntoView = () => {};
      seed("stock");
      render(<InventoryApp />);
      await openProductSheet("parranda", "Parranda 500ml");
      await waitFor(() => expect(document.querySelector('[data-product-code="P500"]')).toBeTruthy());
    });
  });

  it("la flecha vuelve de la ficha a los resultados, y de ahí cierra", async () => {
    seed();
    render(<InventoryApp />);
    const input = await openSearch();
    fireEvent.change(input, { target: { value: "maría" } });
    fireEvent.click(screen.getByRole("button", { name: "Ficha de María González" }));
    fireEvent.click(screen.getByRole("button", { name: "Volver a los resultados" }));
    expect(screen.getByRole("region", { name: "Clientes" })).toBeTruthy();
    expect(input.value).toBe("maría");
    fireEvent.click(screen.getByRole("button", { name: "Cerrar búsqueda" }));
    expect(overlay()).toBeNull();
  });

  it("Escape retrocede un paso y luego cierra", async () => {
    seed();
    render(<InventoryApp />);
    const input = await openSearch();
    fireEvent.change(input, { target: { value: "maría" } });
    fireEvent.click(screen.getByRole("button", { name: "Ficha de María González" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByRole("region", { name: "Clientes" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(overlay()).toBeNull();
  });

  it("al borrar el texto vuelve la guía", async () => {
    seed();
    render(<InventoryApp />);
    const input = await openSearch();
    fireEvent.change(input, { target: { value: "mar" } });
    fireEvent.click(screen.getByRole("button", { name: "Borrar búsqueda" }));
    expect(input.value).toBe("");
    expect(screen.getByText(/Escribe un nombre/)).toBeTruthy();
  });
});
