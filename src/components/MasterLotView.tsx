import {
  ArrowDownToLine,
  PackageCheck,
  Search,
  ScanSearch,
  Tags,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  getWarehouseDisplayName,
  zakToKg,
  type GoodsOwner,
  type Movement,
  type Product,
  type StockBatch,
} from '../types/wms';
import { formatDateTime, formatNumber } from '../utils/fifo';

interface MasterLotViewProps {
  products: Product[];
  batches: StockBatch[];
  movements: Movement[];
  onTrackBatch: (queryText: string) => void;
  onOpenInbound: () => void;
}

type LotStatusFilter = 'all' | 'active' | 'depleted';

interface MasterLotRow {
  lotCode: string;
  productId: string;
  sku: string;
  productName: string;
  grade: string;
  supplier: string;
  goodsOwner: GoodsOwner | '';
  locations: string[];
  warehouses: string[];
  totalInboundZak: number;
  activeStockZak: number;
  entryCount: number;
  multiLotGroupSize: number;
  lastReceivedAtMs: number;
  latestReferenceNo: string;
  latestSageNo: string;
  latestNotes: string;
}

function extractLotCodes(batchCode: string, notes?: string): string[] {
  const result: string[] = [];
  const pushCode = (raw: string) => {
    const clean = raw.trim().toUpperCase();
    if (clean && !result.includes(clean)) {
      result.push(clean);
    }
  };

  if (batchCode) {
    pushCode(batchCode);
  }

  if (notes) {
    const match = /Multi-Lot\s*\(\d+\)\s*:\s*([^·\n]+)/i.exec(notes);
    if (match && match[1]) {
      for (const token of match[1].split(',')) {
        pushCode(token);
      }
    }
  }

  return result;
}

function getOwnerBadgeClass(owner: GoodsOwner | ''): string {
  if (owner === 'Bukit') return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  if (owner === 'Alokasi') return 'bg-amber-50 text-amber-800 border-amber-200';
  if (owner === 'Tokoplas') return 'bg-lime-50 text-lime-800 border-lime-300';
  return 'bg-slate-50 text-slate-600 border-slate-200';
}

