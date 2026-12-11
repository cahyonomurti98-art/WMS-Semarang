import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Layers,
  ScanSearch,
  Search,
  ShieldAlert,
  Wrench,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  getWarehouseDisplayName,
  zakToKg,
  type GoodsOwner,
  type Product,
  type StockBatch,
} from '../types/wms';
import { formatDateOnly, formatNumber, getAgeInDays, getExpiryInfo } from '../utils/fifo';

interface HoldZonesDetailPanelProps {
  products: Product[];
  batches: StockBatch[];
  defaultZoneFilter?: 'ALL' | 'KR' | 'PB';
  onSelectRack?: (rackCode: string) => void;
  onInboundToRack?: (rackCode: string) => void;
  onTransferBatch?: (batch: StockBatch) => void;
  onOutboundForProduct?: (productId: string) => void;
  onTrackBatch: (batchCode: string) => void;
}

function parseRackNumber(rackCode: string): number {
  const m = /[0-9]+$/.exec(rackCode);
  return m ? Number(m[0]) : 0;
}

function getOwnerBadgeClass(owner?: GoodsOwner): string {
  if (owner === 'Bukit') return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  if (owner === 'Alokasi') return 'bg-amber-50 text-amber-800 border-amber-200';
  if (owner === 'Tokoplas') return 'bg-lime-50 text-lime-800 border-lime-300';
  return 'bg-slate-50 text-slate-600 border-slate-200';
}

