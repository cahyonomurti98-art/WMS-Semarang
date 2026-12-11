import { Check, RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  resetLocationCapacity,
  saveLocationCapacity,
} from '../services/wmsService';
import {
  LIMITS,
  PALLET_CAPACITY,
  WAREHOUSE_DEFINITIONS,
  resolveLocationCapacities,
  zakToKg,
  type LocationCapacity,
  type StockBatch,
  type WarehouseCode,
} from '../types/wms';
import { formatNumber, getSlotStatus } from '../utils/fifo';

interface LocationCapacityModalProps {
  ownerId: string;
  batches: StockBatch[];
  locationCapacities: LocationCapacity[];
  onClose: () => void;
  onSuccess: (msg: string) => void;
}

export function LocationCapacityModal({
  ownerId,
  batches,
  locationCapacities,
  onClose,
  onSuccess,
}: LocationCapacityModalProps) {
  const [zoneFilter, setZoneFilter] = useState<'ALL' | WarehouseCode>('ALL');
  const [search, setSearch] = useState('');
  const [onlyCustom, setOnlyCustom] = useState(false);

  // Per-row editing state
  const [editingRack, setEditingRack] = useState<string | null>(null);
  const [editCurahQty, setEditCurahQty] = useState('');
  const [editPalletanQty, setEditPalletanQty] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [savingRack, setSavingRack] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const capByRack = useMemo(() => {
    const map = new Map<string, LocationCapacity>();
    for (const c of locationCapacities) {
      map.set(c.rackCode, c);
    }
    return map;
  }, [locationCapacities]);

  const activeByRack = useMemo(() => {
    const map = new Map<string, StockBatch[]>();
    for (const b of batches) {
      if (b.status !== 'active' || b.remainingQty <= 0) continue;
      const list = map.get(b.rackCode) ?? [];
      list.push(b);
      map.set(b.rackCode, list);
    }
    return map;
  }, [batches]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list: {
      rackCode: string;
      warehouseCode: WarehouseCode;
      warehouseName: string;
      totalZak: number;
      activeCapZak: number;
      activePalletType: 'curah' | 'palletan';
      curahCapacityZak: number;
      palletanCapacityZak: number;
      isCustom: boolean;
      notes: string;
      capDoc?: LocationCapacity;
    }[] = [];

    for (const def of WAREHOUSE_DEFINITIONS) {
      if (zoneFilter !== 'ALL' && def.code !== zoneFilter) continue;
      for (const r of def.racks) {
        const capDoc = capByRack.get(r);
        if (onlyCustom && !capDoc) continue;
        const slot = getSlotStatus(activeByRack.get(r) ?? [], capDoc);
        const resolved = resolveLocationCapacities(capDoc);
        if (
          q &&
          !r.toLowerCase().includes(q) &&
          !def.name.toLowerCase().includes(q) &&
          !(capDoc?.notes ?? '').toLowerCase().includes(q)
        ) {
          continue;
        }
        list.push({
          rackCode: r,
          warehouseCode: def.code,
          warehouseName: def.name,
          totalZak: slot.totalZak,
          activeCapZak: slot.capacityZak,
          activePalletType: slot.palletType,
          curahCapacityZak: resolved.curahZak,
          palletanCapacityZak: resolved.palletanZak,
          isCustom: resolved.isCustom,
          notes: capDoc?.notes ?? '',
          capDoc,
        });
      }
    }
    return list;
  }, [zoneFilter, search, onlyCustom, capByRack, activeByRack]);

  const startEditRow = (
    rackCode: string,
    curahCap: number,
    palletanCap: number,
    currentNotes: string
  ) => {
    setError(null);
    setEditingRack(rackCode);
    setEditCurahQty(String(curahCap));
    setEditPalletanQty(String(palletanCap));
    setEditNotes(currentNotes);
  };

  const handleSaveRow = async (rackCode: string) => {
    setError(null);
    const parsedCurah = Math.round(Number(editCurahQty));
    const parsedPalletan = Math.round(Number(editPalletanQty));
    if (
      !Number.isFinite(parsedCurah) ||
      parsedCurah < 1 ||
      parsedCurah > 100_000 ||
      !Number.isFinite(parsedPalletan) ||
      parsedPalletan < 1 ||
      parsedPalletan > 100_000
    ) {
      setError(`Kapasitas Curah & Palletan ${rackCode} harus antara 1 sampai 100.000 zak.`);
      return;
    }
    setSavingRack(rackCode);
    try {
      await saveLocationCapacity({
        ownerId,
        rackCode,
        curahCapacityZak: parsedCurah,
        palletanCapacityZak: parsedPalletan,
        notes: editNotes,
        existing: capByRack.get(rackCode),
      });
      setEditingRack(null);
      onSuccess(
        `Kapasitas ${rackCode} diperbarui: Curah ${formatNumber(parsedCurah)} zak, Palletan ${formatNumber(parsedPalletan)} zak.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan kapasitas lokasi.');
    } finally {
      setSavingRack(null);
    }
  };

  const handleResetRow = async (rackCode: string) => {
    const existing = capByRack.get(rackCode);
    if (!existing) return;
    setError(null);
    setSavingRack(rackCode);
    try {
      await resetLocationCapacity(existing.id);
      if (editingRack === rackCode) setEditingRack(null);
      onSuccess(`Kapasitas lokasi ${rackCode} dikembalikan ke standar default (50 / 55 zak).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mereset kapasitas lokasi.');
    } finally {
      setSavingRack(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-2.5 sm:p-4"
      onClick={onClose}
    >
      <div
        className="wms-map-theme w-full max-w-5xl max-h-[92dvh] flex flex-col rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 sm:gap-4 px-4 sm:px-6 py-3.5 sm:py-4 border-b border-emerald-100 bg-emerald-50/70">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-xl bg-emerald-700 text-yellow-300 shrink-0">
              <SlidersHorizontal className="h-4 w-4 sm:h-5 sm:w-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
                Pengaturan Kapasitas Curah &amp; Palletan per Lokasi
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Setiap lokasi memiliki batas maksimal terpisah untuk <strong>Curah</strong> (standar{' '}
                {PALLET_CAPACITY.curah} zak) dan <strong>Palletan</strong> (standar{' '}
                {PALLET_CAPACITY.palletan} zak). 1 zak = 25 kg.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-400 hover:bg-emerald-100 hover:text-emerald-900"
            aria-label="Tutup"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Filter Bar */}
        <div className="px-4 sm:px-6 py-3 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 flex-1">
            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari lokasi (A1, B5, KR1)..."
                className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
              />
            </div>

            <select
              value={zoneFilter}
              onChange={(e) => setZoneFilter(e.target.value as 'ALL' | WarehouseCode)}
              className="px-2.5 py-2 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
            >
              <option value="ALL">Semua Zona (131 lokasi)</option>
              {WAREHOUSE_DEFINITIONS.map((w) => (
                <option key={w.code} value={w.code}>
                  {w.name} ({w.zoneLabel})
                </option>
              ))}
            </select>

            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={onlyCustom}
                onChange={(e) => setOnlyCustom(e.target.checked)}
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              <span>Hanya yang diedit ({locationCapacities.length})</span>
            </label>
          </div>

          <span className="text-[11px] font-mono text-slate-500">
            Menampilkan {rows.length} lokasi
          </span>
        </div>

        {error && (
          <div className="mx-4 sm:mx-6 mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}

        {/* Table / Mobile Cards */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-3">
          {rows.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              Tidak ada lokasi yang sesuai dengan filter saat ini.
            </div>
          ) : (
            <>
              {/* Mobile Cards */}
              <div className="md:hidden divide-y divide-slate-100">
                {rows.map((row) => {
                  const isEditing = editingRack === row.rackCode;
                  const isBusy = savingRack === row.rackCode;
                  return (
                    <div key={row.rackCode} className="py-3 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-sm font-bold text-slate-900">
                              {row.rackCode}
                            </span>
                            {row.isCustom && (
                              <span className="rounded bg-yellow-50 border border-yellow-300 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                Kustom
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500">
                            {row.warehouseName} ·{' '}
                            {row.totalZak > 0
                              ? `Terisi ${formatNumber(row.totalZak)}/${formatNumber(row.activeCapZak)} zak`
                              : 'Kosong'}
                          </p>
                        </div>

                        {!isEditing && (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                startEditRow(
                                  row.rackCode,
                                  row.curahCapacityZak,
                                  row.palletanCapacityZak,
                                  row.notes
                                )
                              }
                              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 min-h-[36px] text-xs font-semibold text-slate-700 hover:border-emerald-500 hover:bg-yellow-50"
                            >
                              Edit
                            </button>
                            {row.capDoc && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleResetRow(row.rackCode)}
                                title="Reset ke kapasitas standar (50 / 55 zak)"
                                className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-2 min-h-[36px] text-slate-500 hover:border-amber-300 hover:bg-amber-50 hover:text-amber-700"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {isEditing ? (
                        <div className="space-y-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
                          <div className="grid grid-cols-2 gap-2">
                            <label className="block space-y-1">
                              <span className="text-[11px] font-semibold text-slate-700">
                                Maks Curah (Zak)
                              </span>
                              <input
                                type="number"
                                inputMode="numeric"
                                min={1}
                                max={100000}
                                value={editCurahQty}
                                onChange={(e) => setEditCurahQty(e.target.value)}
                                className="w-full px-2.5 py-2 font-mono text-xs bg-white border border-emerald-500 rounded-lg focus:outline-none"
                                autoFocus
                              />
                            </label>
                            <label className="block space-y-1">
                              <span className="text-[11px] font-semibold text-slate-700">
                                Maks Palletan (Zak)
                              </span>
                              <input
                                type="number"
                                inputMode="numeric"
                                min={1}
                                max={100000}
                                value={editPalletanQty}
                                onChange={(e) => setEditPalletanQty(e.target.value)}
                                className="w-full px-2.5 py-2 font-mono text-xs bg-white border border-emerald-500 rounded-lg focus:outline-none"
                              />
                            </label>
                          </div>
                          <input
                            type="text"
                            maxLength={LIMITS.CAPACITY_NOTES_MAX}
                            value={editNotes}
                            onChange={(e) => setEditNotes(e.target.value)}
                            placeholder="Catatan lokasi..."
                            className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-500"
                          />
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setEditingRack(null)}
                              className="rounded-lg bg-white border border-slate-200 px-3 py-1.5 min-h-[36px] text-xs font-medium text-slate-600"
                            >
                              Batal
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleSaveRow(row.rackCode)}
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 min-h-[36px] text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                            >
                              <Check className="h-3.5 w-3.5" />
                              Simpan
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums">
                          <span>
                            Curah: <strong className="text-slate-900">{formatNumber(row.curahCapacityZak)}</strong> zak
                          </span>
                          <span>
                            Palletan: <strong className="text-slate-900">{formatNumber(row.palletanCapacityZak)}</strong> zak
                          </span>
                          {row.notes && (
                            <span className="font-sans text-slate-500 truncate max-w-full">
                              · {row.notes}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <table className="hidden md:table min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="sticky top-0 bg-white text-[11px] font-semibold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 pr-3">Lokasi</th>
                  <th className="py-2.5 px-3">Zona</th>
                  <th className="py-2.5 px-3 text-right">Terisi</th>
                  <th className="py-2.5 px-3">Maks Curah</th>
                  <th className="py-2.5 px-3">Maks Palletan</th>
                  <th className="py-2.5 px-3">Catatan</th>
                  <th className="py-2.5 pl-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((row) => {
                  const isEditing = editingRack === row.rackCode;
                  const isBusy = savingRack === row.rackCode;
                  return (
                    <tr key={row.rackCode} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                        <span>{row.rackCode}</span>
                        {row.isCustom && (
                          <span className="ml-1.5 rounded bg-yellow-50 border border-yellow-300 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-amber-800">
                            Kustom
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                        {row.warehouseName}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {row.totalZak > 0 ? (
                          <span>
                            {formatNumber(row.totalZak)}/{formatNumber(row.activeCapZak)} zak
                            <span className="block text-[10px] font-sans text-slate-400">
                              {row.activePalletType === 'palletan' ? 'Palletan' : 'Curah'}
                            </span>
                          </span>
                        ) : (
                          <span className="text-slate-400">0 zak</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {isEditing ? (
                          <div className="space-y-0.5">
                            <input
                              type="number"
                              min={1}
                              max={100000}
                              value={editCurahQty}
                              onChange={(e) => setEditCurahQty(e.target.value)}
                              className="w-24 px-2 py-1 font-mono text-xs bg-white border border-emerald-500 rounded-md focus:outline-none"
                              autoFocus
                            />
                            <p className="text-[10px] text-slate-500 font-mono">
                              {formatNumber(zakToKg(Number(editCurahQty) || 0))} kg
                            </p>
                          </div>
                        ) : (
                          <div className="font-mono tabular-nums">
                            <span className="font-bold text-slate-900">
                              {formatNumber(row.curahCapacityZak)} zak
                            </span>
                            <span className="block text-[10px] text-slate-500">
                              {formatNumber(zakToKg(row.curahCapacityZak))} kg
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {isEditing ? (
                          <div className="space-y-0.5">
                            <input
                              type="number"
                              min={1}
                              max={100000}
                              value={editPalletanQty}
                              onChange={(e) => setEditPalletanQty(e.target.value)}
                              className="w-24 px-2 py-1 font-mono text-xs bg-white border border-emerald-500 rounded-md focus:outline-none"
                            />
                            <p className="text-[10px] text-slate-500 font-mono">
                              {formatNumber(zakToKg(Number(editPalletanQty) || 0))} kg
                            </p>
                          </div>
                        ) : (
                          <div className="font-mono tabular-nums">
                            <span className="font-bold text-slate-900">
                              {formatNumber(row.palletanCapacityZak)} zak
                            </span>
                            <span className="block text-[10px] text-slate-500">
                              {formatNumber(zakToKg(row.palletanCapacityZak))} kg
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        {isEditing ? (
                          <input
                            type="text"
                            maxLength={LIMITS.CAPACITY_NOTES_MAX}
                            value={editNotes}
                            onChange={(e) => setEditNotes(e.target.value)}
                            placeholder="Catatan..."
                            className="w-full min-w-[140px] px-2 py-1 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-500"
                          />
                        ) : (
                          <span className="text-slate-500">{row.notes || '—'}</span>
                        )}
                      </td>
                      <td className="py-2.5 pl-3 text-right whitespace-nowrap">
                        {isEditing ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleSaveRow(row.rackCode)}
                              className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                            >
                              <Check className="h-3 w-3" />
                              Simpan
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setEditingRack(null)}
                              className="rounded-md bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-200"
                            >
                              Batal
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                startEditRow(
                                  row.rackCode,
                                  row.curahCapacityZak,
                                  row.palletanCapacityZak,
                                  row.notes
                                )
                              }
                              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-emerald-500 hover:bg-yellow-50 hover:text-emerald-900"
                            >
                              Edit
                            </button>
                            {row.capDoc && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleResetRow(row.rackCode)}
                                title="Reset ke kapasitas standar (50 / 55 zak)"
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-500 hover:border-amber-300 hover:bg-amber-50 hover:text-amber-700"
                              >
                                <RotateCcw className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              </table>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