export function MasterLotView({
  products,
  batches,
  movements,
  onTrackBatch,
  onOpenInbound,
}: MasterLotViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<LotStatusFilter>('all');
  const [ownerFilter, setOwnerFilter] = useState<'ALL' | 'Bukit' | 'Alokasi'>('ALL');

  const { rows, totalInboundEntries, activeLotCount, uniqueSkuCount } = useMemo(() => {
    const productById = new Map<string, Product>();
    const productBySku = new Map<string, Product>();
    for (const p of products) {
      productById.set(p.id, p);
      productBySku.set(p.sku.toUpperCase(), p);
    }

    const batchById = new Map<string, StockBatch>();
    for (const b of batches) {
      batchById.set(b.id, b);
    }

    const inboundMovements = movements.filter(
      (m) =>
        m.type === 'IN' &&
        !m.referenceNo.startsWith('OPN-') &&
        m.counterparty !== 'Stok Opname (+)'
    );

    const lotMap = new Map<
      string,
      MasterLotRow & { _seenBatchIds: Set<string>; _seenLocs: Set<string>; _seenWh: Set<string> }
    >();

    const seenInboundBatchIds = new Set<string>();
    const skuSet = new Set<string>();

    const recordLotEntry = (params: {
      lotCode: string;
      groupSize: number;
      batchId: string;
      productId: string;
      sku: string;
      productName: string;
      supplier: string;
      goodsOwner: GoodsOwner | '';
      rackCode: string;
      warehouse: string;
      inboundZak: number;
      activeZak: number;
      occurredAtMs: number;
      referenceNo: string;
      sageNo: string;
      notes: string;
    }) => {
      const prod =
        productById.get(params.productId) ?? productBySku.get(params.sku.toUpperCase());
      const grade = prod?.grade?.trim() ?? '';
      const resolvedSupplier =
        params.supplier.trim() || prod?.supplier?.trim() || '';

      if (params.sku) skuSet.add(params.sku.toUpperCase());

      const existing = lotMap.get(params.lotCode);
      if (!existing) {
        const seenBatchIds = new Set<string>();
        if (params.batchId) seenBatchIds.add(params.batchId);
        const seenLocs = new Set<string>();
        if (params.rackCode) seenLocs.add(params.rackCode);
        const seenWh = new Set<string>();
        if (params.warehouse) seenWh.add(params.warehouse);

        lotMap.set(params.lotCode, {
          lotCode: params.lotCode,
          productId: params.productId,
          sku: params.sku,
          productName: params.productName,
          grade,
          supplier: resolvedSupplier,
          goodsOwner: params.goodsOwner,
          locations: params.rackCode ? [params.rackCode] : [],
          warehouses: params.warehouse ? [params.warehouse] : [],
          totalInboundZak: params.inboundZak,
          activeStockZak: params.activeZak,
          entryCount: 1,
          multiLotGroupSize: params.groupSize,
          lastReceivedAtMs: params.occurredAtMs,
          latestReferenceNo: params.referenceNo,
          latestSageNo: params.sageNo,
          latestNotes: params.notes,
          _seenBatchIds: seenBatchIds,
          _seenLocs: seenLocs,
          _seenWh: seenWh,
        });
        return;
      }

      existing.totalInboundZak += params.inboundZak;
      existing.entryCount += 1;
      if (params.groupSize > existing.multiLotGroupSize) {
        existing.multiLotGroupSize = params.groupSize;
      }

      if (params.batchId && !existing._seenBatchIds.has(params.batchId)) {
        existing._seenBatchIds.add(params.batchId);
        existing.activeStockZak += params.activeZak;
      }

      if (params.rackCode && !existing._seenLocs.has(params.rackCode)) {
        existing._seenLocs.add(params.rackCode);
        existing.locations.push(params.rackCode);
      }

      if (params.warehouse && !existing._seenWh.has(params.warehouse)) {
        existing._seenWh.add(params.warehouse);
        existing.warehouses.push(params.warehouse);
      }

      if (params.occurredAtMs >= existing.lastReceivedAtMs) {
        existing.lastReceivedAtMs = params.occurredAtMs;
        existing.latestReferenceNo = params.referenceNo || existing.latestReferenceNo;
        existing.latestSageNo = params.sageNo || existing.latestSageNo;
        existing.latestNotes = params.notes || existing.latestNotes;
        if (params.goodsOwner) existing.goodsOwner = params.goodsOwner;
        if (resolvedSupplier) existing.supplier = resolvedSupplier;
        if (grade) existing.grade = grade;
      }
    };

    for (const m of inboundMovements) {
      if (m.batchId) seenInboundBatchIds.add(m.batchId);
      const batch = m.batchId ? batchById.get(m.batchId) : undefined;
      const lotList = extractLotCodes(m.batchCode, m.notes || batch?.notes);
      if (lotList.length === 0) continue;

      const activeZak =
        batch && batch.status === 'active' && batch.remainingQty > 0
          ? batch.remainingQty
          : 0;

      const supplierName =
        batch?.supplier?.trim() ||
        (m.counterparty && m.counterparty !== 'Stok Opname (+)' ? m.counterparty.trim() : '');

      for (const lotCode of lotList) {
        recordLotEntry({
          lotCode,
          groupSize: lotList.length,
          batchId: m.batchId,
          productId: m.productId,
          sku: m.sku,
          productName: m.productName,
          supplier: supplierName,
          goodsOwner: (m.goodsOwner || batch?.goodsOwner || '') as GoodsOwner | '',
          rackCode: batch?.rackCode || m.rackCode,
          warehouse: batch?.warehouse || m.warehouse,
          inboundZak: m.quantity,
          activeZak,
          occurredAtMs: m.occurredAtMs,
          referenceNo: m.referenceNo,
          sageNo: m.sageTransactionNo || batch?.sageTransactionNo || '',
          notes: m.notes || batch?.notes || '',
        });
      }
    }

    // Fallback: jika ada batch masuk yang belum masuk slice movements terbaru
    for (const b of batches) {
      if (seenInboundBatchIds.has(b.id)) continue;
      if (b.notes.startsWith('Penyesuaian Stok Opname')) continue;
      const lotList = extractLotCodes(b.batchCode, b.notes);
      if (lotList.length === 0) continue;

      const activeZak = b.status === 'active' && b.remainingQty > 0 ? b.remainingQty : 0;
      for (const lotCode of lotList) {
        recordLotEntry({
          lotCode,
          groupSize: lotList.length,
          batchId: b.id,
          productId: b.productId,
          sku: b.sku,
          productName: b.productName,
          supplier: b.supplier || '',
          goodsOwner: (b.goodsOwner || '') as GoodsOwner | '',
          rackCode: b.rackCode,
          warehouse: b.warehouse,
          inboundZak: b.initialQty,
          activeZak,
          occurredAtMs: b.receivedAtMs,
          referenceNo: '',
          sageNo: b.sageTransactionNo || '',
          notes: b.notes || '',
        });
      }
    }

    const sortedRows: MasterLotRow[] = Array.from(lotMap.values())
      .map(({ _seenBatchIds: _b, _seenLocs: _l, _seenWh: _w, ...rest }) => rest)
      .sort((a, b) => b.lastReceivedAtMs - a.lastReceivedAtMs);

    const activeCount = sortedRows.filter((r) => r.activeStockZak > 0).length;

    return {
      rows: sortedRows,
      totalInboundEntries: inboundMovements.length,
      activeLotCount: activeCount,
      uniqueSkuCount: skuSet.size,
    };
  }, [products, batches, movements]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (statusFilter === 'active' && row.activeStockZak <= 0) return false;
      if (statusFilter === 'depleted' && row.activeStockZak > 0) return false;
      if (ownerFilter !== 'ALL' && row.goodsOwner !== ownerFilter) return false;
      if (!q) return true;

      return (
        row.lotCode.toLowerCase().includes(q) ||
        row.sku.toLowerCase().includes(q) ||
        row.productName.toLowerCase().includes(q) ||
        row.grade.toLowerCase().includes(q) ||
        row.supplier.toLowerCase().includes(q) ||
        row.goodsOwner.toLowerCase().includes(q) ||
        row.locations.some((loc) => loc.toLowerCase().includes(q)) ||
        row.latestReferenceNo.toLowerCase().includes(q) ||
        row.latestSageNo.toLowerCase().includes(q) ||
        row.latestNotes.toLowerCase().includes(q)
      );
    });
  }, [rows, search, statusFilter, ownerFilter]);

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="rounded-2xl bg-gradient-to-r from-emerald-950 via-emerald-800 to-emerald-700 p-4 sm:p-6 text-white shadow-sm">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 rounded-lg bg-yellow-400/20 border border-yellow-300/30 px-3 py-1 text-xs font-semibold tracking-wide text-yellow-200 backdrop-blur-sm">
              <Tags className="h-3.5 w-3.5" />
              DATA LOT DARI BARANG MASUK
            </div>
            <h1 className="mt-2 font-display text-xl sm:text-2xl font-bold tracking-tight">
              Master Lot
            </h1>
            <p className="mt-1 max-w-2xl text-xs sm:text-sm text-emerald-100">
              Daftar seluruh nomor Lot yang bersumber dari data Barang Masuk yang diinput operator,
              lengkap dengan kode SKU, grade, pemasok, lokasi pallet, dan status stoknya.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3">
            <div className="grid grid-cols-3 gap-2 sm:gap-2.5 text-left">
              <div className="rounded-xl border border-white/15 bg-white/10 px-2.5 sm:px-3.5 py-2 backdrop-blur-sm">
                <p className="text-[11px] font-medium text-emerald-200">Total Lot</p>
                <p className="font-mono text-base sm:text-lg font-bold text-yellow-300 tabular-nums">
                  {formatNumber(rows.length)}
                </p>
              </div>
              <div className="rounded-xl border border-white/15 bg-white/10 px-2.5 sm:px-3.5 py-2 backdrop-blur-sm">
                <p className="text-[11px] font-medium text-emerald-200">Lot Aktif</p>
                <p className="font-mono text-base sm:text-lg font-bold text-white tabular-nums">
                  {formatNumber(activeLotCount)}
                </p>
              </div>
              <div className="rounded-xl border border-white/15 bg-white/10 px-2.5 sm:px-3.5 py-2 backdrop-blur-sm">
                <p className="text-[11px] font-medium text-emerald-200">SKU Terkait</p>
                <p className="font-mono text-base sm:text-lg font-bold text-white tabular-nums">
                  {formatNumber(uniqueSkuCount)}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenInbound}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-yellow-400 px-4 py-2.5 min-h-[42px] text-xs font-bold text-emerald-950 shadow-sm transition-colors hover:bg-yellow-300"
            >
              <ArrowDownToLine className="h-4 w-4" />
              Input Barang Masuk
            </button>
          </div>
        </div>
      </div>

      {/* Filter & Pencarian Lot */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari No. Lot, kode SKU, nama bahan, grade, pemasok, lokasi pallet, atau No. Sage..."
              aria-label="Pencarian Lot"
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2.5 pl-10 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                title="Hapus pencarian"
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-slate-200/60 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex max-w-full overflow-x-auto rounded-xl border border-slate-200 bg-slate-50 p-1">
              {(
                [
                  { id: 'all', label: `Semua (${rows.length})` },
                  { id: 'active', label: `Stok Aktif (${activeLotCount})` },
                  { id: 'depleted', label: `Stok Habis (${rows.length - activeLotCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    statusFilter === tab.id
                      ? 'bg-emerald-700 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="inline-flex max-w-full overflow-x-auto rounded-xl border border-slate-200 bg-slate-50 p-1">
              {(['ALL', 'Bukit', 'Alokasi'] as const).map((owner) => (
                <button
                  key={owner}
                  type="button"
                  onClick={() => setOwnerFilter(owner)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                    ownerFilter === owner
                      ? 'bg-yellow-400 text-emerald-950 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900 font-semibold'
                  }`}
                >
                  {owner === 'ALL' ? 'Semua Pemilik' : owner}
                </button>
              ))}
            </div>
          </div>
        </div>

        {(search || statusFilter !== 'all' || ownerFilter !== 'ALL') && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs text-slate-500">
            <span>
              Menampilkan <strong className="text-slate-800">{filteredRows.length}</strong> dari{' '}
              <strong className="text-slate-800">{rows.length}</strong> Lot (sumber:{' '}
              {formatNumber(totalInboundEntries)} transaksi masuk)
            </span>
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setStatusFilter('all');
                setOwnerFilter('ALL');
              }}
              className="font-semibold text-emerald-700 hover:text-emerald-800"
            >
              Reset Filter
            </button>
          </div>
        )}
      </div>

      {/* Tabel Master Lot */}
      <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
        {rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700">
              <Tags className="h-6 w-6" />
            </div>
            <h3 className="mt-3 font-display text-base font-bold text-slate-900">
              Belum Ada Data Lot
            </h3>
            <p className="mt-1 max-w-md text-sm text-slate-500">
              Data Master Lot berasal langsung dari No. Lot yang Anda masukkan saat melakukan
              transaksi Barang Masuk.
            </p>
            <button
              type="button"
              onClick={onOpenInbound}
              className="mt-4 inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              <ArrowDownToLine className="h-4 w-4" />
              Input Barang Masuk Sekarang
            </button>
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <Search className="h-8 w-8 text-slate-300" />
            <p className="mt-3 text-sm font-semibold text-slate-700">
              Lot "{search}" tidak ditemukan
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Coba kata kunci No. Lot, kode SKU, nama bahan, grade, atau ubah filter status.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Card List */}
            <div className="md:hidden divide-y divide-slate-100">
              {filteredRows.map((row) => {
                const hasActive = row.activeStockZak > 0;
                return (
                  <div key={row.lotCode} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-mono text-xs font-bold text-emerald-800">
                            {row.lotCode}
                          </span>
                          {row.grade && (
                            <span className="inline-flex rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                              {row.grade}
                            </span>
                          )}
                          {row.goodsOwner && (
                            <span
                              className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${getOwnerBadgeClass(
                                row.goodsOwner
                              )}`}
                            >
                              {row.goodsOwner}
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-semibold text-slate-900 leading-snug">
                          {row.productName}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500">
                          {row.sku}
                          {row.supplier ? ` · ${row.supplier}` : ''}
                        </p>
                      </div>

                      <div className="text-right shrink-0 tabular-nums">
                        {hasActive ? (
                          <div>
                            <span className="inline-flex items-center gap-1 font-mono text-sm font-bold text-emerald-700">
                              <PackageCheck className="h-3.5 w-3.5" />
                              {formatNumber(row.activeStockZak)} zak
                            </span>
                            <p className="font-mono text-[11px] text-slate-500">
                              {formatNumber(zakToKg(row.activeStockZak))} kg
                            </p>
                          </div>
                        ) : (
                          <span className="inline-flex rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500">
                            Habis
                          </span>
                        )}
                      </div>
                    </div>

                    {row.locations.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {row.locations.map((loc) => (
                          <span
                            key={loc}
                            className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-800"
                          >
                            {loc}
                          </span>
                        ))}
                        {row.warehouses.length > 0 && (
                          <span className="text-[11px] text-slate-500">
                            {row.warehouses
                              .map((w) => getWarehouseDisplayName(w as StockBatch['warehouse']))
                              .join(', ')}
                          </span>
                        )}
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-slate-500">
                      <div className="space-y-0.5">
                        <p className="tabular-nums">
                          Masuk:{' '}
                          <span className="font-mono font-semibold text-slate-800">
                            {formatNumber(row.totalInboundZak)} zak
                          </span>{' '}
                          · {formatDateTime(row.lastReceivedAtMs)}
                        </p>
                        {row.latestSageNo && (
                          <p className="font-mono text-emerald-700">Sage: {row.latestSageNo}</p>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => onTrackBatch(row.lotCode)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 min-h-[38px] text-xs font-semibold text-emerald-800 hover:bg-yellow-100 transition-colors shrink-0"
                      >
                        <ScanSearch className="h-3.5 w-3.5" />
                        Lacak
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">No. Lot</th>
                    <th className="px-4 py-3">SKU &amp; Nama Bahan</th>
                    <th className="px-4 py-3">Grade</th>
                    <th className="px-4 py-3">Pemasok &amp; Pemilik</th>
                    <th className="px-4 py-3">Lokasi Pallet</th>
                    <th className="px-4 py-3 text-right">Masuk</th>
                    <th className="px-4 py-3 text-right">Sisa Stok Batch</th>
                    <th className="px-4 py-3">Tanggal Masuk &amp; Sage</th>
                    <th className="px-4 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {filteredRows.map((row) => {
                    const hasActive = row.activeStockZak > 0;
                    return (
                      <tr key={row.lotCode} className="hover:bg-slate-50/80 transition-colors">
                        <td className="px-4 py-3 align-top">
                          <div className="flex flex-col gap-1">
                            <span className="inline-flex w-fit items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-mono text-xs font-bold text-emerald-800">
                              {row.lotCode}
                            </span>
                            {row.multiLotGroupSize > 1 && (
                              <span className="text-[11px] font-medium text-slate-500">
                                Gabungan {row.multiLotGroupSize} Lot
                              </span>
                            )}
                            {row.entryCount > 1 && (
                              <span className="text-[11px] font-medium text-amber-700">
                                {row.entryCount}x transaksi masuk
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-4 py-3 align-top">
                          <div className="font-mono text-[11px] font-bold text-slate-600">
                            {row.sku}
                          </div>
                          <div className="mt-0.5 font-semibold text-slate-900">
                            {row.productName}
                          </div>
                        </td>

                        <td className="px-4 py-3 align-top">
                          {row.grade ? (
                            <span className="inline-flex rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                              {row.grade}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>

                        <td className="px-4 py-3 align-top">
                          <div className="font-medium text-slate-800">
                            {row.supplier || <span className="text-slate-400">—</span>}
                          </div>
                          {row.goodsOwner && (
                            <span
                              className={`mt-1 inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${getOwnerBadgeClass(
                                row.goodsOwner
                              )}`}
                            >
                              {row.goodsOwner}
                            </span>
                          )}
                        </td>

                        <td className="px-4 py-3 align-top">
                          {row.locations.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {row.locations.map((loc) => (
                                <span
                                  key={loc}
                                  className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-800"
                                >
                                  {loc}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                          {row.warehouses.length > 0 && (
                            <div className="mt-1 text-[11px] text-slate-500">
                              {row.warehouses
                                .map((w) => getWarehouseDisplayName(w as StockBatch['warehouse']))
                                .join(', ')}
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3 text-right align-top">
                          <div className="font-mono font-bold text-slate-900 tabular-nums">
                            {formatNumber(row.totalInboundZak)} zak
                          </div>
                          <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                            {formatNumber(zakToKg(row.totalInboundZak))} kg
                          </div>
                        </td>

                        <td className="px-4 py-3 text-right align-top">
                          {hasActive ? (
                            <div>
                              <span className="inline-flex items-center gap-1 font-mono font-bold text-emerald-700 tabular-nums">
                                <PackageCheck className="h-3.5 w-3.5" />
                                {formatNumber(row.activeStockZak)} zak
                              </span>
                              <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                                {formatNumber(zakToKg(row.activeStockZak))} kg
                              </div>
                            </div>
                          ) : (
                            <span className="inline-flex rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500">
                              Habis
                            </span>
                          )}
                        </td>

                        <td className="px-4 py-3 align-top">
                          <div className="font-medium text-slate-800">
                            {formatDateTime(row.lastReceivedAtMs)}
                          </div>
                          {row.latestSageNo && (
                            <div className="mt-0.5 font-mono text-[11px] text-emerald-700">
                              Sage: {row.latestSageNo}
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3 text-right align-top">
                          <button
                            type="button"
                            onClick={() => onTrackBatch(row.lotCode)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-400 hover:bg-yellow-50 hover:text-emerald-900 transition-colors"
                          >
                            <ScanSearch className="h-3.5 w-3.5" />
                            Lacak
                          </button>
                        </td>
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
