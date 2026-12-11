import { ArrowLeftRight, ArrowUpFromLine, MapPin, Search, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  getPalletType,
  getWarehouseDisplayName,
  isHoldWarehouse,
  zakToKg,
  type Movement,
  type StockBatch,
} from '../types/wms';
import {
  formatDateOnly,
  formatDateTime,
  formatNumber,
  getAgeInDays,
  getExpiryInfo,
  sortBatchesFifo,
} from '../utils/fifo';

interface TrackingViewProps {
  batches: StockBatch[];
  movements: Movement[];
  fifoRanks: Map<string, number>;
  initialQuery: string;
  onOutboundForProduct: (productId: string) => void;
  onTransferBatch: (batch: StockBatch) => void;
}

export function TrackingView({
  batches,
  movements,
  fifoRanks,
  initialQuery,
  onOutboundForProduct,
  onTransferBatch,
}: TrackingViewProps) {
  const [query, setQuery] = useState(initialQuery);
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);

  useEffect(() => {
    if (initialQuery) {
      setQuery(initialQuery);
    }
  }, [initialQuery]);

  const qLower = query.trim().toLowerCase();

  const matchedBatches = useMemo(() => {
    const activeFirst = [
      ...sortBatchesFifo(batches.filter((b) => b.status === 'active')),
      ...batches
        .filter((b) => b.status === 'depleted')
        .sort((a, b) => b.receivedAtMs - a.receivedAtMs),
    ];

    if (!qLower) return activeFirst.slice(0, 20);

    // Also include batches referenced by a matching movement referenceNo or sageTransactionNo
    const refBatchIds = new Set(
      movements
        .filter(
          (m) =>
            m.referenceNo.toLowerCase().includes(qLower) ||
            (m.sageTransactionNo ?? '').toLowerCase().includes(qLower)
        )
        .map((m) => m.batchId)
    );

    return activeFirst.filter(
      (b) =>
        b.batchCode.toLowerCase().includes(qLower) ||
        b.notes.toLowerCase().includes(qLower) ||
        (b.sageTransactionNo ?? '').toLowerCase().includes(qLower) ||
        b.sku.toLowerCase().includes(qLower) ||
        b.productName.toLowerCase().includes(qLower) ||
        b.rackCode.toLowerCase().includes(qLower) ||
        b.supplier.toLowerCase().includes(qLower) ||
        refBatchIds.has(b.id)
    );
  }, [batches, movements, qLower]);

  const activeSelection = useMemo(() => {
    if (selectedBatchId) {
      const found = matchedBatches.find((b) => b.id === selectedBatchId);
      if (found) return found;
    }
    return matchedBatches[0] ?? null;
  }, [matchedBatches, selectedBatchId]);

  const timeline = useMemo(() => {
    if (!activeSelection) return [];
    return movements
      .filter((m) => m.batchId === activeSelection.id)
      .sort((a, b) => b.occurredAtMs - a.occurredAtMs);
  }, [activeSelection, movements]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900">
          Pelacakan Barang Real-Time
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Lacak lokasi rak aktual, urutan FIFO, dan riwayat lengkap pergerakan setiap batch
        </p>
      </div>

      {/* Unified Scan / Search Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedBatchId(null);
            }}
            placeholder="Ketik atau pindai Kode Lot, SKU, Nama Bahan, Lokasi (mis. B12), atau No. Transaksi Sage..."
            className="w-full pl-10 pr-10 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              aria-label="Hapus pencarian"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <p className="mt-2 text-xs text-slate-500 tabular-nums">
          Menampilkan {matchedBatches.length} batch{qLower ? ` untuk "${query.trim()}"` : ' terbaru & prioritas FIFO'}
        </p>
      </div>

      {matchedBatches.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl py-14 px-6 text-center space-y-2">
          <p className="text-sm font-medium text-slate-700">Batch atau barang tidak ditemukan</p>
          <p className="text-xs text-slate-500">
            Periksa kembali kode batch, SKU, No. Transaksi Sage, atau kode lokasi (A1–H12, KR1–KR8, PB1–PB8).
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
          {/* Batch list */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-[300px] lg:max-h-[640px] overflow-y-auto">
            {matchedBatches.map((b) => {
              const selected = activeSelection?.id === b.id;
              const rank = fifoRanks.get(b.id);
              const exp = getExpiryInfo(b.expiryDate);

              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setSelectedBatchId(b.id)}
                  className={`w-full text-left px-4 py-3.5 transition-colors flex items-start justify-between gap-3 ${
                    selected ? 'bg-yellow-50/75' : 'hover:bg-emerald-50/40'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-mono">
                      <span
                        className={`font-semibold ${
                          b.status === 'depleted'
                            ? 'text-slate-400'
                            : rank === 1
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        {b.batchCode}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="text-slate-600">Rak {b.rackCode}</span>
                    </div>
                    <p className="text-sm font-semibold text-slate-900 truncate mt-0.5">
                      {b.productName}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      {b.sku} ·{' '}
                      {b.status === 'active'
                        ? isHoldWarehouse(b.warehouse)
                          ? getWarehouseDisplayName(b.warehouse)
                          : `FIFO #${rank ?? '-'}`
                        : 'Habis'}
                      {exp.state === 'expired' ? ' · Kadaluarsa' : exp.state === 'warning' ? ` · ${exp.label}` : ''}
                    </p>
                  </div>
                  <div className="text-right shrink-0 font-mono tabular-nums">
                    <p
                      className={`text-sm font-bold ${
                        b.status === 'depleted' ? 'text-slate-400' : 'text-slate-900'
                      }`}
                    >
                      {formatNumber(b.remainingQty)} <span className="text-[11px] font-sans font-medium">zak</span>
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {formatNumber(zakToKg(b.remainingQty))} kg
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Live Detail & Movement Timeline */}
          {activeSelection && (
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-5 sm:space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b border-slate-200">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs font-mono">
                    <span className="font-semibold text-slate-900">{activeSelection.batchCode}</span>
                    <span className="text-slate-300">·</span>
                    <span
                      className={
                        activeSelection.status === 'active'
                          ? 'text-emerald-700 font-medium'
                          : 'text-slate-500 font-medium'
                      }
                    >
                      {activeSelection.status === 'active'
                        ? isHoldWarehouse(activeSelection.warehouse)
                          ? `Zona ${getWarehouseDisplayName(activeSelection.warehouse)}`
                          : `Aktif (FIFO #${fifoRanks.get(activeSelection.id) ?? '-'})`
                        : 'Stok Habis'}
                    </span>
                  </div>
                  <h2 className="text-lg font-bold text-slate-900">
                    {activeSelection.productName}
                  </h2>
                  <p className="text-xs font-mono text-slate-500">
                    SKU {activeSelection.sku} ·{' '}
                    {getPalletType(activeSelection.palletType) === 'palletan'
                      ? 'Palletan (55 zak/plt)'
                      : 'Curah (50 zak/plt)'}
                    {activeSelection.supplier ? ` · Pemasok: ${activeSelection.supplier}` : ''}
                    {activeSelection.sageTransactionNo
                      ? ` · No. Sage: ${activeSelection.sageTransactionNo}`
                      : ''}
                  </p>
                </div>

                {activeSelection.status === 'active' && (
                  <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0 w-full sm:w-auto">
                    <button
                      type="button"
                      onClick={() => onTransferBatch(activeSelection)}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 sm:py-2 min-h-[42px] sm:min-h-0 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-xl sm:rounded-lg transition-colors whitespace-nowrap"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      <span>Pindah Lokasi</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOutboundForProduct(activeSelection.productId)}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 sm:py-2 min-h-[42px] sm:min-h-0 text-xs font-bold text-emerald-950 bg-yellow-400 hover:bg-yellow-300 rounded-xl sm:rounded-lg transition-colors whitespace-nowrap"
                    >
                      <ArrowUpFromLine className="w-3.5 h-3.5" />
                      <span>Keluarkan FIFO</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Spec Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-5 border-b border-slate-200">
                <div>
                  <p className="text-xs text-slate-500 flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-emerald-700" />
                    Lokasi Saat Ini
                  </p>
                  <p className="font-mono text-base font-bold text-slate-900 mt-1">
                    {activeSelection.rackCode}
                  </p>
                  <p className="text-xs text-slate-500">
                    {getWarehouseDisplayName(activeSelection.warehouse)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Sisa / Awal</p>
                  <p className="font-mono text-base font-bold text-slate-900 mt-1 tabular-nums">
                    {formatNumber(activeSelection.remainingQty)}
                    <span className="text-xs font-normal text-slate-400">
                      /{formatNumber(activeSelection.initialQty)} zak
                    </span>
                  </p>
                  <p className="text-xs font-mono text-slate-500 tabular-nums">
                    {formatNumber(zakToKg(activeSelection.remainingQty))} kg
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Tanggal Masuk</p>
                  <p className="text-sm font-semibold text-slate-900 mt-1 tabular-nums">
                    {formatDateOnly(activeSelection.receivedAtMs)}
                  </p>
                  <p className="text-xs text-slate-500 tabular-nums">
                    Umur {getAgeInDays(activeSelection.receivedAtMs)} hari
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Kadaluarsa</p>
                  <p
                    className={`text-sm font-semibold mt-1 ${
                      getExpiryInfo(activeSelection.expiryDate).state === 'expired'
                        ? 'text-red-700'
                        : getExpiryInfo(activeSelection.expiryDate).state === 'warning'
                        ? 'text-amber-700'
                        : 'text-slate-900'
                    }`}
                  >
                    {getExpiryInfo(activeSelection.expiryDate).label}
                  </p>
                  <p className="text-xs text-slate-500 font-mono">
                    {activeSelection.expiryDate || '—'}
                  </p>
                </div>
              </div>

              {/* Usage Progress Bar */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-600 tabular-nums">
                  <span>Sisa ketersediaan batch</span>
                  <span className="font-mono font-medium">
                    {Math.round((activeSelection.remainingQty / activeSelection.initialQty) * 100)}%
                  </span>
                </div>
                <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      activeSelection.status === 'depleted' ? 'bg-slate-300' : 'bg-emerald-600'
                    }`}
                    style={{
                      width: `${Math.max(
                        0,
                        Math.min(
                          100,
                          (activeSelection.remainingQty / activeSelection.initialQty) * 100
                        )
                      )}%`,
                    }}
                  />
                </div>
                {activeSelection.notes && (
                  <p className="text-xs text-slate-500 pt-1">Catatan: {activeSelection.notes}</p>
                )}
              </div>

              {/* Movement Timeline */}
              <div className="space-y-3 pt-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  Jejak Pergerakan Batch ({timeline.length})
                </h3>
                {timeline.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4">
                    Belum ada log pergerakan terpisah untuk batch ini.
                  </p>
                ) : (
                  <ol className="divide-y divide-slate-100 border-t border-slate-100">
                    {timeline.map((m) => (
                      <li key={m.id} className="py-3 flex items-start justify-between gap-4">
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span
                              className={`font-semibold ${
                                m.type === 'IN'
                                  ? 'text-emerald-700'
                                  : m.type === 'OUT'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {m.type === 'IN'
                                ? 'Barang Masuk'
                                : m.type === 'OUT'
                                ? 'Keluar'
                                : 'Pindah Rak'}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="font-mono text-slate-800 font-medium">
                              {m.type === 'TRANSFER' && m.fromRackCode
                                ? `${m.fromRackCode} → ${m.rackCode}`
                                : `Rak ${m.rackCode}`}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600">
                            {m.counterparty} · Operator: {m.operatorName}
                            {m.sageTransactionNo ? (
                              <span className="font-mono text-emerald-700">
                                {' '}
                                · Sage: {m.sageTransactionNo}
                              </span>
                            ) : null}
                          </p>
                          {m.notes && <p className="text-xs text-slate-400">{m.notes}</p>}
                        </div>
                        <div className="text-right shrink-0">
                          <p
                            className={`font-mono text-xs font-semibold tabular-nums ${
                              m.type === 'IN'
                                ? 'text-emerald-700'
                                : m.type === 'OUT'
                                ? 'text-red-700'
                                : 'text-slate-700'
                            }`}
                          >
                            {m.type === 'IN' ? '+' : m.type === 'OUT' ? '-' : ''}
                            {formatNumber(m.quantity)} zak
                          </p>
                          <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                            {formatNumber(zakToKg(m.quantity))} kg · Saldo {formatNumber(m.balanceAfter)}
                          </p>
                          <p className="text-[11px] text-slate-400 tabular-nums mt-0.5">
                            {formatDateTime(m.occurredAtMs)}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
