import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowRight,
  ArrowUpFromLine,
  CheckCircle2,
  Database,
  PackageCheck,
  Search,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  isHoldWarehouse,
  zakToKg,
  type Movement,
  type NavSection,
  type Product,
  type StockBatch,
} from '../types/wms';
import {
  formatDateTime,
  formatDecimal,
  formatNumber,
  getAgeInDays,
  getExpiryInfo,
  sortBatchesFifo,
} from '../utils/fifo';
import { HoldZonesDetailPanel } from './HoldZonesDetailPanel';

interface DashboardViewProps {
  products: Product[];
  batches: StockBatch[];
  movements: Movement[];
  loading: boolean;
  seeding: boolean;
  onSeedDemo: () => void;
  onNavigate: (section: NavSection) => void;
  onOpenInbound: () => void;
  onOpenOutbound: (productId?: string) => void;
  onTrackBatch: (batchCode: string) => void;
}

export function DashboardView({
  products,
  batches,
  movements,
  loading,
  seeding,
  onSeedDemo,
  onNavigate,
  onOpenInbound,
  onOpenOutbound,
  onTrackBatch,
}: DashboardViewProps) {
  const [quickSearch, setQuickSearch] = useState('');
  const [skuSearch, setSkuSearch] = useState('');

  const activeBatches = useMemo(
    () => sortBatchesFifo(batches.filter((b) => b.status === 'active' && b.remainingQty > 0)),
    [batches]
  );

  const regularActiveBatches = useMemo(
    () => activeBatches.filter((b) => !isHoldWarehouse(b.warehouse)),
    [activeBatches]
  );

  const skuStockRows = useMemo(() => {
    const productById = new Map(products.map((p) => [p.id, p]));
    const totals = new Map<
      string,
      { productId: string; sku: string; name: string; grade?: string; totalZak: number }
    >();

    for (const b of activeBatches) {
      if (b.remainingQty <= 0) continue;
      const existing = totals.get(b.productId);
      if (existing) {
        existing.totalZak += b.remainingQty;
      } else {
        const prod = productById.get(b.productId);
        totals.set(b.productId, {
          productId: b.productId,
          sku: prod?.sku ?? b.sku,
          name: prod?.name ?? b.productName,
          grade: prod?.grade?.trim() || undefined,
          totalZak: b.remainingQty,
        });
      }
    }

    return Array.from(totals.values())
      .filter((row) => row.totalZak > 0)
      .map((row) => ({
        ...row,
        totalKg: zakToKg(row.totalZak),
      }))
      .sort((a, b) => a.sku.localeCompare(b.sku, 'id'));
  }, [activeBatches, products]);

  const totalStockSummary = useMemo(() => {
    const totalZak = skuStockRows.reduce((sum, r) => sum + r.totalZak, 0);
    const totalKg = zakToKg(totalZak);
    return { totalZak, totalKg };
  }, [skuStockRows]);

  const filteredSkuStockRows = useMemo(() => {
    const q = skuSearch.trim().toLowerCase();
    if (!q) return skuStockRows;
    return skuStockRows.filter(
      (r) =>
        r.sku.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q) ||
        (r.grade && r.grade.toLowerCase().includes(q))
    );
  }, [skuStockRows, skuSearch]);

  const filteredTotals = useMemo(() => {
    const totalZak = filteredSkuStockRows.reduce((s, r) => s + r.totalZak, 0);
    const totalKg = filteredSkuStockRows.reduce((s, r) => s + r.totalKg, 0);
    return { totalZak, totalKg };
  }, [filteredSkuStockRows]);

  const lowStockProducts = useMemo(() => {
    const totals = new Map<string, number>();
    for (const b of regularActiveBatches) {
      totals.set(b.productId, (totals.get(b.productId) ?? 0) + b.remainingQty);
    }
    return products
      .map((p) => ({ product: p, total: totals.get(p.id) ?? 0 }))
      .filter((item) => item.product.minStock > 0 && item.total <= item.product.minStock)
      .sort((a, b) => a.total - b.total);
  }, [products, regularActiveBatches]);

  const expiryAlerts = useMemo(() => {
    return activeBatches
      .map((b) => ({ batch: b, exp: getExpiryInfo(b.expiryDate) }))
      .filter((item) => item.exp.state === 'expired' || item.exp.state === 'warning')
      .slice(0, 6);
  }, [activeBatches]);

  const recentMovements = useMemo(() => movements.slice(0, 8), [movements]);
  const totalAlertsCount = lowStockProducts.length + expiryAlerts.length;

  if (loading) {
    return (
      <div className="wms-map-theme space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="h-8 w-44 bg-slate-200/80 rounded-lg animate-pulse" />
          <div className="h-10 w-72 bg-white border border-slate-200 rounded-xl animate-pulse" />
        </div>
        <div className="h-80 bg-white border border-slate-200 rounded-2xl animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 h-72 bg-white border border-slate-200 rounded-2xl animate-pulse" />
          <div className="lg:col-span-7 h-72 bg-white border border-slate-200 rounded-2xl animate-pulse" />
        </div>
      </div>
    );
  }

  const isEmpty = products.length === 0 && batches.length === 0;

  return (
    <div className="wms-map-theme space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-[28px] font-extrabold tracking-[-0.025em] text-slate-900">
            Stok Gudang
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (quickSearch.trim()) {
                onTrackBatch(quickSearch.trim());
              }
            }}
            className="relative w-full sm:w-72"
          >
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={quickSearch}
              onChange={(e) => setQuickSearch(e.target.value)}
              placeholder="Lacak SKU, batch, atau lokasi..."
              className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-slate-200/90 rounded-xl text-slate-900 placeholder:text-slate-400 shadow-2xs focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15 transition-colors"
            />
          </form>

          {isEmpty && (
            <button
              type="button"
              onClick={onSeedDemo}
              disabled={seeding}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold bg-yellow-400 text-emerald-950 rounded-xl hover:bg-yellow-300 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              <Database className="w-3.5 h-3.5" />
              <span>{seeding ? 'Mengisi...' : 'Isi Data Contoh'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Empty Workspace Onboarding */}
      {isEmpty && (
        <div className="bg-white border border-slate-200/90 rounded-2xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-6 shadow-xs">
          <div className="space-y-1.5 max-w-xl">
            <h2 className="text-base font-bold text-slate-900">Gudang Anda siap digunakan</h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Belum ada stok atau SKU tercatat. Catat barang masuk pertama atau muat data contoh
              untuk mulai mengelola inventaris FIFO secara langsung.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onOpenInbound}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold bg-emerald-700 text-white rounded-xl hover:bg-emerald-800 transition-colors whitespace-nowrap"
            >
              <ArrowDownToLine className="w-4 h-4" />
              <span>Catat Barang Masuk</span>
            </button>
            <button
              type="button"
              onClick={onSeedDemo}
              disabled={seeding}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-bold bg-yellow-400 text-emerald-950 rounded-xl hover:bg-yellow-300 transition-colors whitespace-nowrap disabled:opacity-60"
            >
              <span>{seeding ? 'Memuat...' : 'Muat Data Contoh'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Primary Section: Stok Barang */}
      <section className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden shadow-xs">
        <div className="h-1 bg-gradient-to-r from-emerald-700 via-emerald-500 to-yellow-400" />

        <div className="px-4 sm:px-6 py-4 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 sm:gap-4">
          <div className="space-y-1">
            <h2 className="text-base sm:text-[17px] font-bold tracking-[-0.015em] text-slate-900">
              Stok Barang
            </h2>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 tabular-nums">
              <span className="font-medium text-slate-700">{skuStockRows.length} SKU aktif</span>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span className="font-mono font-semibold text-slate-800">
                {formatNumber(totalStockSummary.totalZak)} zak
              </span>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span className="font-mono text-slate-600">
                {formatNumber(totalStockSummary.totalKg)} kg (
                {formatDecimal(totalStockSummary.totalKg / 1000, 2)} ton)
              </span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5">
            {skuStockRows.length > 0 && (
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={skuSearch}
                  onChange={(e) => setSkuSearch(e.target.value)}
                  placeholder="Cari SKU, barang, grade..."
                  className="w-full pl-8 pr-8 py-2.5 sm:py-2 text-xs bg-slate-50/80 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-emerald-600 transition-colors"
                />
                {skuSearch && (
                  <button
                    type="button"
                    onClick={() => setSkuSearch('')}
                    aria-label="Bersihkan pencarian stok"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => onNavigate('kartu-stok')}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 min-h-[40px] sm:min-h-0 text-xs font-semibold text-emerald-800 bg-emerald-50/90 hover:bg-emerald-100 border border-emerald-200 rounded-xl transition-colors whitespace-nowrap shrink-0"
            >
              <span>Buka Kartu Stok</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {skuStockRows.length === 0 ? (
          <div className="py-12 px-6 text-center space-y-3">
            <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
              <PackageCheck className="w-5 h-5" />
            </div>
            <p className="text-sm font-medium text-slate-600">
              Belum ada SKU yang memiliki stok aktif saat ini.
            </p>
          </div>
        ) : filteredSkuStockRows.length === 0 ? (
          <div className="py-10 px-6 text-center space-y-2">
            <p className="text-sm text-slate-600">
              Tidak ada SKU aktif yang cocok dengan pencarian &ldquo;{skuSearch}&rdquo;.
            </p>
            <button
              type="button"
              onClick={() => setSkuSearch('')}
              className="text-xs font-semibold text-emerald-700 hover:underline"
            >
              Reset pencarian
            </button>
          </div>
        ) : (
          <>
            {/* Mobile Card List (< sm) */}
            <div className="sm:hidden divide-y divide-slate-100">
              {filteredSkuStockRows.map((row) => (
                <div key={row.productId} className="px-4 py-3.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-emerald-800">
                        {row.sku}
                      </span>
                      {row.grade && (
                        <span className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                          {row.grade}
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-semibold text-slate-900 mt-0.5 leading-snug">
                      {row.name}
                    </p>
                  </div>
                  <div className="text-right font-mono tabular-nums shrink-0">
                    <p className="text-sm font-bold text-slate-900">
                      {formatNumber(row.totalZak)} zak
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {formatNumber(row.totalKg)} kg
                    </p>
                  </div>
                </div>
              ))}
              <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs font-mono tabular-nums">
                <span className="font-sans font-bold text-slate-800">
                  Total ({filteredSkuStockRows.length} SKU)
                </span>
                <span className="font-extrabold text-slate-900">
                  {formatNumber(filteredTotals.totalZak)} zak · {formatNumber(filteredTotals.totalKg)} kg
                </span>
              </div>
            </div>

            {/* Desktop/Tablet Table (sm+) */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-500">
                    <th className="py-3 px-6">No. SKU</th>
                    <th className="py-3 px-6">Nama Barang</th>
                    <th className="py-3 px-6">Grade</th>
                    <th className="py-3 px-6 text-right">Jumlah Stok (Kg)</th>
                    <th className="py-3 px-6 text-right">Jumlah Stok (Zak)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredSkuStockRows.map((row) => (
                    <tr key={row.productId} className="hover:bg-emerald-50/35 transition-colors">
                      <td className="py-3.5 px-6 font-mono text-xs font-bold text-emerald-800 whitespace-nowrap">
                        {row.sku}
                      </td>
                      <td className="py-3.5 px-6 font-semibold text-slate-900">{row.name}</td>
                      <td className="py-3.5 px-6 whitespace-nowrap">
                        {row.grade ? (
                          <span className="text-xs font-semibold text-amber-800">{row.grade}</span>
                        ) : (
                          <span className="text-xs text-slate-400">-</span>
                        )}
                      </td>
                      <td className="py-3.5 px-6 text-right font-mono text-xs sm:text-[13px] font-semibold text-slate-700 tabular-nums whitespace-nowrap">
                        {formatNumber(row.totalKg)} kg
                      </td>
                      <td className="py-3.5 px-6 text-right font-mono text-xs sm:text-[13px] font-bold text-slate-900 tabular-nums whitespace-nowrap">
                        {formatNumber(row.totalZak)} zak
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-200 bg-slate-50/90 text-xs font-mono tabular-nums">
                    <td colSpan={3} className="py-3 px-6 font-sans font-bold text-slate-800">
                      Total ({filteredSkuStockRows.length} SKU aktif)
                    </td>
                    <td className="py-3 px-6 text-right font-bold text-slate-800 whitespace-nowrap">
                      {formatNumber(filteredTotals.totalKg)} kg
                    </td>
                    <td className="py-3 px-6 text-right font-extrabold text-slate-900 whitespace-nowrap">
                      {formatNumber(filteredTotals.totalZak)} zak
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Rincian Data Karantina & Perbaikan */}
      <HoldZonesDetailPanel
        products={products}
        batches={batches}
        onSelectRack={() => onNavigate('warehouses')}
        onOutboundForProduct={onOpenOutbound}
        onTrackBatch={onTrackBatch}
      />

      {/* Alerts + Recent Movements */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section className="lg:col-span-5 bg-white border border-slate-200/90 rounded-2xl shadow-xs flex flex-col overflow-hidden">
          <div className="px-4 sm:px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
            <h2 className="text-base font-bold tracking-[-0.015em] text-slate-900">
              Peringatan Prioritas FIFO &amp; Stok
            </h2>
            {totalAlertsCount > 0 ? (
              <span className="text-xs font-mono font-semibold text-amber-700 tabular-nums whitespace-nowrap">
                {totalAlertsCount} perhatian
              </span>
            ) : (
              <span className="text-xs font-semibold text-emerald-700 whitespace-nowrap">
                Aman
              </span>
            )}
          </div>

          <div className="p-4 sm:p-6 flex-1 flex flex-col justify-between space-y-5">
            {totalAlertsCount === 0 ? (
              <div className="py-6 flex flex-col items-center text-center gap-2.5 my-auto">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <p className="text-sm font-semibold text-slate-800">Stok &amp; Masa Simpan Aman</p>
                <p className="text-xs text-slate-500 max-w-xs leading-relaxed">
                  Semua stok reguler di atas batas minimum dan tidak ada batch mendekati kedaluwarsa.
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                {expiryAlerts.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold text-slate-500 mb-2">
                      Kadaluarsa / &le; 30 hari lagi
                    </p>
                    <div className="divide-y divide-slate-100 border-t border-slate-100">
                      {expiryAlerts.map(({ batch, exp }) => (
                        <div key={batch.id} className="py-2.5 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => onTrackBatch(batch.batchCode)}
                              className="text-sm font-semibold text-slate-900 hover:text-emerald-700 truncate block text-left"
                            >
                              {batch.productName}
                            </button>
                            <p className="text-xs text-slate-500 font-mono tabular-nums">
                              {batch.batchCode} · {batch.rackCode} · {getAgeInDays(batch.receivedAtMs)} hr
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p
                              className={`text-xs font-semibold ${
                                exp.state === 'expired' ? 'text-rose-700' : 'text-amber-700'
                              }`}
                            >
                              {exp.label}
                            </p>
                            <p className="text-xs font-mono text-slate-600 tabular-nums">
                              {formatNumber(batch.remainingQty)} zak ({formatNumber(zakToKg(batch.remainingQty))} kg)
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {lowStockProducts.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold text-slate-500 mb-2">
                      Stok Gudang A–H di bawah minimum
                    </p>
                    <div className="divide-y divide-slate-100 border-t border-slate-100">
                      {lowStockProducts.map(({ product, total }) => (
                        <div key={product.id} className="py-2.5 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-900 truncate flex items-center gap-1.5">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                              <span className="truncate">{product.name}</span>
                            </p>
                            <p className="text-xs text-slate-500 font-mono">{product.sku}</p>
                          </div>
                          <div className="text-right shrink-0 font-mono text-xs tabular-nums">
                            <span className="font-bold text-rose-700">{formatNumber(total)}</span>
                            <span className="text-slate-400">
                              {' '}
                              / min {formatNumber(product.minStock)} zak
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {regularActiveBatches.length > 0 && (
              <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
                <div className="min-w-0 text-xs text-slate-500 truncate">
                  <span>FIFO #1 tertua: </span>
                  <strong className="font-mono text-slate-900">
                    {regularActiveBatches[0].batchCode}
                  </strong>{' '}
                  <span className="font-mono text-slate-600">
                    ({regularActiveBatches[0].rackCode})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenOutbound(regularActiveBatches[0].productId)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-emerald-950 bg-yellow-300/90 hover:bg-yellow-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <ArrowUpFromLine className="w-3.5 h-3.5" />
                  <span>Keluarkan</span>
                </button>
              </div>
            )}
          </div>
        </section>

        <section className="lg:col-span-7 bg-white border border-slate-200/90 rounded-2xl shadow-xs flex flex-col overflow-hidden">
          <div className="px-4 sm:px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
            <h2 className="text-base font-bold tracking-[-0.015em] text-slate-900">
              Pergerakan Barang Terbaru
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="text-xs font-semibold text-emerald-700 hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <span>Lihat Laporan</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {recentMovements.length === 0 ? (
            <div className="py-12 px-6 text-center my-auto">
              <p className="text-sm text-slate-500">
                Belum ada transaksi keluar-masuk yang tercatat.
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Cards (< sm) */}
              <div className="sm:hidden divide-y divide-slate-100">
                {recentMovements.map((m) => (
                  <div key={m.id} className="px-4 py-3.5 flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 text-xs">
                        <span
                          className={`font-bold ${
                            m.type === 'IN'
                              ? 'text-emerald-700'
                              : m.type === 'OUT'
                              ? 'text-rose-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {m.type === 'IN' ? 'Masuk' : m.type === 'OUT' ? 'Keluar' : 'Pindah'}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="font-mono font-semibold text-slate-700">
                          {m.type === 'TRANSFER' && m.fromRackCode
                            ? `${m.fromRackCode} → ${m.rackCode}`
                            : m.rackCode}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {m.productName}
                      </p>
                      <button
                        type="button"
                        onClick={() => onTrackBatch(m.batchCode)}
                        className="text-xs font-mono text-slate-500 hover:text-emerald-700"
                      >
                        {m.batchCode}
                      </button>
                    </div>
                    <div className="text-right font-mono text-xs tabular-nums shrink-0">
                      <p
                        className={`font-bold ${
                          m.type === 'IN'
                            ? 'text-emerald-700'
                            : m.type === 'OUT'
                            ? 'text-rose-700'
                            : 'text-slate-700'
                        }`}
                      >
                        {m.type === 'IN' ? '+' : m.type === 'OUT' ? '-' : ''}
                        {formatNumber(m.quantity)} zak
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {formatNumber(zakToKg(m.quantity))} kg
                      </p>
                      <p className="text-[10px] text-slate-400 mt-0.5">
                        {formatDateTime(m.occurredAtMs)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Table (sm+) */}
              <div className="hidden sm:block overflow-x-auto flex-1">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                      <th className="py-2.5 pl-6 pr-3">Tipe</th>
                      <th className="py-2.5 px-3">Barang &amp; Batch</th>
                      <th className="py-2.5 px-3">Lokasi</th>
                      <th className="py-2.5 px-3 text-right">Jumlah</th>
                      <th className="py-2.5 pl-3 pr-6 text-right">Waktu</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {recentMovements.map((m) => (
                      <tr key={m.id} className="hover:bg-slate-50/90 transition-colors">
                        <td className="py-3 pl-6 pr-3 whitespace-nowrap">
                          <span
                            className={`text-xs font-semibold ${
                              m.type === 'IN'
                                ? 'text-emerald-700'
                                : m.type === 'OUT'
                                ? 'text-rose-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {m.type === 'IN' ? 'Masuk' : m.type === 'OUT' ? 'Keluar' : 'Pindah'}
                          </span>
                        </td>
                        <td className="py-3 px-3 min-w-[180px]">
                          <p className="text-sm font-semibold text-slate-900 truncate max-w-[230px]">
                            {m.productName}
                          </p>
                          <button
                            type="button"
                            onClick={() => onTrackBatch(m.batchCode)}
                            className="text-xs font-mono text-slate-500 hover:text-emerald-700 transition-colors"
                          >
                            {m.batchCode}
                          </button>
                        </td>
                        <td className="py-3 px-3 font-mono text-xs font-medium text-slate-700 whitespace-nowrap">
                          {m.type === 'TRANSFER' && m.fromRackCode
                            ? `${m.fromRackCode} → ${m.rackCode}`
                            : m.rackCode}
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-mono text-xs tabular-nums whitespace-nowrap ${
                            m.type === 'IN'
                              ? 'text-emerald-700'
                              : m.type === 'OUT'
                              ? 'text-rose-700'
                              : 'text-slate-700'
                          }`}
                        >
                          <span className="font-bold">
                            {m.type === 'IN' ? '+' : m.type === 'OUT' ? '-' : ''}
                            {formatNumber(m.quantity)} zak
                          </span>
                          <span className="block text-[11px] text-slate-400 font-normal">
                            {formatNumber(zakToKg(m.quantity))} kg
                          </span>
                        </td>
                        <td className="py-3 pl-3 pr-6 text-right text-xs text-slate-500 tabular-nums whitespace-nowrap">
                          {formatDateTime(m.occurredAtMs)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
