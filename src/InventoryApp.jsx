import { useState, useEffect, useMemo } from "react";
import { Download, Upload, Search } from "lucide-react";
import { downloadBackup, downloadFile, shareBackup } from "./backup";
import { formatDate, daysSince, todayStr, formatHour12 } from "./dateUtils.js";
import { groupAllOrders, isPastCierre, getCierrePending } from "./orderHelpers.js";
import RadialNav, { VIEW_LABELS } from "./RadialNav.jsx";
import Banner from "./Banner.jsx";
import LowStockBanner from "./LowStockBanner.jsx";
import WaitlistRestockBanner from "./WaitlistRestockBanner.jsx";
import ProductsView from "./ProductsView.jsx";
import WeeklySummary from "./WeeklySummary";
import Orders from "./Orders.jsx";
import Portfolio from "./Portfolio.jsx";
import Customers from "./Customers.jsx";
import Settings from "./Settings.jsx";
import PulseNumber from "./PulseNumber.jsx";
import UpdateBanner from "./UpdateBanner.jsx";
import CierreDelDia from "./CierreDelDia.jsx";
import SearchOverlay from "./SearchOverlay.jsx";
import { buildClosingSummary } from "./closing.js";
import { sendSupervisorSummary } from "./supervisorSummary.js";
import { usePwaStatus, applyUpdate, dismissUpdate } from "./pwaStatus.js";
import BackupCard from "./BackupCard.jsx";
import ProductListCard from "./ProductListCard.jsx";
import CloudCard from "./CloudCard.jsx";
import { useCloudSync } from "./useCloudSync.js";
import CierrePendientesBanner from "./CierrePendientesBanner.jsx";
import { useProductImages } from "./useProductImages.js";
import { useInventoryStore, LOW_STOCK_THRESHOLD, MOVEMENTS_CAP, BACKUP_REMINDER_DAYS, lowStockThresholdFor } from "./useInventoryStore.js";

