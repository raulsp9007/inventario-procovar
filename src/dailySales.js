import { addDaysStr } from "./dateUtils";
import { isCommittedMovement } from "./orderHelpers";

// Ventas de un producto día por día, de `start` a `end` (AAAA-MM-DD, ambos incluidos): una fila por cada día, también los
// que no tuvieron ventas. Cuenta lo mismo que el resto del Resumen (money.js): solo ventas ya comprometidas, así lo de cada día
// suma exactamente el total del producto en el rango.
export function dailySales(movements, code, start, end) {
  const byDay = new Map();
  movements.forEach((m) => {
    if (m.code !== code || m.type !== "venta" || !isCommittedMovement(m) || m.date < start || m.date > end) return;
    const day = byDay.get(m.date) || { units: 0, revenue: 0 };
    day.units += m.qty;
    day.revenue += m.qty * (m.unitPrice || 0);
    byDay.set(m.date, day);
  });
  const rows = [];
  for (let date = start; date <= end; date = addDaysStr(date, 1)) {
    const day = byDay.get(date) || { units: 0, revenue: 0 };
    rows.push({ date, units: day.units, revenue: day.revenue });
  }
  return rows;
}
