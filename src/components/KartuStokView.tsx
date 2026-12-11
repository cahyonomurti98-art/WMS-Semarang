import {
  ArrowDownToLine,
  ArrowRightLeft,
  ArrowUpFromLine,
  BookOpenText,
  ClipboardCheck,
  Download,
  Printer,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  WAREHOUSE_DEFINITIONS,
  getPalletCapacity,
  getPalletType,
  getWarehouseDisplayName,
  getWarehouseFromRack,
  zakToKg,
  type Movement,
  type Product,
  type StockBatch,
  type WarehouseCode,
} from '../types/wms';
import {
  exportKartuStokToCsv,
  formatDateTime,
  formatNumber,
  toIsoDateInput,
  type KartuStokCsvRow,
} from '../utils/fifo';
import { ProductSearchCombobox } from './ProductSearchCombobox';

interface KartuStokViewProps {
  products: Product[];
  batches: StockBatch[];
  movements: Movement[];
  onTrackBatch: (batchCode: string) => void;
}

type RangePreset = 'today' | '7d' | '30d' | 'all' | 'custom';

interface LedgerRow extends KartuStokCsvRow {
  id: string;
  productName: string;
  counterparty: string;
  notes: string;
  sageTransactionNo?: string;
  operatorName: string;
  badgeType: 'in' | 'out' | 'transfer' | 'opname-plus' | 'opname-minus';
  deltaZak: number;
}