export function HoldZonesDetailPanel({
  products,
  batches,
  defaultZoneFilter = 'ALL',
  onSelectRack,
  onInboundToRack,
  onTransferBatch,
  onOutboundForProduct,
  onTrackBatch,
}: HoldZonesDetailPanelProps) {
  const [zoneTab, setZoneTab] = useState<'ALL' | 'KR' | 'PB'>(defaultZoneFilter);
  const [search, setSearch] = useState('');

  useEffect(() => {
    setZoneTab(defaultZoneFilter);
  }, [defaultZoneFilter]);

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const holdBatches = useMemo(() => {
    return batches
      .filter(
        (b) =>
          b.status === 'active' &&
          b.remainingQty > 0 &&
          (b.warehouse === 'KR' || b.warehouse === 'PB')
      )
      .sort((a, b) => {
        if (a.warehouse !== b.warehouse) return a.warehouse === 'KR' ? -1 : 1;
        const rDiff = parseRackNumber(a.rackCode) - parseRackNumber(b.rackCode);
        if (rDiff !== 0) return rDiff;
        if (a.receivedAtMs !== b.receivedAtMs) return a.receivedAtMs - b.receivedAtMs;
        return a.sku.localeCompare(b.sku, 'id');
      });
  }, [batches]);

  const summary = useMemo(() => {
    const buildStats = (wh: 'KR' | 'PB') => {
      const list = holdBatches.filter((b) => b.warehouse === wh);
      const skuSet = new Set(list.map((b) => b.sku));
      const rackSkuMap = new Map<string, { skus: Set<string>; zak: number }>();
      let totalZak = 0;

      for (const b of list) {
        totalZak += b.remainingQty;
        const entry = rackSkuMap.get(b.rackCode) ?? { skus: new Set<string>(), zak: 0 };
        entry.skus.add(b.sku);
        entry.zak += b.remainingQty;
        rackSkuMap.set(b.rackCode, entry);
      }

      const rackBreakdown = Array.from(rackSkuMap.entries())
        .map(([rackCode, info]) => ({
          rackCode,
          skuCount: info.skus.size,
          totalZak: info.zak,
        }))
        .sort((a, b) => parseRackNumber(a.rackCode) - parseRackNumber(b.rackCode));

      return {
        batchCount: list.length,
        skuCount: skuSet.size,
        totalZak,
        totalKg: zakToKg(totalZak),
        occupiedRacks: rackBreakdown.length,
        rackBreakdown,
      };
    };

    return {
      KR: buildStats('KR'),
      PB: buildStats('PB'),
    };
  }, [holdBatches]);

  const filteredBatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    return holdBatches.filter((b) => {
      if (zoneTab !== 'ALL' && b.warehouse !== zoneTab) return false;
      if (!q) return true;
      const grade = productById.get(b.productId)?.grade ?? '';
      return (
        b.rackCode.toLowerCase().includes(q) ||
        b.sku.toLowerCase().includes(q) ||
        b.productName.toLowerCase().includes(q) ||
        grade.toLowerCase().includes(q) ||
        b.batchCode.toLowerCase().includes(q) ||
        b.supplier.toLowerCase().includes(q) ||
        (b.goodsOwner ?? '').toLowerCase().includes(q) ||
        (b.sageTransactionNo ?? '').toLowerCase().includes(q) ||
        b.notes.toLowerCase().includes(q)
      );
    });
  }, [holdBatches, zoneTab, search, productById]);

  const filteredTotals = useMemo(() => {
    const skus = new Set(filteredBatches.map((b) => b.sku));
    const totalZak = filteredBatches.reduce((sum, b) => sum + b.remainingQty, 0);
    return {
      batchCount: filteredBatches.length,
      skuCount: skus.size,
      totalZak,
      totalKg: zakToKg(totalZak),
    };
  }, [filteredBatches]);

  return (
    <section className="wms-map-theme bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
      {/* Header */}
      <div className="px-4 sm:px-5 py-4 border-b border-emerald-100 bg-emerald-50/50 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-emerald-700 shrink-0" />
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              Rincian Lengkap Data Karantina &amp; Perbaikan
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Setiap lokasi Karantina (KR1–KR8) dan Perbaikan (PB1–PB8) dapat berisi beberapa SKU
            sekaligus. Semua batch dan rincian SKU ditampilkan di bawah ini.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex flex-wrap items-center gap-2">
          {onInboundToRack && (
            <>
              <button
                type="button"
                onClick={() => onInboundToRack('KR1')}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl sm:rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 text-xs font-semibold text-amber-800 hover:bg-amber-100 transition-colors"
              >
                <ArrowDownToLine className="w-3.5 h-3.5" />
                <span>Masuk Karantina</span>
              </button>
              <button
                type="button"
                onClick={() => onInboundToRack('PB1')}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl sm:rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 text-xs font-semibold text-rose-800 hover:bg-rose-100 transition-colors"
              >
                <ArrowDownToLine className="w-3.5 h-3.5" />
                <span>Masuk Perbaikan</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* 2 Zone Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-200 border-b border-slate-200">
        {/* Karantina Summary */}
        <div className="p-4 bg-amber-50/35 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                <ShieldAlert className="w-4 h-4" />
              </span>
              <div>
                <h3 className="text-xs font-bold text-slate-900">Zona Karantina (KR1–KR8)</h3>
                <p className="text-[11px] text-slate-500">
                  {summary.KR.occupiedRacks} lokasi terisi · {summary.KR.skuCount} SKU berbeda ·{' '}
                  {summary.KR.batchCount} batch/lot
                </p>
              </div>
            </div>
            <div className="text-right font-mono tabular-nums">
              <p className="text-sm font-bold text-amber-900">
                {formatNumber(summary.KR.totalZak)} zak
              </p>
              <p className="text-[11px] text-slate-500">{formatNumber(summary.KR.totalKg)} kg</p>
            </div>
          </div>

          {summary.KR.rackBreakdown.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {summary.KR.rackBreakdown.map((rb) => (
                <button
                  key={rb.rackCode}
                  type="button"
                  onClick={() => onSelectRack?.(rb.rackCode)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-white px-2 py-1 text-[11px] font-mono hover:border-amber-400 transition-colors"
                >
                  <span className="font-bold text-slate-900">{rb.rackCode}</span>
                  <span className="text-amber-700 font-semibold">{rb.skuCount} SKU</span>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-700">{formatNumber(rb.totalZak)} zak</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Perbaikan Summary */}
        <div className="p-4 bg-rose-50/30 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-rose-100 text-rose-700">
                <Wrench className="w-4 h-4" />
              </span>
              <div>
                <h3 className="text-xs font-bold text-slate-900">Zona Perbaikan (PB1–PB8)</h3>
                <p className="text-[11px] text-slate-500">
                  {summary.PB.occupiedRacks} lokasi terisi · {summary.PB.skuCount} SKU berbeda ·{' '}
                  {summary.PB.batchCount} batch/lot
                </p>
              </div>
            </div>
            <div className="text-right font-mono tabular-nums">
              <p className="text-sm font-bold text-rose-900">
                {formatNumber(summary.PB.totalZak)} zak
              </p>
              <p className="text-[11px] text-slate-500">{formatNumber(summary.PB.totalKg)} kg</p>
            </div>
          </div>

          {summary.PB.rackBreakdown.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {summary.PB.rackBreakdown.map((rb) => (
                <button
                  key={rb.rackCode}
                  type="button"
                  onClick={() => onSelectRack?.(rb.rackCode)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-2 py-1 text-[11px] font-mono hover:border-rose-400 transition-colors"
                >
                  <span className="font-bold text-slate-900">{rb.rackCode}</span>
                  <span className="text-rose-700 font-semibold">{rb.skuCount} SKU</span>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-700">{formatNumber(rb.totalZak)} zak</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="px-4 sm:px-5 py-3 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 self-start">
          {(
            [
              { id: 'ALL', label: `Semua (${holdBatches.length})` },
              { id: 'KR', label: `Karantina (${summary.KR.batchCount})` },
              { id: 'PB', label: `Perbaikan (${summary.PB.batchCount})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setZoneTab(t.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                zoneTab === t.id
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'text-slate-600 hover:text-emerald-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="relative flex-1 max-w-md">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari lokasi (KR1/PB1), SKU, barang, grade, lot, atau catatan..."
            className="w-full pl-8 pr-8 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-emerald-600"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Hapus pencarian"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      {holdBatches.length === 0 ? (
        <div className="py-10 px-6 text-center text-xs text-slate-500">
          Tidak ada stok aktif di zona Karantina maupun Perbaikan saat ini.
        </div>
      ) : filteredBatches.length === 0 ? (
        <div className="py-10 px-6 text-center text-xs text-slate-500">
          Tidak ada rincian Karantina / Perbaikan yang cocok dengan pencarian "{search}".
        </div>
      ) : (
        <>
          {/* Mobile Cards (< md) */}
          <div className="md:hidden divide-y divide-slate-100">
            {filteredBatches.map((batch) => {
              const prod = productById.get(batch.productId);
              const grade = prod?.grade?.trim() ?? '';
              const exp = getExpiryInfo(batch.expiryDate);
              const ageDays = getAgeInDays(batch.receivedAtMs);
              const isKr = batch.warehouse === 'KR';

              return (
                <div key={batch.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                            isKr
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-rose-50 text-rose-800 border-rose-200'
                          }`}
                        >
                          {getWarehouseDisplayName(batch.warehouse)}
                        </span>
                        <button
                          type="button"
                          onClick={() => onSelectRack?.(batch.rackCode)}
                          className="rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono text-xs font-bold text-slate-900"
                        >
                          {batch.rackCode}
                        </button>
                        {grade && (
                          <span className="inline-flex rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            {grade}
                          </span>
                        )}
                      </div>
                      <p className="font-semibold text-sm text-slate-900 mt-1">{batch.productName}</p>
                      <button
                        type="button"
                        onClick={() => onTrackBatch(batch.batchCode)}
                        className="font-mono text-xs font-semibold text-emerald-700 hover:underline"
                      >
                        {batch.sku} · {batch.batchCode}
                      </button>
                    </div>
                    <div className="text-right font-mono text-xs tabular-nums shrink-0">
                      <p className="font-bold text-slate-900">{formatNumber(batch.remainingQty)} zak</p>
                      <p className="text-[11px] text-slate-500">
                        {formatNumber(zakToKg(batch.remainingQty))} kg
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                    <span>Masuk {formatDateOnly(batch.receivedAtMs)} ({ageDays} hr)</span>
                    <span className={exp.state === 'expired' ? 'text-rose-700 font-semibold' : ''}>
                      {exp.label}
                    </span>
                    {batch.supplier && <span>· {batch.supplier}</span>}
                  </div>

                  {batch.notes && <p className="text-xs text-slate-600">{batch.notes}</p>}

                  <div className="flex items-center gap-2 pt-1">
                    {onTransferBatch && (
                      <button
                        type="button"
                        onClick={() => onTransferBatch(batch)}
                        className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 min-h-[40px] text-xs font-semibold text-slate-700"
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5" />
                        <span>Pindah</span>
                      </button>
                    )}
                    {onOutboundForProduct && (
                      <button
                        type="button"
                        onClick={() => onOutboundForProduct(batch.productId)}
                        className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 min-h-[40px] text-xs font-semibold text-rose-700"
                      >
                        <ArrowUpFromLine className="w-3.5 h-3.5" />
                        <span>Keluar</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onTrackBatch(batch.batchCode)}
                      className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 min-h-[40px] text-xs font-semibold text-slate-700"
                      aria-label="Lacak batch"
                    >
                      <ScanSearch className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs font-mono tabular-nums">
              <span className="font-sans font-semibold text-slate-700">
                Total ({filteredTotals.batchCount} batch)
              </span>
              <span className="font-bold text-slate-900">
                {formatNumber(filteredTotals.totalZak)} zak ({formatNumber(filteredTotals.totalKg)} kg)
              </span>
            </div>
          </div>

          {/* Desktop Table (md+) */}
          <div className="hidden md:block overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Zona &amp; Lokasi</th>
                  <th className="px-4 py-3">SKU &amp; Nama Bahan</th>
                  <th className="px-4 py-3">No. Lot / Batch</th>
                  <th className="px-4 py-3">Pemasok &amp; Pemilik</th>
                  <th className="px-4 py-3 text-right">Stok Saat Ini</th>
                  <th className="px-4 py-3">Masuk &amp; ED</th>
                  <th className="px-4 py-3">Catatan</th>
                  <th className="px-4 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {filteredBatches.map((batch) => {
                  const prod = productById.get(batch.productId);
                  const grade = prod?.grade?.trim() ?? '';
                  const exp = getExpiryInfo(batch.expiryDate);
                  const ageDays = getAgeInDays(batch.receivedAtMs);
                  const isKr = batch.warehouse === 'KR';

                  return (
                    <tr key={batch.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                              isKr
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-rose-50 text-rose-800 border-rose-200'
                            }`}
                          >
                            {getWarehouseDisplayName(batch.warehouse)}
                          </span>
                          <button
                            type="button"
                            onClick={() => onSelectRack?.(batch.rackCode)}
                            title={`Pilih lokasi ${batch.rackCode} di denah`}
                            className="rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono font-bold text-slate-900 hover:border-emerald-500 hover:bg-yellow-50 hover:text-emerald-900"
                          >
                            {batch.rackCode}
                          </button>
                        </div>
                      </td>

                      <td className="px-4 py-3 align-top">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[11px] font-bold text-emerald-800">
                            {batch.sku}
                          </span>
                          {grade && (
                            <span className="inline-flex rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              {grade}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 font-semibold text-slate-900">{batch.productName}</p>
                      </td>

                      <td className="px-4 py-3 align-top">
                        <button
                          type="button"
                          onClick={() => onTrackBatch(batch.batchCode)}
                          className="font-mono font-semibold text-emerald-700 hover:underline text-left"
                        >
                          {batch.batchCode}
                        </button>
                        {batch.sageTransactionNo && (
                          <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                            Sage: {batch.sageTransactionNo}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3 align-top">
                        <div className="text-slate-800 font-medium">
                          {batch.supplier || <span className="text-slate-400">—</span>}
                        </div>
                        {batch.goodsOwner && (
                          <span
                            className={`mt-1 inline-flex rounded-md border px-2 py-0.5 text-[10px] font-semibold ${getOwnerBadgeClass(
                              batch.goodsOwner
                            )}`}
                          >
                            {batch.goodsOwner}
                          </span>
                        )}
                      </td>

                      <td className="px-4 py-3 text-right align-top font-mono tabular-nums whitespace-nowrap">
                        <div className="font-bold text-slate-900">
                          {formatNumber(batch.remainingQty)} zak
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {formatNumber(zakToKg(batch.remainingQty))} kg
                        </div>
                        {batch.initialQty !== batch.remainingQty && (
                          <div className="text-[10px] text-slate-400">
                            Awal: {formatNumber(batch.initialQty)} zak
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        <div className="text-slate-800 tabular-nums">
                          {formatDateOnly(batch.receivedAtMs)}{' '}
                          <span className="text-slate-400">({ageDays} hr)</span>
                        </div>
                        <div
                          className={`mt-0.5 text-[11px] ${
                            exp.state === 'expired'
                              ? 'font-semibold text-rose-700 inline-flex items-center gap-1'
                              : exp.state === 'warning'
                              ? 'font-semibold text-amber-700'
                              : 'text-slate-500'
                          }`}
                        >
                          {exp.state === 'expired' && <AlertTriangle className="w-3 h-3" />}
                          <span>{exp.label}</span>
                        </div>
                      </td>

                      <td className="px-4 py-3 align-top max-w-[240px]">
                        <p className="text-slate-600 break-words leading-relaxed">
                          {batch.notes || <span className="text-slate-400">—</span>}
                        </p>
                      </td>

                      <td className="px-4 py-3 text-right align-top whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {onTransferBatch && (
                            <button
                              type="button"
                              onClick={() => onTransferBatch(batch)}
                              title="Pindah ke lokasi/gudang lain"
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-emerald-500 hover:bg-yellow-50 hover:text-emerald-900"
                            >
                              <ArrowLeftRight className="w-3 h-3" />
                              <span>Pindah</span>
                            </button>
                          )}
                          {onOutboundForProduct && (
                            <button
                              type="button"
                              onClick={() => onOutboundForProduct(batch.productId)}
                              title="Keluarkan barang"
                              className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                            >
                              <ArrowUpFromLine className="w-3 h-3" />
                              <span>Keluar</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onTrackBatch(batch.batchCode)}
                            title="Lacak batch"
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100"
                          >
                            <ScanSearch className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-slate-200 bg-slate-50/90 text-xs font-mono tabular-nums">
                  <td colSpan={4} className="px-4 py-2.5 font-sans font-semibold text-slate-700">
                    Total ({filteredTotals.batchCount} batch · {filteredTotals.skuCount} SKU berbeda)
                  </td>
                  <td className="px-4 py-2.5 text-right font-bold text-slate-900 whitespace-nowrap">
                    {formatNumber(filteredTotals.totalZak)} zak ({formatNumber(filteredTotals.totalKg)} kg)
                  </td>
                  <td colSpan={3} />
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
