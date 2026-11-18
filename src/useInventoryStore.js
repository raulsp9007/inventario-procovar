import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { getData, setData, decodeFromStorage } from "./storage";
import { todayStr, nextBusinessDayStr, daysSince } from "./dateUtils";
import { isCommittedMovement, computeScheduledTransition, nextOrderSeq, renumberOpenOrders, fixSundayScheduledOrders } from "./orderHelpers";
import { toCubanPhone } from "./customerHelpers";
import { totalHlSold, priceToCUP } from "./money";
import { applyDefaultGoalProducts } from "./goals";
import { hlPerFormat, migrateHlToFormat } from "./hl";
import { parseBackupFile } from "./backup";
import { generateProductCode, nextProductColor } from "./productHelpers";
import { getHlBackfill, isHlBackfillable } from "./hlBackfill";
import { buildRegistryFromMovements, upsertCustomer, patchCustomer, renameCustomer, removeCustomer, mergeCustomerData } from "./customerRegistry";
import { DEFAULT_PRODUCT_FORMATS, buildInitialProductFormats, upsertProductFormat, removeProductFormat, updateProductFormat } from "./productFormats";

const DEFAULT_PRODUCTS = [
  { code: "P1500", name: "Parranda 1500ml", short: "P-1500", color: "#C77A2E" },
  { code: "P500",  name: "Parranda 500ml",  short: "P-500",  color: "#C77A2E" },
  { code: "P330",  name: "Parranda 330ml",  short: "P-330",  color: "#C77A2E" },
  { code: "M330",  name: "Malta Guajira 330ml",  short: "M-330",  color: "#274E37" },
  { code: "M1500", name: "Malta Guajira 1500ml", short: "M-1500", color: "#274E37" },
];

export const LOW_STOCK_THRESHOLD = 20;
// Antes en 500 -- para un negocio activo (~30 movimientos/día) eso se
// llenaba en un par de semanas y los más viejos se perdían sin aviso.
// 5000 daba ~4 meses (~110 días a 31/día) y tampoco más cabía en
// localStorage sin comprimir. Con el guardado comprimido (storage.js, ~6x),
// 20.000 ocupan ~1,3 MB: ~21 meses al ritmo actual. Igual se avisa
// (movementsNearCap) antes de llegar, para exportar un respaldo a tiempo.
export const MOVEMENTS_CAP = 20000;
export const BACKUP_REMINDER_DAYS = 7;
const STORAGE_KEY = "procovar-inventario-v1";
// Red de seguridad, fuera del guardado principal: copia del estado de ayer
// (se toma en el primer guardado de cada día) y copia intacta de un guardado
// que no se pudo leer. Nunca deben impedir guardar: si no entran en el
// almacenamiento, se descartan.
export const PREV_STORAGE_KEY = "procovar-inventario-v1-prev";
const PREV_AT_KEY = "procovar-inventario-v1-prev-at";
export const CORRUPT_STORAGE_KEY = "procovar-inventario-v1-corrupt";
const VALID_VIEWS = ["resumen", "pedidos", "portafolio", "clientes", "stock", "config"];
const VIEW_STORAGE_KEY = "procovar-active-tab";
const THEME_STORAGE_KEY = "procovar-theme";

export function lowStockThresholdFor(product) {
  return product.lowStockThreshold != null ? product.lowStockThreshold : LOW_STOCK_THRESHOLD;
}

