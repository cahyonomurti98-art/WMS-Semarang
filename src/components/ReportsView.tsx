import { Download, Pencil, Printer, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  WAREHOUSE_DEFINITIONS,
  zakToKg,
  type Movement,
  type MovementType,
  type StockBatch,
  type WarehouseCode,
} from '../types/wms';
import {
  exportMovementsToCsv,
  formatDateTime,
  formatNumber,
  toIsoDateInput,
} from '../utils/fifo';

interface ReportsViewProps {
  movements: Movement[];
  batches: StockBatch[];
  hasTransactions: boolean;
  onTrackBatch: (batchCode: string) => void;
  onEditTransaction?: (movement: Movement) => void;
  onRequestResetTransactions: () => void;
}

type RangePreset = 'today' | '7d' | '30d' | 'all' | 'custom';
type ReportTab = 'log' | 'warehouse' | 'sku';

export function ReportsView({
  movements,
  batches,
  hasTransactions,
  onTrackBatch,
  onEditTransaction,
  onRequestResetTransactions,
}: ReportsViewProps) {
  const [preset, setPreset] = useState<RangePreset>('30d');
  const [startDate, setStartDate] = useState(() => {
    const d = new Date(Date.now() - 30 * 86_400_000);
    return toIsoDateInput(d);
  });
  const [endDate, setEndDate] = useState(() => toIsoDateInput(new Date()));
  const [warehouseFilter, setWarehouseFilter] = useState<'ALL' | WarehouseCode>('ALL');
  const [typeFilter, setTypeFilter] = useState<'ALL' | MovementType>('ALL');
  const [tab, setTab] = useState<ReportTab>('log');

  const filteredMovements = useMemo(() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

    let minMs = 0;
    let maxMs = Number.MAX_SAFE_INTEGER;

    if (preset === 'today') {
      minMs = todayStart;
    } else if (preset === '7d') {
      minMs = todayStart - 6 * 86_400_000;
    } else if (preset === '30d') {
      minMs = todayStart - 29 * 86_400_000;
    } else if (preset === 'custom') {
      if (startDate) {
        const [y, m, d] = startDate.split('-').map(Number);
        minMs = new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
      }
      if (endDate) {
        const [y, m, d] = endDate.split('-').map(Number);
        maxMs = new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
      }
    }

    return movements.filter((m) => {
      if (m.occurredAtMs < minMs || m.occurredAtMs > maxMs) return false;
      if (warehouseFilter !== 'ALL' && m.warehouse !== warehouseFilter) return false;
      if (typeFilter !== 'ALL' && m.type !== typeFilter) return false;
      return true;
    });
  }, [movements, preset, startDate, endDate, warehouseFilter, typeFilter]);

  const totals = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    let totalTransfer = 0;
    let countIn = 0;
    let countOut = 0;
    let countTransfer = 0;

    for (const m of filteredMovements) {
      if (m.type === 'IN') {
        totalIn += m.quantity;
        countIn += 1;
      } else if (m.type === 'OUT') {
        totalOut += m.quantity;
        countOut += 1;
      } else {
        totalTransfer += m.quantity;
        countTransfer += 1;
      }
    }

    return {
      totalIn,
      totalOut,
      totalTransfer,
      net: totalIn - totalOut,
      countIn,
      countOut,
      countTransfer,
      totalTx: filteredMovements.length,
    };
  }, [filteredMovements]);

  const warehouseRecap = useMemo(() => {
    return WAREHOUSE_DEFINITIONS.map((w) => {
      let inQty = 0;
      let outQty = 0;
      let transferCount = 0;
      for (const m of filteredMovements) {
        if (m.warehouse !== w.code) continue;
        if (m.type === 'IN') inQty += m.quantity;
        else if (m.type === 'OUT') outQty += m.quantity;
        else transferCount += 1;
      }
      const activeList = batches.filter((b) => b.warehouse === w.code && b.status === 'active');
      const currentStock = activeList.reduce((s, b) => s + b.remainingQty, 0);
      const occupiedRacks = new Set(activeList.map((b) => b.rackCode)).size;

      return {
        ...w,
        inQty,
        outQty,
        net: inQty - outQty,
        transferCount,
        currentStock,
        occupiedRacks,
      };
    });
  }, [filteredMovements, batches]);

  const skuRecap = useMemo(() => {
    const map = new Map<
      string,
      {
        sku: string;
        productName: string;
        unit: string;
        inQty: number;
        outQty: number;
        txCount: number;
        currentStock: number;
      }
    >();

    for (const m of filteredMovements) {
      const row = map.get(m.productId) ?? {
        sku: m.sku,
        productName: m.productName,
        unit: m.unit,
        inQty: 0,
        outQty: 0,
        txCount: 0,
        currentStock: 0,
      };
      if (m.type === 'IN') row.inQty += m.quantity;
      if (m.type === 'OUT') row.outQty += m.quantity;
      row.txCount += 1;
      map.set(m.productId, row);
    }

    for (const b of batches) {
      if (b.status !== 'active') continue;
      const row = map.get(b.productId);
      if (row) {
        row.currentStock += b.remainingQty;
      }
    }

    return Array.from(map.values()).sort((a, b) => a.sku.localeCompare(b.sku));
  }, [filteredMovements, batches]);

  const handleExport = () => {
    const tag = warehouseFilter === 'ALL' ? 'semua-gudang' : `gudang-${warehouseFilter}`;
    exportMovementsToCsv(
      filteredMovements,
      `laporan-wms-fifo-${tag}-${toIsoDateInput(new Date())}.csv`
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Laporan Keluar-Masuk Otomatis
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Terekam otomatis secara real-time untuk setiap transaksi masuk, keluar FIFO, dan pindah rak
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 no-print">
          <button
            type="button"
            onClick={onRequestResetTransactions}
            disabled={!hasTransactions}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] text-xs font-medium bg-white border border-rose-200 text-rose-700 rounded-lg hover:bg-rose-50 transition-colors whitespace-nowrap disabled:opacity-45"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Reset Transaksi</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] text-xs font-medium bg-white border border-emerald-200 text-emerald-900 rounded-lg hover:bg-emerald-50 transition-colors whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Cetak</span>
          </button>
          <button
            type="button"
            onClick={handleExport}
            disabled={filteredMovements.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] text-xs font-bold bg-yellow-400 text-emerald-950 rounded-lg hover:bg-yellow-300 transition-colors whitespace-nowrap disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Unduh CSV</span>
          </button>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 no-print">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg max-w-full overflow-x-auto">
            {(
              [
                ['today', 'Hari Ini'],
                ['7d', '7 Hari'],
                ['30d', '30 Hari'],
                ['all', 'Semua'],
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
                    : 'text-slate-600 hover:text-emerald-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <select
              value={warehouseFilter}
              onChange={(e) => setWarehouseFilter(e.target.value as 'ALL' | WarehouseCode)}
              className="flex-1 sm:flex-initial px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:bg-white focus:border-emerald-600"
            >
              <option value="ALL">Semua Zona (A–H, KR, PB)</option>
              {WAREHOUSE_DEFINITIONS.map((w) => (
                <option key={w.code} value={w.code}>
                  {w.name} ({w.zoneLabel})
                </option>
              ))}
            </select>

            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'ALL' | MovementType)}
              className="flex-1 sm:flex-initial px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:bg-white focus:border-emerald-600"
            >
              <option value="ALL">Semua Tipe</option>
              <option value="IN">Barang Masuk (IN)</option>
              <option value="OUT">Keluar FIFO (OUT)</option>
              <option value="TRANSFER">Pindah Rak (MOV)</option>
            </select>
          </div>
        </div>

        {preset === 'custom' && (
          <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100 text-xs">
            <label className="flex items-center gap-2 text-slate-600">
              <span>Dari</span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-md bg-slate-50 text-slate-900 font-mono"
              />
            </label>
            <label className="flex items-center gap-2 text-slate-600">
              <span>Sampai</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-md bg-slate-50 text-slate-900 font-mono"
              />
            </label>
          </div>
        )}
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-xl divide-y lg:divide-y-0 sm:divide-x divide-slate-200">
        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Total Masuk (IN)</p>
          <p className="mt-1.5 text-2xl font-bold font-mono text-emerald-700 tabular-nums">
            +{formatNumber(totals.totalIn)} <span className="text-xs font-sans font-medium">zak</span>
          </p>
          <p className="mt-0.5 text-xs font-mono text-slate-500 tabular-nums">
            {formatNumber(zakToKg(totals.totalIn))} kg · {totals.countIn}x
          </p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Total Keluar FIFO (OUT)</p>
          <p className="mt-1.5 text-2xl font-bold font-mono text-red-700 tabular-nums">
            -{formatNumber(totals.totalOut)} <span className="text-xs font-sans font-medium">zak</span>
          </p>
          <p className="mt-0.5 text-xs font-mono text-slate-500 tabular-nums">
            {formatNumber(zakToKg(totals.totalOut))} kg · {totals.countOut}x
          </p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Selisih Bersih (Net)</p>
          <p
            className={`mt-1.5 text-2xl font-bold font-mono tabular-nums ${
              totals.net > 0
                ? 'text-emerald-700'
                : totals.net < 0
                ? 'text-red-700'
                : 'text-slate-900'
            }`}
          >
            {totals.net > 0 ? '+' : ''}
            {formatNumber(totals.net)} <span className="text-xs font-sans font-medium">zak</span>
          </p>
          <p className="mt-0.5 text-xs font-mono text-slate-500 tabular-nums">
            {totals.net > 0 ? '+' : ''}
            {formatNumber(zakToKg(totals.net))} kg
          </p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Pindah Lokasi (MOV)</p>
          <p className="mt-1.5 text-2xl font-bold font-mono text-slate-900 tabular-nums">
            {formatNumber(totals.countTransfer)}
          </p>
          <p className="mt-0.5 text-xs font-mono text-slate-500 tabular-nums">
            {formatNumber(totals.totalTransfer)} zak dipindah
          </p>
        </div>
      </div>

      {/* Report Sub-tabs */}
      <div className="flex items-center gap-1 p-1 bg-emerald-100/70 border border-emerald-200 rounded-lg self-start max-w-full overflow-x-auto no-print">
        {(
          [
            ['log', `Rincian Transaksi (${filteredMovements.length})`],
            ['warehouse', 'Rekap Zona (A–H, KR, PB)'],
            ['sku', `Rekap per SKU (${skuRecap.length})`],
          ] as const
        ).map(([val, label]) => (
          <button
            key={val}
            type="button"
            onClick={() => setTab(val)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap tabular-nums ${
              tab === val
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'text-emerald-900 hover:bg-white/70'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Report Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {tab === 'log' ? (
          filteredMovements.length === 0 ? (
            <div className="py-14 text-center px-4">
              <p className="text-sm font-medium text-slate-700">
                Tidak ada transaksi pada periode &amp; filter yang dipilih
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Log Cards */}
              <div className="md:hidden divide-y divide-slate-100">
                {filteredMovements.map((m) => (
                  <div key={m.id} className="p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`text-[11px] font-bold px-2 py-0.5 rounded-md border ${
                              m.type === 'IN'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : m.type === 'OUT'
                                ? 'bg-red-50 text-red-700 border-red-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {m.type === 'IN' ? 'Masuk' : m.type === 'OUT' ? 'Keluar FIFO' : 'Pindah Rak'}
                          </span>
                          <span className="font-mono text-xs font-semibold text-slate-700">
                            {m.type === 'TRANSFER' && m.fromRackCode
                              ? `${m.fromRackCode} → ${m.rackCode}`
                              : m.rackCode}
                          </span>
                          <span className="text-[11px] text-slate-400 tabular-nums">
                            {formatDateTime(m.occurredAtMs)}
                          </span>
                        </div>

                        <p className="text-sm font-semibold text-slate-900 mt-1">{m.productName}</p>
                        <p className="text-[11px] font-mono text-slate-500">
                          {m.sku} ·{' '}
                          <button
                            type="button"
                            onClick={() => onTrackBatch(m.batchCode)}
                            className="text-emerald-700 underline font-medium"
                          >
                            {m.batchCode}
                          </button>
                          {m.sageTransactionNo ? ` · Sage: ${m.sageTransactionNo}` : ''}
                        </p>
                      </div>

                      <div className="text-right shrink-0 tabular-nums">
                        <p
                          className={`font-mono text-sm font-bold ${
                            m.type === 'IN'
                              ? 'text-emerald-700'
                              : m.type === 'OUT'
                              ? 'text-red-700'
                              : 'text-slate-800'
                          }`}
                        >
                          {m.type === 'IN' ? '+' : m.type === 'OUT' ? '-' : ''}
                          {formatNumber(m.quantity)} zak
                        </p>
                        <p className="font-mono text-[11px] text-slate-500">
                          Saldo: {formatNumber(m.balanceAfter)} zak
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-0.5 text-xs text-slate-500">
                      <span className="truncate">
                        {m.counterparty || '—'} · {m.operatorName}
                      </span>
                      {onEditTransaction &&
                        (m.type === 'IN' || m.type === 'OUT') &&
                        !m.referenceNo.startsWith('OPN-') && (
                          <button
                            type="button"
                            onClick={() => onEditTransaction(m)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] text-xs font-semibold border rounded-lg transition-colors shrink-0 ${
                              m.type === 'IN'
                                ? 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border-emerald-200'
                                : 'text-rose-700 bg-rose-50 hover:bg-rose-100 border-rose-200'
                            }`}
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Edit</span>
                          </button>
                        )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Log Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                      <th className="py-3 px-4">Tanggal &amp; Waktu</th>
                      <th className="py-3 px-4">Tipe</th>
                      <th className="py-3 px-4">Barang &amp; Batch</th>
                      <th className="py-3 px-4">Rak</th>
                      <th className="py-3 px-4 text-right">Jumlah</th>
                      <th className="py-3 px-4 text-right">Saldo Batch</th>
                      <th className="py-3 px-4">Pemasok / Tujuan</th>
                      {onEditTransaction && <th className="py-3 px-4 text-right">Aksi</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredMovements.map((m) => (
                      <tr key={m.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <p className="text-xs font-medium text-slate-800 tabular-nums">
                            {formatDateTime(m.occurredAtMs)}
                          </p>
                          {m.sageTransactionNo && (
                            <p className="font-mono text-[11px] font-medium text-emerald-700 mt-0.5">
                              Sage: {m.sageTransactionNo}
                            </p>
                          )}
                        </td>
                        <td className="py-2.5 px-4 whitespace-nowrap text-xs font-semibold">
                          <span
                            className={
                              m.type === 'IN'
                                ? 'text-emerald-700'
                                : m.type === 'OUT'
                                ? 'text-red-700'
                                : 'text-amber-700'
                            }
                          >
                            {m.type === 'IN' ? 'Masuk' : m.type === 'OUT' ? 'Keluar FIFO' : 'Pindah Rak'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 min-w-[200px]">
                          <p className="font-medium text-slate-900">{m.productName}</p>
                          <p className="text-xs font-mono text-slate-500">
                            {m.sku} ·{' '}
                            <button
                              type="button"
                              onClick={() => onTrackBatch(m.batchCode)}
                              className="text-emerald-700 hover:underline font-medium"
                            >
                              {m.batchCode}
                            </button>
                          </p>
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs font-medium text-slate-800 whitespace-nowrap">
                          {m.type === 'TRANSFER' && m.fromRackCode
                            ? `${m.fromRackCode} → ${m.rackCode}`
                            : m.rackCode}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-right font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${
                            m.type === 'IN'
                              ? 'text-emerald-700'
                              : m.type === 'OUT'
                              ? 'text-red-700'
                              : 'text-slate-700'
                          }`}
                        >
                          <span className="font-semibold">
                            {m.type === 'IN' ? '+' : m.type === 'OUT' ? '-' : ''}
                            {formatNumber(m.quantity)} zak
                          </span>
                          <span className="block text-[10px] text-slate-400">
                            {formatNumber(zakToKg(m.quantity))} kg
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                          {formatNumber(m.balanceAfter)} zak
                        </td>
                        <td className="py-2.5 px-4 text-xs text-slate-600 max-w-[200px]">
                          <p className="truncate font-medium text-slate-800">{m.counterparty || '—'}</p>
                          <p className="truncate text-slate-400">{m.operatorName}</p>
                        </td>
                        {onEditTransaction && (
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            {(m.type === 'IN' || m.type === 'OUT') &&
                            !m.referenceNo.startsWith('OPN-') ? (
                              <button
                                type="button"
                                onClick={() => onEditTransaction(m)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold border rounded-lg transition-colors ${
                                  m.type === 'IN'
                                    ? 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border-emerald-200'
                                    : 'text-rose-700 bg-rose-50 hover:bg-rose-100 border-rose-200'
                                }`}
                              >
                                <Pencil className="w-3 h-3" />
                                <span>Edit</span>
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400">—</span>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )
        ) : tab === 'warehouse' ? (
          <>
            {/* Mobile Zone Recap Cards */}
            <div className="md:hidden divide-y divide-slate-100">
              {warehouseRecap.map((w) => (
                <div key={w.code} className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-sm text-slate-900">{w.name}</p>
                      <p className="font-mono text-[11px] text-slate-500">
                        {w.zoneLabel} · {w.occupiedRacks}/{w.rackCount} rak (
                        {Math.round((w.occupiedRacks / w.rackCount) * 100)}%)
                      </p>
                    </div>
                    <div className="text-right tabular-nums">
                      <p className="font-mono text-sm font-bold text-slate-900">
                        {formatNumber(w.currentStock)} zak
                      </p>
                      <p className="font-mono text-[11px] text-slate-500">
                        {formatNumber(zakToKg(w.currentStock))} kg
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                    <span className="text-emerald-700 font-semibold">+{formatNumber(w.inQty)}</span>
                    <span className="text-red-700 font-semibold">-{formatNumber(w.outQty)}</span>
                    <span className="text-slate-600">
                      Net: {w.net > 0 ? '+' : ''}
                      {formatNumber(w.net)}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Zone Recap Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                    <th className="py-3 px-4">Gudang</th>
                    <th className="py-3 px-4">Rentang Rak</th>
                    <th className="py-3 px-4 text-right">Okupansi</th>
                    <th className="py-3 px-4 text-right">Masuk</th>
                    <th className="py-3 px-4 text-right">Keluar</th>
                    <th className="py-3 px-4 text-right">Selisih Bersih</th>
                    <th className="py-3 px-4 text-right">Stok Aktif Saat Ini</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {warehouseRecap.map((w) => (
                    <tr key={w.code} className="hover:bg-slate-50/80">
                      <td className="py-3 px-4 font-semibold text-slate-900">{w.name}</td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-600">{w.zoneLabel}</td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                        {w.occupiedRacks} / {w.rackCount} rak (
                        {Math.round((w.occupiedRacks / w.rackCount) * 100)}%)
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-emerald-700 font-medium tabular-nums">
                        +{formatNumber(w.inQty)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-red-700 font-medium tabular-nums">
                        -{formatNumber(w.outQty)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-900 tabular-nums">
                        {w.net > 0 ? '+' : ''}
                        {formatNumber(w.net)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs font-bold text-slate-900 tabular-nums">
                        <span>{formatNumber(w.currentStock)} zak</span>
                        <span className="block text-[10px] font-normal text-slate-400">
                          {formatNumber(zakToKg(w.currentStock))} kg
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : skuRecap.length === 0 ? (
          <div className="py-14 text-center px-4">
            <p className="text-sm font-medium text-slate-700">
              Belum ada aktivitas SKU pada periode ini
            </p>
          </div>
        ) : (
          <>
            {/* Mobile SKU Recap Cards */}
            <div className="md:hidden divide-y divide-slate-100">
              {skuRecap.map((r) => (
                <div key={r.sku} className="p-4 space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <span className="font-mono text-xs font-bold text-emerald-800">{r.sku}</span>
                      <p className="text-sm font-semibold text-slate-900 leading-snug">
                        {r.productName}
                      </p>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <p className="font-mono text-sm font-bold text-slate-900">
                        {formatNumber(r.currentStock)} zak
                      </p>
                      <p className="font-mono text-[11px] text-slate-500">
                        {formatNumber(zakToKg(r.currentStock))} kg
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-xs font-mono tabular-nums pt-0.5">
                    <span className="text-slate-500">{r.txCount}x mutasi</span>
                    <div className="flex items-center gap-3">
                      <span className="text-emerald-700 font-semibold">
                        +{formatNumber(r.inQty)} zak
                      </span>
                      <span className="text-red-700 font-semibold">
                        -{formatNumber(r.outQty)} zak
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop SKU Recap Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                    <th className="py-3 px-4">SKU</th>
                    <th className="py-3 px-4">Nama Barang</th>
                    <th className="py-3 px-4 text-right">Frekuensi</th>
                    <th className="py-3 px-4 text-right">Total Masuk</th>
                    <th className="py-3 px-4 text-right">Total Keluar</th>
                    <th className="py-3 px-4 text-right">Stok Akhir Aktif</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {skuRecap.map((r) => (
                    <tr key={r.sku} className="hover:bg-slate-50/80">
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900">
                        {r.sku}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900">{r.productName}</td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-600 tabular-nums">
                        {r.txCount}x
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-emerald-700 font-medium tabular-nums">
                        +{formatNumber(r.inQty)} zak
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-red-700 font-medium tabular-nums">
                        -{formatNumber(r.outQty)} zak
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs font-bold text-slate-900 tabular-nums">
                        <span>{formatNumber(r.currentStock)} zak</span>
                        <span className="block text-[10px] font-normal text-slate-400">
                          {formatNumber(zakToKg(r.currentStock))} kg
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
