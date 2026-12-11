import {
  ArrowLeftRight,
  ArrowUpFromLine,
  Download,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  WAREHOUSE_DEFINITIONS,
  getPalletCapacity,
  getPalletType,
  getWarehouseDisplayName,
  getWarehouseShortName,
  isHoldWarehouse,
  zakToKg,
  type Product,
  type StockBatch,
  type WarehouseCode,
} from '../types/wms';
import {
  exportStockBatchesToCsv,
  formatDateOnly,
  formatNumber,
  getAgeInDays,
  getExpiryInfo,
  sortBatchesFifo,
  toIsoDateInput,
} from '../utils/fifo';

interface InventoryFifoViewProps {
  products: Product[];
  batches: StockBatch[];
  fifoRanks: Map<string, number>;
  onOpenProductModal: (product?: Product) => void;
  onDeleteProduct: (product: Product) => void;
  onOpenOutbound: (productId: string) => void;
  onTransferBatch: (batch: StockBatch) => void;
  onTrackBatch: (batchCode: string) => void;
}

type InventoryTab = 'active' | 'catalog' | 'depleted';

export function InventoryFifoView({
  products,
  batches,
  fifoRanks,
  onOpenProductModal,
  onDeleteProduct,
  onOpenOutbound,
  onTransferBatch,
  onTrackBatch,
}: InventoryFifoViewProps) {
  const [tab, setTab] = useState<InventoryTab>('active');
  const [search, setSearch] = useState('');
  const [warehouseFilter, setWarehouseFilter] = useState<'ALL' | WarehouseCode>('ALL');
  const [expiryFilter, setExpiryFilter] = useState<'all' | 'warning' | 'expired'>('all');

  const queryLower = search.trim().toLowerCase();

  const productStockSummary = useMemo(() => {
    const map = new Map<string, { total: number; batchCount: number; racks: Set<string> }>();
    for (const b of batches) {
      if (b.status !== 'active' || b.remainingQty <= 0) continue;
      const cur = map.get(b.productId) ?? { total: 0, batchCount: 0, racks: new Set<string>() };
      cur.total += b.remainingQty;
      cur.batchCount += 1;
      cur.racks.add(b.rackCode);
      map.set(b.productId, cur);
    }
    return map;
  }, [batches]);

  const filteredBatches = useMemo(() => {
    const targetStatus = tab === 'depleted' ? 'depleted' : 'active';
    const base = batches.filter((b) => b.status === targetStatus);
    const filtered = base.filter((b) => {
      if (warehouseFilter !== 'ALL' && b.warehouse !== warehouseFilter) return false;
      if (tab === 'active' && expiryFilter !== 'all') {
        const exp = getExpiryInfo(b.expiryDate);
        if (expiryFilter === 'warning' && exp.state !== 'warning' && exp.state !== 'expired') {
          return false;
        }
        if (expiryFilter === 'expired' && exp.state !== 'expired') {
          return false;
        }
      }
      if (!queryLower) return true;
      return (
        b.sku.toLowerCase().includes(queryLower) ||
        b.productName.toLowerCase().includes(queryLower) ||
        b.batchCode.toLowerCase().includes(queryLower) ||
        b.notes.toLowerCase().includes(queryLower) ||
        b.rackCode.toLowerCase().includes(queryLower) ||
        b.supplier.toLowerCase().includes(queryLower)
      );
    });
    return tab === 'active'
      ? sortBatchesFifo(filtered)
      : [...filtered].sort((a, b) => b.receivedAtMs - a.receivedAtMs);
  }, [batches, tab, warehouseFilter, expiryFilter, queryLower]);

  const filteredProducts = useMemo(() => {
    return products
      .filter((p) => {
        if (!queryLower) return true;
        return (
          p.sku.toLowerCase().includes(queryLower) ||
          p.name.toLowerCase().includes(queryLower) ||
          p.category.toLowerCase().includes(queryLower)
        );
      })
      .sort((a, b) => a.sku.localeCompare(b.sku));
  }, [products, queryLower]);

  const activeCount = useMemo(() => batches.filter((b) => b.status === 'active').length, [batches]);
  const depletedCount = useMemo(
    () => batches.filter((b) => b.status === 'depleted').length,
    [batches]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Stok &amp; Antrean FIFO
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Batch diurutkan otomatis dari tanggal terima terlama (1 zak = 25 kg · Curah 50 zak/plt · Palletan 55 zak/plt)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {tab !== 'catalog' && (
            <button
              type="button"
              onClick={() =>
                exportStockBatchesToCsv(
                  filteredBatches,
                  fifoRanks,
                  `stok-fifo-${tab}-${toIsoDateInput(new Date())}.csv`
                )
              }
              disabled={filteredBatches.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] text-xs font-medium bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Ekspor CSV</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenProductModal()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Tambah SKU</span>
          </button>
        </div>
      </div>

      {/* Tabs + Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start max-w-full overflow-x-auto">
            <button
              type="button"
              onClick={() => setTab('active')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap tabular-nums ${
                tab === 'active'
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Batch Aktif ({activeCount})
            </button>
            <button
              type="button"
              onClick={() => setTab('catalog')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap tabular-nums ${
                tab === 'catalog'
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Katalog SKU ({products.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('depleted')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap tabular-nums ${
                tab === 'depleted'
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Batch Habis ({depletedCount})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1 sm:flex-initial">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  tab === 'catalog'
                    ? 'Cari SKU, nama, kategori...'
                    : 'Cari batch, SKU, rak, pemasok...'
                }
                className="w-full pl-9 pr-8 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label="Hapus pencarian"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {tab !== 'catalog' && (
              <select
                value={warehouseFilter}
                onChange={(e) => setWarehouseFilter(e.target.value as 'ALL' | WarehouseCode)}
                className="flex-1 sm:flex-initial px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:bg-white focus:border-emerald-600"
              >
                <option value="ALL">Semua Gudang</option>
                {WAREHOUSE_DEFINITIONS.map((w) => (
                  <option key={w.code} value={w.code}>
                    {w.name} ({w.zoneLabel})
                  </option>
                ))}
              </select>
            )}

            {tab === 'active' && (
              <select
                value={expiryFilter}
                onChange={(e) => setExpiryFilter(e.target.value as 'all' | 'warning' | 'expired')}
                className="flex-1 sm:flex-initial px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:bg-white focus:border-emerald-600"
              >
                <option value="all">Semua ED</option>
                <option value="warning">Mendekati ED (&le; 30 hr)</option>
                <option value="expired">Sudah Kadaluarsa</option>
              </select>
            )}
          </div>
        </div>
      </div>

      {/* Table Surface */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {tab === 'catalog' ? (
          filteredProducts.length === 0 ? (
            <div className="py-14 text-center space-y-2 px-4">
              <p className="text-sm font-medium text-slate-700">Belum ada katalog SKU yang cocok</p>
              <p className="text-xs text-slate-500">
                Tambahkan SKU terlebih dahulu untuk mulai mencatat stok masuk di Gudang A–H, Karantina, atau Perbaikan.
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Catalog Cards */}
              <div className="md:hidden divide-y divide-slate-100">
                {filteredProducts.map((p) => {
                  const summary = productStockSummary.get(p.id);
                  const total = summary?.total ?? 0;
                  const racks = summary ? Array.from(summary.racks).sort() : [];
                  const isLow = p.minStock > 0 && total <= p.minStock;

                  return (
                    <div key={p.id} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                              {p.sku}
                            </span>
                            <span className="text-[11px] font-medium text-slate-500">
                              {p.category}
                            </span>
                          </div>
                          <p className="text-sm font-semibold text-slate-900 mt-1 leading-snug">
                            {p.name}
                          </p>
                          <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                            {getPalletType(p.palletType) === 'palletan' ? 'Palletan' : 'Curah'} (
                            {getPalletCapacity(p.palletType)} zak/plt) · Min {formatNumber(p.minStock)} zak
                          </p>
                        </div>

                        <div className="text-right shrink-0 tabular-nums">
                          <span
                            className={`font-mono text-sm font-bold ${
                              isLow ? 'text-red-700' : 'text-slate-900'
                            }`}
                          >
                            {formatNumber(total)} zak
                          </span>
                          <p className="font-mono text-[11px] text-slate-500">
                            {formatNumber(zakToKg(total))} kg
                          </p>
                          {isLow && (
                            <span className="block text-[10px] font-semibold text-red-600">
                              Stok menipis
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <p className="text-[11px] font-mono text-slate-500 truncate max-w-[200px]">
                          Rak: {racks.length > 0 ? racks.join(', ') : '—'}
                        </p>
                        <div className="inline-flex items-center gap-1.5">
                          {total > 0 && (
                            <button
                              type="button"
                              onClick={() => onOpenOutbound(p.id)}
                              className="px-2.5 py-1.5 min-h-[36px] text-xs font-semibold text-amber-900 bg-yellow-100 hover:bg-yellow-200 rounded-lg"
                            >
                              Keluar
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onOpenProductModal(p)}
                            className="p-2 min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg"
                            aria-label={`Ubah ${p.name}`}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteProduct(p)}
                            disabled={total > 0}
                            className="p-2 min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-slate-500 bg-slate-100 hover:text-red-700 hover:bg-red-50 rounded-lg disabled:opacity-35"
                            aria-label={`Hapus ${p.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Catalog Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                      <th className="py-3 px-4">SKU</th>
                      <th className="py-3 px-4">Nama Barang</th>
                      <th className="py-3 px-4">Kategori</th>
                      <th className="py-3 px-4">Lokasi Rak Aktif</th>
                      <th className="py-3 px-4 text-right">Total Stok</th>
                      <th className="py-3 px-4 text-right">Min. Stok</th>
                      <th className="py-3 px-4 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredProducts.map((p) => {
                      const summary = productStockSummary.get(p.id);
                      const total = summary?.total ?? 0;
                      const racks = summary ? Array.from(summary.racks).sort() : [];
                      const isLow = p.minStock > 0 && total <= p.minStock;

                      return (
                        <tr key={p.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                            {p.sku}
                          </td>
                          <td className="py-3 px-4">
                            <p className="font-medium text-slate-900">{p.name}</p>
                            <p className="text-xs text-slate-500 font-mono tabular-nums">
                              {getPalletType(p.palletType) === 'palletan' ? 'Palletan' : 'Curah'} (
                              {getPalletCapacity(p.palletType)} zak/plt)
                              {p.shelfLifeDays > 0 ? ` · ED ${p.shelfLifeDays} hr` : ''}
                            </p>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                            {p.category}
                          </td>
                          <td className="py-3 px-4 font-mono text-xs text-slate-600">
                            {racks.length > 0 ? racks.join(', ') : '—'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                            <span className={`font-semibold ${isLow ? 'text-red-700' : 'text-slate-900'}`}>
                              {formatNumber(total)} zak
                            </span>
                            <span className="block text-[11px] text-slate-400">
                              {formatNumber(zakToKg(total))} kg
                            </span>
                            {isLow && (
                              <span className="block text-[11px] font-sans font-normal text-red-600">
                                Stok menipis
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                            {formatNumber(p.minStock)} zak
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {total > 0 && (
                                <button
                                  type="button"
                                  onClick={() => onOpenOutbound(p.id)}
                                  className="px-2 py-1 text-xs font-semibold text-amber-800 hover:bg-yellow-100 rounded"
                                  title="Keluarkan FIFO"
                                >
                                  Keluar
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onOpenProductModal(p)}
                                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded"
                                aria-label={`Ubah ${p.name}`}
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteProduct(p)}
                                disabled={total > 0}
                                className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded disabled:opacity-30"
                                title={
                                  total > 0
                                    ? 'Tidak dapat menghapus SKU yang masih memiliki stok aktif'
                                    : `Hapus ${p.name}`
                                }
                                aria-label={`Hapus ${p.name}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )
        ) : filteredBatches.length === 0 ? (
          <div className="py-14 text-center space-y-2 px-4">
            <p className="text-sm font-medium text-slate-700">
              {tab === 'active'
                ? 'Tidak ada batch aktif yang sesuai filter'
                : 'Belum ada batch yang habis'}
            </p>
            <p className="text-xs text-slate-500">
              Sesuaikan pencarian atau filter gudang, atau catat penerimaan barang baru.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Batch Cards */}
            <div className="md:hidden divide-y divide-slate-100">
              {filteredBatches.map((b) => {
                const rank = fifoRanks.get(b.id);
                const exp = getExpiryInfo(b.expiryDate);
                const age = getAgeInDays(b.receivedAtMs);

                return (
                  <div key={b.id} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-900">
                            {b.rackCode} · {getWarehouseShortName(b.warehouse)}
                          </span>
                          {b.status === 'active' ? (
                            isHoldWarehouse(b.warehouse) ? (
                              <span className="text-[11px] font-medium text-slate-500">
                                {getWarehouseDisplayName(b.warehouse)}
                              </span>
                            ) : (
                              <span
                                className={`font-mono text-[11px] font-bold ${
                                  rank === 1 ? 'text-amber-700' : 'text-emerald-700'
                                }`}
                              >
                                FIFO #{rank ?? '-'}
                              </span>
                            )
                          ) : (
                            <span className="text-[11px] font-medium text-slate-400">Habis</span>
                          )}
                          <button
                            type="button"
                            onClick={() => onTrackBatch(b.batchCode)}
                            className="font-mono text-[11px] font-semibold text-emerald-700 underline"
                          >
                            {b.batchCode}
                          </button>
                        </div>

                        <p className="text-sm font-semibold text-slate-900 leading-snug">
                          {b.productName}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500">
                          {b.sku} · {getPalletType(b.palletType) === 'palletan' ? 'Palletan (55)' : 'Curah (50)'}
                          {b.supplier ? ` · ${b.supplier}` : ''}
                        </p>
                      </div>

                      <div className="text-right shrink-0 tabular-nums">
                        <p className="font-mono text-sm font-bold text-slate-900">
                          {formatNumber(b.remainingQty)}
                          <span className="text-xs font-normal text-slate-400">
                            /{formatNumber(b.initialQty)}
                          </span>
                        </p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {formatNumber(zakToKg(b.remainingQty))} kg
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                      <div className="text-slate-500 tabular-nums">
                        Masuk {formatDateOnly(b.receivedAtMs)} ({age} hr) ·{' '}
                        <span
                          className={
                            exp.state === 'expired'
                              ? 'text-red-700 font-semibold'
                              : exp.state === 'warning'
                              ? 'text-amber-700 font-medium'
                              : 'text-slate-600'
                          }
                        >
                          ED: {exp.label}
                        </span>
                      </div>

                      {tab === 'active' && (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenOutbound(b.productId)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-xs font-semibold text-amber-950 bg-yellow-400 hover:bg-yellow-300 rounded-lg"
                          >
                            <ArrowUpFromLine className="w-3.5 h-3.5" />
                            <span>Keluar</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onTransferBatch(b)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg"
                          >
                            <ArrowLeftRight className="w-3.5 h-3.5" />
                            <span>Pindah</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Batch Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                    <th className="py-3 px-4">Urutan FIFO</th>
                    <th className="py-3 px-4">Kode Batch</th>
                    <th className="py-3 px-4">Barang &amp; SKU</th>
                    <th className="py-3 px-4">Lokasi</th>
                    <th className="py-3 px-4 text-right">Sisa / Awal</th>
                    <th className="py-3 px-4">Tgl Masuk</th>
                    <th className="py-3 px-4">Kadaluarsa</th>
                    {tab === 'active' && <th className="py-3 px-4 text-right">Aksi</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredBatches.map((b) => {
                    const rank = fifoRanks.get(b.id);
                    const exp = getExpiryInfo(b.expiryDate);
                    const age = getAgeInDays(b.receivedAtMs);

                    return (
                      <tr key={b.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-4 font-mono text-xs whitespace-nowrap">
                          {b.status === 'active' ? (
                            isHoldWarehouse(b.warehouse) ? (
                              <span className="font-medium text-slate-500">
                                {getWarehouseDisplayName(b.warehouse)}
                              </span>
                            ) : (
                              <span
                                className={
                                  rank === 1
                                    ? 'font-bold text-amber-700'
                                    : 'font-medium text-slate-600'
                                }
                              >
                                FIFO #{rank ?? '-'}
                              </span>
                            )
                          ) : (
                            <span className="text-slate-400">Habis</span>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onTrackBatch(b.batchCode)}
                            className="text-emerald-700 hover:underline font-semibold"
                          >
                            {b.batchCode}
                          </button>
                        </td>
                        <td className="py-3 px-4 min-w-[200px]">
                          <p className="font-medium text-slate-900">{b.productName}</p>
                          <p className="text-xs text-slate-500 font-mono">
                            {b.sku} · {getPalletType(b.palletType) === 'palletan' ? 'Palletan (55)' : 'Curah (50)'}
                            {b.supplier ? ` · ${b.supplier}` : ''}
                          </p>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                          {b.rackCode}
                          <span className="font-sans font-normal text-slate-400 ml-1">
                            {getWarehouseShortName(b.warehouse)}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                          <div>
                            <span className="font-semibold text-slate-900">
                              {formatNumber(b.remainingQty)}
                            </span>
                            <span className="text-slate-400">
                              {' '}
                              / {formatNumber(b.initialQty)} zak
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-400">
                            {formatNumber(zakToKg(b.remainingQty))} kg
                          </p>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                          <p>{formatDateOnly(b.receivedAtMs)}</p>
                          <p className="text-slate-400">{age} hari</p>
                        </td>
                        <td className="py-3 px-4 text-xs whitespace-nowrap">
                          <span
                            className={
                              exp.state === 'expired'
                                ? 'text-red-700 font-semibold'
                                : exp.state === 'warning'
                                ? 'text-amber-700 font-medium'
                                : 'text-slate-600'
                            }
                          >
                            {exp.label}
                          </span>
                        </td>
                        {tab === 'active' && (
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => onOpenOutbound(b.productId)}
                                className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded"
                                title="Keluarkan FIFO"
                                aria-label={`Keluarkan FIFO ${b.batchCode}`}
                              >
                                <ArrowUpFromLine className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onTransferBatch(b)}
                                className="p-1.5 text-slate-600 hover:text-emerald-800 hover:bg-yellow-100 rounded"
                                title="Pindah Rak"
                                aria-label={`Pindah rak ${b.batchCode}`}
                              >
                                <ArrowLeftRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
