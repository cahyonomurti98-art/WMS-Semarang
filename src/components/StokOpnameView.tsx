import {
  AlertCircle,
  Check,
  CheckCircle2,
  ClipboardCheck,
  FileDown,
  FileSpreadsheet,
  Package,
  RotateCcw,
  Scale,
  Search,
} from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { recordStockOpname } from '../services/wmsService';
import {
  WAREHOUSE_DEFINITIONS,
  kgToZak,
  normalizeQty,
  zakToKg,
  type Movement,
  type StockBatch,
  type WarehouseCode,
} from '../types/wms';
import { formatDateTime, formatNumber, sortBatchesFifo } from '../utils/fifo';
import { exportStokOpnameToExcel, exportStokOpnameToPdf } from '../utils/opnameExport';

interface StokOpnameViewProps {
  ownerId: string;
  operatorName: string;
  batches: StockBatch[];
  movements: Movement[];
  onSuccess: (msg: string) => void;
}

export function StokOpnameView({
  ownerId,
  operatorName,
  batches,
  movements,
  onSuccess,
}: StokOpnameViewProps) {
  const [warehouseFilter, setWarehouseFilter] = useState<'ALL' | WarehouseCode>('ALL');
  const [search, setSearch] = useState('');
  const [inputUnitMode, setInputUnitMode] = useState<'zak' | 'kg'>('zak');
  const [physicalByBatchId, setPhysicalByBatchId] = useState<Record<string, string>>({});
  const [noteByBatchId, setNoteByBatchId] = useState<Record<string, string>>({});
  const [globalNote, setGlobalNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSaved, setLastSaved] = useState(false);

  const activeBatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = batches.filter((b) => {
      if (b.status !== 'active' || b.remainingQty <= 0) return false;
      if (warehouseFilter !== 'ALL' && b.warehouse !== warehouseFilter) return false;
      if (!q) return true;
      return (
        b.rackCode.toLowerCase().includes(q) ||
        b.sku.toLowerCase().includes(q) ||
        b.productName.toLowerCase().includes(q) ||
        b.batchCode.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      const rackCmp = a.rackCode.localeCompare(b.rackCode, 'id', { numeric: true });
      if (rackCmp !== 0) return rackCmp;
      return sortBatchesFifo([a, b])[0].id === a.id ? -1 : 1;
    });
  }, [batches, warehouseFilter, search]);

  const evaluatedRows = useMemo(() => {
    return activeBatches.map((b) => {
      const raw = physicalByBatchId[b.id];
      const hasInput = raw !== undefined && raw.trim() !== '';
      const num = hasInput ? Number(raw) : NaN;
      const validNum = hasInput && Number.isFinite(num) && num >= 0;
      const kgRemainder = 0;
      const physicalZak = validNum
        ? inputUnitMode === 'zak'
          ? normalizeQty(num)
          : kgToZak(num)
        : null;
      const rawDiff = physicalZak !== null ? physicalZak - b.remainingQty : 0;
      const absDiff = normalizeQty(Math.abs(rawDiff));
      const diffZak = physicalZak !== null ? (rawDiff >= 0 ? absDiff : -absDiff) : 0;
      return {
        batch: b,
        raw: raw ?? '',
        hasInput,
        kgRemainder,
        physicalZak,
        diffZak,
        note: noteByBatchId[b.id] ?? '',
      };
    });
  }, [activeBatches, physicalByBatchId, noteByBatchId, inputUnitMode]);

  const summary = useMemo(() => {
    let counted = 0;
    let matched = 0;
    let surplusRows = 0;
    let surplusZak = 0;
    let shortageRows = 0;
    let shortageZak = 0;
    const hasInvalidKg = false;

    for (const r of evaluatedRows) {
      if (!r.hasInput || r.physicalZak === null) continue;
      counted += 1;
      if (r.diffZak === 0) {
        matched += 1;
      } else if (r.diffZak > 0) {
        surplusRows += 1;
        surplusZak = normalizeQty(surplusZak + r.diffZak);
      } else {
        shortageRows += 1;
        shortageZak = normalizeQty(shortageZak + Math.abs(r.diffZak));
      }
    }

    return {
      total: evaluatedRows.length,
      counted,
      matched,
      surplusRows,
      surplusZak,
      shortageRows,
      shortageZak,
      changedCount: surplusRows + shortageRows,
      hasInvalidKg,
    };
  }, [evaluatedRows]);

  const opnameHistory = useMemo(
    () => movements.filter((m) => m.referenceNo.startsWith('OPN-')).slice(0, 20),
    [movements]
  );

  const switchUnitMode = (nextMode: 'zak' | 'kg') => {
    if (nextMode === inputUnitMode) return;
    setPhysicalByBatchId((prev) => {
      const next: Record<string, string> = {};
      for (const [id, raw] of Object.entries(prev)) {
        if (!raw.trim()) continue;
        const num = Number(raw);
        if (!Number.isFinite(num) || num < 0) continue;
        next[id] =
          nextMode === 'kg'
            ? String(zakToKg(normalizeQty(num)))
            : String(kgToZak(num));
      }
      return next;
    });
    setInputUnitMode(nextMode);
  };

  const setPhysicalValue = (batchId: string, val: string) => {
    setPhysicalByBatchId((prev) => ({ ...prev, [batchId]: val }));
  };

  const fillMatchForRow = (batch: StockBatch) => {
    const v =
      inputUnitMode === 'zak' ? String(batch.remainingQty) : String(zakToKg(batch.remainingQty));
    setPhysicalValue(batch.id, v);
  };

  const fillAllMatchSystem = () => {
    const next: Record<string, string> = { ...physicalByBatchId };
    for (const b of activeBatches) {
      next[b.id] =
        inputUnitMode === 'zak' ? String(b.remainingQty) : String(zakToKg(b.remainingQty));
    }
    setPhysicalByBatchId(next);
  };

  const handleReset = () => {
    setPhysicalByBatchId({});
    setNoteByBatchId({});
    setGlobalNote('');
    setError(null);
    setLastSaved(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLastSaved(false);

    const adjustments = evaluatedRows
      .filter((r) => r.hasInput && r.physicalZak !== null && r.diffZak !== 0)
      .map((r) => ({
        batch: r.batch,
        physicalQty: r.physicalZak!,
        note: r.note,
      }));

    if (adjustments.length === 0) {
      setError(
        'Belum ada selisih stok untuk disesuaikan. Ubah nilai Stok Fisik pada baris yang berbeda dengan sistem.'
      );
      return;
    }

    setSaving(true);
    try {
      const res = await recordStockOpname({
        ownerId,
        operatorName,
        adjustments,
        globalNote,
      });
      setLastSaved(true);
      const sign = res.netDiffZak > 0 ? '+' : '';
      onSuccess(
        `Stok Opname tersimpan (${res.adjustedCount} penyesuaian, selisih bersih ${sign}${formatNumber(
          res.netDiffZak
        )} zak).`
      );
      setPhysicalByBatchId({});
      setNoteByBatchId({});
      setGlobalNote('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan hasil stok opname.');
    } finally {
      setSaving(false);
    }
  };

  const warehouseFilterLabel = useMemo(() => {
    if (warehouseFilter === 'ALL') return 'Semua Gudang (A–H, KR, PB)';
    const def = WAREHOUSE_DEFINITIONS.find((w) => w.code === warehouseFilter);
    return def ? `${def.name} (${def.zoneLabel})` : warehouseFilter;
  }, [warehouseFilter]);

  const handleDownloadExcel = async () => {
    if (exportingExcel) return;
    setExportingExcel(true);
    setError(null);
    try {
      const filename = await exportStokOpnameToExcel({
        rows: evaluatedRows,
        opnameHistory,
        summary,
        warehouseFilterLabel,
        searchQuery: search,
        operatorName,
        globalNote,
      });
      onSuccess(`File Excel "${filename}" berhasil diunduh.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat file Excel.');
    } finally {
      setExportingExcel(false);
    }
  };

  const handleDownloadPdf = () => {
    if (exportingPdf) return;
    setExportingPdf(true);
    setError(null);
    try {
      const filename = exportStokOpnameToPdf({
        rows: evaluatedRows,
        opnameHistory,
        summary,
        warehouseFilterLabel,
        searchQuery: search,
        operatorName,
        globalNote,
      });
      onSuccess(`Laporan PDF "${filename}" berhasil diunduh.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat file PDF.');
    } finally {
      setExportingPdf(false);
    }
  };

  const canExport = evaluatedRows.length > 0 || opnameHistory.length > 0;

  return (
    <div className="space-y-6">
      {/* Green & Yellow Hero Header */}
      <div className="bg-gradient-to-r from-emerald-950 via-emerald-800 to-amber-600 rounded-2xl p-4 sm:p-6 text-white flex flex-col xl:flex-row xl:items-center justify-between gap-4 sm:gap-5 shadow-sm">
        <div className="flex items-start gap-3 sm:gap-4">
          <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-yellow-400 text-emerald-950 flex items-center justify-center shrink-0 shadow-xs">
            <ClipboardCheck className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">Stok Opname</h1>
            <p className="text-xs sm:text-sm text-emerald-50/90 mt-1">
              Cocokkan stok fisik di lantai pallet dengan catatan sistem · selisih otomatis tercatat di Kartu Stok &amp; memperbarui denah
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3.5 sm:gap-4 xl:border-l xl:border-white/20 xl:pl-6 tabular-nums">
          <div className="flex items-baseline sm:block justify-between gap-2">
            <div>
              <p className="text-xs text-emerald-100">Lot Aktif Terpantau</p>
              <p className="text-xl font-bold font-mono text-yellow-300 mt-0.5">
                {formatNumber(summary.total)}{' '}
                <span className="text-xs font-sans font-medium text-emerald-100">lot</span>
              </p>
            </div>
            <p className="text-[11px] font-mono text-emerald-100/90">
              {summary.changedCount} selisih siap disesuaikan
            </p>
          </div>

          <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={handleDownloadExcel}
              disabled={!canExport || exportingExcel}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 sm:px-4 py-2.5 min-h-[44px] text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white border border-emerald-400/50 rounded-xl transition-colors whitespace-nowrap shrink-0 shadow-xs disabled:opacity-50"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>{exportingExcel ? 'Menyiapkan...' : 'Unduh Excel'}</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={!canExport || exportingPdf}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 sm:px-4 py-2.5 min-h-[44px] text-xs font-bold bg-yellow-400 text-emerald-950 hover:bg-yellow-300 rounded-xl transition-colors whitespace-nowrap shrink-0 shadow-xs disabled:opacity-50"
            >
              <FileDown className="w-4 h-4 text-emerald-950" />
              <span>{exportingPdf ? 'Menyiapkan...' : 'Unduh PDF'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Live Summary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 tabular-nums">
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <p className="text-xs font-medium text-slate-500">Sudah Dihitung</p>
          <p className="text-xl font-bold font-mono text-slate-900 mt-1">
            {formatNumber(summary.counted)}{' '}
            <span className="text-xs font-sans font-normal text-slate-400">
              / {formatNumber(summary.total)}
            </span>
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">{summary.matched} sesuai sistem</p>
        </div>

        <div className="bg-white border border-emerald-200 rounded-2xl p-4 shadow-xs">
          <p className="text-xs font-semibold text-emerald-700">Selisih Lebih (+)</p>
          <p className="text-xl font-bold font-mono text-emerald-700 mt-1">
            +{formatNumber(summary.surplusZak)}{' '}
            <span className="text-xs font-sans font-normal">zak</span>
          </p>
          <p className="text-[11px] font-mono text-slate-500 mt-0.5">
            {summary.surplusRows} lot · +{formatNumber(zakToKg(summary.surplusZak))} kg
          </p>
        </div>

        <div className="bg-white border border-rose-200 rounded-2xl p-4 shadow-xs">
          <p className="text-xs font-semibold text-rose-700">Selisih Kurang (-)</p>
          <p className="text-xl font-bold font-mono text-rose-700 mt-1">
            -{formatNumber(summary.shortageZak)}{' '}
            <span className="text-xs font-sans font-normal">zak</span>
          </p>
          <p className="text-[11px] font-mono text-slate-500 mt-0.5">
            {summary.shortageRows} lot · -{formatNumber(zakToKg(summary.shortageZak))} kg
          </p>
        </div>

        <div className="bg-white border border-amber-300 rounded-2xl p-4 shadow-xs">
          <p className="text-xs font-semibold text-amber-800">Siap Disimpan</p>
          <p className="text-xl font-bold font-mono text-amber-900 mt-1">
            {formatNumber(summary.changedCount)}{' '}
            <span className="text-xs font-sans font-normal">baris</span>
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Otomatis masuk log OPN</p>
        </div>
      </div>

      {/* Main Opname Worksheet Form */}
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs"
      >
        {/* Toolbar */}
        <div className="p-4 sm:p-5 border-b border-slate-100 space-y-3.5 sm:space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3 flex-1">
              <div className="relative flex-1 sm:min-w-[220px] sm:max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari lokasi (A1), SKU, atau nama barang..."
                  className="w-full pl-9 pr-3 py-2.5 sm:py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-emerald-600"
                />
              </div>

              <select
                value={warehouseFilter}
                onChange={(e) => setWarehouseFilter(e.target.value as 'ALL' | WarehouseCode)}
                className="w-full sm:w-auto px-3.5 py-2.5 sm:py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-emerald-600"
              >
                <option value="ALL">Semua Gudang (A–H, KR, PB)</option>
                {WAREHOUSE_DEFINITIONS.map((w) => (
                  <option key={w.code} value={w.code}>
                    {w.name} ({w.zoneLabel})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
              {/* Colored Zak / Kg toggle */}
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => switchUnitMode('zak')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] text-xs font-bold rounded-xl border transition-all ${
                    inputUnitMode === 'zak'
                      ? 'bg-emerald-700 border-emerald-800 text-white shadow-xs'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-900 hover:bg-emerald-100'
                  }`}
                >
                  <Package className="w-3.5 h-3.5" />
                  <span>Input Zak</span>
                </button>
                <button
                  type="button"
                  onClick={() => switchUnitMode('kg')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] text-xs font-bold rounded-xl border transition-all ${
                    inputUnitMode === 'kg'
                      ? 'bg-yellow-400 border-yellow-500 text-emerald-950 shadow-xs'
                      : 'bg-yellow-50 border-yellow-300 text-amber-950 hover:bg-yellow-100'
                  }`}
                >
                  <Scale className="w-3.5 h-3.5" />
                  <span>Input Kg</span>
                </button>
              </div>

              <button
                type="button"
                onClick={fillAllMatchSystem}
                disabled={activeBatches.length === 0}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[40px] text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl transition-colors disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Samakan Semua</span>
              </button>
            </div>
          </div>

          {error && (
            <div className="p-3.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {lastSaved && !error && (
            <div className="p-3.5 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center gap-2 font-medium">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                Hasil Stok Opname berhasil disimpan &amp; langsung memperbarui stok, denah, serta
                Kartu Stok.
              </span>
            </div>
          )}
        </div>

        {/* Opname Table */}
        {evaluatedRows.length === 0 ? (
          <div className="py-14 px-6 text-center space-y-2">
            <p className="text-sm font-medium text-slate-700">
              Tidak ada lot stok aktif yang cocok dengan filter ini.
            </p>
            <p className="text-xs text-slate-500">
              Jika menemukan barang fisik di lokasi yang di sistem kosong, catat melalui menu{' '}
              <strong>Barang Masuk</strong>.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Card List (< md) — thumb-friendly physical count */}
            <div className="md:hidden divide-y divide-slate-200">
              {evaluatedRows.map((row) => {
                const b = row.batch;
                const cardHighlight =
                  row.kgRemainder !== 0
                    ? 'bg-red-50/40'
                    : row.hasInput && row.diffZak > 0
                    ? 'bg-emerald-50/40'
                    : row.hasInput && row.diffZak < 0
                    ? 'bg-rose-50/40'
                    : '';

                return (
                  <div key={b.id} className={`p-4 space-y-3 ${cardHighlight}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-900">
                            {b.rackCode}
                          </span>
                          <span className="text-xs font-mono font-semibold text-slate-500 truncate">
                            {b.sku}
                          </span>
                        </div>
                        <p className="font-semibold text-sm text-slate-900 mt-1 leading-snug">
                          {b.productName}
                        </p>
                      </div>
                      <div className="text-right font-mono tabular-nums shrink-0">
                        <p className="text-[11px] font-sans text-slate-500">Sistem</p>
                        <p className="text-sm font-bold text-slate-900">
                          {formatNumber(b.remainingQty)} zak
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {formatNumber(zakToKg(b.remainingQty))} kg
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <div className="flex-1">
                        <input
                          type="number"
                          inputMode="decimal"
                          min={0}
                          step="any"
                          value={row.raw}
                          onChange={(e) => setPhysicalValue(b.id, e.target.value)}
                          placeholder={
                            inputUnitMode === 'zak'
                              ? `Fisik (${b.remainingQty} zak)`
                              : `Fisik (${zakToKg(b.remainingQty)} kg)`
                          }
                          className={`w-full px-3.5 py-2.5 min-h-[44px] text-base font-mono font-bold tabular-nums rounded-xl border-2 focus:outline-none focus:bg-white ${
                            inputUnitMode === 'zak'
                              ? 'bg-emerald-50/40 border-emerald-400 text-slate-900 focus:border-emerald-600'
                              : 'bg-yellow-50/50 border-yellow-400 text-slate-900 focus:border-amber-600'
                          }`}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => fillMatchForRow(b)}
                        className="px-3.5 py-2.5 min-h-[44px] text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-xl transition-colors whitespace-nowrap shrink-0"
                      >
                        Sesuai
                      </button>
                      <div className="min-w-[74px] text-right font-mono text-xs tabular-nums shrink-0">
                        {!row.hasInput ? (
                          <span className="text-slate-300">—</span>
                        ) : row.diffZak === 0 ? (
                          <span className="inline-block px-2 py-1 rounded-md bg-slate-100 text-slate-700 font-semibold">
                            0
                          </span>
                        ) : row.diffZak > 0 ? (
                          <span className="font-bold text-emerald-700">
                            +{formatNumber(row.diffZak)}
                          </span>
                        ) : (
                          <span className="font-bold text-rose-700">
                            {formatNumber(row.diffZak)}
                          </span>
                        )}
                      </div>
                    </div>

                    <input
                      type="text"
                      value={row.note}
                      onChange={(e) =>
                        setNoteByBatchId((prev) => ({ ...prev, [b.id]: e.target.value }))
                      }
                      placeholder="Keterangan selisih (opsional)"
                      maxLength={80}
                      className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-emerald-600"
                    />
                  </div>
                );
              })}
            </div>

            {/* Desktop Table (md+) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                    <th className="py-3 px-4">Lokasi</th>
                    <th className="py-3 px-4">Nama Barang</th>
                    <th className="py-3 px-4 text-right">Stok Sistem</th>
                    <th className="py-3 px-4">
                      Stok Fisik ({inputUnitMode === 'zak' ? 'Zak' : 'Kg'})
                    </th>
                    <th className="py-3 px-4 text-right">Selisih</th>
                    <th className="py-3 px-4">Keterangan Selisih</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {evaluatedRows.map((row) => {
                    const b = row.batch;
                    const rowHighlight =
                      row.kgRemainder !== 0
                        ? 'bg-red-50/40'
                        : row.hasInput && row.diffZak > 0
                        ? 'bg-emerald-50/40'
                        : row.hasInput && row.diffZak < 0
                        ? 'bg-rose-50/40'
                        : '';

                    return (
                      <tr key={b.id} className={`transition-colors ${rowHighlight}`}>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className="font-mono text-xs font-bold px-2 py-1 rounded-md bg-slate-100 text-slate-900">
                            {b.rackCode}
                          </span>
                        </td>

                        <td className="py-3 px-4 min-w-[200px]">
                          <p className="font-medium text-slate-900 leading-snug">{b.productName}</p>
                          <p className="text-xs font-mono text-slate-500 mt-0.5 font-semibold">
                            {b.sku}
                          </p>
                        </td>

                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                          <span className="font-bold text-slate-900">
                            {formatNumber(b.remainingQty)} zak
                          </span>
                          <span className="block text-[11px] text-slate-400">
                            {formatNumber(zakToKg(b.remainingQty))} kg
                          </span>
                        </td>

                        <td className="py-3 px-4 min-w-[190px]">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              inputMode="decimal"
                              min={0}
                              step="any"
                              value={row.raw}
                              onChange={(e) => setPhysicalValue(b.id, e.target.value)}
                              placeholder={
                                inputUnitMode === 'zak'
                                  ? `${b.remainingQty} zak`
                                  : `${zakToKg(b.remainingQty)} kg`
                              }
                              className={`w-28 px-3 py-2 text-sm font-mono font-bold tabular-nums rounded-xl border-2 focus:outline-none focus:bg-white ${
                                inputUnitMode === 'zak'
                                  ? 'bg-emerald-50/40 border-emerald-400 text-slate-900 focus:border-emerald-600'
                                  : 'bg-yellow-50/50 border-yellow-400 text-slate-900 focus:border-amber-600'
                              }`}
                            />
                            <button
                              type="button"
                              onClick={() => fillMatchForRow(b)}
                              className="px-2.5 py-2 text-[11px] font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
                              title="Samakan dengan stok sistem"
                            >
                              Sesuai
                            </button>
                          </div>
                        </td>

                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                          {!row.hasInput ? (
                            <span className="text-slate-300">—</span>
                          ) : row.diffZak === 0 ? (
                            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-100 text-slate-600 font-semibold">
                              0 (Sesuai)
                            </span>
                          ) : row.diffZak > 0 ? (
                            <div>
                              <span className="font-bold text-emerald-700">
                                +{formatNumber(row.diffZak)} zak
                              </span>
                              <span className="block text-[10px] text-emerald-600">
                                +{formatNumber(zakToKg(row.diffZak))} kg
                              </span>
                            </div>
                          ) : (
                            <div>
                              <span className="font-bold text-rose-700">
                                {formatNumber(row.diffZak)} zak
                              </span>
                              <span className="block text-[10px] text-rose-600">
                                {formatNumber(zakToKg(row.diffZak))} kg
                              </span>
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-4 min-w-[180px]">
                          <input
                            type="text"
                            value={row.note}
                            onChange={(e) =>
                              setNoteByBatchId((prev) => ({ ...prev, [b.id]: e.target.value }))
                            }
                            placeholder="Mis. zak robek / selisih hitung"
                            maxLength={80}
                            className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* Footer Submit Bar */}
        <div className="p-4 sm:p-5 bg-slate-50/70 border-t border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4">
          <input
            type="text"
            value={globalNote}
            onChange={(e) => setGlobalNote(e.target.value)}
            placeholder="Catatan umum Stok Opname (mis. Opname bulanan - Shift 1)"
            maxLength={100}
            className="flex-1 px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-emerald-600"
          />

          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] text-sm font-medium text-slate-600 hover:text-slate-900 bg-white sm:bg-transparent border border-slate-200 sm:border-transparent hover:bg-slate-200/70 rounded-xl transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Reset Hitungan</span>
            </button>
            <button
              type="submit"
              disabled={saving || summary.changedCount === 0 || summary.hasInvalidKg}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] text-sm font-semibold bg-emerald-700 text-white rounded-xl hover:bg-emerald-800 transition-colors shadow-xs disabled:opacity-50"
            >
              <ClipboardCheck className="w-4 h-4" />
              <span>
                {saving
                  ? 'Menyimpan...'
                  : `Simpan Penyesuaian (${summary.changedCount} Lot)`}
              </span>
            </button>
          </div>
        </div>
      </form>

      {/* Opname History */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900">
            Riwayat Penyesuaian Stok Opname ({opnameHistory.length})
          </h2>
          <span className="text-xs text-slate-500 shrink-0">Audit otomatis OPN</span>
        </div>

        {opnameHistory.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-500">
            Belum ada penyesuaian Stok Opname yang tercatat.
          </p>
        ) : (
          <>
            <div className="md:hidden divide-y divide-slate-100">
              {opnameHistory.map((m) => {
                const isSurplus = m.type === 'IN';
                return (
                  <div key={m.id} className="p-4 space-y-1.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-900">
                            {m.rackCode}
                          </span>
                          <span className="text-xs text-slate-500 tabular-nums">
                            {formatDateTime(m.occurredAtMs)}
                          </span>
                        </div>
                        <p className="font-semibold text-sm text-slate-900 mt-1">{m.productName}</p>
                        <p className="text-xs font-mono text-slate-500">{m.sku}</p>
                      </div>
                      <div className="text-right font-mono text-xs tabular-nums shrink-0">
                        <p className={`font-bold ${isSurplus ? 'text-emerald-700' : 'text-rose-700'}`}>
                          {isSurplus ? '+' : '-'}
                          {formatNumber(m.quantity)} zak
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Saldo: {formatNumber(m.balanceAfter)} zak
                        </p>
                      </div>
                    </div>
                    <p className="text-xs text-slate-600">
                      {m.notes || m.counterparty} · Oleh: {m.operatorName}
                    </p>
                  </div>
                );
              })}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-5">Tanggal &amp; Waktu</th>
                    <th className="py-2.5 px-5">Nama Barang</th>
                    <th className="py-2.5 px-5">Lokasi</th>
                    <th className="py-2.5 px-5 text-right">Selisih</th>
                    <th className="py-2.5 px-5 text-right">Saldo Akhir</th>
                    <th className="py-2.5 px-5">Keterangan &amp; Petugas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {opnameHistory.map((m) => {
                    const isSurplus = m.type === 'IN';
                    return (
                      <tr key={m.id} className="hover:bg-amber-50/30 transition-colors">
                        <td className="py-2.5 px-5 whitespace-nowrap">
                          <p className="text-xs font-medium text-slate-800 tabular-nums">
                            {formatDateTime(m.occurredAtMs)}
                          </p>
                        </td>
                        <td className="py-2.5 px-5">
                          <p className="font-medium text-slate-900">{m.productName}</p>
                          <p className="text-xs font-mono text-slate-500">{m.sku}</p>
                        </td>
                        <td className="py-2.5 px-5 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                          {m.rackCode}
                        </td>
                        <td className="py-2.5 px-5 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                          <span
                            className={`font-bold ${
                              isSurplus ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {isSurplus ? '+' : '-'}
                            {formatNumber(m.quantity)} zak
                          </span>
                          <span className="block text-[11px] text-slate-400">
                            {isSurplus ? '+' : '-'}
                            {formatNumber(zakToKg(m.quantity))} kg
                          </span>
                        </td>
                        <td className="py-2.5 px-5 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                          <span className="font-semibold text-slate-900">
                            {formatNumber(m.balanceAfter)} zak
                          </span>
                        </td>
                        <td
                          className="py-2.5 px-5 text-xs text-slate-600 max-w-[260px] truncate"
                          title={m.notes || ''}
                        >
                          {m.notes || m.counterparty}
                          <span className="block text-[10px] text-slate-400">
                            Oleh: {m.operatorName}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