export default function InventoryApp() {
  const [lowStockFilterActive, setLowStockFilterActive] = useState(false);
  // "Más tarde" / "Entendido" de los avisos de datos: solo de esta sesión.
  const [backupReminderSnoozed, setBackupReminderSnoozed] = useState(false);
  const [storageNoticeDismissed, setStorageNoticeDismissed] = useState(false);
  // Pedidos > Hoy con los filtros de pendientes puestos: lo pide el aviso del
  // cierre de ventas desde otra pestaña, y Orders lo consume al montarse.
  const [reviewPending, setReviewPending] = useState(false);
  // Reloj: la app puede quedar abierta pasada la hora del cierre o la
  // medianoche sin que nadie toque nada; sin esto, lo que depende del día o la
  // hora (contador de Hoy, aviso de cierre) se quedaba con lo de antes hasta la
  // próxima acción. Se re-evalúa cada minuto y al volver a la app.
  const [, setClockTick] = useState(0);
  useEffect(() => {
    const bump = () => setClockTick((t) => t + 1);
    const onVisible = () => { if (document.visibilityState === "visible") bump(); };
    const intervalId = setInterval(bump, 60000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  // Cliente de la lista de espera al que se le va a hacer el pedido: Orders
  // lo consume al montarse (abre Nuevo pedido ya cargado) y lo limpia.
  const [orderPrefill, setOrderPrefill] = useState(null);
  // Lupa del encabezado: búsqueda de clientes y productos (SearchOverlay).
  const [searchOpen, setSearchOpen] = useState(false);
  // Producto al que ir desde la búsqueda: Productos lo consume al montarse (hace scroll hasta él y lo resalta).
  const [productToFocus, setProductToFocus] = useState(null);
  // Cliente tocado desde Pedidos ({ name, edit }): Customers lo consume al
  // montarse (expande su ficha, o abre su edición si edit) y lo limpia.
  const [customerToOpen, setCustomerToOpen] = useState(null);
  // Pedido al que ir desde el listado de pendientes del cierre del día: Orders
  // lo consume al montarse (muestra y se desplaza hasta ese pedido) y lo limpia.
  const [orderToFocus, setOrderToFocus] = useState(null);
  const {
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
    applyProductImport, setOrdersConfirmed,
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
    showArchived, setShowArchived, showLowStockList, setShowLowStockList,
    pendingImport, setPendingImport, fileInputRef,
    view, setView, theme, toggleTheme,
    currentPersistedState, persist,
    handleImportFileChange, confirmImport,
    todaysMovements, mananaMovements, mananaFacturados,
    activeProducts, archivedProducts, totalStock, todaysUnitsSold,
    movementsNearCap,
    openEdit, addProduct, saveEdit, archiveProduct, restoreProduct, reorderActiveProducts,
    registerManualSale,
    confirmOrder, deleteOrder, editOrder, markOrderSent,
    updateCustomer, restoreCustomerData, importCustomers, mergeCustomers, markOrderConfirmed, markOrderSentToCustomer, setOrderSteps, refreshPendingPricesToCurrentRate, refreshTodayPricesToCurrentRate,
  } = useInventoryStore();
  const pwaStatus = usePwaStatus();
  const [cierreOpen, setCierreOpen] = useState(false);
  const productImages = useProductImages();

  // Cierre de ventas: pasada la hora, aviso de lo que quedó pendiente hoy en
  // todas las pestañas menos Pedidos (ahí ya está el detalle).
  const todayCal = todayStr();
  const allOrders = useMemo(() => groupAllOrders(movements), [movements]);
  const cierrePending = useMemo(() => getCierrePending(allOrders, todayCal), [allOrders, todayCal]);
  // Nube de facturación: sube lo enviado a facturación y marca CONF. cuando la
  // facturadora da 👍 (ver useCloudSync.js).
  const cloud = useCloudSync({ orders: allOrders, products, customers, setOrdersConfirmed, ready: loaded });
  const showCierreAviso = isPastCierre(cierreVentasHour) && cierrePending.total > 0 && view !== "pedidos";

  // Compartir por el menú del sistema; solo si de verdad se compartió o se
  // guardó el archivo cuenta como respaldo hecho (cerrar el menú no cuenta).
  async function handleShareBackup() {
    const result = await shareBackup(currentPersistedState);
    if (result !== "cancelled") markBackupDone();
  }

  function handleDownloadCorruptCopy() {
    const raw = getCorruptCopy();
    if (!raw) return;
    downloadFile(new File([raw], "procovar-datos-danados.json", { type: "application/json" }));
  }

  if (!loaded) {
    return (
      <div style={{ minHeight: "100vh", background: "var(--bg)", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "system-ui" }}>
        <div style={{ color: "var(--text-faint)", fontSize: 14, letterSpacing: "0.05em" }}>CARGANDO INVENTARIO…</div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: "100vh", background: "var(--bg)", fontFamily: "'Inter', system-ui, sans-serif", color: "var(--text)", paddingBottom: "calc(64px + env(safe-area-inset-bottom, 0px))" }}>
      <style>{`
        * { box-sizing: border-box; }
        input[type=number]::-webkit-inner-spin-button,
        input[type=number]::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
        @keyframes fadeIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }
        .rowfade { animation: fadeIn 0.25s ease; }
        @keyframes toastIn { from { transform: translateY(16px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
      `}</style>

      {pwaStatus.updateAvailable && !pwaStatus.updateDismissed && (
        <UpdateBanner onUpdate={applyUpdate} onDismiss={dismissUpdate} />
      )}

      <RadialNav view={view} setView={setView} />

      {/* Botón flotante de búsqueda: en Pedidos queda justo encima del "+" de Nuevo pedido; en el resto, en el lugar de ese botón. */}
      <button
        type="button"
        onClick={() => setSearchOpen(true)}
        aria-label="Buscar"
        title="Buscar cliente o producto"
        data-search-fab=""
        style={{
          position: "fixed", right: 24, zIndex: 40, width: 48, height: 48, borderRadius: "50%", cursor: "pointer",
          bottom: view === "pedidos" ? "calc(144px + env(safe-area-inset-bottom, 0px))" : "calc(76px + env(safe-area-inset-bottom, 0px))",
          display: "flex", alignItems: "center", justifyContent: "center",
          background: "var(--surface)", color: "var(--text)", border: "1px solid var(--border-strong)", boxShadow: "0 4px 14px rgba(0,0,0,0.3)",
        }}
      >
        <Search size={20} strokeWidth={2.2} />
      </button>

      {searchOpen && (
        <SearchOverlay
          customers={customers}
          movements={movements}
          products={products}
          stock={stock}
          prices={prices}
          exchangeRate={exchangeRate}
          showPrices={showPrices}
          onClose={() => setSearchOpen(false)}
          onNewOrder={(name) => { setOrderPrefill({ customerName: name }); setView("pedidos"); setSearchOpen(false); }}
          onOpenCustomer={(name) => { setCustomerToOpen({ name, edit: false }); setView("clientes"); setSearchOpen(false); }}
          onOpenProduct={(code) => { setProductToFocus(code); setView("stock"); setSearchOpen(false); }}
        />
      )}

      {cierreOpen && (
        <CierreDelDia
          summary={buildClosingSummary({
            movements, products, stock, today: todayCal, dailyBlisterGoal, dailyHlGoal, hlGoal, exchangeRate, lastBackupAt,
          })}
          today={todayCal}
          onClose={() => setCierreOpen(false)}
          onGo={(nextView, { orderId } = {}) => { setOrderToFocus(orderId || null); setView(nextView); setCierreOpen(false); }}
          onShareBackup={handleShareBackup}
          onSendSummary={() => sendSupervisorSummary({
            orders: groupAllOrders(movements).filter((o) => o.date === todayCal),
            products, today: todayCal, senderName, supervisorPhone,
            onError: (message) => { setError(message); setTimeout(() => setError(""), 3000); },
          })}
        />
      )}

      {saveState !== "idle" && (
        <div
          style={{
            position: "fixed", top: "calc(10px + env(safe-area-inset-top, 0px))", left: "50%", transform: "translateX(-50%)",
            zIndex: 70, background: "var(--ink)", color: "var(--cream)", borderRadius: 20,
            padding: "6px 14px", fontSize: 12, fontWeight: 600, boxShadow: "0 2px 8px rgba(0,0,0,0.25)",
          }}
        >
          {saveState === "saving" ? "Guardando…" : "Guardado ✓"}
        </div>
      )}

      <div style={{ background: "var(--ink)", color: "var(--cream)", padding: "24px 16px 20px" }}>
        <div style={{ maxWidth: 880, margin: "0 auto", display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
          <div>
            <div style={{ fontSize: 12, letterSpacing: "0.14em", color: "var(--on-ink-label)", fontWeight: 600, marginBottom: 4 }}>PROCOVAR · GESTOR DE VENTAS</div>
            <h1 style={{ margin: 0, fontSize: 26, fontWeight: 700, letterSpacing: "-0.01em" }}>Control de inventario</h1>
            <div style={{ fontSize: 12.5, color: "var(--on-ink-subtitle)", marginTop: 6 }}>{VIEW_LABELS[view] || ""}</div>
          </div>
          <div style={{ display: "flex", gap: 18, alignItems: "center" }}>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: 11, color: "var(--on-ink-subtitle)", letterSpacing: "0.06em" }}>UNIDADES TOTALES</div>
              <div style={{ fontSize: 22, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}><PulseNumber value={totalStock} countUp /></div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: 11, color: "var(--on-ink-subtitle)", letterSpacing: "0.06em" }}>VENDIDO HOY</div>
              <div style={{ fontSize: 22, fontWeight: 700, fontVariantNumeric: "tabular-nums", color: "var(--on-ink-accent)" }}><PulseNumber value={todaysUnitsSold} countUp /></div>
            </div>
          </div>
        </div>
      </div>

      <div style={{ maxWidth: 880, margin: "0 auto", padding: "20px 16px 0" }}>
        <LowStockBanner
          activeProducts={activeProducts}
          stock={stock}
          lowStockThresholdFor={lowStockThresholdFor}
          onViewAll={() => { setView("stock"); setLowStockFilterActive(true); }}
        />

        <WaitlistRestockBanner
          alerts={restockAlerts}
          waitlist={waitlist}
          products={products}
          stock={stock}
          onMakeOrder={(entry) => {
            setOrderPrefill({ waitId: entry.id, customerName: entry.customerName, code: entry.code, qty: entry.qty });
            setView("pedidos");
          }}
          onRemove={removeWaitlistEntry}
          onDismiss={dismissRestockAlert}
        />

        {loadProblem && (
          <Banner
            variant="error"
            style={{ marginBottom: 16 }}
            actions={[
              { label: "Descargar copia", kind: "secondary", onClick: handleDownloadCorruptCopy },
              ...(loadProblem.hasPrev ? [{ label: "Restaurar anterior", kind: "primary", onClick: restorePreviousCopy }] : []),
              { label: "Cerrar", kind: "secondary", onClick: dismissLoadProblem },
            ]}
          >
            <div style={{ fontWeight: 600, marginBottom: 2 }}>No se pudieron leer tus datos guardados.</div>
            Guardamos una copia intacta de lo que había, para poder recuperarlo.
            {loadProblem.hasPrev ? " También hay una copia automática del estado anterior." : ""}
          </Banner>
        )}

        {showCierreAviso && (
          <CierrePendientesBanner
            pending={cierrePending}
            hourLabel={formatHour12(cierreVentasHour)}
            onReview={() => { setReviewPending(true); setView("pedidos"); }}
          />
        )}

        {movementsNearCap && (
          <Banner
            variant="warning"
            style={{ marginBottom: 16 }}
            actions={[{ label: "Compartir respaldo", kind: "dark", onClick: handleShareBackup }]}
          >
            El historial de movimientos está por llenarse ({movements.length}/{MOVEMENTS_CAP}). Comparte un respaldo ahora: al llegar al tope, los movimientos más viejos se borran de la app y ese respaldo es la única copia que va a quedar de ellos.
          </Banner>
        )}

        {!movementsNearCap && backupReminderDue && !backupReminderSnoozed && (
          <Banner
            variant="warning"
            style={{ marginBottom: 16 }}
            actions={[
              { label: "Compartir respaldo", kind: "dark", onClick: handleShareBackup },
              { label: "Más tarde", kind: "secondary", onClick: () => setBackupReminderSnoozed(true) },
            ]}
          >
            {lastBackupAt ? `Hace ${daysSince(lastBackupAt)} días que no compartes un respaldo.` : "Todavía no has hecho ningún respaldo."} Si pierdes el celular, se pierden los datos de tus clientes.
          </Banner>
        )}

        {storageProtected === false && !storageNoticeDismissed && !loadProblem && !(backupReminderDue && !backupReminderSnoozed) && (movements.length > 0 || customers.length > 0) && (
          <Banner
            variant="warning"
            style={{ marginBottom: 16 }}
            actions={[{ label: "Entendido", kind: "secondary", onClick: () => setStorageNoticeDismissed(true) }]}
          >
            Tu navegador no garantiza conservar los datos si falta espacio. Comparte un respaldo seguido para no depender de eso.
          </Banner>
        )}

        {error && (
          <Banner variant="error" style={{ marginBottom: 16 }}>{error}</Banner>
        )}

        {/* key={view}: al cambiar de pestaña el contenedor se remonta y su
            fundido (theme.css, .viewfade) arranca de nuevo. */}
        <div key={view} className="viewfade">
        {view === "stock" && (
          <ProductsView
            products={products}
            productImages={productImages}
            productFormats={productFormats}
            activeProducts={activeProducts}
            archivedProducts={archivedProducts}
            stock={stock}
            prices={prices}
            movements={movements}
            customers={customers}
            lastAdjustedAt={lastAdjustedAt}
            showPrices={showPrices}
            exchangeRate={exchangeRate}
            onExchangeRateChange={(next) => {
              setExchangeRate(next);
              persist({ ...currentPersistedState, exchangeRate: next });
            }}
            lowStockThresholdFor={lowStockThresholdFor}
            defaultLowStockThreshold={LOW_STOCK_THRESHOLD}
            editMode={editMode}
            onToggleEditMode={editMode ? saveEdit : openEdit}
            editInputs={editInputs}
            setEditInputs={setEditInputs}
            editPriceInputs={editPriceInputs}
            setEditPriceInputs={setEditPriceInputs}
            editNameInputs={editNameInputs}
            setEditNameInputs={setEditNameInputs}
            editHlInputs={editHlInputs}
            setEditHlInputs={setEditHlInputs}
            editLowStockInputs={editLowStockInputs}
            setEditLowStockInputs={setEditLowStockInputs}
            editReserveInputs={editReserveInputs}
            setEditReserveInputs={setEditReserveInputs}
            editFormatInputs={editFormatInputs}
            setEditFormatInputs={setEditFormatInputs}
            editGoalInputs={editGoalInputs}
            setEditGoalInputs={setEditGoalInputs}
            listSlot={(
              <ProductListCard
                products={products}
                prices={prices}
                stock={stock}
                productFormats={productFormats}
                exchangeRate={exchangeRate}
                onApply={applyProductImport}
                getPhotoBlob={productImages.getBlob}
                savePhoto={productImages.savePhoto}
              />
            )}
            todaysMovements={todaysMovements}
            hlGoal={hlGoal}
            onHlGoalChange={(next) => {
              setHlGoal(next);
              persist({ ...currentPersistedState, hlGoal: next });
            }}
            dailyBlisterGoal={dailyBlisterGoal}
            onDailyBlisterGoalChange={(next) => {
              setDailyBlisterGoal(next);
              persist({ ...currentPersistedState, dailyBlisterGoal: next });
            }}
            productGoals={productGoals}
            focusProduct={productToFocus}
            onFocusProductConsumed={() => setProductToFocus(null)}
            onProductGoalChange={(code, next) => {
              const { [code]: _removed, ...rest } = productGoals;
              const goals = next == null ? rest : { ...rest, [code]: next };
              setProductGoals(goals);
              persist({ ...currentPersistedState, productGoals: goals });
            }}
            editColorInputs={editColorInputs}
            setEditColorInputs={setEditColorInputs}
            newProductName={newProductName}
            setNewProductName={setNewProductName}
            newProductHl={newProductHl}
            setNewProductHl={setNewProductHl}
            onAddProduct={addProduct}
            onArchiveProduct={archiveProduct}
            onRestoreProduct={restoreProduct}
            onReorderProducts={reorderActiveProducts}
            showArchived={showArchived}
            setShowArchived={setShowArchived}
            onRegisterManualSale={registerManualSale}
            lowStockFilterActive={lowStockFilterActive}
            onClearLowStockFilter={() => setLowStockFilterActive(false)}
            onApplyHlBackfill={applyHlBackfill}
            waitlist={waitlist}
            onAddWaitlistEntry={addWaitlistEntry}
            onRemoveWaitlistEntry={removeWaitlistEntry}
            dailyHlGoal={dailyHlGoal}
            onDailyHlGoalChange={(next) => {
              setDailyHlGoal(next);
              persist({ ...currentPersistedState, dailyHlGoal: next });
            }}
          />
        )}

        {view === "resumen" && (
          <WeeklySummary
            products={products}
            movements={movements}
            cumulativeHl={cumulativeHl}
            exchangeRate={exchangeRate}
            commissionPercent={commissionPercent}
            showPrices={showPrices}
            onCommissionPercentChange={(next) => {
              setCommissionPercent(next);
              persist({ ...currentPersistedState, commissionPercent: next });
            }}
          />
        )}

        {view === "pedidos" && (
          <Orders
            onOpenCierre={() => setCierreOpen(true)}
            theme={theme}
            products={products}
            movements={movements}
            customers={customers}
            stock={stock}
            prices={prices}
            showPrices={showPrices}
            exchangeRate={exchangeRate}
            todaysMovements={todaysMovements}
            mananaMovements={mananaMovements}
            mananaFacturados={mananaFacturados}
            whatsappPhone={whatsappPhone}
            supervisorPhone={supervisorPhone}
            senderName={senderName}
            sendSenderName={sendSenderName}
            sendBusinessName={sendBusinessName}
            onConfirmOrder={confirmOrder}
            onEditOrder={editOrder}
            onDeleteOrder={deleteOrder}
            onMarkSent={markOrderSent}
            onMarkConfirmed={markOrderConfirmed}
            onMarkSentToCustomer={markOrderSentToCustomer}
            onSetOrderSteps={setOrderSteps}
            onRefreshPendingPrices={refreshPendingPricesToCurrentRate}
            onRefreshTodayPrices={refreshTodayPricesToCurrentRate}
            onError={(message) => {
              setError(message);
              setTimeout(() => setError(""), 2500);
            }}
            onSelectCustomer={(name, { edit = false } = {}) => { setCustomerToOpen({ name, edit }); setView("clientes"); }}
            cierreVentasHour={cierreVentasHour}
            dailyHlGoal={dailyHlGoal}
            dailyBlisterGoal={dailyBlisterGoal}
            prefill={orderPrefill}
            onPrefillConsumed={() => setOrderPrefill(null)}
            reviewPending={reviewPending}
            onReviewPendingConsumed={() => setReviewPending(false)}
            showRecommendations={showRecommendations}
            showPortalCheck={showPortalCheck}
            cloudChips={cloud.chips}
            cloud={cloud}
            billToCloud={billToCloud && !!cloud.link && cloud.enabled}
            messageToBilling={messageToBilling}
            focusOrderId={orderToFocus}
            onFocusOrderConsumed={() => setOrderToFocus(null)}
          />
        )}

        {view === "portafolio" && (
          <Portfolio products={products} movements={movements} showPrices={showPrices} />
        )}

        {view === "clientes" && (
          <Customers
            products={products}
            movements={movements}
            customers={customers}
            waitlist={waitlist}
            showPrices={showPrices}
            sendBusinessName={sendBusinessName}
            onToggleSendBusinessName={() => setSendBusinessNameSetting(!sendBusinessName)}
            onUpdateCustomer={updateCustomer}
            onDeleteCustomer={deleteCustomer}
            onRestoreCustomerData={restoreCustomerData}
            onImportCustomers={importCustomers}
            onMergeCustomers={mergeCustomers}
            openCustomer={customerToOpen}
            onOpenCustomerConsumed={() => setCustomerToOpen(null)}
          />
        )}

        {view === "config" && (
          <Settings
            topSlot={(
              <BackupCard
                storageProtected={storageProtected}
                lastBackupAt={lastBackupAt}
                reminderDays={BACKUP_REMINDER_DAYS}
                movementsCount={movements.length}
                customersCount={customers.length}
                onShare={handleShareBackup}
                onDownload={() => { downloadBackup(currentPersistedState); markBackupDone(); }}
                onImport={() => fileInputRef.current?.click()}
                autoCopyAt={autoCopyAt}
                onRestoreCopy={restorePreviousCopy}
              />
            )}
            cloudSlot={<CloudCard cloud={cloud} billToCloud={billToCloud} onBillToCloudChange={setBillToCloudSetting} messageToBilling={messageToBilling} onMessageToBillingChange={setMessageToBillingSetting} />}
            whatsappPhone={whatsappPhone}
            onWhatsappPhoneChange={(next) => {
              setWhatsappPhone(next);
              persist({ ...currentPersistedState, whatsappPhone: next });
            }}
            whatsappContactName={whatsappContactName}
            onWhatsappContactNameChange={(next) => {
              setWhatsappContactName(next);
              persist({ ...currentPersistedState, whatsappContactName: next });
            }}
            supervisorPhone={supervisorPhone}
            onSupervisorPhoneChange={(next) => {
              setSupervisorPhone(next);
              persist({ ...currentPersistedState, supervisorPhone: next });
            }}
            supervisorContactName={supervisorContactName}
            onSupervisorContactNameChange={(next) => {
              setSupervisorContactName(next);
              persist({ ...currentPersistedState, supervisorContactName: next });
            }}
            cierreVentasHour={cierreVentasHour}
            onCierreVentasHourChange={(next) => {
              setCierreVentasHour(next);
              persist({ ...currentPersistedState, cierreVentasHour: next });
            }}
            senderName={senderName}
            sendSenderName={sendSenderName}
            onSenderSettingsChange={(nextSenderName, nextSendSenderName) => {
              setSenderName(nextSenderName);
              setSendSenderName(nextSendSenderName);
              persist({ ...currentPersistedState, senderName: nextSenderName, sendSenderName: nextSendSenderName });
            }}
            theme={theme}
            onToggleTheme={toggleTheme}
            showPrices={showPrices}
            onToggleShowPrices={() => {
              const next = !showPrices;
              setShowPrices(next);
              persist({ ...currentPersistedState, showPrices: next });
            }}
            commissionPercent={commissionPercent}
            hlGoal={hlGoal}
            sendBusinessName={sendBusinessName}
            showRecommendations={showRecommendations}
            onShowRecommendationsChange={setShowRecommendationsSetting}
            showPortalCheck={showPortalCheck}
            onShowPortalCheckChange={setShowPortalCheckSetting}
            productFormats={productFormats}
            products={products}
            onSaveProductFormat={saveProductFormat}
            onDeleteProductFormat={deleteProductFormat}
            onEditProductFormat={editProductFormat}
          />
        )}
        </div>

        {pendingImport && (() => {
          const importedMovements = pendingImport.movements || [];
          const importedProducts = pendingImport.products || [];
          const latestDate = importedMovements.reduce((max, m) => (m.date && m.date > max ? m.date : max), "");
          return (
            <Banner
              variant="warning"
              style={{ marginTop: 20 }}
              actions={[
                { label: "Sí, reemplazar", kind: "primary", onClick: confirmImport },
                { label: "Cancelar", kind: "secondary", onClick: () => setPendingImport(null) },
              ]}
            >
              <div style={{ marginBottom: 6 }}>
                Vas a reemplazar TODOS los datos actuales con el archivo importado. Esta acción no se puede deshacer.
              </div>
              <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                El archivo trae: {importedProducts.length} producto{importedProducts.length === 1 ? "" : "s"}, {importedMovements.length} movimiento{importedMovements.length === 1 ? "" : "s"}
                {latestDate ? `, el más reciente del ${formatDate(latestDate)}` : ""}.
              </div>
            </Banner>
          );
        })()}

        <div style={{ marginTop: 20, display: view === "config" ? "none" : "flex", justifyContent: "center", gap: 8 }}>
          <button
            onClick={() => { downloadBackup(currentPersistedState); markBackupDone(); }}
            style={{
              display: "flex", alignItems: "center", gap: 6,
              background: "transparent", border: "1px solid var(--border-strong)", color: "var(--text-muted)",
              borderRadius: 7, padding: "7px 12px", fontSize: 12, cursor: "pointer",
            }}
          >
            <Download size={13} /> Exportar datos
          </button>
          <button
            onClick={() => fileInputRef.current?.click()}
            style={{
              display: "flex", alignItems: "center", gap: 6,
              background: "transparent", border: "1px solid var(--border-strong)", color: "var(--text-muted)",
              borderRadius: 7, padding: "7px 12px", fontSize: 12, cursor: "pointer",
            }}
          >
            <Upload size={13} /> Importar datos
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json"
            onChange={handleImportFileChange}
            style={{ display: "none" }}
          />
        </div>

        <div style={{ marginTop: 10, fontSize: 11.5, color: "var(--text-faint-2)", textAlign: "center" }}>
          {saveState === "saving" ? "Guardando…" : saveState === "saved" ? "Guardado ✓" : "Los datos se guardan automáticamente en este dispositivo"}
        </div>
      </div>
    </div>
  );
}
