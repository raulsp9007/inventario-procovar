import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { getWeekStartStr, getPreviousWeekRangeStr, getMonthStartStr, todayStr, formatDate, formatDateShort } from "./dateUtils";
import { dailySales } from "./dailySales";
import { formatCUP, formatUSD, convertToUSD, revenueInRange, totalRevenueInRange, monthWeeklyBreakdown } from "./money";
import { getCustomerSalesTotals, getCustomerStats } from "./customerHelpers";
import { isCommittedMovement } from "./orderHelpers";
import AnimatedNumber from "./AnimatedNumber.jsx";
import { riseStyle } from "./motion.js";
import { customerLabel, businessLabel } from "./nameLabels";

export default function WeeklySummary({
  products,
  movements,
  cumulativeHl,
  exchangeRate,
  commissionPercent,
  showPrices,
  onCommissionPercentChange,
}) {
  const weekStart = getWeekStartStr();
  // Cada venta cuenta en su fecha real: pasado el cierre de ventas los pedidos
  // nuevos ya se guardan para mañana, así que no hace falta correr el día.
  const today = todayStr();
  const { start: prevStart, end: prevEnd } = getPreviousWeekRangeStr();
  const monthStart = getMonthStartStr();
  const weekTotal = totalRevenueInRange(movements, weekStart, today);
  const monthTotal = totalRevenueInRange(movements, monthStart, today);
  const monthName = new Date(monthStart + "T00:00:00").toLocaleDateString("es-ES", { month: "long", year: "numeric" });
  const weeklyBreakdown = monthWeeklyBreakdown(movements, monthStart, today);
  // El total general se reinicia el día 1 de cada mes: es lo vendido del día 1
  // hasta hoy, y la comisión se calcula sobre eso.
  const cumulativeUSD = convertToUSD(monthTotal, exchangeRate);
  const commissionCUP = (monthTotal * (commissionPercent || 0)) / 100;
  const commissionUSD = convertToUSD(commissionCUP, exchangeRate);
  const [commissionInput, setCommissionInput] = useState(() => (commissionPercent ? String(commissionPercent) : ""));
  // Productos abiertos para ver sus ventas día por día (de lunes a hoy).
  const [openDays, setOpenDays] = useState(() => new Set());
  const toggleDays = (code) => setOpenDays((prev) => {
    const next = new Set(prev);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    return next;
  });
  const activeProducts = products.filter((p) => !p.archived);
  // Con datos de ventas ya calculados abajo por producto, se filtran los
  // que no tuvieron actividad ni esta semana ni la anterior -- mismo criterio
  // que Today.jsx: cero movimiento no aporta al resumen, solo ruido.

  // isCommittedMovement filtra igual que revenueInRange (money.js) -- sin
  // esto, una reserva para mañana sin enviar todavía sumaba a "uds" acá
  // pero no al CUP de al lado (revenueInRange sí la excluye), y los números
  // de la misma fila no cuadraban entre sí.
  const soldInRange = (code, start, end) =>
    movements
      .filter((m) => m.code === code && m.type === "venta" && isCommittedMovement(m) && m.date >= start && m.date <= end)
      .reduce((sum, m) => sum + m.qty, 0);

  const productRows = activeProducts
    .map((p) => ({ product: p, current: soldInRange(p.code, weekStart, today), previous: soldInRange(p.code, prevStart, prevEnd) }))
    .filter((row) => row.current > 0 || row.previous > 0);

  // Top clientes de la semana -- mismo helper que ya usa Clientes para el
  // total histórico, acá acotado al rango de la semana actual. El nombre
  // del negocio sale de getCustomerStats (histórico completo, el más
  // reciente que se haya cargado), no solo de esta semana.
  // Ordena por ingreso salvo que los precios estén ocultos -- ahí por
  // cantidad, para no rankear con un número (ingreso) que ni se muestra.
  const weekSalesTotals = getCustomerSalesTotals(movements, products, { start: weekStart, end: today });
  const topCustomers = (showPrices ? weekSalesTotals : [...weekSalesTotals].sort((a, b) => b.qty - a.qty)).slice(0, 5);
  const businessNameByCustomer = Object.fromEntries(
    getCustomerStats(movements, products).map((s) => [s.customerName, s.businessName])
  );

  return (
    <div>
      <div style={{ fontSize: 12, letterSpacing: "0.1em", color: "var(--text-muted)", fontWeight: 600, marginBottom: 10 }}>
        RESUMEN SEMANAL · {formatDate(weekStart)} – {formatDate(today)}
      </div>
      {productRows.length === 0 ? (
        <div style={{ fontSize: 13.5, color: "var(--text-faint)", padding: "10px 2px" }}>
          Sin ventas esta semana ni la anterior.
        </div>
      ) : (
      <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, overflow: "hidden" }}>
        {productRows.map(({ product: p, current, previous }, i) => {
          const hasComparison = previous > 0;
          const pctChange = hasComparison ? Math.round(((current - previous) / previous) * 100) : null;
          const revenue = revenueInRange(movements, p.code, weekStart, today);
          const maxUnits = Math.max(current, previous, 1);
          return (
            <div
              key={p.code}
              className="rise"
              style={{
                ...riseStyle(i),
                padding: "12px 16px", fontSize: 14,
                borderTop: i === 0 ? "none" : "1px solid var(--divider)",
              }}
            >
              <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <div style={{ width: 6, height: 24, borderRadius: 3, background: p.color, flexShrink: 0 }} />
                  <span style={{ fontWeight: 600 }}>{p.short}</span>
                </div>
                <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                  <span style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{current} uds</span>
                  {showPrices && (
                    <span style={{ fontSize: 12.5, color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>{formatCUP(revenue)}</span>
                  )}
                  <span style={{ fontSize: 12.5, color: pctChange === null ? "var(--text-faint)" : pctChange >= 0 ? "var(--accent-green-text)" : "var(--accent-orange-text)" }}>
                    {pctChange === null ? "—" : `${pctChange >= 0 ? "↑" : "↓"} ${Math.abs(pctChange)}%`}
                  </span>
                </div>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 3, marginTop: 8 }}>
                <div style={{ height: 6, borderRadius: 3, background: "var(--divider)", overflow: "hidden" }}>
                  <div className="bargrow" style={{ ...riseStyle(i), width: `${(current / maxUnits) * 100}%`, height: "100%", background: p.color }} />
                </div>
                <div style={{ height: 6, borderRadius: 3, background: "var(--divider)", overflow: "hidden" }}>
                  <div className="bargrow" style={{ ...riseStyle(i), width: `${(previous / maxUnits) * 100}%`, height: "100%", background: "var(--border-strong)" }} />
                </div>
              </div>

              {current > 0 && (
                <button
                  type="button"
                  aria-label={`Ver por día ${p.short}`}
                  aria-expanded={openDays.has(p.code)}
                  onClick={() => toggleDays(p.code)}
                  style={{
                    display: "flex", alignItems: "center", gap: 4, marginTop: 8, padding: "2px 0", background: "none", border: "none",
                    fontFamily: "inherit", fontSize: 12.5, fontWeight: 600, color: "var(--text-muted)", cursor: "pointer",
                  }}
                >
                  <ChevronDown size={14} strokeWidth={2.2} aria-hidden="true" style={{ transform: openDays.has(p.code) ? "rotate(180deg)" : "none", transition: "transform .15s" }} />
                  {openDays.has(p.code) ? "Ocultar días" : "Ver por día"}
                </button>
              )}
              {current > 0 && openDays.has(p.code) && (() => {
                const days = dailySales(movements, p.code, weekStart, today);
                const maxDay = Math.max(...days.map((d) => d.units), 1);
                return (
                  <div data-day-breakdown={p.short} style={{ marginTop: 6 }}>
                    {days.map((d) => (
                      <div
                        key={d.date}
                        data-day-row={d.date}
                        style={{ display: "flex", alignItems: "center", gap: 8, padding: "5px 0", borderTop: "1px solid var(--divider)", fontSize: 13, opacity: d.units > 0 ? 1 : 0.55 }}
                      >
                        <span style={{ width: 104, flexShrink: 0, whiteSpace: "nowrap", color: "var(--text-muted)" }}>
                          {formatDateShort(d.date)}
                          {d.date === today && <span style={{ marginLeft: 4, fontSize: 10.5, fontWeight: 700, color: "var(--accent-green-text)" }}>Hoy</span>}
                        </span>
                        <div style={{ flex: 1, height: 5, borderRadius: 3, background: "var(--divider)", overflow: "hidden" }}>
                          <div style={{ width: `${(d.units / maxDay) * 100}%`, height: "100%", background: p.color }} />
                        </div>
                        <span style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums", minWidth: 52, textAlign: "right" }}>
                          <span data-day-units>{d.units}</span>
                          <span style={{ fontWeight: 400, color: "var(--text-muted)" }}> uds</span>
                        </span>
                        {showPrices && (
                          <span style={{ minWidth: 74, textAlign: "right", fontSize: 12, color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>
                            {d.revenue > 0 ? formatCUP(d.revenue) : "—"}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>
          );
        })}
      </div>
      )}
      <div style={{ display: "flex", gap: 14, fontSize: 11, color: "var(--text-faint)", marginTop: 8 }}>
        <span><span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, background: "var(--text-faint)", marginRight: 4 }} />esta semana (color del producto)</span>
        <span><span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, background: "var(--border-strong)", marginRight: 4 }} />semana anterior</span>
      </div>

      {topCustomers.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <div style={{ fontSize: 12, letterSpacing: "0.1em", color: "var(--text-muted)", fontWeight: 600, marginBottom: 10 }}>
            TOP CLIENTES DE LA SEMANA
          </div>
          <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, overflow: "hidden" }}>
            {topCustomers.map((c, i) => (
              <div
                key={c.customerName}
                className="rise"
                style={{
                  ...riseStyle(i),
                  display: "flex", justifyContent: "space-between", alignItems: "center",
                  gap: 8, padding: "10px 16px", fontSize: 13.5,
                  borderTop: i === 0 ? "none" : "1px solid var(--divider)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                  <span style={{ fontSize: 12, color: "var(--text-faint)", width: 14, flexShrink: 0 }}>{i + 1}</span>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {customerLabel(c.customerName)}
                    {businessNameByCustomer[c.customerName] && (
                      <span style={{ color: "var(--text-muted)", fontWeight: 400 }}> · {businessLabel(businessNameByCustomer[c.customerName])}</span>
                    )}
                  </span>
                </div>
                <div style={{ display: "flex", gap: 10, alignItems: "center", flexShrink: 0 }}>
                  <span style={{ fontSize: 12.5, color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>{c.qty} uds</span>
                  {showPrices && (
                    <span style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{formatCUP(c.revenue)}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {showPrices && (
        <div style={{ marginTop: 16, display: "grid", gap: 8 }}>
          <div style={{ display: "flex", justifyContent: "space-between", background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: "12px 16px", fontSize: 14 }}>
            <span style={{ color: "var(--text-muted)" }}>Total semana actual</span>
            <span style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}><AnimatedNumber value={weekTotal} format={formatCUP} decimals={2} /></span>
          </div>

          {weeklyBreakdown.length > 0 && (
            <div>
              <div style={{ fontSize: 12, letterSpacing: "0.1em", color: "var(--text-muted)", fontWeight: 600, marginBottom: 10 }}>
                HISTORIAL SEMANAL DE {monthName.toUpperCase()}
              </div>
              <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, overflow: "hidden" }}>
                {weeklyBreakdown.map((w, i) => (
                  <div
                    key={w.weekStart}
                    className="rise"
                    style={{
                      ...riseStyle(i),
                      display: "flex", justifyContent: "space-between", alignItems: "center",
                      padding: "10px 16px", fontSize: 13.5,
                      borderTop: i === 0 ? "none" : "1px solid var(--divider)",
                    }}
                  >
                    <span style={{ color: "var(--text-muted)" }}>
                      Semana del {formatDate(w.weekStart < monthStart ? monthStart : w.weekStart)}
                    </span>
                    <span style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{formatCUP(w.total)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <div style={{ marginTop: 16, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: "16px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <span style={{ fontSize: 12, letterSpacing: "0.1em", color: "var(--text-muted)", fontWeight: 600 }}>TOTAL GENERAL ACUMULADO</span>
          {showPrices && (
            <span style={{ fontWeight: 700, fontSize: 16, fontVariantNumeric: "tabular-nums" }}>
              <AnimatedNumber value={monthTotal} format={formatCUP} decimals={2} />
              {cumulativeUSD !== null && <span style={{ color: "var(--text-muted)", fontWeight: 500, fontSize: 13 }}> · <AnimatedNumber value={cumulativeUSD} format={formatUSD} decimals={2} /></span>}
            </span>
          )}
        </div>
        {showPrices && cumulativeUSD !== null && (
          <div style={{ fontSize: 11, color: "var(--text-faint)", marginTop: -6, marginBottom: 8 }}>
            El USD es estimado con la tasa actual -- no refleja la tasa de cada venta.
          </div>
        )}
        <div style={{ fontSize: 11, color: "var(--text-faint)", marginTop: -6, marginBottom: 10 }}>
          {monthName.charAt(0).toUpperCase() + monthName.slice(1)}. Se reinicia el día 1 de cada mes.
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", marginBottom: 8 }}>
          <label style={{ fontSize: 13, color: "var(--text-muted)", display: "flex", alignItems: "center", gap: 6 }}>
            Comisión
            <input
              type="number"
              inputMode="decimal"
              value={commissionInput}
              onChange={(e) => {
                const raw = e.target.value;
                setCommissionInput(raw);
                const val = parseFloat(raw);
                onCommissionPercentChange(isNaN(val) || val < 0 ? 0 : val);
              }}
              placeholder="0"
              style={{
                width: 60, border: "1px solid var(--border)", borderRadius: 7,
                padding: "6px 8px", fontSize: 13, fontVariantNumeric: "tabular-nums",
              }}
            />
            %
          </label>
        </div>

        {showPrices && commissionPercent > 0 && (
          <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
            Comisión ({commissionPercent}%):{" "}
            <span style={{ fontWeight: 700, color: "var(--text)" }}>
              {commissionUSD !== null ? formatUSD(commissionUSD) : formatCUP(commissionCUP)}
            </span>
            {commissionUSD === null && <span> (definí la tasa USD en Productos para verla en dólares)</span>}
          </div>
        )}
      </div>
    </div>
  );
}