function readLocal(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

// Copia del estado anterior, una vez al día: se llama con el contenido que
// había ANTES de este guardado. Solo copia si ese contenido se puede leer
// (una copia dañada no debe pisar una buena) y nunca lanza: si no cabe, se
// descarta la copia en vez de arriesgar el guardado principal. `previousRaw`
// es lo guardado tal cual (comprimido o plano, ver storage.js): se valida
// descomprimiéndolo, pero la copia se guarda igual que estaba.
async function saveDailyCopy(previousRaw) {
  if (!previousRaw) return null;
  try {
    const lastAt = localStorage.getItem(PREV_AT_KEY);
    if (lastAt && new Date(lastAt).toDateString() === new Date().toDateString()) return null;
  } catch {
    return null;
  }
  try {
    JSON.parse(await decodeFromStorage(previousRaw));
  } catch {
    return null;
  }
  try {
    const at = new Date().toISOString();
    localStorage.setItem(PREV_STORAGE_KEY, previousRaw);
    localStorage.setItem(PREV_AT_KEY, at);
    return at;
  } catch {
    try {
      localStorage.removeItem(PREV_STORAGE_KEY);
      localStorage.removeItem(PREV_AT_KEY);
    } catch {}
    return null;
  }
}

// Todo el estado y los handlers de InventoryApp.jsx, movidos tal cual (sin
// cambios de lógica) para que ese archivo se quede solo con el render.
export function useInventoryStore() {
  const [products, setProducts] = useState(DEFAULT_PRODUCTS);
  const [stock, setStock] = useState(() =>
    DEFAULT_PRODUCTS.reduce((acc, p) => ({ ...acc, [p.code]: 0 }), {})
  );
  const [movements, setMovements] = useState([]);
  const [lastAdjustedAt, setLastAdjustedAt] = useState({});
  const [prices, setPrices] = useState(() =>
    DEFAULT_PRODUCTS.reduce((acc, p) => ({ ...acc, [p.code]: 0 }), {})
  );
  const [cumulativeRevenue, setCumulativeRevenue] = useState(0);
  const [cumulativeHl, setCumulativeHl] = useState(0);
  const [exchangeRate, setExchangeRate] = useState(null);
  const [commissionPercent, setCommissionPercent] = useState(0);
  const [showPrices, setShowPrices] = useState(true);
  const [hlGoal, setHlGoal] = useState(null);
  const [dailyHlGoal, setDailyHlGoal] = useState(null);
  // Meta diaria de blísteres (sixpacks) de cerveza y malta -- ver goals.js.
  const [dailyBlisterGoal, setDailyBlisterGoal] = useState(null);
  // Metas diarias por producto ({ M1500: 40, ... }, en unidades) -- ver PRODUCT_GOAL_CODES en goals.js.
  const [productGoals, setProductGoals] = useState({});
  // Lista de espera: clientes que quieren X unidades de un producto cuando
  // llegue la próxima entrada. Independiente del stock y de los pedidos --
  // no aparta unidades. [{ id, code, customerName, qty, createdAt }]
  const [waitlist, setWaitlist] = useState([]);
  // Registro de clientes propio (ver customerRegistry.js): vive aparte de los
  // movimientos, así un cliente no desaparece al borrar sus pedidos.
  const [customers, setCustomers] = useState([]);
  // Formatos de venta editables desde Configuración (ver productFormats.js).
  // Arranca con la lista de siempre -- mismo patrón que `products` con
  // DEFAULT_PRODUCTS -- así una instalación nueva (sin nada guardado
  // todavía, applyPersistedData ni se llega a llamar) ya tiene opciones para
  // elegir en el desplegable, en vez de un formulario vacío hasta el primer
  // guardado.
  const [productFormats, setProductFormats] = useState(DEFAULT_PRODUCT_FORMATS);
  // null = todavía no se sabe. false = el navegador no garantiza conservar los
  // datos (puede borrarlos si falta espacio).
  const [storageProtected, setStorageProtected] = useState(null);
  // { hasPrev, prevAt } cuando el guardado no se pudo leer al abrir la app.
  const [loadProblem, setLoadProblem] = useState(null);
  const [autoCopyAt, setAutoCopyAt] = useState(() => readLocal(PREV_AT_KEY));
  // Avisos "repusiste un producto con clientes esperando" -- solo de la
  // sesión actual, no se guardan (la lista de espera en sí sí).
  const [restockAlerts, setRestockAlerts] = useState([]); // [{ code }]
  const [whatsappPhone, setWhatsappPhone] = useState("");
  const [whatsappContactName, setWhatsappContactName] = useState("");
  // Segundo contacto de WhatsApp: recibe los pedidos con domicilio (el
  // facturador recibe el resto). Mismo formato que whatsappPhone.
  const [supervisorPhone, setSupervisorPhone] = useState("");
  const [supervisorContactName, setSupervisorContactName] = useState("");
  const [cierreVentasHour, setCierreVentasHour] = useState(null); // 0-23, o null = desactivado
  const [senderName, setSenderName] = useState("");
  const [sendSenderName, setSendSenderName] = useState(false);
  const [sendBusinessName, setSendBusinessName] = useState(true);
  // Recomendaciones de compra (Pedidos): se pueden apagar desde Configuración.
  const [showRecommendations, setShowRecommendations] = useState(true);
  // Botón "Comprobar en el portal" del pedido nuevo.
  const [showPortalCheck, setShowPortalCheck] = useState(true);
  // "Facturar a la nube": el botón FACT. solo marca facturado (sin WhatsApp a la
  // facturadora) y el pedido sube a la nube de facturación.
  const [billToCloud, setBillToCloud] = useState(false);
  // "Enviar mensaje a la facturadora": con "Facturar a la nube", FACT. también manda el WhatsApp a la facturadora.
  const [messageToBilling, setMessageToBilling] = useState(false);
  const [lastBackupAt, setLastBackupAt] = useState(null);
  const [pricesAreUsd, setPricesAreUsd] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [saveState, setSaveState] = useState("idle"); // idle | saving | saved
  const [editMode, setEditMode] = useState(false);
  const [editInputs, setEditInputs] = useState({});
  const [editPriceInputs, setEditPriceInputs] = useState({});
  const [editNameInputs, setEditNameInputs] = useState({});
  const [editHlInputs, setEditHlInputs] = useState({});
  const [editLowStockInputs, setEditLowStockInputs] = useState({});
  const [editReserveInputs, setEditReserveInputs] = useState({});
  const [editFormatInputs, setEditFormatInputs] = useState({});
  const [editGoalInputs, setEditGoalInputs] = useState({});
  const [editColorInputs, setEditColorInputs] = useState({});
  const [newProductName, setNewProductName] = useState("");
  const [newProductHl, setNewProductHl] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [error, setError] = useState("");
  const [pendingImport, setPendingImport] = useState(null);
  const fileInputRef = useRef(null);
  const [view, setViewState] = useState(() => {
    try {
      const saved = localStorage.getItem(VIEW_STORAGE_KEY);
      return VALID_VIEWS.includes(saved) ? saved : "stock";
    } catch {
      return "stock";
    }
  }); // "stock" | "resumen" | "pedidos" | "clientes" | "hoy" | "config"
  function setView(next) {
    setViewState(next);
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {}
  }

  // Tema (claro/oscuro): preferencia de interfaz, no dato de negocio -- vive
  // en su propia key de localStorage, separada de "procovar-inventario-v1",
  // y no pasa nunca por persist()/setData.
  const [theme, setTheme] = useState(() => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === "dark" || saved === "light") return saved;
      return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    } catch {
      return "light";
    }
  });
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {}
  }, [theme]);
  function toggleTheme() {
    setTheme((t) => (t === "dark" ? "light" : "dark"));
  }
  const currentPersistedState = {
    stock, movements, lastAdjustedAt, products,
    prices, cumulativeRevenue, cumulativeHl, exchangeRate, commissionPercent, showPrices, hlGoal, dailyHlGoal, dailyBlisterGoal, productGoals, waitlist, customers, productFormats, whatsappPhone,
    whatsappContactName, supervisorPhone, supervisorContactName, cierreVentasHour,
    senderName, sendSenderName, sendBusinessName, showRecommendations, showPortalCheck, billToCloud, messageToBilling, lastBackupAt, pricesAreUsd,
    // Marca de que la numeración de pedidos ya es por día (ver applyPersistedData).
    orderSeqPerDay: true,
    // Marca de que ya se hizo la migración de "Cerveza o malta" (goals.js):
    // con ella, lo que se marque o desmarque a mano no se vuelve a pisar.
    goalProductsMigrated: true,
    // Marca de que el HL de cada venta ya es el del formato completo (hl.js).
    hlPerFormatMigrated: true,
  };

  // Avisos que se quitan solos pasado un rato ("Guardado", errores). Se cancelan al cerrar la pantalla: un
  // aviso que llega cuando la pantalla ya no existe no tiene a quién avisar.
  const timersRef = useRef(new Set());
  const later = useCallback((fn, ms) => {
    const id = setTimeout(() => { timersRef.current.delete(id); fn(); }, ms);
    timersRef.current.add(id);
  }, []);
  useEffect(() => {
    const timers = timersRef.current;
    return () => { timers.forEach(clearTimeout); timers.clear(); };
  }, []);

  const persist = useCallback(async (nextState) => {
    setSaveState("saving");
    try {
      const serialized = JSON.stringify(nextState);
      const previousRaw = readLocal(STORAGE_KEY);
      try {
        await setData(STORAGE_KEY, serialized);
      } catch (quotaError) {
        // Sin espacio: las copias de seguridad ceden el lugar al guardado
        // principal, y se reintenta una vez.
        try {
          localStorage.removeItem(PREV_STORAGE_KEY);
          localStorage.removeItem(PREV_AT_KEY);
          localStorage.removeItem(CORRUPT_STORAGE_KEY);
        } catch {}
        setAutoCopyAt(null);
        await setData(STORAGE_KEY, serialized);
      }
      const copiedAt = await saveDailyCopy(previousRaw);
      if (copiedAt) setAutoCopyAt(copiedAt);
      setSaveState("saved");
      later(() => setSaveState("idle"), 1200);
    } catch (e) {
      setSaveState("idle");
      setError("No se pudo guardar. Intenta de nuevo.");
      later(() => setError(""), 3000);
    }
  }, []);

  // Campo nuevo agregado alguna vez: siempre con `|| default` / `?? default` acá.
  // Así datos guardados en una versión anterior (o un backup importado viejo) nunca rompen ni se borran.
  // Se usa tanto para la carga inicial como para aplicar un backup importado.
  function applyPersistedData(parsed, { alwaysPersist = false } = {}) {
    // Migración única: la numeración de pedidos era global (#1, #2, ... sin
    // fin) y ahora se reinicia cada día -- se renumeran los de hoy y futuros.
    const migratedOrderSeq = !parsed.orderSeqPerDay;
    const renumberedMovements = migratedOrderSeq
      ? renumberOpenOrders(parsed.movements || [], todayStr())
      : (parsed.movements || []);
    // Los domingos no se despacha: corrige solos los pedidos "para mañana"
    // sin facturar que hayan quedado agendados un domingo (de antes de esta
    // regla, o de un backup viejo). Sin bandera -- se repite en cada carga,
    // gratis si no encuentra nada (ver fixSundayScheduledOrders).
    const loadedMovements = fixSundayScheduledOrders(renumberedMovements);
    const sundayScheduleFixed = loadedMovements !== renumberedMovements;
    // Migración única: marca como "Cerveza o malta" los P/M en Sixpack (ver
    // goals.js). Con la bandera puesta no se toca lo que ya se eligió.
    const migratedGoalProducts = !parsed.goalProductsMigrated;
    const baseProducts = parsed.products || DEFAULT_PRODUCTS;
    const loadedProducts = migratedGoalProducts ? applyDefaultGoalProducts(baseProducts) : baseProducts;
    const nextStock = parsed.stock || {};
    const nextLastAdjustedAt = parsed.lastAdjustedAt || {};
    const nextCumulativeRevenue = parsed.cumulativeRevenue || 0;
    const nextExchangeRate = parsed.exchangeRate ?? null;
    // Migración: `prices` se guardaba en CUP -- de acá en más se guarda en
    // USD (precio fijo, no se mueve solo al cambiar la tasa; el CUP de cada
    // venta se calcula al vuelo con priceToCUP). Se convierte una sola vez
    // con la tasa que ya estaba cargada; si nunca hubo tasa, no hay nada
    // que convertir (esos precios ya funcionaban como CUP directo, y
    // priceToCUP los sigue tratando así sin tasa).
    const migratedPricesToUsd = !parsed.pricesAreUsd && !!nextExchangeRate;
    const nextPrices = migratedPricesToUsd
      ? Object.fromEntries(Object.entries(parsed.prices || {}).map(([code, cup]) => [code, Math.round((cup / nextExchangeRate) * 100) / 100]))
      : (parsed.prices || {});
    const nextCommissionPercent = parsed.commissionPercent || 0;
    const nextShowPrices = parsed.showPrices ?? true;
    const nextHlGoal = parsed.hlGoal ?? null;
    const nextDailyHlGoal = parsed.dailyHlGoal ?? null;
    const nextDailyBlisterGoal = parsed.dailyBlisterGoal ?? null;
    const nextProductGoals = parsed.productGoals && typeof parsed.productGoals === "object" && !Array.isArray(parsed.productGoals) ? parsed.productGoals : {};
    const nextWaitlist = Array.isArray(parsed.waitlist) ? parsed.waitlist : [];
    // Migración única: datos de antes del registro de clientes -- se arma
    // desde los movimientos que ya hay (negocio y teléfono más recientes).
    const migratedCustomers = !Array.isArray(parsed.customers);
    // (los que solo están en la lista de espera también son clientes conocidos)
    const nextCustomers = migratedCustomers
      ? nextWaitlist.reduce((list, w) => upsertCustomer(list, { name: w.customerName }), buildRegistryFromMovements(loadedMovements))
      : parsed.customers;
    // Migración única: antes los formatos eran una lista fija en el código,
    // ahora se guardan acá -- se siembra con esa misma lista de siempre
    // (más cualquier formato ya usado que faltara, ver buildInitialProductFormats).
    const migratedProductFormats = !Array.isArray(parsed.productFormats);
    const nextProductFormats = migratedProductFormats
      ? buildInitialProductFormats(loadedProducts)
      : parsed.productFormats;
    const nextWhatsappPhone = parsed.whatsappPhone || "";
    const nextWhatsappContactName = parsed.whatsappContactName || "";
    const nextSupervisorPhone = parsed.supervisorPhone || "";
    const nextSupervisorContactName = parsed.supervisorContactName || "";
    const nextCierreVentasHour = parsed.cierreVentasHour ?? null;
    const nextSenderName = parsed.senderName || "";
    const nextSendSenderName = parsed.sendSenderName ?? false;
    const nextSendBusinessName = parsed.sendBusinessName ?? true;
    const nextShowRecommendations = parsed.showRecommendations ?? true;
    const nextShowPortalCheck = parsed.showPortalCheck ?? true;
    const nextBillToCloud = parsed.billToCloud ?? false;
    const nextMessageToBilling = parsed.messageToBilling ?? false;
    const nextLastBackupAt = parsed.lastBackupAt ?? null;
    const migratedHl = parsed.cumulativeHl == null;
    // Migración: dato guardado (o backup) de antes de este campo — se siembra una sola vez
    // desde el HL ya vendido (derivado del historial), para no perder lo que ya se contó.
    // Migración única del historial al HL del formato completo (hl.js): cada
    // venta guardada antes tiene el HL de UNA unidad; se multiplica por las
    // unidades de su formato y el acumulado cambia por la diferencia. Un
    // respaldo viejo importado (sin la bandera) pasa por lo mismo.
    const migratedHlFormat = !parsed.hlPerFormatMigrated;
    const hlMigration = migratedHlFormat ? migrateHlToFormat(loadedMovements, loadedProducts, nextProductFormats) : null;
    const finalMovements = hlMigration ? hlMigration.movements : loadedMovements;
    const nextCumulativeHl = migratedHl
      ? totalHlSold(finalMovements, loadedProducts)
      : parsed.cumulativeHl + (hlMigration ? hlMigration.hlDelta : 0);

    setStock(nextStock);
    setMovements(finalMovements);
    setLastAdjustedAt(nextLastAdjustedAt);
    setProducts(loadedProducts);
    setPrices(nextPrices);
    setPricesAreUsd(migratedPricesToUsd ? true : (parsed.pricesAreUsd ?? false));
    setCumulativeRevenue(nextCumulativeRevenue);
    setCumulativeHl(nextCumulativeHl);
    setExchangeRate(nextExchangeRate);
    setCommissionPercent(nextCommissionPercent);
    setShowPrices(nextShowPrices);
    setHlGoal(nextHlGoal);
    setDailyHlGoal(nextDailyHlGoal);
    setDailyBlisterGoal(nextDailyBlisterGoal);
    setProductGoals(nextProductGoals);
    setWaitlist(nextWaitlist);
    setCustomers(nextCustomers);
    setProductFormats(nextProductFormats);
    setWhatsappPhone(nextWhatsappPhone);
    setWhatsappContactName(nextWhatsappContactName);
    setSupervisorPhone(nextSupervisorPhone);
    setSupervisorContactName(nextSupervisorContactName);
    setCierreVentasHour(nextCierreVentasHour);
    setSenderName(nextSenderName);
    setSendSenderName(nextSendSenderName);
    setSendBusinessName(nextSendBusinessName);
    setShowRecommendations(nextShowRecommendations);
    setShowPortalCheck(nextShowPortalCheck);
    setBillToCloud(nextBillToCloud);
    setMessageToBilling(nextMessageToBilling);
    setLastBackupAt(nextLastBackupAt);

    if (alwaysPersist || migratedHl || migratedPricesToUsd || migratedCustomers || migratedOrderSeq || migratedProductFormats || sundayScheduleFixed || migratedGoalProducts || migratedHlFormat) {
      persist({
        stock: nextStock, movements: finalMovements, lastAdjustedAt: nextLastAdjustedAt, products: loadedProducts,
        prices: nextPrices, pricesAreUsd: migratedPricesToUsd ? true : (parsed.pricesAreUsd ?? false),
        cumulativeRevenue: nextCumulativeRevenue, cumulativeHl: nextCumulativeHl,
        exchangeRate: nextExchangeRate, commissionPercent: nextCommissionPercent, showPrices: nextShowPrices, hlGoal: nextHlGoal,
        dailyHlGoal: nextDailyHlGoal, dailyBlisterGoal: nextDailyBlisterGoal, productGoals: nextProductGoals, goalProductsMigrated: true, hlPerFormatMigrated: true, waitlist: nextWaitlist, customers: nextCustomers, productFormats: nextProductFormats, orderSeqPerDay: true,
        whatsappPhone: nextWhatsappPhone, whatsappContactName: nextWhatsappContactName,
        supervisorPhone: nextSupervisorPhone, supervisorContactName: nextSupervisorContactName, cierreVentasHour: nextCierreVentasHour,
        senderName: nextSenderName, sendSenderName: nextSendSenderName, sendBusinessName: nextSendBusinessName,
        showRecommendations: nextShowRecommendations, showPortalCheck: nextShowPortalCheck, billToCloud: nextBillToCloud, messageToBilling: nextMessageToBilling,
        lastBackupAt: nextLastBackupAt,
      });
    }
  }

  // Pide al navegador que no borre los datos si falta espacio (las apps
  // instaladas suelen recibirlo). Sin el permiso, se avisa para que el
  // respaldo no dependa de eso.
  async function requestPersistentStorage() {
    try {
      const storage = typeof navigator !== "undefined" ? navigator.storage : null;
      if (!storage || typeof storage.persist !== "function") {
        setStorageProtected(false);
        return;
      }
      let granted = typeof storage.persisted === "function" ? await storage.persisted() : false;
      if (!granted) granted = await storage.persist();
      setStorageProtected(!!granted);
    } catch {
      setStorageProtected(false);
    }
  }

  // El guardado existe pero no se pudo leer: se guarda una copia intacta
  // aparte (el próximo guardado normal lo va a pisar) y se avisa, en vez de
  // arrancar en blanco sin decir nada.
  function handleUnreadableData(raw) {
    try {
      localStorage.setItem(CORRUPT_STORAGE_KEY, raw);
    } catch {}
    setLoadProblem({ hasPrev: !!readLocal(PREV_STORAGE_KEY), prevAt: readLocal(PREV_AT_KEY) });
  }

  useEffect(() => {
    (async () => {
      let raw = null;
      try {
        const result = await getData(STORAGE_KEY);
        raw = result && result.value ? result.value : null;
        // `raw` queda como se guardó (comprimido o plano): si no se puede
        // leer, esa es la copia intacta que se conserva (handleUnreadableData).
        if (raw) applyPersistedData(JSON.parse(await decodeFromStorage(raw)));
      } catch (e) {
        if (raw) handleUnreadableData(raw);
      } finally {
        setLoaded(true);
      }
      requestPersistentStorage();
    })();
  }, []);

  function getCorruptCopy() {
    return readLocal(CORRUPT_STORAGE_KEY);
  }

  function dismissLoadProblem() {
    setLoadProblem(null);
  }

  // Reemplaza los datos actuales por la copia de ayer. Devuelve (como
  // promesa, porque puede estar comprimida) si se pudo.
  async function restorePreviousCopy() {
    try {
      const raw = localStorage.getItem(PREV_STORAGE_KEY);
      if (!raw) return false;
      applyPersistedData(JSON.parse(await decodeFromStorage(raw)), { alwaysPersist: true });
      setLoadProblem(null);
      return true;
    } catch {
      setError("No se pudo restaurar la copia anterior.");
      later(() => setError(""), 3000);
      return false;
    }
  }

  // Pedidos programados (bucket "manana") cuya fecha ya llegó (o pasó) se
  // comprometen solos como pedido de hoy: bucket pasa a "hoy" (con la fecha
  // de hoy) y recién ahí descuenta stock y suma ingreso/HL -- antes de esto
  // quedaban reservados para siempre hasta que alguien los tocara a mano.
  // Corre al cargar los datos y de nuevo cada minuto mientras la app siga
  // abierta, para agarrar tanto "abrí la app a la mañana siguiente" como
  // "la dejé abierta pasando la medianoche". Se apoya en un ref con el
  // estado más reciente para que el intervalo nunca lea una closure vieja.
  const latestStateRef = useRef();
  latestStateRef.current = { movements, stock, cumulativeRevenue, cumulativeHl, currentPersistedState };

  // Refleja de inmediato en la referencia lo que una operación acaba de
  // guardar, sin esperar al próximo render. Hace falta para las operaciones
  // que se ejecutan diferidas (borrar/posponer a los 5 s, o el paso
  // automático a Hoy): si dos vencen seguidas -- por ejemplo tras bloquear el
  // teléfono unos segundos -- la segunda tiene que partir de lo que dejó la
  // primera, no del estado de antes.
  function syncLatest(patch) {
    const cur = latestStateRef.current;
    latestStateRef.current = { ...cur, ...patch, currentPersistedState: { ...cur.currentPersistedState, ...patch } };
  }

  const checkScheduledTransitions = useCallback(() => {
    const {
      movements: curMovements, stock: curStock,
      cumulativeRevenue: curRevenue, cumulativeHl: curHl, currentPersistedState: curPersisted,
    } = latestStateRef.current;
    const result = computeScheduledTransition(curMovements, todayStr());
    if (!result) return;
    const { nextMovements, stockDeltas, addedRevenue, addedHl } = result;

    const nextStock = { ...curStock };
    Object.entries(stockDeltas).forEach(([code, qty]) => {
      nextStock[code] = (nextStock[code] || 0) - qty;
    });
    const nextCumulativeRevenue = curRevenue + addedRevenue;
    const nextCumulativeHl = curHl + addedHl;

    syncLatest({ stock: nextStock, movements: nextMovements, cumulativeRevenue: nextCumulativeRevenue, cumulativeHl: nextCumulativeHl });
    setStock(nextStock);
    setMovements(nextMovements);
    setCumulativeRevenue(nextCumulativeRevenue);
    setCumulativeHl(nextCumulativeHl);
    persist({
      ...curPersisted,
      stock: nextStock,
      movements: nextMovements,
      cumulativeRevenue: nextCumulativeRevenue,
      cumulativeHl: nextCumulativeHl,
    });
  }, [persist]);

  useEffect(() => {
    if (!loaded) return;
    checkScheduledTransitions();
    const intervalId = setInterval(checkScheduledTransitions, 60000);
    return () => clearInterval(intervalId);
  }, [loaded, checkScheduledTransitions]);

  function handleImportFileChange(e) {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = parseBackupFile(reader.result);
        setPendingImport(parsed);
      } catch (err) {
        setError("Archivo inválido, no se pudo leer como backup.");
        later(() => setError(""), 3000);
      }
    };
    reader.readAsText(file);
  }

  function confirmImport() {
    if (!pendingImport) return;
    applyPersistedData(pendingImport, { alwaysPersist: true });
    setPendingImport(null);
  }

  // "Hoy" = movimientos comprometidos de hoy (bucket Hoy, o Mañana ya
  // enviado, con date === hoy). "Mañana" = todo lo que todavía está
  // pendiente de enviar y es relevante para mañana: pedidos de HOY sin
  // enviar (por si no salen hoy, ya los tenés a la vista para mañana) +
  // reservas para mañana sin comprometer todavía -- una vez enviados,
  // ambos dejan de aparecer acá porque ya no son "pendientes de envío".
  const todayCal = todayStr();
  // Los domingos no se despacha: el "mañana" relevante es el próximo día
  // hábil (un sábado, eso es el lunes -- ver nextBusinessDayStr).
  const nextBizDayCal = nextBusinessDayStr(todayCal);
  const { todaysMovements, mananaMovements, mananaFacturados } = useMemo(() => {
    const todaysMovements = movements.filter((m) => {
      if (m.date !== todayCal) return false;
      return m.type !== "venta" || isCommittedMovement(m);
    });
    const mananaMovements = movements.filter((m) => {
      if (m.type !== "venta") return false;
      if (m.date === todayCal) return !m.sent;
      if (m.date === nextBizDayCal) return !isCommittedMovement(m);
      return false;
    });
    // Ventas del próximo día hábil que ya se facturaron (comprometidas): no
    // son pendientes ni son de hoy, pero el resumen pendiente las muestra
    // aparte para que el total de mañana esté completo.
    const mananaFacturados = movements.filter((m) => m.type === "venta" && m.date === nextBizDayCal && isCommittedMovement(m));
    return { todaysMovements, mananaMovements, mananaFacturados };
  }, [movements, todayCal, nextBizDayCal]);

  // Aviso temprano antes de llegar al tope -- así hay tiempo de exportar un
  // respaldo antes de que los movimientos más viejos empiecen a perderse.
  const movementsNearCap = movements.length >= MOVEMENTS_CAP * 0.9;

  // Recordatorio de respaldo periódico -- solo si hay algo que respaldar y
  // nunca se exportó o ya pasaron BACKUP_REMINDER_DAYS desde la última vez.
  const backupReminderDue = movements.length > 0
    && (lastBackupAt === null || daysSince(lastBackupAt) >= BACKUP_REMINDER_DAYS);

  const activeProducts = products.filter((p) => !p.archived);
  const archivedProducts = products.filter((p) => p.archived);
  const totalStock = activeProducts.reduce((sum, p) => sum + (stock[p.code] || 0), 0);
  const todaysUnitsSold = todaysMovements
    .filter((m) => m.type === "venta")
    .reduce((sum, m) => sum + m.qty, 0);

  function makeMovement(code, type, qty, extra = {}) {
    return {
      id: `${Date.now()}-${type}-${code}-${Math.random().toString(36).slice(2, 7)}`,
      code,
      type,
      qty,
      date: todayStr(),
      timestamp: new Date().toISOString(),
      ...extra,
    };
  }

  function openEdit() {
    const inputs = {};
    const priceInputs = {};
    const nameInputs = {};
    const hlInputs = {};
    const lowStockInputs = {};
    const reserveInputs = {};
    const formatInputs = {};
    const goalInputs = {};
    const colorInputs = {};
    activeProducts.forEach((p) => {
      inputs[p.code] = String(stock[p.code] || 0);
      priceInputs[p.code] = String(prices[p.code] || 0);
      nameInputs[p.code] = p.name;
      hlInputs[p.code] = p.hl != null ? String(p.hl) : "";
      lowStockInputs[p.code] = p.lowStockThreshold != null ? String(p.lowStockThreshold) : "";
      reserveInputs[p.code] = p.reserveQty != null ? String(p.reserveQty) : "";
      formatInputs[p.code] = p.format || "";
      goalInputs[p.code] = !!p.inGoals;
      colorInputs[p.code] = p.color || "#8A8574";
    });
    setEditInputs(inputs);
    setEditPriceInputs(priceInputs);
    setEditNameInputs(nameInputs);
    setEditHlInputs(hlInputs);
    setEditLowStockInputs(lowStockInputs);
    setEditReserveInputs(reserveInputs);
    setEditFormatInputs(formatInputs);
    setEditGoalInputs(goalInputs);
    setEditColorInputs(colorInputs);
    setEditMode(true);
  }

  function addProduct() {
    const trimmed = newProductName.trim();
    if (!trimmed) {
      setError("Ingresa el nombre del producto.");
      later(() => setError(""), 2500);
      return;
    }
    const code = generateProductCode(trimmed, products.map((p) => p.code));
    const color = nextProductColor(products.length);
    const hlVal = parseFloat(newProductHl);
    const newProduct = {
      code, name: trimmed, short: trimmed, color,
      ...(Number.isFinite(hlVal) && hlVal >= 0 ? { hl: hlVal } : {}),
    };
    const nextProducts = [...products, newProduct];
    setProducts(nextProducts);
    setNewProductName("");
    setNewProductHl("");
    if (editMode) {
      setEditInputs((s) => ({ ...s, [code]: "0" }));
      setEditPriceInputs((s) => ({ ...s, [code]: "0" }));
      setEditNameInputs((s) => ({ ...s, [code]: trimmed }));
      setEditHlInputs((s) => ({ ...s, [code]: newProductHl }));
      setEditLowStockInputs((s) => ({ ...s, [code]: "" }));
      setEditColorInputs((s) => ({ ...s, [code]: color }));
    }
    persist({ ...currentPersistedState, products: nextProducts });
  }

  function saveEdit() {
    const nextStock = { ...stock };
    const nextPrices = { ...prices };
    const adjustments = [];
    const nextLastAdjustedAt = { ...lastAdjustedAt };
    const now = new Date().toISOString();
    activeProducts.forEach((p) => {
      const val = parseInt(editInputs[p.code], 10);
      const newVal = isNaN(val) || val < 0 ? 0 : val;
      const diff = newVal - (stock[p.code] || 0);
      if (diff !== 0) {
        adjustments.push(makeMovement(p.code, "ajuste", diff));
        nextLastAdjustedAt[p.code] = now;
      }
      nextStock[p.code] = newVal;

      // Precio no genera movimiento ni timestamp de ajuste (no hay "historial de precio",
      // solo el unitPrice congelado en cada venta) — se sobreescribe siempre, sin diff-check.
      const priceVal = parseFloat(editPriceInputs[p.code]);
      nextPrices[p.code] = !Number.isFinite(priceVal) || priceVal < 0 ? 0 : priceVal;
    });
    const nextProducts = products.map((p) => {
      if (p.archived) return p;
      const trimmedName = (editNameInputs[p.code] || "").trim();
      const hlVal = parseFloat(editHlInputs[p.code]);
      const lowStockVal = parseInt(editLowStockInputs[p.code], 10);
      // El nombre corto es lo que se muestra en Pedidos y casi toda la app
      // (por espacio); no hay forma de editarlo aparte, así que si cambia el
      // nombre completo, el corto lo sigue -- si no, el cambio de nombre no
      // se vería reflejado donde más se usa.
      const nextP = trimmedName && trimmedName !== p.name ? { ...p, name: trimmedName, short: trimmedName } : { ...p };
      if (Number.isFinite(hlVal) && hlVal >= 0) nextP.hl = hlVal;
      else delete nextP.hl;
      if (Number.isFinite(lowStockVal) && lowStockVal >= 0) nextP.lowStockThreshold = lowStockVal;
      else delete nextP.lowStockThreshold;
      const reserveVal = parseInt(editReserveInputs[p.code], 10);
      if (Number.isFinite(reserveVal) && reserveVal > 0) nextP.reserveQty = reserveVal;
      else delete nextP.reserveQty;
      if (editFormatInputs[p.code]) nextP.format = editFormatInputs[p.code];
      else delete nextP.format;
      if (editGoalInputs[p.code]) nextP.inGoals = true;
      else delete nextP.inGoals;
      if (editColorInputs[p.code]) nextP.color = editColorInputs[p.code];
      return nextP;
    });
    const nextMovements = [...adjustments, ...movements].slice(0, MOVEMENTS_CAP);
    // Cada vez que un producto sale de 0 y tiene clientes en espera, avisa.
    const restocked = activeProducts
      .filter((p) => (stock[p.code] || 0) <= 0 && (nextStock[p.code] || 0) > 0 && waitlist.some((w) => w.code === p.code))
      .map((p) => ({ code: p.code }));
    if (restocked.length > 0) {
      setRestockAlerts((prev) => [...prev.filter((a) => !restocked.some((r) => r.code === a.code)), ...restocked]);
    }
    setStock(nextStock);
    setPrices(nextPrices);
    setMovements(nextMovements);
    setLastAdjustedAt(nextLastAdjustedAt);
    setProducts(nextProducts);
    setEditMode(false);
    persist({
      ...currentPersistedState,
      stock: nextStock,
      movements: nextMovements,
      lastAdjustedAt: nextLastAdjustedAt,
      prices: nextPrices,
      products: nextProducts,
    });
  }

  // Importación de la lista de productos (productList.js): aplica el plan ya
  // calculado. Los cambios de cantidad quedan como ajustes en el historial,
  // igual que al editar el stock a mano, y avisa a los clientes en espera de un
  // producto que vuelve a tener stock.
  function applyProductImport(plan) {
    const now = new Date().toISOString();
    const nextLastAdjustedAt = { ...lastAdjustedAt };
    const adjustments = plan.stockDiffs.map(({ code, diff }) => {
      nextLastAdjustedAt[code] = now;
      return makeMovement(code, "ajuste", diff);
    });
    const nextMovements = [...adjustments, ...movements].slice(0, MOVEMENTS_CAP);
    const restocked = plan.nextProducts
      .filter((p) => !p.archived && (stock[p.code] || 0) <= 0 && (plan.nextStock[p.code] || 0) > 0 && waitlist.some((w) => w.code === p.code))
      .map((p) => ({ code: p.code }));
    if (restocked.length > 0) {
      setRestockAlerts((prev) => [...prev.filter((a) => !restocked.some((r) => r.code === a.code)), ...restocked]);
    }
    setProducts(plan.nextProducts);
    setPrices(plan.nextPrices);
    setStock(plan.nextStock);
    setProductFormats(plan.nextFormats);
    setMovements(nextMovements);
    setLastAdjustedAt(nextLastAdjustedAt);
    persist({
      ...currentPersistedState,
      products: plan.nextProducts,
      prices: plan.nextPrices,
      stock: plan.nextStock,
      productFormats: plan.nextFormats,
      movements: nextMovements,
      lastAdjustedAt: nextLastAdjustedAt,
    });
  }

  // Rellena el HL de las ventas anteriores de un producto que en su momento
  // no tenía HL por unidad (ver hlBackfill.js), con el valor guardado hoy, y
  // ajusta el acumulado por la diferencia. Solo toca ventas con unitHl en 0.
  function applyHlBackfill(code) {
    const info = getHlBackfill(movements, products, code, productFormats);
    if (!info) return;
    const nextMovements = movements.map((m) => (isHlBackfillable(m, code) ? { ...m, unitHl: info.hl } : m));
    const nextCumulativeHl = cumulativeHl + info.hlAdded;
    setMovements(nextMovements);
    setCumulativeHl(nextCumulativeHl);
    persist({ ...currentPersistedState, movements: nextMovements, cumulativeHl: nextCumulativeHl });
  }

  function addWaitlistEntry({ code, customerName, qty }) {
    const entry = {
      id: `wait-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      code, customerName: customerName.trim(), qty, createdAt: new Date().toISOString(),
    };
    const next = [...waitlist, entry];
    // Quien espera producto ya es un cliente conocido, aunque todavía no
    // tenga pedidos: entra al registro en el mismo guardado.
    const nextCustomers = upsertCustomer(customers, { name: entry.customerName });
    setWaitlist(next);
    setCustomers(nextCustomers);
    persist({ ...currentPersistedState, waitlist: next, customers: nextCustomers });
  }

  function removeWaitlistEntry(id) {
    const next = waitlist.filter((w) => w.id !== id);
    setWaitlist(next);
    persist({ ...currentPersistedState, waitlist: next });
  }

  function dismissRestockAlert(code) {
    setRestockAlerts((prev) => prev.filter((a) => a.code !== code));
  }

  function archiveProduct(code) {
    const nextProducts = products.map((p) => (p.code === code ? { ...p, archived: true } : p));
    setProducts(nextProducts);
    persist({ ...currentPersistedState, products: nextProducts });
  }

  function restoreProduct(code) {
    const nextProducts = products.map((p) => (p.code === code ? { ...p, archived: false } : p));
    setProducts(nextProducts);
    persist({ ...currentPersistedState, products: nextProducts });
  }

  // Reordena TODOS los activos de una (arrastrar y soltar). orderedCodes trae los códigos
  // activos en el orden nuevo -- los archivados no se tocan, quedan en la
  // misma posición relativa que ya tenían. Si orderedCodes no tiene
  // exactamente los mismos códigos activos que hay ahora (mismatch por un
  // cambio de datos a mitad del arrastre), no hace nada -- mejor no
  // reordenar mal que reordenar con productos repetidos o perdidos.
  function reorderActiveProducts(orderedCodes) {
    const activeCodes = products.filter((p) => !p.archived).map((p) => p.code);
    const sameSet = orderedCodes.length === activeCodes.length
      && new Set(orderedCodes).size === orderedCodes.length
      && activeCodes.every((c) => orderedCodes.includes(c));
    if (!sameSet) return;
    const byCode = new Map(products.map((p) => [p.code, p]));
    const queue = [...orderedCodes];
    const nextProducts = products.map((p) => (p.archived ? p : byCode.get(queue.shift())));
    // Salvaguarda dura: si por lo que sea algún casillero quedó vacío, no se
    // persiste nada -- perder o duplicar un producto es mucho peor que un
    // reordenamiento que no se aplicó.
    if (nextProducts.some((p) => !p)) return;
    setProducts(nextProducts);
    persist({ ...currentPersistedState, products: nextProducts });
  }

  // Alta o edición de un formato de venta (Configuración > Formatos de
  // venta). Mismo nombre ya existente = le cambia las unidades en el lugar
  // (ver upsertProductFormat) -- así se puede corregir un formato sin que
  // los productos que ya lo usan se queden sin referencia.
  function saveProductFormat(input) {
    const { formats: nextFormats, error } = upsertProductFormat(productFormats, input);
    if (error) {
      setError(error);
      later(() => setError(""), 3000);
      return;
    }
    setProductFormats(nextFormats);
    persist({ ...currentPersistedState, productFormats: nextFormats });
  }

  // Edita un formato ya existente (nombre y/o unidades) -- a diferencia de
  // saveProductFormat, acá se sabe cuál era antes (oldCode), así que
  // renombrarlo no crea uno nuevo: actualiza ESE y a los productos que lo
  // tenían puesto (ver updateProductFormat).
  function editProductFormat(oldCode, input) {
    const { formats: nextFormats, products: nextProducts, error } = updateProductFormat(productFormats, products, oldCode, input);
    if (error) {
      setError(error);
      later(() => setError(""), 3000);
      return;
    }
    setProductFormats(nextFormats);
    if (nextProducts !== products) setProducts(nextProducts);
    persist({ ...currentPersistedState, productFormats: nextFormats, products: nextProducts });
  }

  // No deja borrar un formato que algún producto todavía tiene puesto (ver
  // removeProductFormat) -- avisa cuáles para que se les cambie el formato
  // primero.
  function deleteProductFormat(code) {
    const { formats: nextFormats, error } = removeProductFormat(productFormats, code, products);
    if (error) {
      setError(error);
      later(() => setError(""), 4000);
      return;
    }
    setProductFormats(nextFormats);
    persist({ ...currentPersistedState, productFormats: nextFormats });
  }

  // Venta suelta sin cliente real (ej. venta de mostrador que no se armó
  // como pedido, o corregir un conteo de ventas del día) -- resta stock y
  // suma ingreso/HL de inmediato, igual que un pedido de Hoy ya enviado.
  // qty negativo = corrección (una venta contada de más): devuelve stock y
  // resta ingreso/HL. Se guarda como un pedido más (con orderId/orderSeq),
  // "customerName" fijo en "Venta manual", ya enviado y confirmado -- así
  // aparece editable en Pedidos igual que cualquier otro.
  function registerManualSale(code, qty) {
    const unitPrice = priceToCUP(prices[code], exchangeRate);
    const product = products.find((p) => p.code === code);
    const unitHl = hlPerFormat(product, productFormats);
    const orderId = `order-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const orderSeq = nextOrderSeq(movements, todayStr());
    const movement = makeMovement(code, "venta", qty, {
      unitPrice, unitHl, exchangeRate, bucket: "hoy", date: todayStr(), sent: true, confirmed: true, manual: true,
      orderId, orderSeq, customerName: "Venta manual", isDelivery: false, note: "",
    });
    const nextStock = { ...stock, [code]: (stock[code] || 0) - qty };
    const nextMovements = [movement, ...movements].slice(0, MOVEMENTS_CAP);
    const nextCumulativeRevenue = cumulativeRevenue + qty * unitPrice;
    const nextCumulativeHl = cumulativeHl + qty * unitHl;
    setStock(nextStock);
    setMovements(nextMovements);
    setCumulativeRevenue(nextCumulativeRevenue);
    setCumulativeHl(nextCumulativeHl);
    persist({
      ...currentPersistedState,
      stock: nextStock,
      movements: nextMovements,
      cumulativeRevenue: nextCumulativeRevenue,
      cumulativeHl: nextCumulativeHl,
    });
  }

  // waitlistEntryId: pedido armado desde la lista de espera -- ese cliente
  // sale de la lista en el MISMO guardado que el pedido. Hacerlo aparte
  // (otro persist con el estado de este render) pisaría el pedido recién
  // creado con datos viejos.
  function confirmOrder({ customerName, businessName, customerPhone, customerCode, isDelivery, note, lines, bucket, date: chosenDate, waitlistEntryId }) {
    const orderId = `order-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const committed = bucket === "hoy";
    const date = bucket === "hoy" ? todayStr() : (chosenDate || nextBusinessDayStr());
    // Numero solo para ubicar el pedido en la app (no se manda por WhatsApp).
    // Se reinicia cada dia -- se deriva del maximo de esa fecha en vez de
    // guardar un contador aparte.
    const orderSeq = nextOrderSeq(movements, date);
    const nextStock = { ...stock };
    const newMovements = [];
    let addedRevenue = 0;
    let addedHl = 0;
    lines.forEach(({ code, qty }) => {
      const unitPrice = priceToCUP(prices[code], exchangeRate);
      const product = products.find((p) => p.code === code);
      const unitHl = hlPerFormat(product, productFormats);
      newMovements.push(makeMovement(code, "venta", qty, { unitPrice, unitHl, exchangeRate, orderId, orderSeq, customerName, businessName: businessName || "", customerPhone: customerPhone ? toCubanPhone(customerPhone) : "", isDelivery, note, bucket, date }));
      if (committed) {
        nextStock[code] = (nextStock[code] || 0) - qty;
        addedRevenue += qty * unitPrice;
        addedHl += qty * unitHl;
      }
    });
    const nextMovements = [...newMovements, ...movements].slice(0, MOVEMENTS_CAP);
    const nextCumulativeRevenue = cumulativeRevenue + addedRevenue;
    const nextCumulativeHl = cumulativeHl + addedHl;
    const nextWaitlist = waitlistEntryId ? waitlist.filter((w) => w.id !== waitlistEntryId) : waitlist;
    let nextCustomers = upsertCustomer(customers, { name: customerName, businessName, phone: customerPhone });
    // customerCode solo llega si se pidió cambiarlo (lápiz en el pedido): ahí sí pisa el guardado.
    if (customerCode !== undefined) nextCustomers = patchCustomer(nextCustomers, customerName, { code: customerCode });
    setStock(nextStock);
    setMovements(nextMovements);
    setCumulativeRevenue(nextCumulativeRevenue);
    setCumulativeHl(nextCumulativeHl);
    if (nextWaitlist !== waitlist) setWaitlist(nextWaitlist);
    setCustomers(nextCustomers);
    persist({
      ...currentPersistedState,
      stock: nextStock,
      movements: nextMovements,
      cumulativeRevenue: nextCumulativeRevenue,
      cumulativeHl: nextCumulativeHl,
      waitlist: nextWaitlist,
      customers: nextCustomers,
    });
  }

  // Se llama diferida (5 s después de tocar Eliminar): por eso lee el estado
  // MÁS RECIENTE de la referencia, no el del render que creó esta función.
  function deleteOrder(orderId) {
    const fresh = latestStateRef.current.currentPersistedState;
    const { movements, stock, cumulativeRevenue, cumulativeHl } = fresh;
    const orderMovements = movements.filter((m) => m.orderId === orderId);
    if (orderMovements.length === 0) return;
    const wasCommitted = isCommittedMovement(orderMovements[0]);

    const nextStock = { ...stock };
    let removedRevenue = 0;
    let removedHl = 0;
    if (wasCommitted) {
      orderMovements.forEach((m) => {
        nextStock[m.code] = (nextStock[m.code] || 0) + m.qty;
        removedRevenue += m.qty * (m.unitPrice || 0);
        removedHl += m.qty * (m.unitHl || 0);
      });
    }
    const nextMovements = movements.filter((m) => m.orderId !== orderId);
    const nextCumulativeRevenue = cumulativeRevenue - removedRevenue;
    const nextCumulativeHl = cumulativeHl - removedHl;
    syncLatest({ stock: nextStock, movements: nextMovements, cumulativeRevenue: nextCumulativeRevenue, cumulativeHl: nextCumulativeHl });
    setStock(nextStock);
    setMovements(nextMovements);
    setCumulativeRevenue(nextCumulativeRevenue);
    setCumulativeHl(nextCumulativeHl);
    persist({
      ...fresh,
      stock: nextStock,
      movements: nextMovements,
      cumulativeRevenue: nextCumulativeRevenue,
      cumulativeHl: nextCumulativeHl,
    });
  }

  // La fecha se recalcula siempre desde el bucket actual (hoy/mañana de
  // HOY, no la fecha original) -- así editar un pedido viejo estancado lo
  // "refresca" al día correspondiente sin necesitar un botón Aplazar aparte.
  // forceSent: normalmente se preserva el "Enviado" que ya tenía el pedido
  // (editar cantidades no debería des-enviarlo solo). Pero al programar para
  // mañana desde el aviso de cierre de ventas, el pedido tiene que quedar
  // SIEMPRE sin comprometer (fuera de stock/estadísticas de hoy) sin
  // importar si ya estaba marcado Enviado -- por eso ahí se fuerza `false`.
  // Igual que deleteOrder, también se llama diferida (posponer a mañana desde
  // el aviso de cierre): lee el estado más reciente de la referencia.
  // `renameFrom`: nombre con el que el cliente se llamaba hasta ahora; si viene, el cliente se renombra
  // (en el registro, en todos sus otros pedidos y en la lista de espera) en vez de crear uno nuevo.
  function editOrder(orderId, { customerName, businessName, customerPhone, customerCode, isDelivery, note, lines, bucket, date: chosenDate, forceSent, renameFrom }) {
    const fresh = latestStateRef.current.currentPersistedState;
    const { movements, stock, cumulativeRevenue, cumulativeHl, prices, products, exchangeRate, customers, waitlist: currentWaitlist } = fresh;
    const renaming = !!renameFrom && renameFrom !== customerName;
    const originalMovements = movements.filter((m) => m.orderId === orderId);
    if (originalMovements.length === 0) return;
    const wasSent = !!originalMovements[0].sent;
    const wasCommitted = isCommittedMovement(originalMovements[0]);

    const restoredStock = { ...stock };
    let removedRevenue = 0;
    let removedHl = 0;
    if (wasCommitted) {
      originalMovements.forEach((m) => {
        restoredStock[m.code] = (restoredStock[m.code] || 0) + m.qty;
        removedRevenue += m.qty * (m.unitPrice || 0);
        removedHl += m.qty * (m.unitHl || 0);
      });
    }

    // Un pedido de Hoy que se pasa a "Para mañana" deja de estar facturado: lo facturado
    // era para hoy (igual que al posponerlo desde el aviso de cierre).
    const postponedFromToday = (originalMovements[0].bucket || "hoy") === "hoy" && bucket === "manana";
    const nextSent = forceSent !== undefined ? forceSent : postponedFromToday ? false : wasSent;
    const willBeCommitted = bucket === "hoy" || (bucket === "manana" && nextSent);
    const date = bucket === "hoy" ? todayStr() : (chosenDate || nextBusinessDayStr());
    // Si el pedido cambia de día (pospuesto, o editado a otra fecha) toma el
    // siguiente número del día nuevo; si no, conserva el suyo.
    const orderSeq = date !== originalMovements[0].date
      ? nextOrderSeq(movements, date, orderId)
      : originalMovements[0].orderSeq;

    // Editar no borra las marcas del pedido: "Enviado al cliente" y la hora de facturado se conservan.
    // "Confirmado" se conserva solo si lo marcó el propio vendedor (trae su hora) y el pedido sigue
    // facturado; la que vino de facturación se quita, porque la facturadora tiene que volver a
    // confirmar lo editado (la nube lo vuelve a pedir), y al pasar a "Para mañana" ya no hay facturado.
    const keptSteps = {
      sentToCustomer: !!originalMovements[0].sentToCustomer,
      ...(nextSent && originalMovements[0].sentAt ? { sentAt: originalMovements[0].sentAt } : {}),
      ...(nextSent && originalMovements[0].confirmed && originalMovements[0].confirmedAt
        ? { confirmed: true, confirmedAt: originalMovements[0].confirmedAt }
        : {}),
    };
    const nextStock = { ...restoredStock };
    const newMovements = [];
    let addedRevenue = 0;
    let addedHl = 0;
    lines.forEach(({ code, qty }) => {
      const unitPrice = priceToCUP(prices[code], exchangeRate);
      const product = products.find((p) => p.code === code);
      const unitHl = hlPerFormat(product, productFormats);
      newMovements.push(makeMovement(code, "venta", qty, { unitPrice, unitHl, exchangeRate, orderId, orderSeq, customerName, businessName: businessName || "", customerPhone: customerPhone ? toCubanPhone(customerPhone) : "", isDelivery, note, bucket, date, sent: nextSent, ...keptSteps, timestamp: originalMovements[0].timestamp }));
      if (willBeCommitted) {
        nextStock[code] = (nextStock[code] || 0) - qty;
        addedRevenue += qty * unitPrice;
        addedHl += qty * unitHl;
      }
    });

    const otherMovements = movements
      .filter((m) => m.orderId !== orderId)
      .map((m) => (renaming && m.customerName === renameFrom ? { ...m, customerName } : m));
    const nextMovements = [...newMovements, ...otherMovements].slice(0, MOVEMENTS_CAP);
    const nextCumulativeRevenue = cumulativeRevenue - removedRevenue + addedRevenue;
    const nextCumulativeHl = cumulativeHl - removedHl + addedHl;

    // Registro de clientes: solo se toca lo que el usuario cambió en ESTA
    // edición. Editar un pedido viejo sin tocar el teléfono no debe pisar el
    // teléfono actual del cliente con el que traía ese pedido.
    const original = originalMovements[0];
    const nextPhone = customerPhone ? toCubanPhone(customerPhone) : "";
    let nextCustomers = customers;
    if (renaming) {
      nextCustomers = renameCustomer(customers, renameFrom, customerName, businessName || "", nextPhone ? customerPhone : "");
    } else if (customerName !== original.customerName) {
      nextCustomers = upsertCustomer(customers, { name: customerName, businessName, phone: customerPhone });
    } else {
      const phoneChanged = nextPhone !== toCubanPhone(original.customerPhone || "");
      const businessChanged = (businessName || "").trim() !== (original.businessName || "").trim();
      if (phoneChanged || businessChanged) {
        nextCustomers = patchCustomer(customers, customerName, {
          ...(businessChanged ? { businessName: businessName || "" } : {}),
          ...(phoneChanged ? { phone: customerPhone || "" } : {}),
        });
      }
    }

    if (customerCode !== undefined) nextCustomers = patchCustomer(nextCustomers, customerName, { code: customerCode });

    const nextWaitlist = renaming
      ? currentWaitlist.map((w) => (w.customerName === renameFrom ? { ...w, customerName } : w))
      : currentWaitlist;

    syncLatest({ stock: nextStock, movements: nextMovements, cumulativeRevenue: nextCumulativeRevenue, cumulativeHl: nextCumulativeHl, customers: nextCustomers, waitlist: nextWaitlist });
    setStock(nextStock);
    setMovements(nextMovements);
    setCumulativeRevenue(nextCumulativeRevenue);
    setCumulativeHl(nextCumulativeHl);
    setCustomers(nextCustomers);
    if (renaming) setWaitlist(nextWaitlist);
    persist({
      ...fresh,
      stock: nextStock,
      movements: nextMovements,
      cumulativeRevenue: nextCumulativeRevenue,
      cumulativeHl: nextCumulativeHl,
      customers: nextCustomers,
      waitlist: nextWaitlist,
    });
  }

  function markOrderSent(orderId, sent) {
    markOrdersSent([orderId], sent);
  }

  // Llamar una sola vez por varios pedidos a la vez (envío en bloque, Hoy o
  // Mañana): calcula todos los deltas de stock/ingreso/HL sobre el
  // `movements` de este render antes de aplicar el set, así no se pisan
  // entre sí. Los pedidos de Hoy nunca cambian de "comprometido" al
  // (des)marcar Enviado -- ya estaban comprometidos desde que se crearon.
  function markOrdersSent(orderIds, sent) {
    const idSet = new Set(orderIds);
    const nowIso = new Date().toISOString();
    const nextStock = { ...stock };
    let revenueDelta = 0;
    let hlDelta = 0;

    idSet.forEach((orderId) => {
      const orderMovements = movements.filter((m) => m.orderId === orderId);
      if (orderMovements.length === 0) return;
      const bucket = orderMovements[0].bucket || "hoy";
      if (bucket !== "manana") return;
      const wasSent = !!orderMovements[0].sent;
      if (wasSent === sent) return;
      const sign = sent ? 1 : -1;
      orderMovements.forEach((m) => {
        nextStock[m.code] = (nextStock[m.code] || 0) - sign * m.qty;
        revenueDelta += sign * m.qty * (m.unitPrice || 0);
        hlDelta += sign * m.qty * (m.unitHl || 0);
      });
    });

    const nextMovements = movements.map((m) =>
      idSet.has(m.orderId) ? { ...m, sent, sentAt: sent ? nowIso : m.sentAt } : m
    );
    const nextCumulativeRevenue = cumulativeRevenue + revenueDelta;
    const nextCumulativeHl = cumulativeHl + hlDelta;
    setStock(nextStock);
    setMovements(nextMovements);
    setCumulativeRevenue(nextCumulativeRevenue);
    setCumulativeHl(nextCumulativeHl);
    persist({
      ...currentPersistedState,
      stock: nextStock,
      movements: nextMovements,
      cumulativeRevenue: nextCumulativeRevenue,
      cumulativeHl: nextCumulativeHl,
    });
  }

  // Cambia varios pasos del tracker de una vez (ej. al desmarcar "Facturado"
  // el tracker desmarca en cascada "Confirmado" también) -- mismo motivo que
  // updateCustomer: dos persist() seguidos sobre el mismo `movements` se
  // pisarían entre sí (el segundo partiría del estado de antes del primero).
  // "sent" es el único paso que mueve stock/ingreso (factura la venta de
  // pedidos para mañana) -- mismo cálculo que markOrdersSent.
  function setOrderSteps(orderId, { sentToCustomer, sent, confirmed }) {
    const orderMovements = movements.filter((m) => m.orderId === orderId);
    if (orderMovements.length === 0) return;
    const bucket = orderMovements[0].bucket || "hoy";
    const wasSent = !!orderMovements[0].sent;
    const nextStock = { ...stock };
    let revenueDelta = 0;
    let hlDelta = 0;
    if (bucket === "manana" && sent !== undefined && wasSent !== sent) {
      const sign = sent ? 1 : -1;
      orderMovements.forEach((m) => {
        nextStock[m.code] = (nextStock[m.code] || 0) - sign * m.qty;
        revenueDelta += sign * m.qty * (m.unitPrice || 0);
        hlDelta += sign * m.qty * (m.unitHl || 0);
      });
    }
    const nowIso = new Date().toISOString();
    const nextMovements = movements.map((m) => {
      if (m.orderId !== orderId) return m;
      const next = { ...m };
      if (sentToCustomer !== undefined) next.sentToCustomer = sentToCustomer;
      if (sent !== undefined) {
        next.sent = sent;
        next.sentAt = sent ? nowIso : m.sentAt;
      }
      if (confirmed !== undefined) {
        next.confirmed = confirmed;
        next.confirmedAt = confirmed ? nowIso : null;
      }
      return next;
    });
    const nextCumulativeRevenue = cumulativeRevenue + revenueDelta;
    const nextCumulativeHl = cumulativeHl + hlDelta;
    setStock(nextStock);
    setMovements(nextMovements);
    setCumulativeRevenue(nextCumulativeRevenue);
    setCumulativeHl(nextCumulativeHl);
    persist({
      ...currentPersistedState,
      stock: nextStock,
      movements: nextMovements,
      cumulativeRevenue: nextCumulativeRevenue,
      cumulativeHl: nextCumulativeHl,
    });
  }

  // Edita nombre y/o negocio del cliente en un solo paso -- no hay un
  // registro de clientes aparte, así que ambos campos se guardan en todos
  // los movimientos que tenga ese cliente. Van juntos (no dos funciones
  // separadas) para no arriesgar una carrera entre dos persist() seguidos
  // sobre el mismo `movements` (el segundo leería el estado viejo, de
  // antes del primer cambio).
  // El teléfono es opcional (undefined = no tocarlo; "" = borrarlo). Se
  // actualiza también en los pedidos del cliente, porque los botones de
  // llamar y WhatsApp de cada pedido leen el teléfono del propio pedido.
  // Renombrar también actualiza la lista de espera (guarda el nombre como
  // texto), todo en un solo guardado.
  // El código (el del portal) igual: undefined = no tocarlo; "" = borrarlo.
  function updateCustomer(oldName, newName, businessName, phone, code) {
    const trimmedName = newName.trim() || oldName;
    const trimmedBusiness = businessName.trim();
    const nextPhone = phone === undefined ? undefined : (phone ? toCubanPhone(phone) : "");
    const nextMovements = movements.map((m) =>
      m.customerName === oldName
        ? { ...m, customerName: trimmedName, businessName: trimmedBusiness, ...(nextPhone !== undefined ? { customerPhone: nextPhone } : {}) }
        : m
    );
    const nextCustomers = renameCustomer(customers, oldName, trimmedName, trimmedBusiness, phone, code);
    const nextWaitlist = trimmedName !== oldName
      ? waitlist.map((w) => (w.customerName === oldName ? { ...w, customerName: trimmedName } : w))
      : waitlist;
    setMovements(nextMovements);
    setCustomers(nextCustomers);
    setWaitlist(nextWaitlist);
    persist({ ...currentPersistedState, movements: nextMovements, customers: nextCustomers, waitlist: nextWaitlist });
  }

  // Saca al cliente del registro (no borra sus pedidos ni su lista de espera).
  function deleteCustomer(name) {
    const nextCustomers = removeCustomer(customers, name);
    setCustomers(nextCustomers);
    persist({ ...currentPersistedState, customers: nextCustomers });
  }

  // Deshacer genérico para ediciones de cliente -- restaura movimientos,
  // registro y lista de espera tal como estaban antes del cambio, en vez de
  // intentar "revertir" el rename campo por campo. Si el rename fusionó dos
  // clientes ya existentes (mismo nombre nuevo), revertir campo por campo
  // movería también el historial del OTRO cliente por error; restaurar el
  // snapshot completo es la única forma segura de deshacer sin importar si
  // hubo fusión.
  function restoreCustomerData({ movements: snapshotMovements, customers: snapshotCustomers, waitlist: snapshotWaitlist }) {
    setMovements(snapshotMovements);
    setCustomers(snapshotCustomers);
    setWaitlist(snapshotWaitlist);
    persist({ ...currentPersistedState, movements: snapshotMovements, customers: snapshotCustomers, waitlist: snapshotWaitlist });
  }

  // Fusiona dos clientes (Clientes parecidos): se conserva `keepName`, se
  // completan sus datos con los de `dropName` y los pedidos del otro pasan a él.
  function mergeCustomers(keepName, dropName) {
    const merged = mergeCustomerData({ customers, movements, waitlist }, keepName, dropName);
    setMovements(merged.movements);
    setCustomers(merged.customers);
    setWaitlist(merged.waitlist);
    persist({ ...currentPersistedState, movements: merged.movements, customers: merged.customers, waitlist: merged.waitlist });
  }

  // Importación de clientes (clientsImport.js): reemplaza la lista por la que
  // salió del plan ya calculado. No toca pedidos ni movimientos.
  // `merges` ({ keep, drop }): clientes que ya estaban sin código y se parecen a
  // uno del archivo; se fusionan en el del archivo (nombre y código del archivo).
  function importCustomers(nextCustomers, merges = []) {
    const next = merges.reduce(
      (state, { keep, drop }) => mergeCustomerData(state, keep, drop),
      { customers: nextCustomers, movements, waitlist },
    );
    setCustomers(next.customers);
    if (merges.length > 0) {
      setMovements(next.movements);
      setWaitlist(next.waitlist);
    }
    persist({ ...currentPersistedState, customers: next.customers, movements: next.movements, waitlist: next.waitlist });
  }

  function markOrderConfirmed(orderId, confirmed) {
    const nextMovements = movements.map((m) =>
      m.orderId === orderId ? { ...m, confirmed, confirmedAt: confirmed ? new Date().toISOString() : null } : m
    );
    setMovements(nextMovements);
    persist({ ...currentPersistedState, movements: nextMovements });
  }

  // Marca o desmarca "Confirmado" en varios pedidos a la vez. Lo usa la nube de
  // facturación (useCloudSync), que corre fuera de un toque del usuario: por eso
  // lee el estado más reciente y no el del último render.
  function setOrdersConfirmed(orderIds, confirmed) {
    const idSet = new Set(orderIds);
    const fresh = latestStateRef.current.currentPersistedState;
    const nextMovements = latestStateRef.current.movements.map((m) =>
      idSet.has(m.orderId) && !!m.confirmed !== confirmed ? { ...m, confirmed, confirmedAt: null } : m
    );
    syncLatest({ movements: nextMovements });
    setMovements(nextMovements);
    persist({ ...fresh, movements: nextMovements });
  }

  // Solo informativo -- a diferencia de markOrdersSent, no toca stock ni
  // ingreso. "Enviado al cliente" es el primer paso del flujo (antes de
  // facturar), lo marca solo el botón de WhatsApp al cliente.
  function markOrderSentToCustomer(orderId, sentToCustomer) {
    const nextMovements = movements.map((m) =>
      m.orderId === orderId ? { ...m, sentToCustomer } : m
    );
    setMovements(nextMovements);
    persist({ ...currentPersistedState, movements: nextMovements });
  }

  // Recalcula el CUP de todos los pedidos "para mañana" sin enviar (no
  // comprometidos todavía -- no afecta stock/ingreso) a la tasa de cambio
  // ACTUAL. Un pedido ya enviado (bucket manana + sent) es una venta
  // consumada -- ese sigue congelado, no se toca acá.
  function refreshPendingPricesToCurrentRate() {
    const nextMovements = movements.map((m) => {
      if (m.type !== "venta" || m.bucket !== "manana" || m.sent) return m;
      return { ...m, unitPrice: priceToCUP(prices[m.code], exchangeRate), exchangeRate };
    });
    setMovements(nextMovements);
    persist({ ...currentPersistedState, movements: nextMovements });
  }

  // Igual, para los pedidos de HOY sin facturar. A diferencia de los programados, los de
  // Hoy ya están comprometidos (cuentan en el ingreso), así que el ingreso acumulado se
  // ajusta por la diferencia de precio. No toca el stock, ni lo ya facturado, ni otros días.
  function refreshTodayPricesToCurrentRate() {
    const today = todayStr();
    let revenueDelta = 0;
    const nextMovements = movements.map((m) => {
      if (m.type !== "venta" || !m.orderId || m.manual || m.sent || m.date !== today || (m.bucket || "hoy") !== "hoy") return m;
      const unitPrice = priceToCUP(prices[m.code], exchangeRate);
      revenueDelta += m.qty * (unitPrice - (m.unitPrice || 0));
      return { ...m, unitPrice, exchangeRate };
    });
    const nextRevenue = cumulativeRevenue + revenueDelta;
    setMovements(nextMovements);
    setCumulativeRevenue(nextRevenue);
    persist({ ...currentPersistedState, movements: nextMovements, cumulativeRevenue: nextRevenue });
  }

  function setSendBusinessNameSetting(next) {
    setSendBusinessName(next);
    persist({ ...currentPersistedState, sendBusinessName: next });
  }

  function setShowRecommendationsSetting(next) {
    setShowRecommendations(next);
    persist({ ...currentPersistedState, showRecommendations: next });
  }

  function setShowPortalCheckSetting(next) {
    setShowPortalCheck(next);
    persist({ ...currentPersistedState, showPortalCheck: next });
  }

  function setBillToCloudSetting(next) {
    setBillToCloud(next);
    persist({ ...currentPersistedState, billToCloud: next });
  }

  function setMessageToBillingSetting(next) {
    setMessageToBilling(next);
    persist({ ...currentPersistedState, messageToBilling: next });
  }

  function markBackupDone() {
    const next = new Date().toISOString();
    setLastBackupAt(next);
    persist({ ...currentPersistedState, lastBackupAt: next });
  }

  return {
    products, stock, movements, lastAdjustedAt, prices,
    cumulativeRevenue, cumulativeHl, exchangeRate, setExchangeRate, commissionPercent, setCommissionPercent,
    showPrices, setShowPrices, hlGoal, setHlGoal, dailyHlGoal, setDailyHlGoal, dailyBlisterGoal, setDailyBlisterGoal, productGoals, setProductGoals,
    waitlist, addWaitlistEntry, removeWaitlistEntry, restockAlerts, dismissRestockAlert,
    customers, deleteCustomer,
    productFormats, saveProductFormat, deleteProductFormat, editProductFormat,
    storageProtected, loadProblem, dismissLoadProblem, getCorruptCopy, restorePreviousCopy, autoCopyAt,
    applyHlBackfill,
    whatsappPhone, setWhatsappPhone, whatsappContactName, setWhatsappContactName,
    supervisorPhone, setSupervisorPhone, supervisorContactName, setSupervisorContactName,
    cierreVentasHour, setCierreVentasHour,
    senderName, setSenderName, sendSenderName, setSendSenderName,
    sendBusinessName, setSendBusinessNameSetting,
    showRecommendations, setShowRecommendationsSetting,
    showPortalCheck, setShowPortalCheckSetting,
    billToCloud, setBillToCloudSetting,
    messageToBilling, setMessageToBillingSetting,
    applyProductImport,
    setOrdersConfirmed,
    lastBackupAt, backupReminderDue, markBackupDone,
    loaded, saveState, error, setError,
    editMode, editInputs, setEditInputs, editPriceInputs, setEditPriceInputs,
    editNameInputs, setEditNameInputs, editHlInputs, setEditHlInputs,
    editLowStockInputs, setEditLowStockInputs,
    editReserveInputs, setEditReserveInputs,
    editFormatInputs, setEditFormatInputs,
    editGoalInputs, setEditGoalInputs,
    editColorInputs, setEditColorInputs,
    newProductName, setNewProductName, newProductHl, setNewProductHl,
    showArchived, setShowArchived,
    pendingImport, setPendingImport, fileInputRef,
    view, setView, theme, toggleTheme,
    currentPersistedState, persist,
    handleImportFileChange, confirmImport,
    todaysMovements, mananaMovements, mananaFacturados,
    activeProducts, archivedProducts, totalStock, todaysUnitsSold,
    movementsNearCap,
    openEdit, addProduct, saveEdit, archiveProduct, restoreProduct, reorderActiveProducts,
    registerManualSale,
    confirmOrder, deleteOrder, editOrder, markOrderSent, markOrdersSent,
    updateCustomer, restoreCustomerData, importCustomers, mergeCustomers, markOrderConfirmed, markOrderSentToCustomer, setOrderSteps, refreshPendingPricesToCurrentRate, refreshTodayPricesToCurrentRate, reorderActiveProducts,
  };
}
