import { AlertCircle, X } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import {
  COMMON_CATEGORIES,
  DEFAULT_UNIT,
  KG_PER_ZAK,
  PALLET_CAPACITY,
  PALLET_LABELS,
  WAREHOUSE_DEFINITIONS,
  WAREHOUSE_MAP,
  type PalletType,
  type Product,
  type StockBatch,
  type WarehouseCode,
} from '../types/wms';
import {
  calculateFifoAllocation,
  formatDateOnly,
  formatDecimal,
  formatNumber,
  generateBatchCode,
  getPalletCapacity,
  getPalletType,
  getSlotStatus,
  getWarehouseDisplayName,
  getWarehouseFromRack,
  isHoldWarehouse,
  kgToZak,
  normalizeQty,
  toIsoDateInput,
  zakToKg,
} from './modalHelpers';
import {
  createProduct,
  recordFifoOutbound,
  recordInbound,
  recordInboundWithNewProduct,
  transferBatchRack,
  updateProduct,
} from '../services/wmsService';

function ModalShell({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/45 flex items-center justify-center p-2.5 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white border border-emerald-200 rounded-xl w-full max-w-lg my-auto overflow-hidden shadow-xl">
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-emerald-100 bg-emerald-50/70 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">{title}</h2>
            {subtitle && <p className="text-xs text-slate-600 mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-emerald-900 rounded-md hover:bg-emerald-100"
            aria-label="Tutup dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 sm:p-5 max-h-[85dvh] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

/* ==================== 1. PRODUCT (SKU) MODAL ==================== */
export function ProductModal({
  ownerId,
  product,
  existingSkus,
  onClose,
  onSuccess,
}: {
  ownerId: string;
  product?: Product;
  existingSkus: string[];
  onClose: () => void;
  onSuccess: (msg: string) => void;
}) {
  const isEdit = Boolean(product);
  const [sku, setSku] = useState(product?.sku ?? '');
  const [name, setName] = useState(product?.name ?? '');
  const [grade, setGrade] = useState(product?.grade ?? '');
  const [category, setCategory] = useState(product?.category ?? COMMON_CATEGORIES[0]);
  const [palletType, setPalletType] = useState<PalletType>(getPalletType(product?.palletType));
  const [minStock, setMinStock] = useState(String(product?.minStock ?? 50));
  const [shelfLifeDays, setShelfLifeDays] = useState(String(product?.shelfLifeDays ?? 0));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const minStockNum = Math.max(0, Math.round(Number(minStock) || 0));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!isEdit) {
      const normalized = sku.trim().toUpperCase();
      if (existingSkus.includes(normalized)) {
        setError(`Kode SKU "${normalized}" sudah terdaftar.`);
        return;
      }
    }

    setSaving(true);
    try {
      if (isEdit && product) {
        await updateProduct({
          productId: product.id,
          name,
          grade,
          category,
          unit: DEFAULT_UNIT,
          palletType,
          minStock: minStockNum,
          shelfLifeDays: Number(shelfLifeDays) || 0,
        });
        onSuccess(`SKU ${product.sku} berhasil diperbarui.`);
      } else {
        await createProduct({
          ownerId,
          sku,
          name,
          grade,
          category,
          unit: DEFAULT_UNIT,
          palletType,
          minStock: minStockNum,
          shelfLifeDays: Number(shelfLifeDays) || 0,
        });
        onSuccess(`SKU ${sku.trim().toUpperCase()} berhasil ditambahkan.`);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan SKU.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      title={isEdit ? 'Ubah Master SKU' : 'Tambah Master SKU Baru'}
      subtitle={`Standar berat: 1 zak = ${KG_PER_ZAK} kg · Curah 50 zak/plt · Palletan 55 zak/plt`}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">Kode SKU *</span>
            <input
              type="text"
              required
              disabled={isEdit}
              value={sku}
              onChange={(e) => setSku(e.target.value.toUpperCase())}
              placeholder="Mis. TPG-PRO-25"
              maxLength={40}
              className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600 disabled:opacity-60"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">Tipe Susunan Pallet *</span>
            <select
              value={palletType}
              onChange={(e) => setPalletType(e.target.value as PalletType)}
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
            >
              <option value="curah">{PALLET_LABELS.curah}</option>
              <option value="palletan">{PALLET_LABELS.palletan}</option>
            </select>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <label className="block space-y-1 sm:col-span-2">
            <span className="text-xs font-medium text-slate-700">Nama Barang *</span>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Mis. Tepung Terigu Protein Tinggi"
              maxLength={120}
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">Grade</span>
            <input
              type="text"
              value={grade}
              onChange={(e) => setGrade(e.target.value)}
              placeholder="Mis. Grade A / R1"
              maxLength={50}
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">Kategori</span>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
            >
              {COMMON_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">Min. Stok (Zak)</span>
            <input
              type="number"
              min={0}
              value={minStock}
              onChange={(e) => setMinStock(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
            />
            <span className="text-[11px] font-mono text-slate-400 tabular-nums block">
              = {formatNumber(zakToKg(minStockNum))} kg
            </span>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">Umur Simpan (hr)</span>
            <input
              type="number"
              min={0}
              value={shelfLifeDays}
              onChange={(e) => setShelfLifeDays(e.target.value)}
              placeholder="0 = bebas"
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
            />
          </label>
        </div>

        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-3 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto px-4 py-2.5 min-h-[42px] text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving}
            className="w-full sm:w-auto px-4 py-2.5 min-h-[42px] text-sm font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-60"
          >
            {saving ? 'Menyimpan...' : isEdit ? 'Simpan Perubahan' : 'Simpan SKU'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

/* ==================== 2. INBOUND (BARANG MASUK) MODAL ==================== */
export function InboundModal({
  ownerId,
  operatorName,
  products,
  batches,
  existingSkus,
  defaultRackCode,
  onClose,
  onSuccess,
}: {
  ownerId: string;
  operatorName: string;
  products: Product[];
  batches: StockBatch[];
  existingSkus: string[];
  defaultRackCode?: string;
  onClose: () => void;
  onSuccess: (msg: string) => void;
}) {
  const initWh: WarehouseCode = (defaultRackCode && getWarehouseFromRack(defaultRackCode)) || 'A';
  const [mode, setMode] = useState<'existing' | 'new'>(products.length > 0 ? 'existing' : 'new');
  const [productId, setProductId] = useState(products[0]?.id ?? '');

  // Quick new SKU fields
  const [newSku, setNewSku] = useState('');
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState(COMMON_CATEGORIES[0]);
  const [newMinStock, setNewMinStock] = useState('50');

  const [palletType, setPalletType] = useState<PalletType>(
    getPalletType(products[0]?.palletType)
  );
  const [warehouse, setWarehouse] = useState<WarehouseCode>(initWh);
  const [rackCode, setRackCode] = useState(defaultRackCode || WAREHOUSE_MAP[initWh].racks[0]);
  const [inputUnitMode, setInputUnitMode] = useState<'zak' | 'kg'>('zak');
  const [rawQty, setRawQty] = useState('');
  const [batchCode, setBatchCode] = useState(() => generateBatchCode(products[0]?.sku ?? ''));
  const [receivedDate, setReceivedDate] = useState(() => toIsoDateInput(new Date()));
  const [expiryDate, setExpiryDate] = useState('');
  const [supplier, setSupplier] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedProduct = products.find((p) => p.id === productId);
  const racksForWarehouse = WAREHOUSE_MAP[warehouse].racks;
  const palletCap = PALLET_CAPACITY[palletType];

  const numericRaw = Number(rawQty) || 0;
  const qtyInZak =
    inputUnitMode === 'zak' ? normalizeQty(numericRaw) : kgToZak(numericRaw);

  const currentSlotBatches = useMemo(
    () => batches.filter((b) => b.status === 'active' && b.remainingQty > 0 && b.rackCode === rackCode),
    [batches, rackCode]
  );
  const currentSlot = useMemo(() => getSlotStatus(currentSlotBatches), [currentSlotBatches]);
  const projectedZak = normalizeQty(currentSlot.totalZak + Math.max(0, qtyInZak));
  const effectiveCap =
    currentSlot.status === 'empty'
      ? palletCap
      : Math.max(currentSlot.capacityZak, palletCap);
  const projectedState =
    projectedZak === 0 ? 'Kosong' : projectedZak >= effectiveCap ? 'Full (Merah)' : 'Sebagian (Kuning)';

  const handleProductChange = (newId: string) => {
    setProductId(newId);
    const prod = products.find((p) => p.id === newId);
    if (prod) {
      setBatchCode(generateBatchCode(prod.sku));
      setPalletType(getPalletType(prod.palletType));
      if (prod.shelfLifeDays > 0) {
        const exp = new Date(Date.now() + prod.shelfLifeDays * 86_400_000);
        setExpiryDate(toIsoDateInput(exp));
      } else {
        setExpiryDate('');
      }
    }
  };

  const handleWarehouseChange = (newWh: WarehouseCode) => {
    setWarehouse(newWh);
    setRackCode(WAREHOUSE_MAP[newWh].racks[0]);
  };

  const setQuickZak = (zakVal: number) => {
    setRawQty(inputUnitMode === 'zak' ? String(zakVal) : String(zakToKg(zakVal)));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!Number.isFinite(qtyInZak) || qtyInZak <= 0) {
      setError(
        `Masukkan jumlah barang masuk yang valid (> 0 ${inputUnitMode === 'zak' ? 'zak' : 'kg'}).`
      );
      return;
    }

    const now = new Date();
    const [y, m, d] = receivedDate.split('-').map(Number);
    const isToday = receivedDate === toIsoDateInput(now);
    const receivedAtMs = isToday
      ? now.getTime()
      : new Date(y, m - 1, d, 9, 0, 0).getTime();

    setSaving(true);
    try {
      if (mode === 'new') {
        const normalized = newSku.trim().toUpperCase();
        if (existingSkus.includes(normalized)) {
          setError(`Kode SKU "${normalized}" sudah ada. Silakan pilih di tab "Barang Terdaftar".`);
          setSaving(false);
          return;
        }
        await recordInboundWithNewProduct({
          ownerId,
          operatorName,
          sku: newSku,
          name: newName,
          category: newCategory,
          palletType,
          minStock: Number(newMinStock) || 0,
          shelfLifeDays: 0,
          rackCode,
          quantity: qtyInZak,
          batchCode,
          supplier,
          receivedAtMs,
          expiryDate,
          notes,
        });
        onSuccess(
          `SKU baru & stok masuk ${formatNumber(qtyInZak)} zak (${formatNumber(zakToKg(qtyInZak))} kg) ke ${rackCode} tersimpan.`
        );
      } else {
        if (!selectedProduct) {
          setError('Pilih barang (SKU) terlebih dahulu.');
          setSaving(false);
          return;
        }
        await recordInbound({
          ownerId,
          operatorName,
          product: selectedProduct,
          palletType,
          rackCode,
          quantity: qtyInZak,
          batchCode,
          supplier,
          receivedAtMs,
          expiryDate,
          notes,
        });
        onSuccess(
          `Barang masuk ${formatNumber(qtyInZak)} zak (${formatNumber(zakToKg(qtyInZak))} kg) ke ${rackCode} tercatat.`
        );
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mencatat barang masuk.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      title="Catat Barang Masuk"
      subtitle={`1 zak = ${KG_PER_ZAK} kg · Otomatis masuk antrean FIFO & memperbarui warna denah`}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {products.length > 0 && (
          <div className="grid grid-cols-2 gap-1 p-1 bg-emerald-100/70 rounded-lg">
            <button
              type="button"
              onClick={() => setMode('existing')}
              className={`py-1.5 text-xs font-semibold rounded-md transition-colors ${
                mode === 'existing'
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'text-emerald-900 hover:bg-white/60'
              }`}
            >
              Barang Terdaftar
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('new');
                setBatchCode(generateBatchCode(newSku));
              }}
              className={`py-1.5 text-xs font-semibold rounded-md transition-colors ${
                mode === 'new'
                  ? 'bg-yellow-400 text-emerald-950 shadow-xs'
                  : 'text-emerald-900 hover:bg-white/60'
              }`}
            >
              + Barang / SKU Baru
            </button>
          </div>
        )}

        {error && (
          <div className="p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {mode === 'existing' ? (
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">Pilih Barang (SKU) *</span>
            <select
              required
              value={productId}
              onChange={(e) => handleProductChange(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.sku} — {p.name} ({getPalletCapacity(p.palletType)} zak/plt)
                </option>
              ))}
            </select>
          </label>
        ) : (
          <div className="space-y-3 p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700">Kode SKU Baru *</span>
                <input
                  type="text"
                  required
                  value={newSku}
                  onChange={(e) => {
                    const v = e.target.value.toUpperCase();
                    setNewSku(v);
                    setBatchCode(generateBatchCode(v));
                  }}
                  placeholder="Mis. TPG-PRO-25"
                  maxLength={40}
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700">Kategori</span>
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
                >
                  {COMMON_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700">Nama Barang *</span>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Mis. Tepung Terigu Protein Tinggi"
                maxLength={120}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700">Min. Stok (Zak)</span>
              <input
                type="number"
                min={0}
                value={newMinStock}
                onChange={(e) => setNewMinStock(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
              />
            </label>
          </div>
        )}

        {/* Susunan Pallet selector */}
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-700 block">Jenis Susunan Pallet *</span>
          <div className="grid grid-cols-2 gap-2">
            {(['curah', 'palletan'] as const).map((pt) => {
              const active = palletType === pt;
              const cap = PALLET_CAPACITY[pt];
              return (
                <button
                  key={pt}
                  type="button"
                  onClick={() => setPalletType(pt)}
                  className={`px-3 py-2.5 text-left rounded-lg border transition-colors ${
                    active
                      ? 'bg-emerald-50 border-emerald-600 text-emerald-950'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-emerald-300'
                  }`}
                >
                  <p className="text-xs font-semibold capitalize">
                    {pt === 'curah' ? 'Barang Curah' : 'Barang Palletan'}
                  </p>
                  <p className="font-mono text-[11px] opacity-80 tabular-nums mt-0.5">
                    {cap} zak/plt · {formatNumber(zakToKg(cap))} kg
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Zone & Location */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">Zona / Gudang *</span>
            <select
              value={warehouse}
              onChange={(e) => handleWarehouseChange(e.target.value as WarehouseCode)}
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
            >
              {WAREHOUSE_DEFINITIONS.map((w) => (
                <option key={w.code} value={w.code}>
                  {w.name} ({w.zoneLabel})
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">Lokasi Pallet *</span>
            <select
              value={rackCode}
              onChange={(e) => setRackCode(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
            >
              {racksForWarehouse.map((r) => {
                const st = getSlotStatus(
                  batches.filter((b) => b.status === 'active' && b.remainingQty > 0 && b.rackCode === r)
                );
                const tag =
                  st.status === 'empty'
                    ? 'Kosong'
                    : st.status === 'full'
                    ? `Full ${formatNumber(st.totalZak)}/${st.capacityZak}`
                    : `${formatNumber(st.totalZak)}/${st.capacityZak} zak`;
                return (
                  <option key={r} value={r}>
                    {r} — {tag}
                  </option>
                );
              })}
            </select>
          </label>
        </div>

        {/* Quantity input with Zak / Kg toggle & quick-fill pallet buttons */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-700">
              Jumlah Masuk ({inputUnitMode === 'zak' ? 'Zak' : 'Kg'}) *
            </span>
            <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-md text-[11px]">
              <button
                type="button"
                onClick={() => {
                  if (inputUnitMode === 'kg' && qtyInZak > 0) setRawQty(String(qtyInZak));
                  setInputUnitMode('zak');
                }}
                className={`px-2 py-0.5 rounded font-semibold ${
                  inputUnitMode === 'zak' ? 'bg-emerald-700 text-white shadow-xs' : 'text-slate-600'
                }`}
              >
                Zak
              </button>
              <button
                type="button"
                onClick={() => {
                  if (inputUnitMode === 'zak' && qtyInZak > 0) setRawQty(String(zakToKg(qtyInZak)));
                  setInputUnitMode('kg');
                }}
                className={`px-2 py-0.5 rounded font-semibold ${
                  inputUnitMode === 'kg' ? 'bg-yellow-400 text-emerald-950 shadow-xs' : 'text-slate-600'
                }`}
              >
                Kg
              </button>
            </div>
          </div>

          <input
            type="number"
            inputMode="decimal"
            required
            min={0.01}
            step="any"
            value={rawQty}
            onChange={(e) => setRawQty(e.target.value)}
            placeholder={
              inputUnitMode === 'zak'
                ? `Mis. ${palletCap} (1 pallet penuh)`
                : `Mis. 10 atau ${zakToKg(palletCap)} kg (bisa < 25 kg)`
            }
            className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
          />

          <div className="flex flex-wrap items-center gap-1.5">
            {inputUnitMode === 'kg' ? (
              <>
                {[5, 10, 15, 25].map((presetKg) => (
                  <button
                    key={presetKg}
                    type="button"
                    onClick={() => setRawQty(String(presetKg))}
                    className="px-2.5 py-1 text-[11px] font-mono bg-yellow-50 hover:bg-yellow-100 text-amber-950 border border-yellow-200 rounded-md transition-colors tabular-nums"
                  >
                    {presetKg} kg
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setQuickZak(palletCap)}
                  className="px-2.5 py-1 text-[11px] font-mono bg-emerald-100 hover:bg-emerald-200 text-emerald-900 rounded-md transition-colors tabular-nums"
                >
                  1 Plt ({formatNumber(zakToKg(palletCap))} kg)
                </button>
              </>
            ) : (
              [10, 25, palletCap].map((presetZak) => (
                <button
                  key={presetZak}
                  type="button"
                  onClick={() => setQuickZak(presetZak)}
                  className="px-2.5 py-1 text-[11px] font-mono bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md transition-colors tabular-nums"
                >
                  {presetZak === palletCap ? `1 Plt Full (${palletCap} zak)` : `${presetZak} zak`}
                </button>
              ))
            )}
            {currentSlot.status === 'partial' && currentSlot.remainingCapacityZak > 0 && (
              <button
                type="button"
                onClick={() => setQuickZak(currentSlot.remainingCapacityZak)}
                className="px-2.5 py-1 text-[11px] font-mono bg-amber-100 hover:bg-amber-200 text-amber-900 rounded-md transition-colors tabular-nums"
              >
                Penuhkan ({formatNumber(currentSlot.remainingCapacityZak)} zak)
              </button>
            )}
          </div>

          <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] font-mono text-slate-600 tabular-nums space-y-0.5">
            <div className="flex items-center justify-between">
              <span>Konversi:</span>
              <span className="font-semibold text-slate-900">
                {formatNumber(qtyInZak)} zak = {formatNumber(zakToKg(qtyInZak))} kg (
                {formatDecimal(qtyInZak / palletCap, 2)} pallet)
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>Status {rackCode} setelah masuk:</span>
              <span
                className={`font-semibold ${
                  projectedZak === 0
                    ? 'text-emerald-700'
                    : projectedZak >= effectiveCap
                    ? 'text-red-700'
                    : 'text-amber-700'
                }`}
              >
                {formatNumber(projectedZak)}/{effectiveCap} zak · {projectedState}
              </span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">Kode Batch / Lot *</span>
            <input
              type="text"
              required
              value={batchCode}
              onChange={(e) => setBatchCode(e.target.value.toUpperCase())}
              maxLength={50}
              className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">Pemasok / Asal</span>
            <input
              type="text"
              value={supplier}
              onChange={(e) => setSupplier(e.target.value)}
              placeholder="Mis. PT Sumber Makmur"
              maxLength={100}
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">Tanggal Terima *</span>
            <input
              type="date"
              required
              value={receivedDate}
              onChange={(e) => setReceivedDate(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">Kadaluarsa (Opsional)</span>
            <input
              type="date"
              value={expiryDate}
              onChange={(e) => setExpiryDate(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
            />
          </label>
        </div>

        <label className="block space-y-1">
          <span className="text-xs font-medium text-slate-700">Catatan</span>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="No. surat jalan / kondisi zak (opsional)"
            maxLength={240}
            className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
          />
        </label>

        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-3 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto px-4 py-2.5 min-h-[42px] text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving}
            className="w-full sm:w-auto px-4 py-2.5 min-h-[42px] text-sm font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-60"
          >
            {saving ? 'Menyimpan...' : 'Simpan Barang Masuk'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

/* ==================== 3. OUTBOUND FIFO MODAL ==================== */
export function OutboundFifoModal({
  ownerId,
  operatorName,
  products,
  batches,
  defaultProductId,
  onClose,
  onSuccess,
}: {
  ownerId: string;
  operatorName: string;
  products: Product[];
  batches: StockBatch[];
  defaultProductId?: string;
  onClose: () => void;
  onSuccess: (msg: string) => void;
}) {
  const [includeHoldZones, setIncludeHoldZones] = useState(false);

  const productsWithStock = useMemo(() => {
    const totals = new Map<string, number>();
    for (const b of batches) {
      if (b.status !== 'active' || b.remainingQty <= 0) continue;
      if (!includeHoldZones && isHoldWarehouse(b.warehouse)) continue;
      totals.set(b.productId, (totals.get(b.productId) ?? 0) + b.remainingQty);
    }
    return products
      .filter((p) => (totals.get(p.id) ?? 0) > 0)
      .map((p) => ({ product: p, total: totals.get(p.id) ?? 0 }));
  }, [products, batches, includeHoldZones]);

  const [productId, setProductId] = useState(
    defaultProductId && productsWithStock.some((x) => x.product.id === defaultProductId)
      ? defaultProductId
      : productsWithStock[0]?.product.id ?? ''
  );
  const [quantity, setQuantity] = useState('');
  const [recipient, setRecipient] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeProductId = productsWithStock.some((x) => x.product.id === productId)
    ? productId
    : productsWithStock[0]?.product.id ?? '';
  const selectedEntry = productsWithStock.find((x) => x.product.id === activeProductId);
  const reqQty = normalizeQty(Number(quantity) || 0);

  const allocation = useMemo(() => {
    const productBatches = batches.filter(
      (b) =>
        b.productId === activeProductId &&
        b.status === 'active' &&
        b.remainingQty > 0 &&
        (includeHoldZones || !isHoldWarehouse(b.warehouse))
    );
    return calculateFifoAllocation(productBatches, reqQty);
  }, [batches, activeProductId, reqQty, includeHoldZones]);

  const holdStockCount = useMemo(
    () =>
      batches
        .filter((b) => b.status === 'active' && b.remainingQty > 0 && isHoldWarehouse(b.warehouse))
        .reduce((s, b) => s + b.remainingQty, 0),
    [batches]
  );

  const canSubmit =
    Boolean(selectedEntry) && reqQty > 0 && allocation.shortfall === 0 && allocation.lines.length > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!canSubmit || !selectedEntry) return;

    setSaving(true);
    try {
      await recordFifoOutbound({
        ownerId,
        operatorName,
        allocations: allocation.lines,
        recipient,
        notes,
      });
      onSuccess(
        `Pengeluaran FIFO ${formatNumber(reqQty)} zak (${formatNumber(zakToKg(reqQty))} kg, ${allocation.lines.length} batch) berhasil.`
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses barang keluar FIFO.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      title="Keluarkan Barang Otomatis"
      subtitle={`Memotong batch paling lama terlebih dahulu · 1 zak = ${KG_PER_ZAK} kg`}
      onClose={onClose}
    >
      {productsWithStock.length === 0 ? (
        <div className="py-6 text-center space-y-3">
          <p className="text-sm font-medium text-slate-800">
            Tidak ada stok aktif tersedia di Gudang A–H
          </p>
          <p className="text-xs text-slate-500">
            Catat barang masuk terlebih dahulu atau pindahkan stok dari Karantina / Perbaikan.
          </p>
          {holdStockCount > 0 && (
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 pt-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includeHoldZones}
                onChange={(e) => setIncludeHoldZones(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Sertakan stok Karantina / Perbaikan ({formatNumber(holdStockCount)} zak)</span>
            </label>
          )}
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">Pilih Barang (SKU) *</span>
            <select
              value={activeProductId}
              onChange={(e) => {
                setProductId(e.target.value);
                setQuantity('');
              }}
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
            >
              {productsWithStock.map(({ product, total }) => (
                <option key={product.id} value={product.id}>
                  {product.sku} — {product.name} ({formatNumber(total)} zak / {formatNumber(zakToKg(total))} kg)
                </option>
              ))}
            </select>
          </label>

          {holdStockCount > 0 && (
            <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={includeHoldZones}
                onChange={(e) => setIncludeHoldZones(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Sertakan zona Karantina / Perbaikan (default hanya Gudang A–H)</span>
            </label>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700">Jumlah Keluar (Zak) *</span>
              <input
                type="number"
                inputMode="decimal"
                required
                min={0.01}
                max={allocation.totalAvailable}
                step="any"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder={`Maks. ${formatNumber(allocation.totalAvailable)} zak`}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
              />
              {reqQty > 0 && (
                <span className="text-[11px] font-mono text-slate-500 tabular-nums block">
                  = {formatNumber(zakToKg(reqQty))} kg
                </span>
              )}
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700">Penerima / Tujuan *</span>
              <input
                type="text"
                required
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                placeholder="Mis. Lini Produksi / Customer A"
                maxLength={100}
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">Catatan / No. DO</span>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Opsional"
              maxLength={240}
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
            />
          </label>

          {/* Live FIFO Picking List Preview */}
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">
                Pratinjau Daftar Ambil Pallet
              </span>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                Tersedia: {formatNumber(allocation.totalAvailable)} zak
              </span>
            </div>

            {reqQty <= 0 ? (
              <p className="p-3.5 text-xs text-slate-500">
                Masukkan jumlah keluar (zak) untuk melihat alokasi lokasi pallet otomatis dari batch terlama.
              </p>
            ) : allocation.shortfall > 0 ? (
              <p className="p-3.5 text-xs text-red-700 bg-red-50">
                Stok tidak mencukupi. Kurang{' '}
                <strong className="font-mono tabular-nums">
                  {formatNumber(allocation.shortfall)} zak ({formatNumber(zakToKg(allocation.shortfall))} kg)
                </strong>{' '}
                dari total stok aktif.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {allocation.lines.map((line) => (
                  <div
                    key={line.batch.id}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <p className="font-mono font-semibold text-slate-900">
                        FIFO #{line.fifoRank} · {line.batch.rackCode} ({line.batch.batchCode})
                      </p>
                      <p className="text-slate-500 mt-0.5 tabular-nums">
                        Masuk {formatDateOnly(line.batch.receivedAtMs)} · Sisa:{' '}
                        <span className="font-mono font-medium text-slate-700">
                          {formatNumber(line.remainingAfter)} zak
                        </span>
                        {line.remainingAfter === 0 ? ' (Kosong / Hijau)' : ' (Sebagian / Kuning)'}
                      </p>
                    </div>
                    <div className="text-right font-mono tabular-nums whitespace-nowrap">
                      <p className="font-bold text-red-700">-{formatNumber(line.takeQty)} zak</p>
                      <p className="text-[10px] text-slate-500">
                        -{formatNumber(zakToKg(line.takeQty))} kg
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="w-full sm:w-auto px-4 py-2.5 min-h-[42px] text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={!canSubmit || saving}
              className="w-full sm:w-auto px-4 py-2.5 min-h-[42px] text-sm font-bold bg-yellow-400 text-emerald-950 rounded-lg hover:bg-yellow-300 disabled:opacity-50"
            >
              {saving ? 'Memproses...' : 'Konfirmasi Keluar FIFO'}
            </button>
          </div>
        </form>
      )}
    </ModalShell>
  );
}

/* ==================== 4. TRANSFER LOCATION MODAL ==================== */
export function TransferModal({
  ownerId,
  operatorName,
  batch,
  defaultTargetZone,
  onClose,
  onSuccess,
}: {
  ownerId: string;
  operatorName: string;
  batch: StockBatch;
  defaultTargetZone?: WarehouseCode;
  onClose: () => void;
  onSuccess: (msg: string) => void;
}) {
  const initZone = defaultTargetZone ?? batch.warehouse;
  const [targetWarehouse, setTargetWarehouse] = useState<WarehouseCode>(initZone);
  const [targetRack, setTargetRack] = useState(() => {
    const firstAlt = WAREHOUSE_MAP[initZone].racks.find((r) => r !== batch.rackCode);
    return firstAlt ?? 'A1';
  });
  const [reason, setReason] = useState(() =>
    defaultTargetZone === 'KR'
      ? 'Dipindahkan ke Karantina untuk inspeksi QC'
      : defaultTargetZone === 'PB'
      ? 'Dipindahkan ke Perbaikan untuk re-pack zak'
      : ''
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const racksForWarehouse = WAREHOUSE_MAP[targetWarehouse].racks;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (targetRack === batch.rackCode) {
      setError('Pilih lokasi tujuan yang berbeda dari lokasi asal.');
      return;
    }

    setSaving(true);
    try {
      await transferBatchRack({
        ownerId,
        operatorName,
        batch,
        targetRackCode: targetRack,
        reason,
      });
      onSuccess(
        `Batch ${batch.batchCode} dipindahkan dari ${batch.rackCode} ke ${targetRack}.`
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memindahkan lokasi pallet.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      title="Pindah Lokasi Pallet (Transfer)"
      subtitle={`Memindahkan ${batch.batchCode} tanpa mengubah tanggal terima FIFO`}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1">
          <p className="font-semibold text-slate-900">{batch.productName}</p>
          <p className="font-mono text-slate-600 tabular-nums">
            Asal: <strong className="text-slate-900">{batch.rackCode}</strong> (
            {getWarehouseDisplayName(batch.warehouse)}) · {formatNumber(batch.remainingQty)} zak (
            {formatNumber(zakToKg(batch.remainingQty))} kg)
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">Zona / Gudang Tujuan *</span>
            <select
              value={targetWarehouse}
              onChange={(e) => {
                const nextWh = e.target.value as WarehouseCode;
                setTargetWarehouse(nextWh);
                const list = WAREHOUSE_MAP[nextWh].racks;
                setTargetRack(list.find((r) => r !== batch.rackCode) ?? list[0]);
              }}
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
            >
              {WAREHOUSE_DEFINITIONS.map((w) => (
                <option key={w.code} value={w.code}>
                  {w.name} ({w.zoneLabel})
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">Lokasi Tujuan *</span>
            <select
              value={targetRack}
              onChange={(e) => setTargetRack(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
            >
              {racksForWarehouse.map((r) => (
                <option key={r} value={r} disabled={r === batch.rackCode}>
                  {r} {r === batch.rackCode ? '(Saat ini)' : ''}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="block space-y-1">
          <span className="text-xs font-medium text-slate-700">Alasan Pemindahan</span>
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Mis. Lolos QC, re-pack selesai, atau penataan ulang"
            maxLength={100}
            className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
          />
        </label>

        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-3 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto px-4 py-2.5 min-h-[42px] text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving || targetRack === batch.rackCode}
            className="w-full sm:w-auto px-4 py-2.5 min-h-[42px] text-sm font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50"
          >
            {saving ? 'Memindahkan...' : `Pindah ke ${targetRack}`}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
