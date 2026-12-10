import {
  AlertCircle,
  ArrowUpFromLine,
  CheckCircle2,
  ClipboardList,
  MapPin,
  Package,
  Pencil,
  RotateCcw,
  Scale,
  Truck,
} from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { ProductSearchCombobox } from './ProductSearchCombobox';
import {
  KG_PER_ZAK,
  LIMITS,
  OUTBOUND_GOODS_OWNERS,
  getWarehouseDisplayName,
  isHoldWarehouse,
  zakToKg,
  type GoodsOwner,
  type Movement,
  type Product,
  type StockBatch,
} from '../types/wms';
import {
  calculateFifoAllocation,
  formatDateOnly,
  formatDateTime,
  formatNumber,
  getAgeInDays,
  sortBatchesFifo,
} from '../utils/fifo';
import { recordFifoOutbound } from '../services/wmsService';

interface OutboundPageViewProps {
  ownerId: string;
  operatorName: string;
  products: Product[];
  batches: StockBatch[];
  movements: Movement[];
  defaultProductId?: string;
  onSuccess: (msg: string) => void;
  onOpenInbound: () => void;
  onOpenMap: () => void;
  onTrackBatch: (batchCode: string) => void;
  onEditTransaction?: (movement: Movement) => void;
}

export function OutboundPageView({
  ownerId,
  operatorName,
  products,
  batches,
  movements,
  defaultProductId,
  onSuccess,
  onOpenInbound,
  onOpenMap,
  onTrackBatch,
  onEditTransaction,
}: OutboundPageViewProps) {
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
    defaultProductId || productsWithStock[0]?.product.id || ''
  );
  const [inputUnitMode, setInputUnitMode] = useState<'zak' | 'kg'>('zak');
  const [rawQty, setRawQty] = useState('');
  const [goodsOwner, setGoodsOwner] = useState<GoodsOwner>('Bukit');
  const [customerName, setCustomerName] = useState('');
  const [doNumber, setDoNumber] = useState('');
  const [transporterName, setTransporterName] = useState('');
  const [driverName, setDriverName] = useState('');
  const [vehicleNo, setVehicleNo] = useState('');

  // Mode pengambilan: otomatis FIFO (default) atau Request Lokasi
  const [pickMode, setPickMode] = useState<'fifo' | 'request'>('fifo');
  const [requestedRacks, setRequestedRacks] = useState<string[]>([]);
  const [fallbackFifoForRemainder, setFallbackFifoForRemainder] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSaved, setLastSaved] = useState(false);

  useEffect(() => {
    if (defaultProductId) {
      setProductId(defaultProductId);
    }
  }, [defaultProductId]);

  const activeProductId = productsWithStock.some((x) => x.product.id === productId)
    ? productId
    : productsWithStock[0]?.product.id ?? '';
  const selectedEntry = productsWithStock.find((x) => x.product.id === activeProductId);

  const numericRaw = Number(rawQty) || 0;
  const kgRemainder = inputUnitMode === 'kg' && numericRaw > 0 ? numericRaw % KG_PER_ZAK : 0;
  const reqQty =
    inputUnitMode === 'zak'
      ? Math.max(0, Math.round(numericRaw))
      : Math.max(0, Math.floor(numericRaw / KG_PER_ZAK));

  const productActiveBatches = useMemo(() => {
    return sortBatchesFifo(
      batches.filter(
        (b) =>
          b.productId === activeProductId &&
          b.status === 'active' &&
          b.remainingQty > 0 &&
          (includeHoldZones || !isHoldWarehouse(b.warehouse))
      )
    );
  }, [batches, activeProductId, includeHoldZones]);

  // Daftar lokasi unik yang memiliki stok aktif untuk bahan terpilih (diurutkan sesuai FIFO pertama)
  const availableRacksForProduct = useMemo(() => {
    const map = new Map<
      string,
      {
        rackCode: string;
        warehouse: StockBatch['warehouse'];
        totalZak: number;
        oldestMs: number;
        fifoRank: number;
        batchCount: number;
      }
    >();
    productActiveBatches.forEach((b, idx) => {
      const existing = map.get(b.rackCode);
      if (existing) {
        existing.totalZak += b.remainingQty;
        existing.batchCount += 1;
      } else {
        map.set(b.rackCode, {
          rackCode: b.rackCode,
          warehouse: b.warehouse,
          totalZak: b.remainingQty,
          oldestMs: b.receivedAtMs,
          fifoRank: idx + 1,
          batchCount: 1,
        });
      }
    });
    return Array.from(map.values());
  }, [productActiveBatches]);

  // Pastikan requestedRacks hanya berisi lokasi yang masih memiliki stok aktif
  const validRequestedRacks = useMemo(() => {
    const validSet = new Set(availableRacksForProduct.map((r) => r.rackCode));
    return requestedRacks.filter((r) => validSet.has(r));
  }, [requestedRacks, availableRacksForProduct]);

  const requestedRacksSet = useMemo(() => new Set(validRequestedRacks), [validRequestedRacks]);

  // Hitung alokasi: FIFO penuh ATAU prioritas lokasi yang di-request
  const allocation = useMemo(() => {
    if (pickMode !== 'request' || validRequestedRacks.length === 0) {
      return calculateFifoAllocation(productActiveBatches, reqQty);
    }

    // Susun batch sesuai urutan lokasi yang dipilih user (di dalam lokasi tetap urutan FIFO)
    const prioritized: StockBatch[] = [];
    for (const rCode of validRequestedRacks) {
      for (const b of productActiveBatches) {
        if (b.rackCode === rCode) prioritized.push(b);
      }
    }

    if (fallbackFifoForRemainder) {
      for (const b of productActiveBatches) {
        if (!requestedRacksSet.has(b.rackCode)) prioritized.push(b);
      }
    }

    const totalAvailable = prioritized.reduce((s, b) => s + b.remainingQty, 0);
    const fifoIndexMap = new Map<string, number>();
    productActiveBatches.forEach((b, idx) => fifoIndexMap.set(b.id, idx + 1));

    const lines = [];
    let remainingToTake = Math.max(0, reqQty);
    for (const batch of prioritized) {
      if (remainingToTake <= 0) break;
      const takeQty = Math.min(batch.remainingQty, remainingToTake);
      lines.push({
        batch,
        takeQty,
        remainingAfter: batch.remainingQty - takeQty,
        fifoRank: fifoIndexMap.get(batch.id) ?? 1,
      });
      remainingToTake -= takeQty;
    }

    return {
      lines,
      totalAllocated: reqQty - remainingToTake,
      shortfall: remainingToTake,
      totalAvailable,
    };
  }, [
    pickMode,
    validRequestedRacks,
    requestedRacksSet,
    fallbackFifoForRemainder,
    productActiveBatches,
    reqQty,
  ]);

  const totalProductStock = useMemo(
    () => productActiveBatches.reduce((s, b) => s + b.remainingQty, 0),
    [productActiveBatches]
  );

  const toggleRequestedRack = (rackCode: string) => {
    setPickMode('request');
    setRequestedRacks((prev) =>
      prev.includes(rackCode) ? prev.filter((r) => r !== rackCode) : [...prev, rackCode]
    );
  };

  const holdStockCount = useMemo(
    () =>
      batches
        .filter((b) => b.status === 'active' && b.remainingQty > 0 && isHoldWarehouse(b.warehouse))
        .reduce((s, b) => s + b.remainingQty, 0),
    [batches]
  );

  const recentOutbound = useMemo(
    () => movements.filter((m) => m.type === 'OUT').slice(0, 12),
    [movements]
  );

  const gradeByProductId = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of products) {
      const g = p.grade?.trim();
      if (g) map.set(p.id, g);
    }
    return map;
  }, [products]);

  const todayOutboundStats = useMemo(() => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    let zak = 0;
    let count = 0;
    for (const m of movements) {
      if (m.type === 'OUT' && m.occurredAtMs >= start) {
        zak += m.quantity;
        count += 1;
      }
    }
    return { zak, kg: zakToKg(zak), count };
  }, [movements]);

  const requestMissingSelection = pickMode === 'request' && validRequestedRacks.length === 0;

  const canSubmit =
    Boolean(selectedEntry) &&
    !requestMissingSelection &&
    kgRemainder === 0 &&
    reqQty > 0 &&
    allocation.shortfall === 0 &&
    allocation.lines.length > 0;

  const setQuickZak = (zakVal: number) => {
    const capped = Math.min(zakVal, allocation.totalAvailable);
    setRawQty(inputUnitMode === 'zak' ? String(capped) : String(zakToKg(capped)));
  };

  const handleReset = () => {
    setRawQty('');
    setDoNumber('');
    setTransporterName('');
    setDriverName('');
    setVehicleNo('');
    setPickMode('fifo');
    setRequestedRacks([]);
    setFallbackFifoForRemainder(false);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLastSaved(false);
    if (!canSubmit || !selectedEntry) return;

    const combinedNotes = [
      doNumber.trim() ? `DO: ${doNumber.trim()}` : '',
      transporterName.trim() ? `Angkutan: ${transporterName.trim()}` : '',
      driverName.trim() ? `Sopir: ${driverName.trim()}` : '',
      vehicleNo.trim() ? `No. Mobil: ${vehicleNo.trim().toUpperCase()}` : '',
      pickMode === 'request' && validRequestedRacks.length > 0
        ? `Req Lokasi: ${validRequestedRacks.join(', ')}`
        : '',
    ]
      .filter(Boolean)
      .join(' · ')
      .slice(0, LIMITS.NOTES_MAX);

    setSaving(true);
    try {
      await recordFifoOutbound({
        ownerId,
        operatorName,
        allocations: allocation.lines,
        recipient: customerName,
        notes: combinedNotes,
        doNumber: doNumber.trim(),
        goodsOwner,
      });
      setLastSaved(true);
      const modeLabel =
        pickMode === 'request' && validRequestedRacks.length > 0
          ? `Request (${validRequestedRacks.join(', ')})`
          : 'FIFO';
      onSuccess(
        `Pengeluaran ${modeLabel} (${goodsOwner}) ${formatNumber(reqQty)} zak (${formatNumber(
          zakToKg(reqQty)
        )} kg, ${allocation.lines.length} lokasi) berhasil.`
      );
      setRawQty('');
      setDoNumber('');
      setTransporterName('');
      setDriverName('');
      setVehicleNo('');
      setRequestedRacks([]);
      setFallbackFifoForRemainder(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses barang keluar.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Rose / Crimson Hero Header Banner */}
      <div className="bg-gradient-to-r from-rose-700 via-rose-600 to-orange-600 rounded-2xl p-6 text-white flex flex-col lg:flex-row lg:items-center justify-between gap-5 shadow-sm">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-xl bg-white/15 backdrop-blur-xs border border-white/20 flex items-center justify-center shrink-0">
            <ArrowUpFromLine className="w-6 h-6 text-white" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Barang Keluar</h1>
            <p className="text-sm text-rose-50/90 mt-1">
              Sistem otomatis memotong batch paling lama terlebih dahulu (First-In, First-Out) &amp; membuat daftar ambil pallet
            </p>
          </div>
        </div>

        <div className="flex items-center gap-6 lg:border-l lg:border-white/20 lg:pl-6 tabular-nums">
          <div>
            <p className="text-xs text-rose-100">Keluar Hari Ini</p>
            <p className="text-xl font-bold font-mono mt-0.5">
              -{formatNumber(todayOutboundStats.zak)}{' '}
              <span className="text-xs font-sans font-medium text-rose-100">zak</span>
            </p>
            <p className="text-[11px] font-mono text-rose-100/90">
              {formatNumber(todayOutboundStats.kg)} kg · {todayOutboundStats.count} transaksi
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenMap}
            className="px-3.5 py-2 text-xs font-semibold bg-white text-rose-800 hover:bg-rose-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Lihat Denah
          </button>
        </div>
      </div>

      {/* Main 2-Column Workspace */}
      {productsWithStock.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl py-14 px-6 text-center space-y-4 shadow-xs">
          <p className="text-base font-bold text-slate-900">
            Belum ada stok aktif yang dapat dikeluarkan
          </p>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Catat barang masuk ke Gudang A–H terlebih dahulu untuk melakukan pengeluaran FIFO otomatis.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={onOpenInbound}
              className="px-4 py-2.5 text-sm font-semibold bg-emerald-600 text-white rounded-xl hover:bg-emerald-700 transition-colors"
            >
              Ke Menu Barang Masuk
            </button>
            {holdStockCount > 0 && (
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 px-3 py-2 bg-slate-100 rounded-xl cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeHoldZones}
                  onChange={(e) => setIncludeHoldZones(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>
                  Sertakan Karantina / Perbaikan ({formatNumber(holdStockCount)} zak)
                </span>
              </label>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left: Outbound Form */}
          <form
            onSubmit={handleSubmit}
            className="xl:col-span-6 bg-white border border-slate-200 rounded-2xl p-6 space-y-5 shadow-xs"
          >
            <div className="pb-4 border-b border-slate-100">
              <h2 className="text-base font-bold text-slate-900">
                Formulir Pengeluaran Barang FIFO
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Masukkan jumlah zak atau kg (kelipatan {KG_PER_ZAK} kg), sistem memilih lokasi terlama otomatis
              </p>
            </div>

            {error && (
              <div className="p-3.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {lastSaved && !error && (
              <div className="p-3.5 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 font-medium">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  Pengeluaran barang selesai &amp; status denah diperbarui.
                </span>
                <button
                  type="button"
                  onClick={onOpenMap}
                  className="text-emerald-700 hover:underline font-semibold whitespace-nowrap"
                >
                  Cek Denah
                </button>
              </div>
            )}

            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-slate-700">
                Pilih Bahan (SKU) *
              </span>
              <ProductSearchCombobox
                accent="rose"
                value={activeProductId}
                onChange={(id) => {
                  setProductId(id);
                  setRawQty('');
                  setRequestedRacks([]);
                  setFallbackFifoForRemainder(false);
                  setError(null);
                }}
                placeholder="Ketik kode SKU, nama bahan, atau grade..."
                emptyText="Bahan dengan stok aktif tidak ditemukan."
                options={productsWithStock.map(({ product, total }) => ({
                  id: product.id,
                  sku: product.sku,
                  name: product.name,
                  grade: product.grade?.trim() || undefined,
                  subtitle: product.supplier?.trim() ? `Pemasok: ${product.supplier.trim()}` : undefined,
                  badge: `${formatNumber(total)} zak (${formatNumber(zakToKg(total))} kg)`,
                }))}
              />
              {selectedEntry && (
                <div className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl bg-amber-50/80 border border-amber-200/80 text-xs">
                  <span className="font-semibold text-amber-900">Grade Bahan</span>
                  {selectedEntry.product.grade?.trim() ? (
                    <span className="px-2.5 py-0.5 rounded-md bg-amber-600 text-white font-bold">
                      {selectedEntry.product.grade.trim()}
                    </span>
                  ) : (
                    <span className="text-amber-700/80 italic">Belum diatur</span>
                  )}
                </div>
              )}
            </div>

            {/* Mode Pengambilan: Otomatis FIFO atau Request Lokasi */}
            <div className="space-y-2.5 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <MapPin className="w-3.5 h-3.5 text-rose-600" />
                  <span>Pengambilan Lokasi</span>
                </span>
                <div className="inline-flex items-center p-0.5 bg-white border border-slate-200 rounded-lg text-xs self-start">
                  <button
                    type="button"
                    onClick={() => {
                      setPickMode('fifo');
                      setRequestedRacks([]);
                      setFallbackFifoForRemainder(false);
                    }}
                    className={`px-3 py-1 rounded-md font-semibold transition-colors ${
                      pickMode === 'fifo'
                        ? 'bg-rose-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Otomatis FIFO
                  </button>
                  <button
                    type="button"
                    onClick={() => setPickMode('request')}
                    className={`px-3 py-1 rounded-md font-semibold transition-colors ${
                      pickMode === 'request'
                        ? 'bg-amber-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Request Lokasi
                  </button>
                </div>
              </div>

              {pickMode === 'request' && (
                <div className="space-y-2.5 pt-1">
                  <p className="text-[11px] text-slate-600">
                    Pilih satu atau beberapa lokasi pallet yang diminta (urutan klik = urutan ambil):
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {availableRacksForProduct.map((r) => {
                      const orderIdx = validRequestedRacks.indexOf(r.rackCode);
                      const isPicked = orderIdx !== -1;
                      return (
                        <button
                          key={r.rackCode}
                          type="button"
                          onClick={() => toggleRequestedRack(r.rackCode)}
                          className={`px-2.5 py-1.5 rounded-lg border text-xs font-mono transition-all flex items-center gap-1.5 tabular-nums ${
                            isPicked
                              ? 'bg-amber-600 border-amber-700 text-white font-bold shadow-xs'
                              : 'bg-white border-slate-200 text-slate-700 hover:border-amber-400 hover:bg-amber-50'
                          }`}
                        >
                          {isPicked && (
                            <span className="text-[10px] bg-white/25 px-1 rounded">
                              {orderIdx + 1}
                            </span>
                          )}
                          <span>{r.rackCode}</span>
                          <span className={`text-[10px] ${isPicked ? 'text-amber-100' : 'text-slate-400'}`}>
                            {formatNumber(r.totalZak)} zak
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {validRequestedRacks.length === 0 ? (
                    <p className="text-[11px] text-amber-800 font-medium">
                      Pilih minimal 1 lokasi di atas, atau kembalikan ke Otomatis FIFO.
                    </p>
                  ) : (
                    <label className="flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer pt-0.5">
                      <input
                        type="checkbox"
                        checked={fallbackFifoForRemainder}
                        onChange={(e) => setFallbackFifoForRemainder(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      <span>
                        Jika stok lokasi request kurang, ambil sisa otomatis sesuai urutan FIFO
                      </span>
                    </label>
                  )}
                </div>
              )}
            </div>

            {holdStockCount > 0 && (
              <label className="flex items-center gap-2.5 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeHoldZones}
                  onChange={(e) => setIncludeHoldZones(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>
                  Sertakan zona Karantina / Perbaikan ({formatNumber(holdStockCount)} zak tersedia)
                </span>
              </label>
            )}

            {/* Quantity with larger colored Zak / Kg toggle */}
            <div className="space-y-3">
              <span className="text-xs font-semibold text-slate-700 block">
                Satuan &amp; Jumlah Keluar ({inputUnitMode === 'zak' ? 'Zak' : 'Kg'}) *
              </span>

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    if (inputUnitMode === 'kg' && reqQty > 0) setRawQty(String(reqQty));
                    setInputUnitMode('zak');
                  }}
                  className={`flex items-center gap-3 px-4 py-3 rounded-xl border text-left transition-all ${
                    inputUnitMode === 'zak'
                      ? 'bg-rose-600 border-rose-700 text-white shadow-sm ring-2 ring-rose-200'
                      : 'bg-rose-50/70 border-rose-200 text-rose-900 hover:bg-rose-100/80 hover:border-rose-300'
                  }`}
                >
                  <span
                    className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                      inputUnitMode === 'zak'
                        ? 'bg-white/20 text-white'
                        : 'bg-rose-100 text-rose-700'
                    }`}
                  >
                    <Package className="w-4.5 h-4.5" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-bold leading-tight">Input Zak</span>
                    <span
                      className={`block text-[11px] font-mono tabular-nums mt-0.5 ${
                        inputUnitMode === 'zak' ? 'text-rose-100' : 'text-rose-700/80'
                      }`}
                    >
                      1 zak = {KG_PER_ZAK} kg
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (inputUnitMode === 'zak' && reqQty > 0)
                      setRawQty(String(zakToKg(reqQty)));
                    setInputUnitMode('kg');
                  }}
                  className={`flex items-center gap-3 px-4 py-3 rounded-xl border text-left transition-all ${
                    inputUnitMode === 'kg'
                      ? 'bg-blue-600 border-blue-700 text-white shadow-sm ring-2 ring-blue-200'
                      : 'bg-blue-50/70 border-blue-200 text-blue-900 hover:bg-blue-100/80 hover:border-blue-300'
                  }`}
                >
                  <span
                    className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                      inputUnitMode === 'kg'
                        ? 'bg-white/20 text-white'
                        : 'bg-blue-100 text-blue-700'
                    }`}
                  >
                    <Scale className="w-4.5 h-4.5" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-bold leading-tight">Input Kg</span>
                    <span
                      className={`block text-[11px] font-mono tabular-nums mt-0.5 ${
                        inputUnitMode === 'kg' ? 'text-blue-100' : 'text-blue-700/80'
                      }`}
                    >
                      Kelipatan {KG_PER_ZAK} kg
                    </span>
                  </span>
                </button>
              </div>

              <div className="relative flex items-center">
                <input
                  type="number"
                  required
                  min={inputUnitMode === 'zak' ? 1 : KG_PER_ZAK}
                  max={
                    inputUnitMode === 'zak'
                      ? allocation.totalAvailable
                      : zakToKg(allocation.totalAvailable)
                  }
                  step={inputUnitMode === 'zak' ? 1 : KG_PER_ZAK}
                  value={rawQty}
                  onChange={(e) => setRawQty(e.target.value)}
                  placeholder={`Maks. ${formatNumber(
                    inputUnitMode === 'zak'
                      ? allocation.totalAvailable
                      : zakToKg(allocation.totalAvailable)
                  )} ${inputUnitMode}`}
                  className={`w-full pl-4 pr-36 py-3.5 text-lg font-mono font-bold tabular-nums rounded-xl border-2 focus:outline-none focus:bg-white transition-all ${
                    inputUnitMode === 'zak'
                      ? 'bg-rose-50/35 border-rose-300 text-rose-950 placeholder:text-rose-700/40 focus:border-rose-600 focus:ring-2 focus:ring-rose-100'
                      : 'bg-blue-50/35 border-blue-300 text-blue-950 placeholder:text-blue-700/40 focus:border-blue-600 focus:ring-2 focus:ring-blue-100'
                  }`}
                />
                <div className="absolute right-2.5 flex items-center gap-2 pointer-events-none">
                  {reqQty > 0 && kgRemainder === 0 && (
                    <span className="text-xs font-mono font-medium text-slate-500 tabular-nums hidden sm:inline">
                      ={' '}
                      {inputUnitMode === 'zak'
                        ? `${formatNumber(zakToKg(reqQty))} kg`
                        : `${formatNumber(reqQty)} zak`}
                    </span>
                  )}
                  <span
                    className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold uppercase tracking-wide ${
                      inputUnitMode === 'zak'
                        ? 'bg-rose-600 text-white'
                        : 'bg-blue-600 text-white'
                    }`}
                  >
                    {inputUnitMode === 'zak' ? 'ZAK' : 'KG'}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {[10, 25, 50, allocation.totalAvailable]
                  .filter((v, i, arr) => v > 0 && v <= allocation.totalAvailable && arr.indexOf(v) === i)
                  .map((presetZak) => (
                    <button
                      key={presetZak}
                      type="button"
                      onClick={() => setQuickZak(presetZak)}
                      className={`px-3 py-1.5 text-xs font-mono font-medium rounded-lg transition-colors tabular-nums ${
                        presetZak === allocation.totalAvailable
                          ? 'bg-rose-100 hover:bg-rose-200 text-rose-900'
                          : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                      }`}
                    >
                      {presetZak === allocation.totalAvailable
                        ? `Semua (${formatNumber(presetZak)} zak)`
                        : `${presetZak} zak`}
                    </button>
                  ))}
              </div>

              {reqQty > 0 && kgRemainder === 0 && (
                <p className="text-xs font-mono text-slate-600 tabular-nums">
                  Konversi: <strong className="text-rose-700">{formatNumber(reqQty)} zak</strong> ={' '}
                  <strong className="text-slate-900">{formatNumber(zakToKg(reqQty))} kg</strong>
                </p>
              )}
              {kgRemainder !== 0 && (
                <p className="text-xs text-red-700">
                  Berat harus kelipatan {KG_PER_ZAK} kg (kelebihan {kgRemainder} kg).
                </p>
              )}
            </div>

            {/* Kepemilikan Barang: Bukit, Alokasi, atau Tokoplas */}
            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-slate-700 block">
                Kepemilikan Barang *
              </span>
              <div className="grid grid-cols-3 gap-2.5">
                {OUTBOUND_GOODS_OWNERS.map((owner) => {
                  const active = goodsOwner === owner;
                  const activeCls =
                    owner === 'Bukit'
                      ? 'bg-sky-600 border-sky-700 text-white shadow-xs ring-2 ring-sky-200'
                      : owner === 'Alokasi'
                      ? 'bg-violet-600 border-violet-700 text-white shadow-xs ring-2 ring-violet-200'
                      : 'bg-amber-600 border-amber-700 text-white shadow-xs ring-2 ring-amber-200';
                  return (
                    <button
                      key={owner}
                      type="button"
                      onClick={() => setGoodsOwner(owner)}
                      className={`px-3 py-2.5 rounded-xl border text-center transition-all ${
                        active
                          ? activeCls
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <span className="block text-sm font-bold">{owner}</span>
                      <span
                        className={`block text-[10px] mt-0.5 ${
                          active ? 'text-white/85' : 'text-slate-400'
                        }`}
                      >
                        Barang {owner}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Data Customer & No. DO */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-slate-700">Nama Customer *</span>
                <input
                  type="text"
                  required
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Mis. PT Maju Jaya Bakery"
                  maxLength={LIMITS.SUPPLIER_MAX}
                  className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-rose-600"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-slate-700">No. DO</span>
                <input
                  type="text"
                  value={doNumber}
                  onChange={(e) => setDoNumber(e.target.value)}
                  placeholder="Mis. DO-2026-0042"
                  maxLength={50}
                  className="w-full px-3.5 py-2.5 text-sm font-mono bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-rose-600"
                />
              </label>
            </div>

            {/* Data Angkutan, Sopir & No. Mobil */}
            <div className="space-y-3 p-4 rounded-xl bg-slate-50/80 border border-slate-200">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <Truck className="w-3.5 h-3.5 text-rose-600" />
                <span>Informasi Pengiriman / Kendaraan</span>
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-600">Nama Angkutan</span>
                  <input
                    type="text"
                    value={transporterName}
                    onChange={(e) => setTransporterName(e.target.value)}
                    placeholder="Mis. Sinar Logistik"
                    maxLength={50}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-rose-600"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-600">Nama Sopir</span>
                  <input
                    type="text"
                    value={driverName}
                    onChange={(e) => setDriverName(e.target.value)}
                    placeholder="Mis. Budi Santoso"
                    maxLength={50}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-rose-600"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-600">No. Mobil</span>
                  <input
                    type="text"
                    value={vehicleNo}
                    onChange={(e) => setVehicleNo(e.target.value.toUpperCase())}
                    placeholder="Mis. B 9123 KXA"
                    maxLength={25}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-rose-600"
                  />
                </label>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 pt-4 border-t border-slate-100">
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Reset</span>
              </button>
              <button
                type="submit"
                disabled={!canSubmit || saving}
                className="inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold bg-rose-600 text-white rounded-xl hover:bg-rose-700 transition-colors shadow-xs disabled:opacity-50"
              >
                <ArrowUpFromLine className="w-4 h-4" />
                <span>
                  {saving
                    ? 'Memproses...'
                    : pickMode === 'request' && validRequestedRacks.length > 0
                    ? 'Konfirmasi Keluar (Request)'
                    : 'Konfirmasi Keluar FIFO'}
                </span>
              </button>
            </div>
          </form>

          {/* Right: Live FIFO Picking Ticket + Available Queue */}
          <div className="xl:col-span-6 space-y-5 xl:sticky xl:top-20">
            <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
              <div
                className={`px-5 py-4 border-b flex items-center justify-between gap-2 ${
                  pickMode === 'request' && validRequestedRacks.length > 0
                    ? 'bg-amber-50/80 border-amber-200'
                    : 'bg-rose-50/70 border-rose-100'
                }`}
              >
                <div className="flex items-center gap-2">
                  <ClipboardList
                    className={`w-4 h-4 ${
                      pickMode === 'request' && validRequestedRacks.length > 0
                        ? 'text-amber-700'
                        : 'text-rose-700'
                    }`}
                  />
                  <h3
                    className={`text-sm font-bold ${
                      pickMode === 'request' && validRequestedRacks.length > 0
                        ? 'text-amber-950'
                        : 'text-rose-950'
                    }`}
                  >
                    {pickMode === 'request' && validRequestedRacks.length > 0
                      ? 'Daftar Ambil Pallet (Request Lokasi)'
                      : 'Daftar Ambil Pallet (Urutan FIFO)'}
                  </h3>
                </div>
                <span className="font-mono text-xs font-semibold text-rose-800 tabular-nums">
                  Stok: {formatNumber(allocation.totalAvailable)} zak
                </span>
              </div>

              {requestMissingSelection ? (
                <div className="p-6 text-center space-y-1.5">
                  <p className="text-sm font-medium text-amber-800">
                    Pilih lokasi pallet yang diminta
                  </p>
                  <p className="text-xs text-slate-500">
                    Klik kode lokasi di formulir kiri atau langsung dari daftar antrean di bawah.
                  </p>
                </div>
              ) : reqQty <= 0 ? (
                <div className="p-6 text-center space-y-1.5">
                  <p className="text-sm font-medium text-slate-700">
                    Masukkan jumlah keluar di sebelah kiri
                  </p>
                  <p className="text-xs text-slate-500">
                    Daftar lokasi pallet yang harus diambil akan muncul otomatis{' '}
                    {pickMode === 'request' ? 'sesuai lokasi request.' : 'mulai dari lot paling lama.'}
                  </p>
                </div>
              ) : allocation.shortfall > 0 ? (
                <div className="p-5 bg-red-50 text-xs text-red-800 space-y-2">
                  <p className="font-semibold">
                    {pickMode === 'request' && !fallbackFifoForRemainder
                      ? 'Stok di lokasi request tidak mencukupi'
                      : 'Stok tidak mencukupi'}
                  </p>
                  <p className="tabular-nums">
                    Kurang{' '}
                    <strong className="font-mono">
                      {formatNumber(allocation.shortfall)} zak (
                      {formatNumber(zakToKg(allocation.shortfall))} kg)
                    </strong>{' '}
                    dari stok tersedia ({formatNumber(allocation.totalAvailable)} zak).
                  </p>
                  {pickMode === 'request' &&
                    !fallbackFifoForRemainder &&
                    totalProductStock >= reqQty && (
                      <button
                        type="button"
                        onClick={() => setFallbackFifoForRemainder(true)}
                        className="px-3 py-1.5 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-lg transition-colors"
                      >
                        Ambil sisa dari urutan FIFO otomatis
                      </button>
                    )}
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {allocation.lines.map((line) => {
                    const isReqPick =
                      pickMode === 'request' && requestedRacksSet.has(line.batch.rackCode);
                    return (
                    <div
                      key={line.batch.id}
                      className="px-5 py-3.5 flex items-center justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs font-mono">
                          {isReqPick ? (
                            <span className="font-bold text-amber-700">REQ</span>
                          ) : (
                            <span className="font-bold text-rose-700">FIFO #{line.fifoRank}</span>
                          )}
                          <span className="text-slate-300">·</span>
                          <span className="font-bold text-slate-900">
                            Lokasi {line.batch.rackCode}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span className="text-slate-500 truncate">{line.batch.batchCode}</span>
                        </div>
                        <p className="text-xs text-slate-500 mt-1 tabular-nums">
                          Masuk {formatDateOnly(line.batch.receivedAtMs)} (
                          {getAgeInDays(line.batch.receivedAtMs)} hr) · Sisa setelah ambil:{' '}
                          <strong className="font-mono text-slate-800">
                            {formatNumber(line.remainingAfter)} zak
                          </strong>{' '}
                          <span
                            className={
                              line.remainingAfter === 0
                                ? 'text-emerald-700 font-medium'
                                : 'text-amber-700 font-medium'
                            }
                          >
                            ({line.remainingAfter === 0 ? 'jadi Hijau' : 'jadi Kuning'})
                          </span>
                        </p>
                      </div>
                      <div className="text-right font-mono tabular-nums shrink-0">
                        <p className="text-sm font-bold text-rose-700">
                          -{formatNumber(line.takeQty)} zak
                        </p>
                        <p className="text-[11px] text-slate-500">
                          -{formatNumber(zakToKg(line.takeQty))} kg
                        </p>
                      </div>
                    </div>
                    );
                  })}
                  <div className="px-5 py-3 bg-slate-50 flex items-center justify-between text-xs font-mono tabular-nums">
                    <span className="font-sans font-semibold text-slate-700">
                      Total Diambil ({allocation.lines.length} lokasi)
                    </span>
                    <span className="font-bold text-rose-700">
                      -{formatNumber(reqQty)} zak ({formatNumber(zakToKg(reqQty))} kg)
                    </span>
                  </div>
                </div>
              )}
            </section>

            {/* Available FIFO Queue for selected product */}
            <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                  <h3 className="text-xs font-semibold text-slate-600">
                    Antrean Lot Aktif — {selectedEntry?.product.name} ({productActiveBatches.length})
                  </h3>
                  {selectedEntry?.product.grade?.trim() && (
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                      {selectedEntry.product.grade.trim()}
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-slate-400 shrink-0">Klik baris untuk request lokasi</span>
              </div>
              <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
                {productActiveBatches.map((b, idx) => {
                  const isReq = pickMode === 'request' && requestedRacksSet.has(b.rackCode);
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => toggleRequestedRack(b.rackCode)}
                      className={`w-full text-left py-2 px-2 rounded-lg flex items-center justify-between gap-3 text-xs tabular-nums transition-colors ${
                        isReq ? 'bg-amber-50 text-amber-950' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0 font-mono">
                        <span
                          className={`font-bold ${
                            isReq
                              ? 'text-amber-700'
                              : idx === 0
                              ? 'text-rose-700'
                              : 'text-slate-500'
                          }`}
                        >
                          #{idx + 1}
                        </span>{' '}
                        <span className="font-semibold text-slate-900">{b.rackCode}</span>{' '}
                        <span className="text-slate-400">· {b.batchCode}</span>
                        {isReq && (
                          <span className="ml-1.5 text-[10px] font-sans font-semibold text-amber-700">
                            (Request)
                          </span>
                        )}
                        <span className="block font-sans text-[11px] text-slate-500">
                          {getWarehouseDisplayName(b.warehouse)} · Masuk{' '}
                          {formatDateOnly(b.receivedAtMs)}
                        </span>
                      </div>
                      <div className="text-right font-mono shrink-0">
                        <p className="font-semibold text-slate-900">
                          {formatNumber(b.remainingQty)} zak
                        </p>
                        <p className="text-[10px] text-slate-400">
                          {formatNumber(zakToKg(b.remainingQty))} kg
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* Recent Outbound History */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">
            Riwayat Barang Keluar Terbaru ({recentOutbound.length})
          </h2>
          <span className="text-xs text-slate-500">Terekam otomatis dengan urutan FIFO</span>
        </div>
        {recentOutbound.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-500">
            Belum ada transaksi barang keluar yang tercatat.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-5">Waktu &amp; Pemilik</th>
                  <th className="py-2.5 px-5">Bahan &amp; Lot</th>
                  <th className="py-2.5 px-5">Lokasi Ambil</th>
                  <th className="py-2.5 px-5 text-right">Jumlah Keluar</th>
                  <th className="py-2.5 px-5">Nama Customer</th>
                  <th className="py-2.5 px-5">No. DO &amp; Pengiriman</th>
                  {onEditTransaction && <th className="py-2.5 px-5 text-right">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {recentOutbound.map((m) => (
                  <tr key={m.id} className="hover:bg-rose-50/30 transition-colors">
                    <td className="py-2.5 px-5 whitespace-nowrap">
                      <p className="text-xs font-medium text-slate-800 tabular-nums">
                        {formatDateTime(m.occurredAtMs)}
                      </p>
                      {m.goodsOwner && (
                        <span
                          className={`mt-1 inline-block text-[10px] font-bold px-1.5 py-0.5 rounded ${
                            m.goodsOwner === 'Bukit'
                              ? 'bg-sky-50 text-sky-800 border border-sky-200'
                              : m.goodsOwner === 'Alokasi'
                              ? 'bg-violet-50 text-violet-800 border border-violet-200'
                              : 'bg-amber-50 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {m.goodsOwner}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="font-medium text-slate-900">{m.productName}</p>
                        {gradeByProductId.get(m.productId) && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                            {gradeByProductId.get(m.productId)}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => onTrackBatch(m.batchCode)}
                        className="text-xs font-mono text-rose-700 hover:underline"
                      >
                        {m.batchCode}
                      </button>
                    </td>
                    <td className="py-2.5 px-5 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                      {m.rackCode}
                      <span className="font-sans font-normal text-slate-400 ml-1.5">
                        {getWarehouseDisplayName(m.warehouse)}
                      </span>
                    </td>
                    <td className="py-2.5 px-5 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                      <span className="font-bold text-rose-700">
                        -{formatNumber(m.quantity)} zak
                      </span>
                      <span className="block text-[11px] text-slate-400">
                        {formatNumber(zakToKg(m.quantity))} kg
                      </span>
                    </td>
                    <td className="py-2.5 px-5 text-xs text-slate-700 font-medium truncate max-w-[160px]">
                      {m.counterparty || '—'}
                    </td>
                    <td
                      className="py-2.5 px-5 text-xs text-slate-500 truncate max-w-[260px]"
                      title={m.notes || ''}
                    >
                      {m.notes || '—'}
                    </td>
                    {onEditTransaction && (
                      <td className="py-2.5 px-5 text-right whitespace-nowrap">
                        {!m.referenceNo.startsWith('OPN-') ? (
                          <button
                            type="button"
                            onClick={() => onEditTransaction(m)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Edit</span>
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">Opname</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
