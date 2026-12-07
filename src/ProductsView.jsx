import { useMemo, useState, useEffect, useRef } from "react";
import { Check, Pencil, Trash2, History, ChevronDown, ChevronUp, GripVertical, ReceiptText, X, EyeOff, Eye, Hourglass, Camera, Image as ImageIcon, ImageOff, Share2 } from "lucide-react";
import { formatDate } from "./dateUtils";
import { formatCUP, formatUSD, priceToCUP } from "./money";
import Card from "./Card.jsx";
import { groupAllOrders, reservedForTomorrow } from "./orderHelpers.js";
import { registryNames } from "./customerRegistry";
import { unitPrice } from "./productFormats";
import { getHlBackfill } from "./hlBackfill";
import { customerLabel } from "./nameLabels";
import { formatProductForShare, shareProductPhoto } from "./productShare";
import { goalTotals, isGoalProduct, monthHl, PRODUCT_GOAL_CODES, productSoldToday } from "./goals";
import { todayStr } from "./dateUtils";
import { formatUnits, hlPerFormat } from "./hl";
import GoalRing from "./GoalRing.jsx";
import { riseStyle } from "./motion.js";

// Foto del producto (miniatura) o un recuadro vacío si todavía no tiene.
function ProductThumb({ url, name, size }) {
  const box = { flexShrink: 0, width: size, height: size, borderRadius: 9, overflow: "hidden", boxSizing: "border-box" };
  if (url) {
    return <img src={url} alt={`Foto de ${name}`} style={{ ...box, objectFit: "cover", border: "1px solid var(--border)" }} />;
  }
  return (
    <div
      aria-hidden="true"
      style={{ ...box, border: "1px dashed var(--border-strong)", background: "var(--surface-subtle)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--faintest)" }}
    >
      <ImageOff size={Math.round(size * 0.4)} strokeWidth={1.6} />
    </div>
  );
}

// Franja/agarradera de puntos (6, en 2 columnas x 3 filas) -- reemplaza el
// ícono GripVertical de lucide para calzar con el diseño exacto del
// rediseño (radios y separación propios), en vez de aproximarlo con un
// ícono genérico.
function DragDots({ color, size = 16 }) {
  return (
    <svg width={size * 0.625} height={size} viewBox="0 0 10 16" fill={color}>
      <circle cx="2.5" cy="3" r="1.3" />
      <circle cx="7.5" cy="3" r="1.3" />
      <circle cx="2.5" cy="8" r="1.3" />
      <circle cx="7.5" cy="8" r="1.3" />
      <circle cx="2.5" cy="13" r="1.3" />
      <circle cx="7.5" cy="13" r="1.3" />
    </svg>
  );
}

const STEPPER_REPEAT_START_MS = 300;
const STEPPER_REPEAT_MIN_MS = 100;
const STEPPER_REPEAT_RAMP_MS = 1000;
const DRAG_HOLD_MS = 120;