export function KartuStokView({
  products,
  batches,
  movements,
  onTrackBatch,
}: KartuStokViewProps) {
  const [productId, setProductId] = useState(products[0]?.id ?? '');
  const [warehouseFilter, setWarehouseFilter] = useState<'ALL' | WarehouseCode>('ALL');
  const [preset, setPreset] = useState<RangePreset>('all');
  const [startDate, setStartDate] = useState(() =>
    toIsoDateInput(new Date(Date.now() - 30 * 86_400_000))
  );
  const [endDate, setEndDate] = useState(() => toIsoDateInput(new Date()));
  const [newestFirst, setNewestFirst] = useState(false);

  useEffect(() => {
    if (products.length > 0 && !products.some((p) => p.id === productId)) {
      setProductId(products[0].id);
    }
  }, [products, productId]);

  const activeProduct = products.find((p) => p.id === productId) ?? products[0] ?? null;

  // Stok aktif saat ini untuk combobox badge & kalkulasi mundur saldo berjalan
  const activeStockByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of batches) {
      if (b.status !== 'active' || b.remainingQty <= 0) continue;
      map.set(b.productId, (map.get(b.productId) ?? 0) + b.remainingQty);
    }
    return map;
  }, [batches]);

  const { minMs, maxMs } = useMemo(() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    let min = 0;
    let max = Number.MAX_SAFE_INTEGER;

    if (preset === 'today') {
      min = todayStart;
    } else if (preset === '7d') {
      min = todayStart - 6 * 86_400_000;
    } else if (preset === '30d') {
      min = todayStart - 29 * 86_400_000;
    } else if (preset === 'custom') {
      if (startDate) {
        const [y, m, d] = startDate.split('-').map(Number);
        min = new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
      }
      if (endDate) {
        const [y, m, d] = endDate.split('-').map(Number);
        max = new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
      }
    }

    return { minMs: min, maxMs: max };
  }, [preset, startDate, endDate]);

  const {
    openingBalance,
    closingBalance,
    totalIn,
    totalOut,
    ledgerRows,
    activeRacksSummary,
  } = useMemo(() => {
    if (!activeProduct) {
      return {
        openingBalance: 0,
        closingBalance: 0,
        totalIn: 0,
        totalOut: 0,
        ledgerRows: [] as LedgerRow[],
        activeRacksSummary: [] as { rackCode: string; qty: number }[],
      };
    }

    const currentActualStock = batches
      .filter(
        (b) =>
          b.productId === activeProduct.id &&
          b.status === 'active' &&
          b.remainingQty > 0 &&
          (warehouseFilter === 'ALL' || b.warehouse === warehouseFilter)
      )
      .reduce((sum, b) => sum + b.remainingQty, 0);

    const rackTotals = new Map<string, number>();
    for (const b of batches) {
      if (
        b.productId !== activeProduct.id ||
        b.status !== 'active' ||
        b.remainingQty <= 0 ||
        (warehouseFilter !== 'ALL' && b.warehouse !== warehouseFilter)
      ) {
        continue;
      }
      rackTotals.set(b.rackCode, (rackTotals.get(b.rackCode) ?? 0) + b.remainingQty);
    }

    const getScopedDelta = (m: Movement): { include: boolean; delta: number } => {
      if (m.productId !== activeProduct.id) return { include: false, delta: 0 };

      if (warehouseFilter === 'ALL') {
        if (m.type === 'IN') return { include: true, delta: m.quantity };
        if (m.type === 'OUT') return { include: true, delta: -m.quantity };
        return { include: true, delta: 0 };
      }

      const fromWh = m.fromRackCode ? getWarehouseFromRack(m.fromRackCode) : null;
      if (m.type === 'IN') {
        return m.warehouse === warehouseFilter
          ? { include: true, delta: m.quantity }
          : { include: false, delta: 0 };
      }
      if (m.type === 'OUT') {
        return m.warehouse === warehouseFilter
          ? { include: true, delta: -m.quantity }
          : { include: false, delta: 0 };
      }
      // TRANSFER
      if (m.warehouse === warehouseFilter && fromWh !== warehouseFilter) {
        return { include: true, delta: m.quantity };
      }
      if (fromWh === warehouseFilter && m.warehouse !== warehouseFilter) {
        return { include: true, delta: -m.quantity };
      }
      if (m.warehouse === warehouseFilter || fromWh === warehouseFilter) {
        return { include: true, delta: 0 };
      }
      return { include: false, delta: 0 };
    };

    // Urutkan kronologis (terlama -> terbaru) untuk menghitung saldo berjalan
    const chrono = [...movements].sort((a, b) => a.occurredAtMs - b.occurredAtMs);

    let netAfterMax = 0;
    let netInPeriod = 0;
    const inPeriod: { m: Movement; delta: number }[] = [];

    for (const m of chrono) {
      const { include, delta } = getScopedDelta(m);
      if (!include) continue;
      if (m.occurredAtMs > maxMs) {
        netAfterMax += delta;
      } else if (m.occurredAtMs >= minMs) {
        netInPeriod += delta;
        inPeriod.push({ m, delta });
      }
    }

    const closing = currentActualStock - netAfterMax;
    const opening = closing - netInPeriod;

    let running = opening;
    let inSum = 0;
    let outSum = 0;

    const rows: LedgerRow[] = inPeriod.map(({ m, delta }) => {
      running += delta;
      const isOpn = m.referenceNo.startsWith('OPN-');
      const masukZak = delta > 0 ? delta : 0;
      const keluarZak = delta < 0 ? Math.abs(delta) : 0;
      inSum += masukZak;
      outSum += keluarZak;

      let badgeType: LedgerRow['badgeType'] = 'transfer';
      let jenisLabel = 'Pindah Lokasi';
      if (isOpn && delta > 0) {
        badgeType = 'opname-plus';
        jenisLabel = 'Opname (+)';
      } else if (isOpn && delta < 0) {
        badgeType = 'opname-minus';
        jenisLabel = 'Opname (-)';
      } else if (delta > 0) {
        badgeType = 'in';
        jenisLabel = 'Barang Masuk';
      } else if (delta < 0) {
        badgeType = 'out';
        jenisLabel = 'Barang Keluar';
      }

      const lokasiLabel =
        m.type === 'TRANSFER' && m.fromRackCode
          ? `${m.fromRackCode} → ${m.rackCode}`
          : `${m.rackCode} (${getWarehouseDisplayName(m.warehouse)})`;

      const keterangan = [
        m.counterparty,
        m.sageTransactionNo ? `Sage: ${m.sageTransactionNo}` : '',
        m.notes,
      ]
        .filter(Boolean)
        .join(' · ');

      return {
        id: m.id,
        occurredAtMs: m.occurredAtMs,
        referenceNo: m.referenceNo,
        jenisLabel,
        batchCode: m.batchCode,
        lokasiLabel,
        keterangan,
        masukZak,
        keluarZak,
        saldoZak: running,
        productName: m.productName,
        counterparty: m.counterparty,
        notes: m.notes,
        sageTransactionNo: m.sageTransactionNo,
        operatorName: m.operatorName,
        badgeType,
        deltaZak: delta,
      };
    });

    return {
      openingBalance: opening,
      closingBalance: closing,
      totalIn: inSum,
      totalOut: outSum,
      ledgerRows: rows,
      activeRacksSummary: Array.from(rackTotals.entries())
        .map(([rackCode, qty]) => ({ rackCode, qty }))
        .sort((a, b) => a.rackCode.localeCompare(b.rackCode, 'id', { numeric: true })),
    };
  }, [activeProduct, batches, movements, warehouseFilter, minMs, maxMs]);

  const displayedRows = useMemo(
    () => (newestFirst ? [...ledgerRows].reverse() : ledgerRows),
    [ledgerRows, newestFirst]
  );

  const handleExport = () => {
    if (!activeProduct) return;
    const zoneTag = warehouseFilter === 'ALL' ? 'semua-gudang' : `gudang-${warehouseFilter}`;
    exportKartuStokToCsv(
      activeProduct.sku,
      activeProduct.name,
      openingBalance,
      ledgerRows,
      `kartu-stok-${activeProduct.sku.toLowerCase()}-${zoneTag}-${toIsoDateInput(new Date())}.csv`
    );
  };

  return (
    <div className="space-y-6">
      {/* Green & Yellow Hero Banner */}
      <div className="bg-gradient-to-r from-emerald-950 via-emerald-800 to-emerald-700 rounded-2xl p-4 sm:p-6 text-white flex flex-col lg:flex-row lg:items-center justify-between gap-4 sm:gap-5 shadow-sm">
        <div className="flex items-start gap-3 sm:gap-4">
          <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-yellow-400 text-emerald-950 flex items-center justify-center shrink-0 shadow-xs">
            <BookOpenText className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">Kartu Stok</h1>
            <p className="text-xs sm:text-sm text-emerald-100/90 mt-1">
              Buku mutasi stok per bahan lengkap dengan Saldo Awal, Masuk, Keluar, Penyesuaian Opname, dan Saldo Berjalan
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:flex items-center gap-2.5 shrink-0 no-print">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 min-h-[42px] text-xs font-semibold bg-white/15 hover:bg-white/25 text-white border border-white/25 rounded-lg transition-colors whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Cetak</span>
          </button>
          <button
            type="button"
            onClick={handleExport}
            disabled={!activeProduct}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 min-h-[42px] text-xs font-bold bg-yellow-400 text-emerald-950 hover:bg-yellow-300 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Unduh CSV</span>
          </button>
        </div>
      </div>

      {/* Filter & Product Selection Card */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs no-print">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
          <div className="lg:col-span-6 space-y-1.5">
            <span className="text-xs font-semibold text-slate-700 block">
              Pilih Bahan (Ketik Kode SKU / Nama Bahan) *
            </span>
            {products.length > 0 ? (
              <ProductSearchCombobox
                accent="emerald"
                value={activeProduct?.id ?? ''}
                onChange={setProductId}
                placeholder="Ketik kode SKU, nama bahan, atau pemasok..."
                emptyText="Bahan tidak ditemukan."
                options={products.map((p) => {
                  const total = activeStockByProduct.get(p.id) ?? 0;
                  return {
                    id: p.id,
                    sku: p.sku,
                    name: p.name,
                    subtitle: p.supplier?.trim() ? `Pemasok: ${p.supplier.trim()}` : undefined,
                    badge: `${formatNumber(total)} zak`,
                  };
                })}
              />
            ) : (
              <div className="px-3.5 py-2.5 text-sm text-slate-500 bg-slate-50 border border-slate-200 rounded-xl">
                Belum ada data SKU terdaftar.
              </div>
            )}
          </div>

          <label className="lg:col-span-3 block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">Filter Zona Gudang</span>
            <select
              value={warehouseFilter}
              onChange={(e) => setWarehouseFilter(e.target.value as 'ALL' | WarehouseCode)}
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-emerald-600"
            >
              <option value="ALL">Semua Gudang (A–H, KR, PB)</option>
              {WAREHOUSE_DEFINITIONS.map((w) => (
                <option key={w.code} value={w.code}>
                  {w.name} ({w.zoneLabel})
                </option>
              ))}
            </select>
          </label>

          <div className="lg:col-span-3 space-y-1.5">
            <span className="text-xs font-semibold text-slate-700 block">Urutan Tabel</span>
            <div className="grid grid-cols-2 p-1 bg-slate-100 rounded-xl text-xs">
              <button
                type="button"
                onClick={() => setNewestFirst(false)}
                className={`py-2 rounded-lg font-semibold transition-colors ${
                  !newestFirst ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Terlama → Baru
              </button>
              <button
                type="button"
                onClick={() => setNewestFirst(true)}
                className={`py-2 rounded-lg font-semibold transition-colors ${
                  newestFirst ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Terbaru Di Atas
              </button>
            </div>
          </div>
        </div>

        {/* Date Preset Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg max-w-full overflow-x-auto">
            {(
              [
                ['all', 'Semua Periode'],
                ['today', 'Hari Ini'],
                ['7d', '7 Hari'],
                ['30d', '30 Hari'],
                ['custom', 'Kustom'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setPreset(val)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  preset === val
                    ? 'bg-emerald-700 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {preset === 'custom' && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-500">Dari:</span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg"
              />
              <span className="text-slate-500">s/d:</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg"
              />
            </div>
          )}
        </div>
      </div>

      {activeProduct ? (
        <>
          {/* Selected SKU Header + 4 Balance KPIs */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4 sm:space-y-5 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200">
                    {activeProduct.sku}
                  </span>
                  <span className="text-xs text-slate-500 font-mono">
                    {getPalletType(activeProduct.palletType) === 'palletan'
                      ? 'Palletan'
                      : 'Curah'}{' '}
                    ({getPalletCapacity(activeProduct.palletType)} zak/plt)
                  </span>
                </div>
                <h2 className="text-lg font-bold text-slate-900 mt-1.5">{activeProduct.name}</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Pemasok:{' '}
                  <span className="font-medium text-slate-700">
                    {activeProduct.supplier?.trim() || '—'}
                  </span>
                  {activeRacksSummary.length > 0 && (
                    <>
                      {' '}
                      · Lokasi aktif:{' '}
                      <span className="font-mono text-slate-700">
                        {activeRacksSummary.map((r) => `${r.rackCode} (${r.qty})`).join(', ')}
                      </span>
                    </>
                  )}
                </p>
              </div>
              <div className="text-left sm:text-right shrink-0">
                <p className="text-xs text-slate-500">Zona Aktif</p>
                <p className="text-sm font-bold text-slate-900">
                  {warehouseFilter === 'ALL'
                    ? 'Semua Gudang (A–H, KR, PB)'
                    : getWarehouseDisplayName(warehouseFilter)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 tabular-nums">
              <div className="p-3.5 sm:p-4 rounded-xl bg-slate-50 border border-slate-200/80">
                <p className="text-xs font-medium text-slate-500">Saldo Awal Periode</p>
                <p className="text-lg sm:text-xl font-bold font-mono text-slate-900 mt-1">
                  {formatNumber(openingBalance)}{' '}
                  <span className="text-xs font-sans font-normal text-slate-500">zak</span>
                </p>
                <p className="text-[11px] font-mono text-slate-500">
                  {formatNumber(zakToKg(openingBalance))} kg
                </p>
              </div>

              <div className="p-3.5 sm:p-4 rounded-xl bg-emerald-50/70 border border-emerald-200/80">
                <p className="text-xs font-semibold text-emerald-800">Total Masuk (+)</p>
                <p className="text-lg sm:text-xl font-bold font-mono text-emerald-700 mt-1">
                  +{formatNumber(totalIn)}{' '}
                  <span className="text-xs font-sans font-normal text-emerald-700/80">zak</span>
                </p>
                <p className="text-[11px] font-mono text-emerald-700/80">
                  +{formatNumber(zakToKg(totalIn))} kg
                </p>
              </div>

              <div className="p-3.5 sm:p-4 rounded-xl bg-rose-50/70 border border-rose-200/80">
                <p className="text-xs font-semibold text-rose-800">Total Keluar (-)</p>
                <p className="text-lg sm:text-xl font-bold font-mono text-rose-700 mt-1">
                  -{formatNumber(totalOut)}{' '}
                  <span className="text-xs font-sans font-normal text-rose-700/80">zak</span>
                </p>
                <p className="text-[11px] font-mono text-rose-700/80">
                  -{formatNumber(zakToKg(totalOut))} kg
                </p>
              </div>

              <div className="p-3.5 sm:p-4 rounded-xl bg-emerald-900 border border-emerald-800 text-white shadow-xs">
                <p className="text-xs font-semibold text-yellow-300">Saldo Akhir</p>
                <p className="text-lg sm:text-xl font-bold font-mono mt-1">
                  {formatNumber(closingBalance)}{' '}
                  <span className="text-xs font-sans font-normal text-emerald-100">zak</span>
                </p>
                <p className="text-[11px] font-mono text-emerald-100">
                  {formatNumber(zakToKg(closingBalance))} kg
                </p>
              </div>
            </div>
          </div>

          {/* Ledger Table */}
          <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
            <div className="px-4 sm:px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">
                Mutasi Kartu Stok ({displayedRows.length} transaksi)
              </h2>
              <span className="text-xs font-mono text-slate-500 tabular-nums">
                1 zak = 25 kg
              </span>
            </div>

            {displayedRows.length === 0 ? (
              <div className="py-12 px-6 text-center space-y-1.5">
                <p className="text-sm font-medium text-slate-700">
                  Belum ada mutasi pada periode dan zona ini
                </p>
                <p className="text-xs text-slate-500">
                  Saldo akhir tercatat saat ini:{' '}
                  <strong className="font-mono text-slate-800">
                    {formatNumber(closingBalance)} zak ({formatNumber(zakToKg(closingBalance))} kg)
                  </strong>
                </p>
              </div>
            ) : (
              <>
                {/* Mobile Kartu Stok Cards */}
                <div className="md:hidden divide-y divide-slate-100">
                  {!newestFirst && (
                    <div className="p-4 bg-slate-50/70 flex items-center justify-between gap-2 text-xs">
                      <div>
                        <p className="font-semibold text-slate-700">Saldo Awal</p>
                        <p className="text-slate-500">Saldo sebelum periode terpilih</p>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <p className="font-bold text-slate-900">{formatNumber(openingBalance)} zak</p>
                        <p className="text-[11px] text-slate-500">
                          {formatNumber(zakToKg(openingBalance))} kg
                        </p>
                      </div>
                    </div>
                  )}

                  {displayedRows.map((row) => (
                    <div key={row.id} className="p-4 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {row.badgeType === 'in' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                                <ArrowDownToLine className="w-3 h-3" />
                                Masuk
                              </span>
                            )}
                            {row.badgeType === 'out' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-rose-50 text-rose-800 border border-rose-200">
                                <ArrowUpFromLine className="w-3 h-3" />
                                Keluar
                              </span>
                            )}
                            {row.badgeType === 'transfer' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-yellow-50 text-amber-900 border border-amber-300">
                                <ArrowRightLeft className="w-3 h-3" />
                                Pindah
                              </span>
                            )}
                            {row.badgeType === 'opname-plus' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-300">
                                <ClipboardCheck className="w-3 h-3" />
                                Opname (+)
                              </span>
                            )}
                            {row.badgeType === 'opname-minus' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-900 border border-amber-300">
                                <ClipboardCheck className="w-3 h-3" />
                                Opname (-)
                              </span>
                            )}
                            <span className="text-[11px] text-slate-500 tabular-nums">
                              {formatDateTime(row.occurredAtMs)}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <button
                              type="button"
                              onClick={() => onTrackBatch(row.batchCode)}
                              className="font-mono font-semibold text-emerald-700 underline"
                            >
                              {row.batchCode}
                            </button>
                            <span className="font-mono text-[11px] text-slate-500">
                              · {row.lokasiLabel}
                            </span>
                          </div>
                        </div>

                        <div className="text-right shrink-0 font-mono tabular-nums">
                          {row.masukZak > 0 ? (
                            <p className="text-sm font-bold text-emerald-700">
                              +{formatNumber(row.masukZak)} zak
                            </p>
                          ) : row.keluarZak > 0 ? (
                            <p className="text-sm font-bold text-rose-700">
                              -{formatNumber(row.keluarZak)} zak
                            </p>
                          ) : (
                            <p className="text-xs text-slate-500">Pindah</p>
                          )}
                          <p className="text-[11px] font-bold text-slate-800">
                            Saldo: {formatNumber(row.saldoZak)} zak
                          </p>
                        </div>
                      </div>

                      <p className="text-xs text-slate-600 leading-relaxed">
                        {row.keterangan || '—'} · <span className="text-slate-400">{row.operatorName}</span>
                      </p>
                    </div>
                  ))}

                  {newestFirst && (
                    <div className="p-4 bg-slate-50/70 flex items-center justify-between gap-2 text-xs">
                      <div>
                        <p className="font-semibold text-slate-700">Saldo Awal</p>
                        <p className="text-slate-500">Saldo sebelum periode terpilih</p>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <p className="font-bold text-slate-900">{formatNumber(openingBalance)} zak</p>
                        <p className="text-[11px] text-slate-500">
                          {formatNumber(zakToKg(openingBalance))} kg
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Desktop Kartu Stok Table */}
                <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                      <th className="py-3 px-4">Tanggal &amp; Jam</th>
                      <th className="py-3 px-4">Mutasi</th>
                      <th className="py-3 px-4">Lot &amp; Lokasi</th>
                      <th className="py-3 px-4">Keterangan</th>
                      <th className="py-3 px-4 text-right">Masuk</th>
                      <th className="py-3 px-4 text-right">Keluar</th>
                      <th className="py-3 px-4 text-right">Saldo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {!newestFirst && (
                      <tr className="bg-slate-50/60 text-xs">
                        <td className="py-2.5 px-4 font-mono text-slate-400">—</td>
                        <td className="py-2.5 px-4 font-semibold text-slate-600">Saldo Awal</td>
                        <td className="py-2.5 px-4 text-slate-400">—</td>
                        <td className="py-2.5 px-4 text-slate-500">Saldo sebelum periode terpilih</td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-400">—</td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-400">—</td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                          {formatNumber(openingBalance)} zak
                          <span className="block text-[10px] font-normal text-slate-400">
                            {formatNumber(zakToKg(openingBalance))} kg
                          </span>
                        </td>
                      </tr>
                    )}

                    {displayedRows.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50/75 transition-colors">
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <p className="text-xs font-medium text-slate-800 tabular-nums">
                            {formatDateTime(row.occurredAtMs)}
                          </p>
                          {row.sageTransactionNo && (
                            <p className="font-mono text-[11px] font-medium text-emerald-700 mt-0.5">
                              Sage: {row.sageTransactionNo}
                            </p>
                          )}
                        </td>

                        <td className="py-2.5 px-4 whitespace-nowrap">
                          {row.badgeType === 'in' && (
                            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                              <ArrowDownToLine className="w-3 h-3" />
                              Masuk
                            </span>
                          )}
                          {row.badgeType === 'out' && (
                            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold bg-rose-50 text-rose-800 border border-rose-200">
                              <ArrowUpFromLine className="w-3 h-3" />
                              Keluar
                            </span>
                          )}
                          {row.badgeType === 'transfer' && (
                            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold bg-yellow-50 text-amber-900 border border-amber-300">
                              <ArrowRightLeft className="w-3 h-3" />
                              Pindah
                            </span>
                          )}
                          {row.badgeType === 'opname-plus' && (
                            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-300">
                              <ClipboardCheck className="w-3 h-3" />
                              Opname (+)
                            </span>
                          )}
                          {row.badgeType === 'opname-minus' && (
                            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold bg-amber-50 text-amber-900 border border-amber-300">
                              <ClipboardCheck className="w-3 h-3" />
                              Opname (-)
                            </span>
                          )}
                        </td>

                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onTrackBatch(row.batchCode)}
                            className="font-mono text-xs font-semibold text-emerald-700 hover:underline block"
                          >
                            {row.batchCode}
                          </button>
                          <span className="font-mono text-[11px] text-slate-500">
                            {row.lokasiLabel}
                          </span>
                        </td>

                        <td
                          className="py-2.5 px-4 text-xs text-slate-600 max-w-[260px] truncate"
                          title={row.keterangan || ''}
                        >
                          {row.keterangan || '—'}
                          <span className="block text-[10px] text-slate-400">
                            Oleh: {row.operatorName}
                          </span>
                        </td>

                        <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                          {row.masukZak > 0 ? (
                            <>
                              <span className="font-bold text-emerald-700">
                                +{formatNumber(row.masukZak)} zak
                              </span>
                              <span className="block text-[10px] text-slate-400">
                                +{formatNumber(zakToKg(row.masukZak))} kg
                              </span>
                            </>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>

                        <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                          {row.keluarZak > 0 ? (
                            <>
                              <span className="font-bold text-rose-700">
                                -{formatNumber(row.keluarZak)} zak
                              </span>
                              <span className="block text-[10px] text-slate-400">
                                -{formatNumber(zakToKg(row.keluarZak))} kg
                              </span>
                            </>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>

                        <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap bg-slate-50/40">
                          <span className="font-bold text-slate-900">
                            {formatNumber(row.saldoZak)} zak
                          </span>
                          <span className="block text-[10px] text-slate-500">
                            {formatNumber(zakToKg(row.saldoZak))} kg
                          </span>
                        </td>
                      </tr>
                    ))}

                    {newestFirst && (
                      <tr className="bg-slate-50/60 text-xs">
                        <td className="py-2.5 px-4 font-mono text-slate-400">—</td>
                        <td className="py-2.5 px-4 font-semibold text-slate-600">Saldo Awal</td>
                        <td className="py-2.5 px-4 text-slate-400">—</td>
                        <td className="py-2.5 px-4 text-slate-500">Saldo sebelum periode terpilih</td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-400">—</td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-400">—</td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                          {formatNumber(openingBalance)} zak
                          <span className="block text-[10px] font-normal text-slate-400">
                            {formatNumber(zakToKg(openingBalance))} kg
                          </span>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
                </div>
              </>
            )}
          </section>
        </>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl py-14 px-6 text-center">
          <p className="text-sm font-medium text-slate-700">
            Tambahkan Master SKU atau catat Barang Masuk terlebih dahulu untuk melihat Kartu Stok.
          </p>
        </div>
      )}
    </div>
  );
}
