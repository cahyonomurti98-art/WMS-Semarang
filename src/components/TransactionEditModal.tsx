import {
  AlertCircle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Lock,
  Save,
  X,
} from 'lucide-react';
import React, { useMemo, useState } from 'react';
import {
  updateInboundTransaction,
  updateOutboundTransaction,
} from '../services/wmsService';
import {
  INBOUND_GOODS_OWNERS,
  KG_PER_ZAK,
  LIMITS,
  OUTBOUND_GOODS_OWNERS,
  WAREHOUSE_DEFINITIONS,
  WAREHOUSE_MAP,
  getPalletType,
  getWarehouseDisplayName,
  getWarehouseFromRack,
  sanitizeCode,
  zakToKg,
  type GoodsOwner,
  type Movement,
  type PalletType,
  type Product,
  type StockBatch,
  type WarehouseCode,
} from '../types/wms';
import { formatNumber } from '../utils/fifo';
import { ProductSearchCombobox } from './ProductSearchCombobox';

interface TransactionEditModalProps {
  ownerId: string;
  operatorName: string;
  movement: Movement;
  products: Product[];
  batches: StockBatch[];
  movements: Movement[];
  onClose: () => void;
  onSuccess: (msg: string) => void;
}

function toDateAndTimeInputs(ms: number): { date: string; time: string } {
  const d = new Date(ms || Date.now());
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

export function TransactionEditModal({
  ownerId,
  operatorName,
  movement,
  products,
  batches,
  movements,
  onClose,
  onSuccess,
}: TransactionEditModalProps) {
  const isInbound = movement.type === 'IN';
  const linkedBatch = useMemo(
    () => batches.find((b) => b.id === movement.batchId),
    [batches, movement.batchId]
  );

  const hasOtherMovements = useMemo(
    () => movements.some((m) => m.batchId === movement.batchId && m.id !== movement.id),
    [movements, movement.batchId, movement.id]
  );

  const initialDateTime = useMemo(
    () => toDateAndTimeInputs(movement.occurredAtMs),
    [movement.occurredAtMs]
  );

  // Common state
  const [inputUnitMode, setInputUnitMode] = useState<'zak' | 'kg'>('zak');
  const [rawQty, setRawQty] = useState(String(movement.quantity));
  const [txDate, setTxDate] = useState(initialDateTime.date);
  const [txTime, setTxTime] = useState(initialDateTime.time);
  const [goodsOwner, setGoodsOwner] = useState<'' | GoodsOwner>(
    movement.goodsOwner ?? linkedBatch?.goodsOwner ?? ''
  );
  const [notes, setNotes] = useState(movement.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Inbound-specific state
  const [productId, setProductId] = useState(movement.productId);
  const [batchCode, setBatchCode] = useState(linkedBatch?.batchCode ?? movement.batchCode);
  const [warehouse, setWarehouse] = useState<WarehouseCode>(
    (getWarehouseFromRack(linkedBatch?.rackCode ?? movement.rackCode) ?? movement.warehouse) as WarehouseCode
  );
  const [rackCode, setRackCode] = useState(linkedBatch?.rackCode ?? movement.rackCode);
  const [palletType, setPalletType] = useState<PalletType>(
    getPalletType(linkedBatch?.palletType)
  );
  const [supplier, setSupplier] = useState(
    linkedBatch?.supplier ?? (movement.counterparty === 'Pemasok Umum' ? '' : movement.counterparty)
  );
  const [sageTransactionNo, setSageTransactionNo] = useState(
    movement.sageTransactionNo ?? linkedBatch?.sageTransactionNo ?? ''
  );

  // Outbound-specific state
  const [recipient, setRecipient] = useState(movement.counterparty ?? '');
  const [doNumber, setDoNumber] = useState(movement.doNumber ?? '');

  const racksForWarehouse = useMemo(
    () => WAREHOUSE_MAP[warehouse]?.racks ?? WAREHOUSE_DEFINITIONS[0].racks,
    [warehouse]
  );

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === productId) ?? null,
    [products, productId]
  );

  const numericRaw = Number(rawQty) || 0;
  const kgRemainder = inputUnitMode === 'kg' && numericRaw > 0 ? numericRaw % KG_PER_ZAK : 0;
  const qtyInZak =
    inputUnitMode === 'zak'
      ? Math.max(0, Math.round(numericRaw))
      : Math.max(0, Math.floor(numericRaw / KG_PER_ZAK));

  // Stock calculations for preview & validation
  const minInboundZak = useMemo(() => {
    if (!isInbound || !linkedBatch) return 1;
    const used = Math.max(0, linkedBatch.initialQty - linkedBatch.remainingQty);
    return Math.max(1, used);
  }, [isInbound, linkedBatch]);

  const maxOutboundZak = useMemo(() => {
    if (isInbound || !linkedBatch) return Number.MAX_SAFE_INTEGER;
    return linkedBatch.remainingQty + movement.quantity;
  }, [isInbound, linkedBatch, movement.quantity]);

  const projectedRemainingAfterEdit = useMemo(() => {
    if (!linkedBatch) return null;
    const delta = qtyInZak - movement.quantity;
    if (isInbound) {
      return linkedBatch.remainingQty + delta;
    }
    return linkedBatch.remainingQty - delta;
  }, [linkedBatch, qtyInZak, movement.quantity, isInbound]);

  const handleWarehouseChange = (nextWh: WarehouseCode) => {
    setWarehouse(nextWh);
    const nextRacks = WAREHOUSE_MAP[nextWh]?.racks ?? [];
    if (!nextRacks.includes(rackCode) && nextRacks.length > 0) {
      setRackCode(nextRacks[0]);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (inputUnitMode === 'kg' && kgRemainder !== 0) {
      setError(`Berat harus kelipatan ${KG_PER_ZAK} kg (1 zak = ${KG_PER_ZAK} kg).`);
      return;
    }
    if (!Number.isFinite(qtyInZak) || qtyInZak <= 0) {
      setError('Jumlah harus lebih dari 0 zak.');
      return;
    }
    if (!txDate) {
      setError('Pilih tanggal transaksi terlebih dahulu.');
      return;
    }

    const [y, m, day] = txDate.split('-').map(Number);
    const [hh, mm] = (txTime || '09:00').split(':').map(Number);
    const nextOccurredAtMs = new Date(y, m - 1, day, hh || 0, mm || 0, 0, 0).getTime();

    if (!Number.isFinite(nextOccurredAtMs) || nextOccurredAtMs <= 0) {
      setError('Format tanggal atau jam transaksi tidak valid.');
      return;
    }

    setSaving(true);
    try {
      if (isInbound) {
        if (!selectedProduct) {
          setError('Pilih barang (SKU) terlebih dahulu.');
          setSaving(false);
          return;
        }
        const cleanLot = sanitizeCode(batchCode, LIMITS.BATCH_CODE_MAX);
        if (cleanLot.length < 2) {
          setError('No. Lot minimal 2 karakter (huruf kapital, angka, - atau _).');
          setSaving(false);
          return;
        }
        if (linkedBatch && qtyInZak < minInboundZak) {
          setError(
            `Jumlah masuk minimal ${formatNumber(minInboundZak)} zak karena sebagian stok batch ini sudah keluar.`
          );
          setSaving(false);
          return;
        }

        await updateInboundTransaction({
          ownerId,
          operatorName,
          movement,
          product: selectedProduct,
          batchCode: cleanLot,
          rackCode,
          palletType,
          quantity: qtyInZak,
          supplier,
          occurredAtMs: nextOccurredAtMs,
          notes,
          sageTransactionNo,
          goodsOwner: goodsOwner || undefined,
        });

        onSuccess(
          `Transaksi barang masuk (${selectedProduct.sku} · ${formatNumber(qtyInZak)} zak) berhasil diperbarui.`
        );
      } else {
        if (linkedBatch && qtyInZak > maxOutboundZak) {
          setError(
            `Stok batch ${linkedBatch.batchCode} tidak mencukupi (maksimal ${formatNumber(maxOutboundZak)} zak).`
          );
          setSaving(false);
          return;
        }

        await updateOutboundTransaction({
          ownerId,
          operatorName,
          movement,
          quantity: qtyInZak,
          recipient,
          occurredAtMs: nextOccurredAtMs,
          doNumber,
          goodsOwner: goodsOwner || undefined,
          notes,
        });

        onSuccess(
          `Transaksi barang keluar (${movement.sku} · ${formatNumber(qtyInZak)} zak) berhasil diperbarui.`
        );
      }

      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan perubahan transaksi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full shadow-xl overflow-hidden my-auto">
        {/* Header */}
        <div
          className={`px-6 py-4 flex items-center justify-between gap-4 border-b ${
            isInbound
              ? 'bg-emerald-50/70 border-emerald-100'
              : 'bg-rose-50/70 border-rose-100'
          }`}
        >
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                isInbound
                  ? 'bg-emerald-600 text-white'
                  : 'bg-rose-600 text-white'
              }`}
            >
              {isInbound ? (
                <ArrowDownToLine className="w-5 h-5" />
              ) : (
                <ArrowUpFromLine className="w-5 h-5" />
              )}
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {isInbound ? 'Edit Transaksi Barang Masuk' : 'Edit Transaksi Barang Keluar'}
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Perbaiki kesalahan input data &amp; sinkronkan stok batch otomatis
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-white/70 transition-colors"
            aria-label="Tutup modal edit"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[82vh] overflow-y-auto">
          {error && (
            <div className="p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {!linkedBatch && (
            <div className="p-3 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl">
              Data batch stok tidak ditemukan di daftar aktif. Beberapa informasi stok mungkin tidak dapat disesuaikan.
            </div>
          )}

          {isInbound ? (
            <>
              {hasOtherMovements && (
                <div className="p-3 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-2">
                  <Lock className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  <span>
                    Batch ini sudah memiliki transaksi keluar atau pindah lokasi. Kode SKU, No. Lot, dan Lokasi dikunci agar riwayat stok tetap konsisten; Anda masih dapat mengedit Jumlah (min. {formatNumber(minInboundZak)} zak), Tanggal, Pallet, Pemasok, Kepemilikan, No. Sage, dan Catatan.
                  </span>
                </div>
              )}

              {/* SKU */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Barang (SKU) *
                </label>
                {hasOtherMovements ? (
                  <div className="px-3.5 py-2.5 text-sm bg-slate-100 border border-slate-200 rounded-xl text-slate-700 font-medium">
                    <span className="font-mono font-bold text-slate-900">{movement.sku}</span> ·{' '}
                    {movement.productName}
                  </div>
                ) : (
                  <ProductSearchCombobox
                    accent="emerald"
                    value={productId}
                    onChange={(id) => setProductId(id)}
                    placeholder="Ketik kode SKU atau nama bahan..."
                    emptyText="Bahan tidak ditemukan."
                    options={products.map((p) => ({
                      id: p.id,
                      sku: p.sku,
                      name: p.name,
                      grade: p.grade?.trim() || undefined,
                      subtitle: p.supplier?.trim() ? `Pemasok: ${p.supplier.trim()}` : undefined,
                    }))}
                  />
                )}
              </div>

              {/* No. Lot + Lokasi */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">No. Lot *</span>
                  <input
                    type="text"
                    required
                    disabled={hasOtherMovements}
                    value={batchCode}
                    onChange={(e) => setBatchCode(e.target.value.toUpperCase())}
                    maxLength={LIMITS.BATCH_CODE_MAX}
                    className={`w-full px-3 py-2 text-sm font-mono border rounded-xl focus:outline-none ${
                      hasOtherMovements
                        ? 'bg-slate-100 border-slate-200 text-slate-600 cursor-not-allowed'
                        : 'border-slate-300 focus:border-emerald-600'
                    }`}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">Zona / Gudang *</span>
                  <select
                    disabled={hasOtherMovements}
                    value={warehouse}
                    onChange={(e) => handleWarehouseChange(e.target.value as WarehouseCode)}
                    className={`w-full px-3 py-2 text-sm border rounded-xl focus:outline-none ${
                      hasOtherMovements
                        ? 'bg-slate-100 border-slate-200 text-slate-600 cursor-not-allowed'
                        : 'bg-white border-slate-300 focus:border-emerald-600'
                    }`}
                  >
                    {WAREHOUSE_DEFINITIONS.map((w) => (
                      <option key={w.code} value={w.code}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">Lokasi Pallet *</span>
                  <select
                    disabled={hasOtherMovements}
                    value={rackCode}
                    onChange={(e) => setRackCode(e.target.value)}
                    className={`w-full px-3 py-2 text-sm font-mono font-semibold border rounded-xl focus:outline-none ${
                      hasOtherMovements
                        ? 'bg-slate-100 border-slate-200 text-slate-600 cursor-not-allowed'
                        : 'bg-white border-slate-300 focus:border-emerald-600'
                    }`}
                  >
                    {racksForWarehouse.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Susunan Pallet + Kepemilikan */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <span className="block text-xs font-semibold text-slate-700">
                    Susunan Pallet *
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {(['curah', 'palletan'] as const).map((pt) => (
                      <button
                        key={pt}
                        type="button"
                        onClick={() => setPalletType(pt)}
                        className={`px-3 py-2 text-xs font-semibold rounded-xl border transition-colors ${
                          palletType === pt
                            ? 'bg-emerald-600 border-emerald-700 text-white'
                            : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {pt === 'curah' ? 'Curah' : 'Palletan'}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">Kepemilikan Barang</span>
                  <select
                    value={goodsOwner}
                    onChange={(e) => setGoodsOwner(e.target.value as '' | GoodsOwner)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-emerald-600"
                  >
                    {!goodsOwner && <option value="">— Belum Diatur —</option>}
                    {INBOUND_GOODS_OWNERS.map((owner) => (
                      <option key={owner} value={owner}>
                        {owner}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </>
          ) : (
            /* Outbound summary card */
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <p className="text-slate-500">Barang</p>
                <p className="font-semibold text-slate-900 mt-0.5">{movement.productName}</p>
                <p className="font-mono text-slate-500">{movement.sku}</p>
              </div>
              <div>
                <p className="text-slate-500">Lot &amp; Lokasi Ambil</p>
                <p className="font-mono font-semibold text-slate-900 mt-0.5">
                  {movement.batchCode}
                </p>
                <p className="text-slate-600">
                  {movement.rackCode} · {getWarehouseDisplayName(movement.warehouse)}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Batas Maks. Edit Jumlah</p>
                <p className="font-mono font-bold text-rose-700 mt-0.5 tabular-nums">
                  {linkedBatch ? `${formatNumber(maxOutboundZak)} zak` : '—'}
                </p>
                {linkedBatch && (
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    Sisa di rak saat ini: {formatNumber(linkedBatch.remainingQty)} zak
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Quantity + Unit toggle + Date & Time */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
            <div className="sm:col-span-6 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700">
                  Jumlah {isInbound ? 'Masuk' : 'Keluar'} *
                </span>
                <div className="inline-flex p-0.5 bg-slate-100 rounded-lg text-[11px]">
                  <button
                    type="button"
                    onClick={() => {
                      if (inputUnitMode === 'kg' && qtyInZak > 0) setRawQty(String(qtyInZak));
                      setInputUnitMode('zak');
                    }}
                    className={`px-2 py-0.5 rounded-md font-semibold ${
                      inputUnitMode === 'zak'
                        ? isInbound
                          ? 'bg-emerald-600 text-white'
                          : 'bg-rose-600 text-white'
                        : 'text-slate-600'
                    }`}
                  >
                    Zak
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (inputUnitMode === 'zak' && qtyInZak > 0)
                        setRawQty(String(zakToKg(qtyInZak)));
                      setInputUnitMode('kg');
                    }}
                    className={`px-2 py-0.5 rounded-md font-semibold ${
                      inputUnitMode === 'kg'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600'
                    }`}
                  >
                    Kg
                  </button>
                </div>
              </div>
              <input
                type="number"
                min={1}
                step={inputUnitMode === 'kg' ? KG_PER_ZAK : 1}
                required
                value={rawQty}
                onChange={(e) => setRawQty(e.target.value)}
                className={`w-full px-3.5 py-2 text-sm font-mono font-bold border rounded-xl focus:outline-none tabular-nums ${
                  isInbound
                    ? 'border-slate-300 focus:border-emerald-600'
                    : 'border-slate-300 focus:border-rose-600'
                }`}
              />
              <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                = {formatNumber(qtyInZak)} zak ({formatNumber(zakToKg(qtyInZak))} kg)
                {projectedRemainingAfterEdit !== null && (
                  <span className="ml-1.5 text-slate-700 font-semibold">
                    · Sisa batch: {formatNumber(Math.max(0, projectedRemainingAfterEdit))} zak
                  </span>
                )}
              </p>
            </div>

            <label className="sm:col-span-3 block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">Tanggal *</span>
              <input
                type="date"
                required
                value={txDate}
                onChange={(e) => setTxDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-slate-600"
              />
            </label>

            <label className="sm:col-span-3 block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">Jam</span>
              <input
                type="time"
                value={txTime}
                onChange={(e) => setTxTime(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-slate-600"
              />
            </label>
          </div>

          {isInbound ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-slate-700">
                  Pemasok / Asal Barang
                </span>
                <input
                  type="text"
                  value={supplier}
                  onChange={(e) => setSupplier(e.target.value)}
                  maxLength={LIMITS.SUPPLIER_MAX}
                  placeholder="Nama pemasok"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-emerald-600"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-slate-700">No. Transaksi Sage</span>
                <input
                  type="text"
                  value={sageTransactionNo}
                  onChange={(e) => setSageTransactionNo(e.target.value)}
                  maxLength={LIMITS.SAGE_NO_MAX}
                  placeholder="Opsional"
                  className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-xl focus:outline-none focus:border-emerald-600"
                />
              </label>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-slate-700">Nama Customer *</span>
                <input
                  type="text"
                  required
                  value={recipient}
                  onChange={(e) => setRecipient(e.target.value)}
                  maxLength={LIMITS.SUPPLIER_MAX}
                  placeholder="Nama penerima / customer"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-rose-600"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-slate-700">No. DO</span>
                <input
                  type="text"
                  value={doNumber}
                  onChange={(e) => setDoNumber(e.target.value)}
                  maxLength={LIMITS.DO_NO_MAX}
                  placeholder="Opsional"
                  className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-xl focus:outline-none focus:border-rose-600"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-slate-700">Kepemilikan Barang</span>
                <select
                  value={goodsOwner}
                  onChange={(e) => setGoodsOwner(e.target.value as '' | GoodsOwner)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-rose-600"
                >
                  {!goodsOwner && <option value="">— Belum Diatur —</option>}
                  {OUTBOUND_GOODS_OWNERS.map((owner) => (
                    <option key={owner} value={owner}>
                      {owner}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}

          {/* Notes */}
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">
              {isInbound ? 'PO / SJ & Catatan' : 'Catatan & Info Pengiriman'}
            </span>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={LIMITS.NOTES_MAX}
              placeholder="Catatan transaksi..."
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-slate-600 resize-none"
            />
          </label>

          {/* Actions */}
          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-xl hover:bg-slate-50 transition-colors"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className={`inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white rounded-xl transition-colors disabled:opacity-60 ${
                isInbound
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-rose-600 hover:bg-rose-700'
              }`}
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Menyimpan...' : 'Simpan Perubahan'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