export default function ProductsView({
  products,
  productFormats,
  activeProducts,
  archivedProducts,
  stock,
  prices,
  movements,
  customers,
  lastAdjustedAt,
  showPrices,
  exchangeRate,
  onExchangeRateChange,
  lowStockThresholdFor,
  defaultLowStockThreshold,
  editMode,
  onToggleEditMode,
  editInputs,
  setEditInputs,
  editPriceInputs,
  setEditPriceInputs,
  editNameInputs,
  setEditNameInputs,
  editHlInputs,
  setEditHlInputs,
  editLowStockInputs,
  setEditLowStockInputs,
  editReserveInputs,
  setEditReserveInputs,
  editFormatInputs,
  setEditFormatInputs,
  editColorInputs,
  setEditColorInputs,
  newProductName,
  setNewProductName,
  newProductHl,
  setNewProductHl,
  onAddProduct,
  onArchiveProduct,
  onRestoreProduct,
  onReorderProducts,
  showArchived,
  setShowArchived,
  onRegisterManualSale,
  lowStockFilterActive,
  onClearLowStockFilter,
  dailyHlGoal,
  onDailyHlGoalChange,
  waitlist = [],
  onAddWaitlistEntry,
  onRemoveWaitlistEntry,
  onApplyHlBackfill,
  productImages,
  dailyBlisterGoal,
  onDailyBlisterGoalChange,
  productGoals = {},
  onProductGoalChange = () => {},
  hlGoal,
  onHlGoalChange,
  todaysMovements = [],
  editGoalInputs = {},
  setEditGoalInputs,
  listSlot,
  focusProduct = null,
  onFocusProductConsumed = () => {},
}) {
  const allOrders = useMemo(() => groupAllOrders(movements), [movements]);
  const [manualSaleCode, setManualSaleCode] = useState(null);
  const [manualSaleQty, setManualSaleQty] = useState("");
  const [rateInput, setRateInput] = useState(() => (exchangeRate != null ? String(exchangeRate) : ""));
  // Avance de hoy contra las metas: lo vendido (enviado) de hoy, solo de los
  // productos marcados como cerveza o malta (igual que el resumen de Pedidos).
  const goalProductCount = products.filter((p) => !p.archived && isGoalProduct(p)).length;
  const goalToday = goalTotals(todaysMovements.filter((m) => m.sent), products);
  // Metas por producto: solo los que existen y no están archivados; avance = vendido (enviado) hoy.
  const soldTodayMovements = todaysMovements.filter((m) => m.sent);
  const productGoalRings = PRODUCT_GOAL_CODES.filter((g) => products.some((p) => p.code === g.code && !p.archived));
  // La meta general se acumula por mes: HL vendido del día 1 hasta hoy.
  const goalMonthHl = monthHl(movements, products, todayStr());
  const [waitPanelCode, setWaitPanelCode] = useState(null);
  const [waitName, setWaitName] = useState("");
  const [waitQty, setWaitQty] = useState("");
  const [waitError, setWaitError] = useState("");
  const [hlBackfillCode, setHlBackfillCode] = useState(null);
  // Fotos de productos: dos campos de archivo ocultos y compartidos (cámara y
  // galería) -- el producto al que va la foto se anota al tocar el botón.
  const photoUrls = productImages?.urls || {};
  const [photoError, setPhotoError] = useState("");
  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);
  const pendingPhotoCodeRef = useRef(null);

  function openPhotoPicker(code, source) {
    pendingPhotoCodeRef.current = code;
    setPhotoError("");
    (source === "camera" ? cameraInputRef : galleryInputRef).current?.click();
  }

  async function onPhotoChosen(event) {
    const file = event.target.files?.[0];
    const code = pendingPhotoCodeRef.current;
    event.target.value = "";
    if (!file || !code) return;
    const result = await productImages.savePhoto(code, file);
    if (!result.ok) setPhotoError(result.error);
  }

  async function sharePhoto(product) {
    const blob = await productImages.getBlob(product.code);
    if (!blob) return;
    const caption = formatProductForShare({ product, price: prices[product.code], formats: productFormats, exchangeRate });
    await shareProductPhoto({ blob, caption, name: product.name });
  }

  // Ajustador rápido de existencias (modo edición): un número que se suma o
  // resta al stock que ya está en editInputs, en vez de tener que calcular
  // a mano el nuevo total y tipearlo entero. No toca nada hasta "Guardar
  // existencias" -- solo empuja el resultado a editInputs, como si lo
  // hubieras tipeado vos.
  const [deltaInputs, setDeltaInputs] = useState({});
  // Producto al que llegar desde la búsqueda: se queda a la vista (pinnedCode) y se resalta un momento (flashCode) mientras se hace scroll hasta él.
  const [pinnedCode, setPinnedCode] = useState(null);
  const [flashCode, setFlashCode] = useState(null);
  useEffect(() => {
    if (!focusProduct) return;
    setPinnedCode(focusProduct);
    setFlashCode(focusProduct);
    if (lowStockFilterActive) onClearLowStockFilter();
    onFocusProductConsumed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusProduct]);
  useEffect(() => {
    if (!flashCode) return undefined;
    const scrollTimer = setTimeout(() => {
      const el = document.querySelector(`[data-product-code="${flashCode}"]`);
      if (el && el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 80);
    const flashTimer = setTimeout(() => setFlashCode(null), 2400);
    return () => { clearTimeout(scrollTimer); clearTimeout(flashTimer); };
  }, [flashCode]);
  // Solo se aplica fuera de modo edición -- si estás ajustando existencias
  // querés ver justo los productos en 0 para reponerlos, no que desaparezcan.
  // Se basa en `stock` (existencia real) nunca en "Libre": una reserva o un
  // pedido para mañana sin enviar todavía no tocan `stock`, así que un
  // producto con ventas pendientes que dejarían el disponible en 0 sigue
  // apareciendo hasta que esa venta se confirme de verdad.
  // Persiste entre pestañas y recargas -- queda activo hasta que se
  // desactive a mano (esta vista se desmonta al cambiar de pestaña, si no
  // se guardara se perdería cada vez).
  const [hideZeroStock, setHideZeroStock] = useState(() => {
    try {
      return localStorage.getItem("procovar-ocultar-productos-cero") === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("procovar-ocultar-productos-cero", hideZeroStock ? "1" : "0");
    } catch {}
  }, [hideZeroStock]);
  const [showHistory, setShowHistory] = useState(false);

  // Modo Ajustar muestra UNA sola ficha expandida a la vez (el resto queda
  // en fila compacta) -- así se ve el listado entero, se puede reordenar, y
  // no hay scroll infinito de formularios abiertos. Se reinicia a "ninguna"
  // cada vez que se entra de nuevo al modo.
  const [expandedEditCode, setExpandedEditCode] = useState(null);
  useEffect(() => {
    if (!editMode) setExpandedEditCode(null);
  }, [editMode]);

  // Contador de "cambios sin guardar" del modo Ajustar: cuenta PRODUCTOS con
  // al menos un campo modificado, no campos individuales. Se compara contra
  // una foto de los valores tal como quedaron sembrados al entrar al modo
  // (openEdit ya los llena con el valor actual) -- se toma una sola vez por
  // entrada al modo, nunca se vuelve a pisar mientras siga activo.
  const originalEditSnapshotRef = useRef(null);
  useEffect(() => {
    if (editMode) {
      originalEditSnapshotRef.current = {
        editInputs: { ...editInputs },
        editPriceInputs: { ...editPriceInputs },
        editNameInputs: { ...editNameInputs },
        editHlInputs: { ...editHlInputs },
        editLowStockInputs: { ...editLowStockInputs },
        editReserveInputs: { ...editReserveInputs },
        editFormatInputs: { ...editFormatInputs },
        editColorInputs: { ...editColorInputs },
        editGoalInputs: { ...editGoalInputs },
      };
    } else {
      originalEditSnapshotRef.current = null;
    }
    // Solo nos interesa el momento en que editMode cambia -- es a propósito
    // que no dependa de los inputs (si no, se re-tomaría la foto en cada
    // tecla y el contador siempre daría 0).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editMode]);

  function isProductChanged(code) {
    const orig = originalEditSnapshotRef.current;
    if (!orig) return false;
    return (
      (editInputs[code] ?? "") !== (orig.editInputs[code] ?? "") ||
      (editPriceInputs[code] ?? "") !== (orig.editPriceInputs[code] ?? "") ||
      (editNameInputs[code] ?? "") !== (orig.editNameInputs[code] ?? "") ||
      (editHlInputs[code] ?? "") !== (orig.editHlInputs[code] ?? "") ||
      (editLowStockInputs[code] ?? "") !== (orig.editLowStockInputs[code] ?? "") ||
      (editReserveInputs[code] ?? "") !== (orig.editReserveInputs[code] ?? "") ||
      (editFormatInputs[code] ?? "") !== (orig.editFormatInputs[code] ?? "") ||
      (editColorInputs[code] ?? "") !== (orig.editColorInputs[code] ?? "") ||
      !!editGoalInputs[code] !== !!orig.editGoalInputs?.[code]
    );
  }
  const changedCount = editMode ? activeProducts.filter((p) => isProductChanged(p.code)).length : 0;

  // Arrastrar y soltar para reordenar -- a mano con pointer events, sin
  // dependencia nueva ni HTML5 drag nativo (ese no anda en touch, y esto es
  // una app mobile-first). La fuente de verdad es dragStateRef (un ref, no
  // React state): con eventos de puntero rápidos seguidos (como dispara un
  // drag automatizado, o simplemente arrastrar rápido), React 18 puede
  // agrupar varios pointermove + el pointerup final en un solo batch, y
  // handleDragEnd terminaba leyendo un dragOrder de un render viejo (el de
  // antes del batch) en vez del último calculado -- el ref siempre está al
  // día porque se escribe de inmediato, sin pasar por el ciclo de render.
  // draggingCode/dragOrder en React state son solo para pintar (opacidad de
  // la fila, orden visual mientras se arrastra); el commit final siempre
  // sale del ref.
  const dragStateRef = useRef({ code: null, order: null });
  const [draggingCode, setDraggingCode] = useState(null);
  const [dragOrder, setDragOrder] = useState(null);
  // La agarradera ya no dispara el arrastre al toque: espera ~120ms de
  // mantener presionado antes de armar el drag, para no robarle el scroll a
  // la lista con un roce accidental (la franja es angosta y vive pegada al
  // borde derecho, justo donde el pulgar apoya al scrollear).
  const pendingDragRef = useRef({ timer: null });

  function cancelPendingDrag() {
    if (pendingDragRef.current.timer) {
      clearTimeout(pendingDragRef.current.timer);
      pendingDragRef.current.timer = null;
    }
  }

  function handleHandlePointerDown(e, code) {
    const target = e.currentTarget;
    const pointerId = e.pointerId;
    cancelPendingDrag();
    pendingDragRef.current.timer = setTimeout(() => {
      pendingDragRef.current.timer = null;
      // El pointerup pudo llegar justo en el filo de los 120ms, antes de que
      // este timeout corriera pero después de que ya estuviera encolado --
      // en ese caso el puntero ya no está activo y setPointerCapture tira
      // NotFoundError. No hay drag que armar si eso pasó.
      try {
        target.setPointerCapture(pointerId);
      } catch {
        return;
      }
      const order = activeProducts.map((p) => p.code);
      dragStateRef.current = { code, order };
      setDraggingCode(code);
      setDragOrder(order);
    }, DRAG_HOLD_MS);
  }

  function handleDragMove(e) {
    const st = dragStateRef.current;
    if (!st.code) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const row = el?.closest("[data-product-code]");
    const overCode = row?.getAttribute("data-product-code");
    if (!overCode || overCode === st.code) return;
    const from = st.order.indexOf(st.code);
    const to = st.order.indexOf(overCode);
    if (from === -1 || to === -1 || from === to) return;
    const next = [...st.order];
    next.splice(from, 1);
    next.splice(to, 0, st.code);
    dragStateRef.current = { code: st.code, order: next };
    setDragOrder(next);
  }

  function handleDragEnd() {
    cancelPendingDrag();
    const st = dragStateRef.current;
    if (st.code && st.order) onReorderProducts(st.order);
    dragStateRef.current = { code: null, order: null };
    setDraggingCode(null);
    setDragOrder(null);
  }

  const zeroStockCount = activeProducts.filter((p) => (stock[p.code] || 0) === 0).length;
  const lowStockFiltered = lowStockFilterActive
    ? activeProducts.filter((p) => (stock[p.code] || 0) <= lowStockThresholdFor(p))
    : activeProducts;
  // "Ocultar productos en 0" esconde todos los que tienen inventario 0, también los que
  // tienen clientes en espera: la lista de espera no los mantiene a la vista.
  // El producto al que se llegó desde la búsqueda (pinnedCode) se muestra aunque esté en 0.
  const visibleProducts = !editMode && hideZeroStock
    ? lowStockFiltered.filter((p) => (stock[p.code] || 0) > 0 || p.code === pinnedCode)
    : lowStockFiltered;
  // Mover productos solo se puede en modo Ajustar (la vista normal no tiene
  // agarraderas, para no arrastrar sin querer al hacer scroll). dragOrder
  // siempre es una permutación de TODOS los activos (hacen falta
  // todos para reorderActiveProducts), así que acá se filtra de nuevo por
  // "ocultar en 0" / filtro de stock bajo para no mostrar durante el
  // arrastre algo que la vista ya tenía escondido.
  const displayedProducts = dragOrder
    ? dragOrder
        .map((code) => activeProducts.find((p) => p.code === code))
        .filter((p) => p && (editMode || !hideZeroStock || (stock[p.code] || 0) > 0))
        .filter((p) => !lowStockFilterActive || (stock[p.code] || 0) <= lowStockThresholdFor(p))
    : visibleProducts;

  function applyDeltaOnce(code, sign, clearAfter) {
    setDeltaInputs((ds) => {
      const delta = parseInt(ds[code], 10);
      if (!ds[code] || isNaN(delta) || delta <= 0) return ds;
      setEditInputs((s) => {
        const current = parseInt(s[code], 10) || 0;
        const next = Math.max(0, current + sign * delta);
        return { ...s, [code]: String(next) };
      });
      return clearAfter ? { ...ds, [code]: "" } : ds;
    });
  }

  // Stepper −/+ del bloque de stock: un toque simple aplica una vez (y
  // limpia "cant."). Mantener presionado repite cada 300ms, acelerando
  // hasta 100ms pasado 1s sostenido -- sin volver a limpiar "cant." en cada
  // repetición (si no, la segunda vuelta ya no tendría nada que aplicar),
  // recién se limpia al soltar.
  const stepperRef = useRef({ code: null, holdTimer: null, repeatTimer: null, startedAt: 0 });

  function stopStepper() {
    const st = stepperRef.current;
    if (st.holdTimer) clearTimeout(st.holdTimer);
    if (st.repeatTimer) clearTimeout(st.repeatTimer);
    if (st.code) setDeltaInputs((ds) => ({ ...ds, [st.code]: "" }));
    stepperRef.current = { code: null, holdTimer: null, repeatTimer: null, startedAt: 0 };
  }

  function startStepper(code, sign) {
    applyDeltaOnce(code, sign, false);
    const st = stepperRef.current;
    st.code = code;
    st.startedAt = Date.now();
    function scheduleNext() {
      const held = Date.now() - st.startedAt;
      const ramp = Math.min(1, held / STEPPER_REPEAT_RAMP_MS);
      const delay = STEPPER_REPEAT_START_MS - ramp * (STEPPER_REPEAT_START_MS - STEPPER_REPEAT_MIN_MS);
      st.repeatTimer = setTimeout(() => {
        applyDeltaOnce(code, sign, false);
        scheduleNext();
      }, delay);
    }
    st.holdTimer = setTimeout(scheduleNext, STEPPER_REPEAT_START_MS);
  }

  function closeManualSale() {
    setManualSaleCode(null);
    setManualSaleQty("");
  }

  function toggleWaitPanel(code) {
    setWaitPanelCode(waitPanelCode === code ? null : code);
    setWaitName("");
    setWaitQty("");
    setWaitError("");
  }

  function submitWaitEntry(code) {
    const qty = parseInt(waitQty, 10);
    if (!waitName.trim()) { setWaitError("Escribe el nombre del cliente."); return; }
    if (!waitQty || isNaN(qty) || qty <= 0) { setWaitError("Escribe la cantidad que quiere."); return; }
    onAddWaitlistEntry({ code, customerName: waitName, qty });
    setWaitName("");
    setWaitQty("");
    setWaitError("");
  }

  function submitManualSale(code, sign) {
    const qty = parseInt(manualSaleQty, 10);
    if (!manualSaleQty || isNaN(qty) || qty <= 0) return;
    onRegisterManualSale(code, sign * qty);
    closeManualSale();
  }

  const screenBg = editMode ? "var(--bg-edit)" : "transparent";
  const customerNamesList = registryNames(customers);

  return (
    <div style={{ background: screenBg, margin: "-20px -16px 0", padding: "0 16px 16px", transition: "background 180ms ease-out", fontFamily: "'Archivo', system-ui, sans-serif" }}>
      <div
        style={{
          position: "sticky", top: 0, zIndex: 5, background: editMode ? "var(--ink)" : "var(--bg)",
          margin: "0 -16px", padding: "20px 16px 12px", transition: "background 180ms ease-out",
        }}
      >
        {!editMode && (
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 10 }}>
            <div style={{ fontSize: 15, letterSpacing: "0.1em", color: "var(--text)", fontWeight: 700 }}>PRODUCTOS</div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
              <label htmlFor="exchange-rate-input" style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: "0.04em", color: "var(--text-muted)" }}>
                Tasa de conversión
              </label>
              <div style={{ fontSize: 12, color: "var(--text-muted)", display: "flex", alignItems: "center", gap: 5, height: 32, padding: "0 9px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface)", boxSizing: "border-box" }}>
                1$ =
                <input
                  id="exchange-rate-input"
                  type="number"
                  inputMode="decimal"
                  value={rateInput}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setRateInput(raw);
                    const val = parseFloat(raw);
                    onExchangeRateChange(isNaN(val) || val <= 0 ? null : val);
                  }}
                  placeholder="tasa"
                  title="Tasa de cambio: 1 USD en CUP"
                  style={{
                    width: 44, border: "none", background: "transparent", color: "var(--text)",
                    padding: 0, fontSize: 13, fontWeight: 700, fontVariantNumeric: "tabular-nums", textAlign: "center",
                  }}
                />
                CUP
              </div>
              </div>
              <button
                onClick={onToggleEditMode}
                style={{
                  height: 32, padding: "0 12px", borderRadius: 8, border: "1px solid var(--text)",
                  background: "transparent", color: "var(--text)", fontSize: 12.5, fontWeight: 600, cursor: "pointer",
                }}
              >
                Ajustar
              </button>
            </div>
          </div>
        )}

        {editMode && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, background: "var(--ink-2)", borderRadius: 10, padding: "9px 12px" }}>
              <Pencil size={14} strokeWidth={2} color="var(--border-warn)" />
              <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: "0.08em", color: "var(--cream)" }}>MODO AJUSTAR</span>
              <span style={{ flex: 1 }} />
              <span style={{ fontSize: 11, fontWeight: 500, color: "var(--on-ink-subtitle)" }}>
                {changedCount === 0 ? "sin cambios" : changedCount === 1 ? "1 cambio sin guardar" : `${changedCount} cambios sin guardar`}
              </span>
            </div>
            <button
              onClick={onToggleEditMode}
              style={{
                display: "flex", alignItems: "center", justifyContent: "center", gap: 8, width: "100%",
                height: 40, borderRadius: 9, background: "var(--cream)", color: "var(--ink)", border: "none",
                fontSize: 13.5, fontWeight: 700, cursor: "pointer",
              }}
            >
              <Check size={15} strokeWidth={2} />
              Guardar existencias
            </button>
          </div>
        )}
      </div>

      {productImages && (
        <>
          <input type="file" accept="image/*" capture="environment" hidden aria-label="Foto desde la cámara" ref={cameraInputRef} onChange={onPhotoChosen} />
          <input type="file" accept="image/*" hidden aria-label="Foto desde la galería" ref={galleryInputRef} onChange={onPhotoChosen} />
        </>
      )}
      <div style={{ paddingTop: 12 }}>
        {photoError && (
          <div role="alert" style={{ background: "var(--banner-bg)", border: "1px solid var(--border-warn)", borderRadius: 10, padding: "9px 12px", fontSize: 12.5, color: "var(--orange-text)", marginBottom: 12 }}>
            {photoError}
          </div>
        )}
        <datalist id="waitlist-customers">
          {customerNamesList.map((name) => <option key={name} value={name} />)}
        </datalist>
        {!editMode && (
          <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: "14px 12px 12px", marginBottom: 14 }}>
            <div style={{ fontSize: 13.5, fontWeight: 600, marginBottom: 4, padding: "0 4px" }}>Metas de venta</div>
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 8, padding: "0 4px" }}>
              Los anillos se llenan con lo vendido: blísteres (sixpacks) y HL diarios, con las ventas de hoy; la meta general, con las del mes. Cuentan solo los productos marcados como «Cerveza o malta» en Ajustar. Toca la meta para cambiarla.
            </div>
            <div style={{ display: "flex", gap: 4 }}>
              <GoalRing
                label="Blísteres diarios (cerveza y malta)"
                lines={["Blísteres", "diarios"]}
                value={goalToday.blisters}
                goal={dailyBlisterGoal}
                decimals={0}
                color="var(--orange)"
                parseGoal={(raw) => parseInt(raw, 10)}
                onGoalChange={onDailyBlisterGoalChange}
              />
              <GoalRing
                label="HL diarios (cerveza y malta)"
                lines={["HL diarios", "cerveza y malta"]}
                value={goalToday.hl}
                goal={dailyHlGoal}
                decimals={1}
                color="var(--green)"
                parseGoal={(raw) => parseFloat(raw)}
                onGoalChange={onDailyHlGoalChange}
              />
              <GoalRing
                label="Meta general del mes (hL)"
                lines={["Meta del mes", "en hL"]}
                value={goalMonthHl}
                goal={hlGoal}
                decimals={hlGoal > 0 && hlGoal < 100 ? 1 : 0}
                color="var(--call-blue)"
                parseGoal={(raw) => parseFloat(raw)}
                onGoalChange={onHlGoalChange}
              />
            </div>
            {productGoalRings.length > 0 && (
              <>
                <div style={{ fontSize: 12, color: "var(--text-muted)", margin: "14px 0 6px", padding: "0 4px" }}>
                  Por producto: unidades vendidas hoy.
                </div>
                {["cerveza", "malta"].map((kind) => {
                  const row = productGoalRings.filter((g) => g.kind === kind);
                  if (row.length === 0) return null;
                  return (
                    <div key={kind} style={{ display: "flex", gap: 4, marginBottom: 6 }}>
                      {row.map((g) => (
                        <GoalRing
                          key={g.code}
                          label={g.label}
                          lines={g.lines}
                          value={productSoldToday(soldTodayMovements, g.code)}
                          goal={productGoals[g.code] ?? null}
                          decimals={0}
                          color={kind === "malta" ? "var(--green)" : "var(--orange)"}
                          parseGoal={(raw) => parseInt(raw, 10)}
                          onGoalChange={(next) => onProductGoalChange(g.code, next)}
                        />
                      ))}
                      {Array.from({ length: 3 - row.length }, (_, i) => <div key={"pad" + i} style={{ flex: 1, minWidth: 0 }} />)}
                    </div>
                  );
                })}
              </>
            )}
            {goalProductCount === 0 && (
              <div style={{ fontSize: 12, color: "var(--orange-text)", marginTop: 10, padding: "0 4px" }}>
                Marca en Ajustar los productos de cerveza y malta para ver el avance de hoy.
              </div>
            )}
          </div>
        )}

        {!editMode && lowStockFilterActive && (
          <div style={{ marginBottom: 10 }}>
            <span style={{
              display: "inline-flex", alignItems: "center", gap: 6, background: "var(--chip-bg)",
              border: "1px solid var(--border-warn)", borderRadius: 999, padding: "5px 10px",
              fontSize: 12.5, fontWeight: 600, color: "var(--orange-text)",
            }}>
              Filtrando: stock bajo
              <button
                onClick={onClearLowStockFilter}
                aria-label="Quitar filtro de stock bajo"
                style={{ display: "flex", background: "transparent", border: "none", padding: 0, cursor: "pointer", color: "var(--orange-text)" }}
              >
                <X size={12} strokeWidth={2.4} />
              </button>
            </span>
          </div>
        )}

        {!editMode && (zeroStockCount > 0 || hideZeroStock) && (
          <button
            onClick={() => setHideZeroStock((s) => !s)}
            style={{
              display: "flex", alignItems: "center", gap: 6, background: "transparent", border: "none",
              color: "var(--text-muted)", fontSize: 12.5, padding: 0, marginBottom: 12, cursor: "pointer",
            }}
          >
            {hideZeroStock ? <Eye size={14} strokeWidth={1.7} /> : <EyeOff size={14} strokeWidth={1.7} />}
            {hideZeroStock ? `Mostrar productos en 0 (${zeroStockCount})` : `Ocultar productos en 0 (${zeroStockCount})`}
          </button>
        )}

        {visibleProducts.length === 0 && activeProducts.length > 0 && (
          <div style={{ fontSize: 13.5, color: "var(--text-faint)", padding: "10px 2px" }}>
            {lowStockFilterActive ? "Ningún producto en aviso de stock bajo." : "Todos los productos están en 0."}
          </div>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: editMode ? 10 : 8 }}>
          {displayedProducts.map((p, cardIndex) => {
            const qty = stock[p.code] || 0;
            const isLow = qty <= lowStockThresholdFor(p);
            const lastMovement = movements.find((m) => m.code === p.code);
            const isDragging = draggingCode === p.code;
            const isExpanded = editMode && expandedEditCode === p.code;
            const isVentaOpen = !editMode && manualSaleCode === p.code;
            const isWaitOpen = !editMode && waitPanelCode === p.code;
            const waiters = waitlist
              .filter((w) => w.code === p.code)
              .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
            const waitersQty = waiters.reduce((sum, w) => sum + w.qty, 0);


            if (editMode && !isExpanded) {
              // Fila compacta: swatch + nombre (input subrayado) + stock + agarradera.
              return (
                <div
                  key={p.code}
                  data-product-code={p.code}
                  className="rowfade pressable"
                  onClick={() => setExpandedEditCode(p.code)}
                  style={{
                    background: "var(--surface)", border: "1px solid var(--border-strong)", borderRadius: 12,
                    padding: 12, display: "flex", alignItems: "center", gap: 10, cursor: "pointer",
                    opacity: isDragging ? 0.55 : 1, transform: isDragging ? "rotate(-0.6deg)" : "none",
                  }}
                >
                  <div style={{ flexShrink: 0, width: 40, height: 40, borderRadius: 10, background: editColorInputs[p.code] ?? p.color }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 16, fontWeight: 600, color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {editNameInputs[p.code] ?? p.name}
                    </div>
                    <div style={{ fontSize: 12, color: "var(--faint)", marginTop: 2 }}>
                      {p.code}{lastMovement ? ` · últ. mov. ${formatDate(lastMovement.date)}` : ""}
                    </div>
                  </div>
                  <div style={{ flexShrink: 0, fontSize: 26, fontWeight: 700, color: "var(--text)", fontVariantNumeric: "tabular-nums", letterSpacing: "-0.03em" }}>
                    {editInputs[p.code]}
                  </div>
                  <button
                    onPointerDown={(e) => { e.stopPropagation(); handleHandlePointerDown(e, p.code); }}
                    onPointerMove={handleDragMove}
                    onPointerUp={handleDragEnd}
                    onPointerCancel={handleDragEnd}
                    onLostPointerCapture={handleDragEnd}
                    onClick={(e) => e.stopPropagation()}
                    title="Arrastrar para reordenar"
                    aria-label="Arrastrar para reordenar"
                    style={{
                      flexShrink: 0, width: 36, height: 36, borderRadius: 9, background: "var(--surface-subtle)",
                      border: "none", display: "flex", alignItems: "center", justifyContent: "center",
                      cursor: "grab", touchAction: "none",
                    }}
                  >
                    <DragDots color="var(--muted)" size={18} />
                  </button>
                </div>
              );
            }

            if (editMode && isExpanded) {
              const usdMode = !!exchangeRate;
              return (
                <div
                  key={p.code}
                  data-product-code={p.code}
                  className="rowfade"
                  style={{
                    background: "var(--surface)", border: "1px solid var(--border-strong)", borderRadius: 12,
                    padding: 12, display: "flex", flexDirection: "column", gap: 12,
                  }}
                >
                  {/* a) Identidad */}
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <div style={{ position: "relative", flexShrink: 0 }}>
                      <input
                        type="color"
                        value={editColorInputs[p.code] ?? p.color}
                        onChange={(e) => setEditColorInputs((s) => ({ ...s, [p.code]: e.target.value }))}
                        title="Color del producto"
                        style={{
                          width: 40, height: 40, borderRadius: 10, border: "1px solid var(--border-strong)",
                          padding: 0, cursor: "pointer", background: editColorInputs[p.code] ?? p.color, appearance: "none",
                        }}
                      />
                      <div style={{
                        position: "absolute", right: -3, bottom: -3, width: 15, height: 15, borderRadius: "50%",
                        background: "var(--surface)", border: "1px solid var(--border-strong)",
                        display: "flex", alignItems: "center", justifyContent: "center", pointerEvents: "none",
                      }}>
                        <ChevronDown size={8} strokeWidth={3} color="var(--text)" />
                      </div>
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <input
                        type="text"
                        value={editNameInputs[p.code] ?? p.name}
                        onChange={(e) => setEditNameInputs((s) => ({ ...s, [p.code]: e.target.value }))}
                        style={{
                          width: "100%", boxSizing: "border-box", fontSize: 16, fontWeight: 600, color: "var(--text)",
                          background: "transparent", border: "none", borderBottom: "1.5px solid var(--border)",
                          padding: "0 0 5px", borderRadius: 0,
                        }}
                      />
                      <div style={{ fontSize: 12, color: "var(--faint)", marginTop: 5 }}>
                        {p.code}
                        {lastMovement ? ` · últ. mov. ${formatDate(lastMovement.date)}` : ""}
                        {lastAdjustedAt[p.code] ? ` · stock ajustado ${formatDate(lastAdjustedAt[p.code].slice(0, 10))}` : ""}
                      </div>
                    </div>
                    <button
                      onPointerDown={(e) => handleHandlePointerDown(e, p.code)}
                      onPointerMove={handleDragMove}
                      onPointerUp={handleDragEnd}
                      onPointerCancel={handleDragEnd}
                      onLostPointerCapture={handleDragEnd}
                      title="Arrastrar para reordenar"
                      aria-label="Arrastrar para reordenar"
                      style={{
                        flexShrink: 0, width: 36, height: 36, borderRadius: 9, background: "var(--surface-subtle)", border: "none",
                        display: "flex", alignItems: "center", justifyContent: "center", cursor: "grab", touchAction: "none",
                      }}
                    >
                      <DragDots color="var(--muted)" size={18} />
                    </button>
                  </div>

                  {/* a2) Foto del producto */}
                  {productImages && (
                    <div style={{ display: "flex", alignItems: "center", gap: 12, background: "var(--surface-sunken)", border: "1px solid var(--border)", borderRadius: 10, padding: "10px 12px" }}>
                      <ProductThumb url={photoUrls[p.code]} name={p.name} size={72} />
                      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
                        <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.12em", color: "var(--muted)" }}>FOTO</span>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                          <button
                            type="button"
                            onClick={() => openPhotoPicker(p.code, "camera")}
                            aria-label={`Tomar foto de ${p.name}`}
                            style={{ display: "inline-flex", alignItems: "center", gap: 5, height: 32, padding: "0 10px", borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: "pointer", border: "1px solid var(--border-strong)", background: "var(--surface)", color: "var(--text)" }}
                          >
                            <Camera size={14} strokeWidth={1.8} /> Cámara
                          </button>
                          <button
                            type="button"
                            onClick={() => openPhotoPicker(p.code, "gallery")}
                            aria-label={`Elegir foto de ${p.name} de la galería`}
                            style={{ display: "inline-flex", alignItems: "center", gap: 5, height: 32, padding: "0 10px", borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: "pointer", border: "1px solid var(--border-strong)", background: "var(--surface)", color: "var(--text)" }}
                          >
                            <ImageIcon size={14} strokeWidth={1.8} /> Galería
                          </button>
                          {photoUrls[p.code] && (
                            <button
                              type="button"
                              onClick={() => productImages.removePhoto(p.code)}
                              aria-label={`Quitar foto de ${p.name}`}
                              style={{ display: "inline-flex", alignItems: "center", gap: 5, height: 32, padding: "0 10px", borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: "pointer", border: "1px solid var(--danger-border)", background: "var(--danger-bg)", color: "var(--red)" }}
                            >
                              <Trash2 size={14} strokeWidth={1.8} /> Quitar
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* b) Bloque STOCK ACTUAL */}
                  <div style={{ background: "var(--surface-sunken)", border: "1px solid var(--border)", borderRadius: 10, padding: "10px 12px 12px" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                      <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.12em", color: "var(--muted)" }}>STOCK ACTUAL</span>
                      <span style={{ fontSize: 11, fontWeight: 500, color: "var(--faint)" }}>
                        antes {originalEditSnapshotRef.current?.editInputs[p.code] ?? editInputs[p.code]}
                      </span>
                    </div>
                    <div style={{ display: "flex", alignItems: "flex-end", gap: 10, marginTop: 8 }}>
                      <div style={{
                        flexShrink: 0, display: "flex", alignItems: "baseline", gap: 4, background: "var(--surface)",
                        border: "1.5px solid var(--text)", borderRadius: 9, padding: "6px 12px", boxSizing: "border-box",
                      }}>
                        <input
                          type="number"
                          inputMode="numeric"
                          value={editInputs[p.code]}
                          onChange={(e) => setEditInputs((s) => ({ ...s, [p.code]: e.target.value }))}
                          style={{
                            width: 64, border: "none", background: "transparent", color: "var(--text)",
                            fontSize: 34, fontWeight: 700, letterSpacing: "-0.03em", fontVariantNumeric: "tabular-nums",
                            padding: 0, borderRadius: 0,
                          }}
                        />
                        <span style={{ fontSize: 11, fontWeight: 500, color: "var(--faint)" }}>uds</span>
                      </div>
                      <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 6, height: 50 }}>
                        <button
                          type="button"
                          onPointerDown={() => startStepper(p.code, -1)}
                          onPointerUp={stopStepper}
                          onPointerLeave={stopStepper}
                          onPointerCancel={stopStepper}
                          title="Restar del stock actual"
                          aria-label="Restar del stock actual"
                          style={{
                            flexShrink: 0, width: 42, height: 42, borderRadius: 9, border: "1px solid var(--border-strong)",
                            background: "var(--surface)", color: "var(--text)", fontSize: 22, fontWeight: 600, cursor: "pointer",
                          }}
                        >
                          −
                        </button>
                        <div style={{
                          flex: 1, minWidth: 0, height: 42, borderRadius: 9, border: "1px solid var(--border-strong)",
                          background: "var(--surface)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
                        }}>
                          <input
                            type="number"
                            inputMode="numeric"
                            value={deltaInputs[p.code] ?? ""}
                            onChange={(e) => setDeltaInputs((s) => ({ ...s, [p.code]: e.target.value }))}
                            title="Cantidad a sumar o restar del stock de arriba"
                            style={{
                              width: "90%", textAlign: "center", border: "none", background: "transparent", color: "var(--text)",
                              fontSize: 15, fontWeight: 600, fontVariantNumeric: "tabular-nums", padding: 0, borderRadius: 0,
                            }}
                          />
                          <span style={{ fontSize: 11, fontWeight: 500, letterSpacing: "0.08em", color: "var(--faint)", marginTop: 2 }}>CANT.</span>
                        </div>
                        <button
                          type="button"
                          onPointerDown={() => startStepper(p.code, 1)}
                          onPointerUp={stopStepper}
                          onPointerLeave={stopStepper}
                          onPointerCancel={stopStepper}
                          title="Sumar al stock actual"
                          aria-label="Sumar al stock actual"
                          style={{
                            flexShrink: 0, width: 42, height: 42, borderRadius: 9, border: "1px solid var(--border-strong)",
                            background: "var(--surface)", color: "var(--text)", fontSize: 22, fontWeight: 600, cursor: "pointer",
                          }}
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* c) Lista de ajustes */}
                  <div style={{ display: "flex", flexDirection: "column" }}>
                    {usdMode ? (
                      <>
                        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 0", borderTop: "1px solid var(--hairline)" }}>
                          <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 500, color: "var(--text)" }}>
                            Precio <span style={{ color: "var(--faint)" }}>USD</span>
                          </span>
                          <input
                            type="number"
                            inputMode="decimal"
                            value={editPriceInputs[p.code] ?? ""}
                            onChange={(e) => setEditPriceInputs((s) => ({ ...s, [p.code]: e.target.value }))}
                            title="Precio en dólares -- fijo, no cambia solo al mover la tasa"
                            style={{
                              flexShrink: 0, width: 92, height: 34, borderRadius: 7, background: "var(--surface-sunken)",
                              border: "1px solid var(--border)", textAlign: "right", padding: "0 10px", boxSizing: "border-box",
                              fontSize: 14, fontWeight: 600, color: "var(--text)", fontVariantNumeric: "tabular-nums",
                            }}
                          />
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 0", borderTop: "1px solid var(--hairline)" }}>
                          <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 500, color: "var(--text)" }}>
                            Precio <span style={{ color: "var(--faint)" }}>CUP</span> <span style={{ fontSize: 11, color: "var(--faint)" }}>· calculado</span>
                          </span>
                          <span style={{
                            flexShrink: 0, width: 92, height: 34, display: "flex", alignItems: "center", justifyContent: "flex-end",
                            padding: "0 10px", boxSizing: "border-box", fontSize: 14, fontWeight: 600, color: "var(--green)",
                            fontVariantNumeric: "tabular-nums",
                          }}>
                            {formatCUP(priceToCUP(parseFloat(editPriceInputs[p.code]) || 0, exchangeRate))}
                          </span>
                        </div>
                      </>
                    ) : (
                      <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 0", borderTop: "1px solid var(--hairline)" }}>
                        <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 500, color: "var(--text)" }}>
                          Precio <span style={{ color: "var(--faint)" }}>CUP</span>
                        </span>
                        <input
                          type="number"
                          inputMode="decimal"
                          value={editPriceInputs[p.code]}
                          onChange={(e) => setEditPriceInputs((s) => ({ ...s, [p.code]: e.target.value }))}
                          title="Precio en CUP -- configurá la tasa de cambio arriba para cargarlo en USD"
                          style={{
                            flexShrink: 0, width: 92, height: 34, borderRadius: 7, background: "var(--surface-sunken)",
                            border: "1px solid var(--border)", textAlign: "right", padding: "0 10px", boxSizing: "border-box",
                            fontSize: 14, fontWeight: 600, color: "var(--text)", fontVariantNumeric: "tabular-nums",
                          }}
                        />
                      </div>
                    )}
                    <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 0", borderTop: "1px solid var(--hairline)" }}>
                      <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 500, color: "var(--text)" }}>Formato</span>
                      <select
                        value={editFormatInputs[p.code] ?? ""}
                        onChange={(e) => setEditFormatInputs((s) => ({ ...s, [p.code]: e.target.value }))}
                        title="Cómo viene empacado -- el precio de arriba es el del formato completo"
                        style={{
                          flexShrink: 0, width: 136, height: 34, borderRadius: 7, background: "var(--surface-sunken)",
                          border: "1px solid var(--border)", padding: "0 8px", boxSizing: "border-box",
                          fontSize: 13.5, fontWeight: 500, fontFamily: "inherit",
                          color: editFormatInputs[p.code] ? "var(--text)" : "var(--faint)",
                        }}
                      >
                        <option value="">Sin formato</option>
                        {productFormats.map((f) => (
                          <option key={f.code} value={f.code}>{f.code} ({f.units})</option>
                        ))}
                      </select>
                    </div>
                    {showPrices && editFormatInputs[p.code] && (() => {
                      const u = unitPrice(productFormats, parseFloat(editPriceInputs[p.code]) || 0, editFormatInputs[p.code], exchangeRate);
                      return u ? (
                        <div style={{ fontSize: 11.5, color: "var(--green)", textAlign: "right", paddingBottom: 6 }}>
                          Unidad: {u.usd != null ? `${formatUSD(u.usd)} · ` : ""}{formatCUP(u.cup)}
                        </div>
                      ) : null;
                    })()}
                    <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 0", borderTop: "1px solid var(--hairline)" }}>
                      <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 500, color: "var(--text)" }}>HL por unidad</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        value={editHlInputs[p.code] ?? ""}
                        onChange={(e) => setEditHlInputs((s) => ({ ...s, [p.code]: e.target.value }))}
                        title="Hectolitros por unidad"
                        style={{
                          flexShrink: 0, width: 92, height: 34, borderRadius: 7, background: "var(--surface-sunken)",
                          border: "1px solid var(--border)", textAlign: "right", padding: "0 10px", boxSizing: "border-box",
                          fontSize: 14, fontWeight: 600, color: "var(--text)", fontVariantNumeric: "tabular-nums",
                        }}
                      />
                    </div>
                    {(() => {
                      const typedHl = parseFloat(editHlInputs[p.code]);
                      const formatCode = editFormatInputs[p.code];
                      const units = formatUnits({ format: formatCode }, productFormats);
                      if (!(typedHl > 0) || units <= 1) return null;
                      return (
                        <div style={{ fontSize: 11.5, color: "var(--faint)", textAlign: "right", paddingBottom: 6 }}>
                          Un {formatCode} ({units} uds) = {hlPerFormat({ hl: typedHl, format: formatCode }, productFormats)} hL
                        </div>
                      );
                    })()}
                    {(() => {
                      const info = getHlBackfill(movements, products, p.code, productFormats);
                      const typedHl = parseFloat(editHlInputs[p.code]);
                      const unsavedHl = Number.isFinite(typedHl) && typedHl > 0 && typedHl !== p.hl;
                      if (!info) {
                        return unsavedHl ? (
                          <div style={{ fontSize: 11.5, color: "var(--faint)", textAlign: "right", paddingBottom: 6 }}>
                            Guarda para poder recalcular las ventas anteriores.
                          </div>
                        ) : null;
                      }
                      const open = hlBackfillCode === p.code;
                      return (
                        <div style={{ padding: "2px 0 8px" }}>
                          {open ? (
                            <div style={{ background: "var(--surface-subtle)", border: "1px solid var(--border-strong)", borderRadius: 9, padding: "9px 10px" }}>
                              <div style={{ fontSize: 12.5, color: "var(--text)", marginBottom: 8 }}>
                                {info.count} venta{info.count === 1 ? "" : "s"} sin HL · {info.units} uds · <b>+{info.hlAdded} hL</b> a {info.hl} hL por {p.format || "unidad"}. ¿Aplicar?
                              </div>
                              <div style={{ display: "flex", gap: 8 }}>
                                <button
                                  onClick={() => { onApplyHlBackfill(p.code); setHlBackfillCode(null); }}
                                  style={{ flex: 1, height: 34, borderRadius: 8, border: "none", background: "var(--ink)", color: "var(--cream)", fontSize: 13, fontWeight: 600, cursor: "pointer" }}
                                >
                                  Aplicar
                                </button>
                                <button
                                  onClick={() => setHlBackfillCode(null)}
                                  style={{ flex: 1, height: 34, borderRadius: 8, border: "1px solid var(--border-strong)", background: "var(--surface)", color: "var(--text)", fontSize: 13, fontWeight: 600, cursor: "pointer" }}
                                >
                                  Cancelar
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              onClick={() => setHlBackfillCode(p.code)}
                              style={{
                                display: "flex", alignItems: "center", gap: 6, background: "transparent", border: "none", padding: "4px 0",
                                fontSize: 12.5, fontWeight: 600, color: "var(--orange-2)", cursor: "pointer",
                              }}
                            >
                              <History size={13} strokeWidth={2} />
                              Recalcular HL de {info.count} venta{info.count === 1 ? "" : "s"} anterior{info.count === 1 ? "" : "es"}
                            </button>
                          )}
                          {unsavedHl && (
                            <div style={{ fontSize: 11.5, color: "var(--faint)", marginTop: 4 }}>
                              Usa el HL guardado ({p.hl}); guarda para usar el nuevo.
                            </div>
                          )}
                        </div>
                      );
                    })()}
                    <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 0", borderTop: "1px solid var(--hairline)" }}>
                      <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 500, color: "var(--text)" }}>Aviso stock bajo</span>
                      <input
                        type="number"
                        inputMode="numeric"
                        value={editLowStockInputs[p.code] ?? ""}
                        onChange={(e) => setEditLowStockInputs((s) => ({ ...s, [p.code]: e.target.value }))}
                        title="Cantidad de stock a partir de la cual avisar"
                        placeholder={String(defaultLowStockThreshold)}
                        style={{
                          flexShrink: 0, width: 92, height: 34, borderRadius: 7, background: "var(--surface-sunken)",
                          border: "1px solid var(--border-warn)", textAlign: "right", padding: "0 10px", boxSizing: "border-box",
                          fontSize: 14, fontWeight: 600, color: "var(--orange)", fontVariantNumeric: "tabular-nums",
                        }}
                      />
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 0", borderTop: "1px solid var(--hairline)" }}>
                      <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 500, color: "var(--text)" }}>
                        Reserva <span style={{ fontSize: 11, color: "var(--faint)" }}>· opcional</span>
                      </span>
                      <input
                        type="number"
                        inputMode="numeric"
                        value={editReserveInputs[p.code] ?? ""}
                        onChange={(e) => setEditReserveInputs((s) => ({ ...s, [p.code]: e.target.value }))}
                        title="Unidades que se guardan aparte -- no se ofrecen en pedidos salvo que confirmes usar la reserva"
                        placeholder="—"
                        style={{
                          flexShrink: 0, width: 92, height: 34, borderRadius: 7, background: "var(--surface-sunken)",
                          border: "1px solid var(--border)", textAlign: "right", padding: "0 10px", boxSizing: "border-box",
                          fontSize: 14, fontWeight: 500, color: "var(--text)", fontVariantNumeric: "tabular-nums",
                        }}
                      />
                    </div>
                  </div>

                  <label style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 0", borderTop: "1px solid var(--hairline)", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      aria-label={`Cerveza o malta: ${p.name}`}
                      checked={!!editGoalInputs[p.code]}
                      onChange={(e) => setEditGoalInputs((s) => ({ ...s, [p.code]: e.target.checked }))}
                      style={{ width: 18, height: 18, flexShrink: 0 }}
                    />
                    <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 500, color: "var(--text)" }}>
                      Cerveza o malta <span style={{ fontSize: 11, color: "var(--faint)" }}>· cuenta para las metas</span>
                    </span>
                  </label>

                  {/* d) Pie */}
                  <div style={{ display: "flex", alignItems: "center", gap: 8, paddingTop: 10, borderTop: "1px solid var(--hairline)" }}>
                    <button
                      onClick={() => onArchiveProduct(p.code)}
                      title="Eliminar producto"
                      aria-label="Eliminar producto"
                      style={{
                        display: "flex", alignItems: "center", gap: 7, height: 34, padding: "0 12px", borderRadius: 8,
                        border: "1px solid var(--danger-border)", background: "var(--danger-bg)", color: "var(--red)",
                        fontSize: 12.5, fontWeight: 600, cursor: "pointer",
                      }}
                    >
                      <Trash2 size={13} strokeWidth={1.8} /> Eliminar
                    </button>
                    <span style={{ flex: 1 }} />
                    <span style={{ fontSize: 11.5, fontWeight: 500, color: "var(--faint)" }}>Guarda todo con el botón de arriba</span>
                  </div>
                </div>
              );
            }

            // Vista simple.
            return (
              <div
                key={p.code}
                data-product-code={p.code}
                className="rise"
                style={{
                  ...riseStyle(cardIndex),
                  display: "flex", alignItems: "stretch", background: "var(--surface)",
                  border: `1px solid ${isDragging ? "var(--border-strong)" : isLow ? "var(--border-warn)" : "var(--border)"}`,
                  borderRadius: 12, overflow: "hidden",
                  opacity: isDragging ? 0.55 : 1, transform: isDragging ? "rotate(-0.6deg)" : "none",
                  boxShadow: flashCode === p.code ? "0 0 0 3px var(--orange)" : isVentaOpen || isWaitOpen ? "0 1px 0 var(--border)" : "none",
                  transition: "box-shadow 0.3s ease",
                }}
                data-product-flash={flashCode === p.code ? "true" : undefined}
              >
                <div style={{ width: 4, flexShrink: 0, background: p.color }} />
                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: isVentaOpen || isWaitOpen || productImages ? "column" : "row" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 0 10px 12px", minWidth: 0, width: "100%", boxSizing: "border-box" }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 15, fontWeight: 600, color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {p.name}
                      </div>
                      {showPrices && (
                        prices[p.code] ? (
                          exchangeRate ? (
                            <div style={{ fontSize: 12.5, fontWeight: 500, color: "var(--green)", marginTop: 2, whiteSpace: p.format ? "normal" : "nowrap" }}>
                              <span style={{ whiteSpace: "nowrap" }}>{formatUSD(prices[p.code])}</span> <span style={{ color: "var(--faintest)" }}>·</span> <span style={{ whiteSpace: "nowrap" }}>{formatCUP(priceToCUP(prices[p.code], exchangeRate))}</span>
                              {p.format && <span style={{ color: "var(--faint)" }}> · {p.format}</span>}
                            </div>
                          ) : (
                            <div style={{ fontSize: 12.5, fontWeight: 500, color: "var(--green)", marginTop: 2 }}>
                              {formatCUP(prices[p.code])}
                              {p.format && <span style={{ color: "var(--faint)" }}> · {p.format}</span>}
                            </div>
                          )
                        ) : (
                          <div style={{ fontSize: 12.5, fontWeight: 500, color: "var(--green)", marginTop: 2 }}>
                            Precio no definido
                          </div>
                        )
                      )}
                      {showPrices && p.format && (() => {
                        const u = unitPrice(productFormats, prices[p.code], p.format, exchangeRate);
                        return u ? (
                          <div style={{ fontSize: 12.5, fontWeight: 500, color: "var(--green)", marginTop: 1 }}>
                            Unidad:{" "}
                            {u.usd != null && <><span style={{ whiteSpace: "nowrap" }}>{formatUSD(u.usd)}</span> · </>}
                            <span style={{ whiteSpace: "nowrap" }}>{formatCUP(u.cup)}</span>
                          </div>
                        ) : null;
                      })()}
                      {(reservedForTomorrow(allOrders, p.code) > 0 || (p.reserveQty || 0) > 0) && (
                        <div style={{ fontSize: 11.5, fontWeight: 500, color: "var(--orange-2)", marginTop: 2, whiteSpace: "nowrap" }}>
                          {reservedForTomorrow(allOrders, p.code) > 0 && `Reservado (mañana): ${reservedForTomorrow(allOrders, p.code)} · `}
                          {(p.reserveQty || 0) > 0 && `En reserva: ${p.reserveQty} · `}
                          Libre: {Math.max(0, qty - reservedForTomorrow(allOrders, p.code) - (p.reserveQty || 0))}
                        </div>
                      )}
                      {(qty === 0 || isLow || waiters.length > 0) && (
                        <button
                          onClick={() => { setManualSaleCode(null); toggleWaitPanel(p.code); }}
                          aria-label="Lista de espera"
                          aria-expanded={isWaitOpen}
                          style={{
                            display: "inline-flex", alignItems: "center", gap: 4, marginTop: 1, padding: "4px 0",
                            background: "transparent", border: "none", cursor: "pointer", whiteSpace: "nowrap",
                            fontSize: 11.5, fontWeight: 600, color: waiters.length > 0 ? "var(--orange-2)" : "var(--muted)",
                          }}
                        >
                          <Hourglass size={12} strokeWidth={2} />
                          {waiters.length > 0
                            ? `En espera: ${waiters.length} cliente${waiters.length === 1 ? "" : "s"} · ${waitersQty} uds`
                            : "Anotar en espera"}
                        </button>
                      )}
                    </div>
                    <div style={{ flexShrink: 0, minWidth: 76, display: "flex", alignItems: "baseline", gap: 3 }}>
                      <span style={{
                        fontSize: 27, fontWeight: 700, letterSpacing: "-0.03em", fontVariantNumeric: "tabular-nums",
                        color: isLow ? "var(--orange)" : "var(--text)",
                      }}>
                        {qty}
                      </span>
                      <span style={{ fontSize: 11, fontWeight: 500, color: isLow ? "var(--orange-2)" : "var(--faint)" }}>uds</span>
                    </div>
                    <button
                      onClick={() => { setWaitPanelCode(null); setManualSaleCode(manualSaleCode === p.code ? null : p.code); setManualSaleQty(""); }}
                      title="Venta manual"
                      aria-label="Venta manual"
                      style={{
                        flexShrink: 0, width: 34, height: 34, borderRadius: 9, display: "flex", alignItems: "center", justifyContent: "center",
                        cursor: "pointer",
                        background: isVentaOpen ? "var(--ink)" : isLow ? "var(--warn-tint)" : "var(--surface-subtle)",
                        border: `1px solid ${isVentaOpen ? "var(--ink)" : isLow ? "var(--border-warn)" : "var(--border-strong)"}`,
                        color: isVentaOpen ? "var(--cream)" : isLow ? "var(--warning-text)" : "var(--text)",
                      }}
                    >
                      <ReceiptText size={16} strokeWidth={1.7} />
                    </button>
                  </div>

                  {productImages && (
                    <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "0 0 10px 12px" }}>
                      {photoUrls[p.code] && <ProductThumb url={photoUrls[p.code]} name={p.name} size={44} />}
                      <button
                        type="button"
                        onClick={() => (photoUrls[p.code] ? sharePhoto(p) : openPhotoPicker(p.code, "gallery"))}
                        aria-label={photoUrls[p.code] ? `Compartir ${p.name}` : `Agregar foto de ${p.name}`}
                        style={{
                          display: "inline-flex", alignItems: "center", gap: 5, height: 30, padding: "0 12px", borderRadius: 999,
                          fontSize: 12, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap",
                          border: `1px solid ${photoUrls[p.code] ? "var(--ink)" : "var(--border-strong)"}`,
                          background: photoUrls[p.code] ? "var(--ink)" : "var(--surface-subtle)",
                          color: photoUrls[p.code] ? "var(--cream)" : "var(--text)",
                        }}
                      >
                        {photoUrls[p.code] ? <Share2 size={13} strokeWidth={2} /> : <Camera size={13} strokeWidth={2} />}
                        {photoUrls[p.code] ? "Compartir" : "Agregar foto"}
                      </button>
                      {photoUrls[p.code] && (
                        <button
                          type="button"
                          onClick={() => openPhotoPicker(p.code, "gallery")}
                          aria-label={`Cambiar foto de ${p.name}`}
                          style={{
                            display: "inline-flex", alignItems: "center", gap: 5, height: 30, padding: "0 12px", borderRadius: 999,
                            fontSize: 12, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap",
                            border: "1px solid var(--border-strong)", background: "var(--surface-subtle)", color: "var(--text)",
                          }}
                        >
                          <Camera size={13} strokeWidth={2} />
                          Cambiar
                        </button>
                      )}
                    </div>
                  )}

                  {isVentaOpen && (
                    <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "10px 12px", borderTop: "1px dashed var(--border)", background: "var(--surface-subtle)" }}>
                      <input
                        type="number"
                        inputMode="numeric"
                        autoFocus
                        placeholder="Uds"
                        value={manualSaleQty}
                        onChange={(e) => setManualSaleQty(e.target.value)}
                        style={{
                          flexShrink: 0, width: 58, height: 36, textAlign: "center", border: "1px solid var(--border-strong)",
                          borderRadius: 8, background: "var(--surface)", color: "var(--text)", fontSize: 16, fontWeight: 600,
                          fontVariantNumeric: "tabular-nums", boxSizing: "border-box",
                        }}
                      />
                      <button
                        onClick={() => submitManualSale(p.code, 1)}
                        title="Registrar venta (resta stock, suma a vendido hoy e ingreso)"
                        style={{
                          flexShrink: 0, height: 36, padding: "0 16px", borderRadius: 8, background: "var(--ink)",
                          color: "var(--cream)", border: "none", fontSize: 13, fontWeight: 600, cursor: "pointer",
                        }}
                      >
                        Vender
                      </button>
                      <button
                        onClick={() => submitManualSale(p.code, -1)}
                        title="Corregir (una venta contada de más: devuelve stock, resta ingreso)"
                        style={{
                          flexShrink: 0, height: 36, padding: "0 14px", borderRadius: 8, background: "var(--surface)",
                          color: "var(--text)", border: "1px solid var(--border-strong)", fontSize: 13, fontWeight: 600, cursor: "pointer",
                        }}
                      >
                        Corregir
                      </button>
                      <span style={{ flex: 1 }} />
                      <button
                        onClick={closeManualSale}
                        title="Cancelar"
                        aria-label="Cancelar"
                        style={{
                          flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
                          background: "transparent", color: "var(--muted)", border: "none",
                          borderRadius: 8, width: 30, height: 30, cursor: "pointer",
                        }}
                      >
                        <X size={14} strokeWidth={2} />
                      </button>
                    </div>
                  )}

                  {isWaitOpen && (
                    <div style={{ padding: "10px 12px 12px", borderTop: "1px dashed var(--border)", background: "var(--surface-subtle)" }}>
                      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", color: "var(--muted)", marginBottom: 6 }}>
                        LISTA DE ESPERA
                      </div>
                      {waiters.length === 0 ? (
                        <div style={{ fontSize: 12.5, color: "var(--faint)", marginBottom: 8 }}>
                          Nadie en espera de este producto todavía.
                        </div>
                      ) : (
                        <div style={{ marginBottom: 8 }}>
                          {waiters.map((w, wi) => (
                            <div
                              key={w.id}
                              style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 0", borderTop: wi === 0 ? "none" : "1px solid var(--hairline)" }}
                            >
                              <span style={{ flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: 600, color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                {customerLabel(w.customerName)}
                              </span>
                              <span style={{ flexShrink: 0, fontSize: 13, fontWeight: 700, color: "var(--text)", fontVariantNumeric: "tabular-nums" }}>x{w.qty}</span>
                              <span style={{ flexShrink: 0, fontSize: 11, color: "var(--faint)" }}>{formatDate(w.createdAt.slice(0, 10))}</span>
                              <button
                                onClick={() => onRemoveWaitlistEntry(w.id)}
                                title="Quitar de la lista"
                                aria-label={`Quitar a ${w.customerName} de la lista`}
                                style={{ flexShrink: 0, display: "flex", background: "transparent", border: "none", color: "var(--muted)", cursor: "pointer", padding: 4 }}
                              >
                                <X size={14} strokeWidth={2} />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <input
                          type="text"
                          list="waitlist-customers"
                          placeholder="Cliente"
                          value={waitName}
                          onChange={(e) => { setWaitName(e.target.value); setWaitError(""); }}
                          onKeyDown={(e) => { if (e.key === "Enter") submitWaitEntry(p.code); }}
                          style={{
                            flex: 1, minWidth: 0, height: 36, border: "1px solid var(--border-strong)", borderRadius: 8,
                            background: "var(--surface)", color: "var(--text)", fontSize: 14, padding: "0 10px", boxSizing: "border-box",
                          }}
                        />
                        <input
                          type="number"
                          inputMode="numeric"
                          placeholder="Uds"
                          value={waitQty}
                          onChange={(e) => { setWaitQty(e.target.value); setWaitError(""); }}
                          onKeyDown={(e) => { if (e.key === "Enter") submitWaitEntry(p.code); }}
                          style={{
                            flexShrink: 0, width: 58, height: 36, textAlign: "center", border: "1px solid var(--border-strong)",
                            borderRadius: 8, background: "var(--surface)", color: "var(--text)", fontSize: 16, fontWeight: 600,
                            fontVariantNumeric: "tabular-nums", boxSizing: "border-box",
                          }}
                        />
                        <button
                          onClick={() => submitWaitEntry(p.code)}
                          style={{
                            flexShrink: 0, height: 36, padding: "0 14px", borderRadius: 8, background: "var(--ink)",
                            color: "var(--cream)", border: "none", fontSize: 13, fontWeight: 600, cursor: "pointer",
                          }}
                        >
                          Anotar
                        </button>
                      </div>
                      {waitError && (
                        <div style={{ fontSize: 12, color: "var(--error-text)", marginTop: 6 }}>{waitError}</div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          {editMode && (
            <div
              style={{
                border: "1.5px dashed var(--border-edit)", borderRadius: 12, padding: 12,
                display: "flex", flexDirection: "column", gap: 9, background: "var(--surface)",
              }}
            >
              <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.12em", color: "var(--muted)" }}>AGREGAR PRODUCTO</div>
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  type="text"
                  placeholder="Nombre"
                  value={newProductName}
                  onChange={(e) => setNewProductName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") onAddProduct(); }}
                  style={{
                    flex: 1, minWidth: 0, height: 36, boxSizing: "border-box", border: "1px solid var(--border)",
                    borderRadius: 8, background: "var(--surface)", padding: "0 10px", fontSize: 13,
                  }}
                />
                <input
                  type="number"
                  inputMode="decimal"
                  placeholder="HL/ud"
                  value={newProductHl}
                  onChange={(e) => setNewProductHl(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") onAddProduct(); }}
                  style={{
                    flexShrink: 0, width: 74, height: 36, boxSizing: "border-box", border: "1px solid var(--border)",
                    borderRadius: 8, background: "var(--surface)", padding: "0 10px", fontSize: 13,
                  }}
                />
                <button
                  onClick={onAddProduct}
                  aria-label="Agregar producto"
                  style={{
                    flexShrink: 0, width: 40, height: 36, borderRadius: 8, background: "var(--ink)", border: "none",
                    color: "var(--cream)", fontSize: 18, fontWeight: 600, cursor: "pointer",
                  }}
                >
                  +
                </button>
              </div>
            </div>
          )}
        </div>

        {editMode && archivedProducts.length > 0 && (
          <div style={{ marginTop: 16 }}>
            <button
              onClick={() => setShowArchived((s) => !s)}
              style={{
                display: "flex", alignItems: "center", gap: 6, width: "100%", background: "var(--surface)",
                border: "1px solid var(--border-edit)", borderRadius: 12, cursor: "pointer",
                padding: "11px 12px", marginBottom: showArchived ? 10 : 0,
              }}
            >
              <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.12em", color: "var(--muted)" }}>
                PRODUCTOS ELIMINADOS ({archivedProducts.length})
              </span>
              <span style={{ flex: 1 }} />
              {showArchived ? <ChevronUp size={14} strokeWidth={2} color="var(--muted)" /> : <ChevronDown size={14} strokeWidth={2} color="var(--muted)" />}
            </button>

            {showArchived && (
              <Card>
                {archivedProducts.map((p, i) => (
                  <div
                    key={p.code}
                    style={{
                      display: "flex", justifyContent: "space-between", alignItems: "center",
                      gap: 8, padding: "10px 16px", fontSize: 13.5,
                      borderTop: i === 0 ? "none" : "1px solid var(--divider)",
                    }}
                  >
                    <span>{p.name}</span>
                    <button
                      onClick={() => onRestoreProduct(p.code)}
                      style={{
                        height: 34, background: "var(--surface)", border: "1px solid var(--border-strong)", color: "var(--text)",
                        borderRadius: 8, padding: "0 12px", fontSize: 12.5, fontWeight: 600, cursor: "pointer",
                      }}
                    >
                      Restaurar
                    </button>
                  </div>
                ))}
              </Card>
            )}
          </div>
        )}

        {/* Exportar/importar la lista: no en modo Ajustar, donde hay ediciones
            sin guardar que una importación pisaría. */}
        {!editMode && listSlot}

        <div style={{ marginTop: 28 }}>
          <button
            onClick={() => setShowHistory((s) => !s)}
            style={{
              display: "flex", alignItems: "center", gap: 6, background: "transparent", border: "none",
              color: "var(--text-muted)", fontSize: 12, letterSpacing: "0.1em", fontWeight: 600, cursor: "pointer",
              padding: 0, marginBottom: showHistory ? 10 : 0,
            }}
          >
            {showHistory ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            <History size={14} /> HISTORIAL DE MOVIMIENTOS ({movements.length})
          </button>
          {showHistory && (movements.length === 0 ? (
            <div style={{ fontSize: 13.5, color: "var(--text-faint)", padding: "10px 2px" }}>
              Aún no hay movimientos registrados.
            </div>
          ) : (
            <Card>
              {movements.slice(0, 25).map((m, i) => {
                const product = products.find((p) => p.code === m.code);
                // Delta real de stock: una venta siempre resta (m.qty>0 normal,
                // pero una corrección manual guarda qty<0 para devolver stock,
                // por eso no se puede asumir el signo solo por el tipo).
                const delta = m.type === "venta" ? -m.qty : m.qty;
                const label = m.type === "venta"
                  ? (m.manual ? (m.qty >= 0 ? "venta manual" : "corrección manual") : "venta")
                  : "ajuste manual";
                return (
                  <div
                    key={m.id}
                    style={{
                      display: "flex", alignItems: "center", gap: 8, padding: "8px 12px",
                      borderTop: i === 0 ? "none" : "1px solid var(--hairline)", fontSize: 13.5,
                    }}
                  >
                    <div style={{ width: 7, height: 7, borderRadius: "50%", background: product?.color || "var(--text-faint)", flexShrink: 0 }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 500, color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {product?.short || m.code}
                      </div>
                      <div style={{ fontSize: 11, fontWeight: 500, color: "var(--faint)" }}>{label} · {formatDate(m.date)}</div>
                    </div>
                    <span style={{ flexShrink: 0, fontWeight: 700, fontVariantNumeric: "tabular-nums", color: delta >= 0 ? "var(--green)" : "var(--orange)" }}>
                      {delta >= 0 ? `+${delta}` : delta}
                    </span>
                  </div>
                );
              })}
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}
