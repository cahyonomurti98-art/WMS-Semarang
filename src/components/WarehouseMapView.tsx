import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Database,
  Pencil,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { resetLocationCapacity, saveLocationCapacity } from '../services/wmsService';
import {
  LIMITS,
  REGULAR_WAREHOUSES,
  SPECIAL_WAREHOUSES,
  TOTAL_RACK_COUNT,
  WAREHOUSE_DEFINITIONS,
  getPalletType,
  getWarehouseDisplayName,
  getWarehouseFromRack,
  isHoldWarehouse,
  zakToKg,
  type LocationCapacity,
  type Product,
  type StockBatch,
  type WarehouseCode,
  type WarehouseDefinition,
} from '../types/wms';
import {
  formatDateOnly,
  formatDecimal,
  formatNumber,
  getAgeInDays,
  getExpiryInfo,
  getSlotStatus,
  sortBatchesFifo,
} from '../utils/fifo';
import { HoldZonesDetailPanel } from './HoldZonesDetailPanel';
import { LocationCapacityModal } from './LocationCapacityModal';

interface WarehouseMapViewProps {
  ownerId: string;
  products: Product[];
  batches: StockBatch[];
  locationCapacities: LocationCapacity[];
  fifoRanks: Map<string, number>;
  isEmpty?: boolean;
  seeding?: boolean;
  onSeedDemo?: () => void;
  onSuccess: (msg: string) => void;
  onInboundToRack: (rackCode: string) => void;
  onOutboundForProduct: (productId: string) => void;
  onTransferBatch: (batch: StockBatch, defaultTargetZone?: WarehouseCode) => void;
  onTrackBatch: (batchCode: string) => void;
}

const WAREHOUSE_MAX_CAPACITY_KG = 7_825_000;

export function WarehouseMapView({
  ownerId,
  products,
  batches,
  locationCapacities,
  fifoRanks,
  isEmpty = false,
  seeding = false,
  onSeedDemo,
  onSuccess,
  onInboundToRack,
  onOutboundForProduct,
  onTransferBatch,
  onTrackBatch,
}: WarehouseMapViewProps) {
  const [selectedWarehouse, setSelectedWarehouse] = useState<'ALL' | WarehouseCode>('ALL');
  const [selectedRack, setSelectedRack] = useState<string>('A1');
  const [capacityModalOpen, setCapacityModalOpen] = useState(false);
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);

  // Inline capacity edit state in Sticky Slot Inspector
  const [editingCapRack, setEditingCapRack] = useState<string | null>(null);
  const [capInputCurah, setCapInputCurah] = useState('');
  const [capInputPalletan, setCapInputPalletan] = useState('');
  const [capInputNotes, setCapInputNotes] = useState('');
  const [savingCap, setSavingCap] = useState(false);
  const [capError, setCapError] = useState<string | null>(null);

  const rackBatchMap = useMemo(() => {
    const map = new Map<string, StockBatch[]>();
    for (const b of batches) {
      if (b.status !== 'active' || b.remainingQty <= 0) continue;
      const arr = map.get(b.rackCode) ?? [];
      arr.push(b);
      map.set(b.rackCode, arr);
    }
    for (const [k, list] of map) {
      map.set(k, sortBatchesFifo(list));
    }
    return map;
  }, [batches]);

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const capacityByRack = useMemo(() => {
    const map = new Map<string, LocationCapacity>();
    for (const item of locationCapacities) {
      map.set(item.rackCode, item);
    }
    return map;
  }, [locationCapacities]);

  const slotStatusMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof getSlotStatus>>();
    for (const def of WAREHOUSE_DEFINITIONS) {
      for (const r of def.racks) {
        map.set(r, getSlotStatus(rackBatchMap.get(r) ?? [], capacityByRack.get(r)));
      }
    }
    return map;
  }, [rackBatchMap, capacityByRack]);

  const warehouseStats = useMemo(() => {
    const stats = new Map<
      WarehouseCode,
      { empty: number; partial: number; full: number; occupied: number; totalZak: number }
    >();
    for (const def of WAREHOUSE_DEFINITIONS) {
      let empty = 0;
      let partial = 0;
      let full = 0;
      let totalZak = 0;
      for (const r of def.racks) {
        const s = slotStatusMap.get(r)!;
        if (s.status === 'empty') empty += 1;
        else if (s.status === 'partial') partial += 1;
        else full += 1;
        totalZak += s.totalZak;
      }
      stats.set(def.code, {
        empty,
        partial,
        full,
        occupied: partial + full,
        totalZak,
      });
    }
    return stats;
  }, [slotStatusMap]);

  const globalCounts = useMemo(() => {
    let empty = 0;
    let partial = 0;
    let full = 0;
    let totalZak = 0;
    for (const [, v] of warehouseStats) {
      empty += v.empty;
      partial += v.partial;
      full += v.full;
      totalZak += v.totalZak;
    }
    const totalKg = zakToKg(totalZak);
    const usagePct = (totalKg / WAREHOUSE_MAX_CAPACITY_KG) * 100;
    return { empty, partial, full, occupied: partial + full, totalZak, totalKg, usagePct };
  }, [warehouseStats]);

  const visibleRegular = useMemo(
    () =>
      selectedWarehouse === 'ALL'
        ? REGULAR_WAREHOUSES
        : REGULAR_WAREHOUSES.filter((w) => w.code === selectedWarehouse),
    [selectedWarehouse]
  );

  const visibleSpecial = useMemo(
    () =>
      selectedWarehouse === 'ALL'
        ? SPECIAL_WAREHOUSES
        : SPECIAL_WAREHOUSES.filter((w) => w.code === selectedWarehouse),
    [selectedWarehouse]
  );

  const selectedRackBatches = rackBatchMap.get(selectedRack) ?? [];
  const selectedCapDoc = capacityByRack.get(selectedRack);
  const selectedSlot = slotStatusMap.get(selectedRack) ?? getSlotStatus([], selectedCapDoc);
  const selectedWarehouseCode = getWarehouseFromRack(selectedRack) ?? 'A';
  const selectedIsHold = isHoldWarehouse(selectedWarehouseCode);

  const openInlineCapEditor = () => {
    setCapError(null);
    setEditingCapRack(selectedRack);
    setCapInputCurah(String(selectedSlot.curahCapacityZak));
    setCapInputPalletan(String(selectedSlot.palletanCapacityZak));
    setCapInputNotes(selectedCapDoc?.notes ?? '');
  };

  const handleSaveInlineCapacity = async (e: React.FormEvent) => {
    e.preventDefault();
    setCapError(null);
    const parsedCurah = Math.round(Number(capInputCurah));
    const parsedPalletan = Math.round(Number(capInputPalletan));
    if (
      !Number.isFinite(parsedCurah) ||
      parsedCurah < 1 ||
      parsedCurah > 100_000 ||
      !Number.isFinite(parsedPalletan) ||
      parsedPalletan < 1 ||
      parsedPalletan > 100_000
    ) {
      setCapError('Kapasitas Curah dan Palletan harus antara 1 sampai 100.000 zak.');
      return;
    }
    setSavingCap(true);
    try {
      await saveLocationCapacity({
        ownerId,
        rackCode: selectedRack,
        curahCapacityZak: parsedCurah,
        palletanCapacityZak: parsedPalletan,
        notes: capInputNotes,
        existing: selectedCapDoc,
      });
      setEditingCapRack(null);
      onSuccess(
        `Kapasitas ${selectedRack} disimpan: Curah ${formatNumber(parsedCurah)} zak, Palletan ${formatNumber(parsedPalletan)} zak.`
      );
    } catch (err) {
      setCapError(err instanceof Error ? err.message : 'Gagal menyimpan kapasitas lokasi.');
    } finally {
      setSavingCap(false);
    }
  };

  const handleResetInlineCapacity = async () => {
    if (!selectedCapDoc) return;
    setCapError(null);
    setSavingCap(true);
    try {
      await resetLocationCapacity(selectedCapDoc.id);
      setEditingCapRack(null);
      onSuccess(`Kapasitas lokasi ${selectedRack} dikembalikan ke standar default (50 / 55 zak).`);
    } catch (err) {
      setCapError(err instanceof Error ? err.message : 'Gagal mereset kapasitas lokasi.');
    } finally {
      setSavingCap(false);
    }
  };

  const renderSlotCard = (rackCode: string) => {
    const list = rackBatchMap.get(rackCode) ?? [];
    const slot = slotStatusMap.get(rackCode)!;
    const hasExpired = list.some((b) => getExpiryInfo(b.expiryDate).state === 'expired');
    const hasFifoFirst = list.some((b) => fifoRanks.get(b.id) === 1);
    const isSelected = selectedRack === rackCode;

    // Vivid, balanced color coding:
    // Hijau = kosong | Kuning = sebagian (tidak full) | Merah = full
    let cardClass =
      'bg-emerald-50 border-emerald-300/90 hover:border-emerald-500 text-emerald-950';
    let topStrip = 'bg-emerald-500';
    let codeTone = 'text-emerald-900';
    let statusText = 'Kosong';
    let statusTone = 'text-emerald-700';

    if (slot.status === 'partial') {
      cardClass = 'bg-amber-50 border-amber-400 hover:border-amber-600 text-amber-950';
      topStrip = 'bg-amber-500';
      codeTone = 'text-amber-950';
      statusText = hasFifoFirst ? 'FIFO #1' : 'Sebagian';
      statusTone = 'text-amber-800';
    } else if (slot.status === 'full') {
      cardClass = 'bg-rose-50 border-rose-400 hover:border-rose-600 text-rose-950';
      topStrip = 'bg-rose-600';
      codeTone = 'text-rose-950';
      statusText = 'Full';
      statusTone = 'text-rose-700';
    }

    return (
      <button
        key={rackCode}
        type="button"
        onClick={() => {
          setSelectedRack(rackCode);
          setMobileInspectorOpen(true);
          if (editingCapRack && editingCapRack !== rackCode) {
            setEditingCapRack(null);
            setCapError(null);
          }
        }}
        title={
          slot.status === 'empty'
            ? `${rackCode} — Kosong (Maks Curah ${slot.curahCapacityZak} zak / Palletan ${slot.palletanCapacityZak} zak)`
            : `${rackCode} — ${slot.skuSummaries.map((s) => `${s.sku} (${s.totalZak} zak)`).join(', ')} · Total ${slot.totalZak}/${slot.capacityZak} zak (${formatNumber(slot.totalKg)} kg)`
        }
        className={`group relative text-left rounded-xl border transition-[transform,opacity,border-color,box-shadow] duration-150 min-h-[112px] flex flex-col justify-between overflow-hidden hover:-translate-y-0.5 ${cardClass} ${
          isSelected
            ? 'ring-2 ring-slate-900 border-slate-900 shadow-md z-10'
            : 'shadow-2xs hover:shadow-xs'
        }`}
      >
        {/* Top semantic hairline bar */}
        <div className={`h-1.5 w-full ${topStrip}`} />

        <div className="p-2.5 flex-1 flex flex-col justify-between w-full">
          {/* Code + Status */}
          <div className="flex items-center justify-between gap-1 w-full">
            <span className={`font-mono text-xs font-bold tracking-tight ${codeTone}`}>
              {rackCode}
            </span>
            <span className={`text-[10px] font-semibold leading-none whitespace-nowrap ${statusTone}`}>
              {hasExpired
                ? 'ED'
                : slot.distinctProductCount > 1
                ? `${slot.distinctProductCount} SKU`
                : statusText}
            </span>
          </div>

          {/* Product Name(s) */}
          <div className="my-1.5 min-h-[30px] flex flex-col justify-center">
            {slot.status === 'empty' ? (
              <p className="text-[11px] text-emerald-700/75 leading-tight">Pallet kosong</p>
            ) : slot.distinctProductCount > 1 ? (
              <div className="space-y-0.5">
                {slot.skuSummaries.slice(0, 2).map((s) => (
                  <p
                    key={s.sku}
                    className="text-[10px] font-semibold leading-tight truncate flex items-center justify-between gap-1"
                  >
                    <span className="font-mono truncate">{s.sku}</span>
                    <span className="font-mono opacity-80 shrink-0">{formatNumber(s.totalZak)}</span>
                  </p>
                ))}
                {slot.distinctProductCount > 2 && (
                  <p className="text-[10px] font-medium opacity-75 leading-none">
                    +{slot.distinctProductCount - 2} SKU lainnya
                  </p>
                )}
              </div>
            ) : (
              <p className="text-[11px] font-semibold leading-snug line-clamp-2 break-words">
                {slot.primaryProductName}
              </p>
            )}
          </div>

          {/* Quantity in zak + kg + fill bar */}
          <div className="w-full space-y-1">
            {slot.status === 'empty' ? (
              <p className="font-mono text-[10px] text-emerald-800/75 tabular-nums truncate">
                {slot.isCustomCapacity
                  ? `C:${formatNumber(slot.curahCapacityZak)} · P:${formatNumber(slot.palletanCapacityZak)}`
                  : '0 zak'}
              </p>
            ) : (
              <div className="flex items-baseline justify-between gap-1 font-mono tabular-nums leading-none">
                <span className="text-xs font-bold">
                  {formatNumber(slot.totalZak)}{' '}
                  <span className="font-sans font-medium text-[10px]">zak</span>
                </span>
                <span className="text-[10px] opacity-75">/{formatNumber(slot.capacityZak)}</span>
              </div>
            )}

            <div className="h-1 w-full bg-black/10 rounded-full overflow-hidden">
              <div
                className={`h-full ${topStrip}`}
                style={{ width: `${slot.status === 'empty' ? 0 : Math.max(8, slot.fillPct)}%` }}
              />
            </div>
          </div>
        </div>
      </button>
    );
  };

  const renderWarehouseSection = (w: WarehouseDefinition) => {
    const st = warehouseStats.get(w.code) ?? {
      empty: w.rackCount,
      partial: 0,
      full: 0,
      occupied: 0,
      totalZak: 0,
    };

    const hasAisle = w.racks.length >= 8;
    const splitIndex = hasAisle ? Math.ceil(w.racks.length / 2) : w.racks.length;
    const topRow = w.racks.slice(0, splitIndex);
    const bottomRow = w.racks.slice(splitIndex);

    const gridColsClass =
      w.rackCount <= 5
        ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-5'
        : w.rackCount <= 8
        ? 'grid-cols-2 sm:grid-cols-4'
        : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5';

    return (
      <section
        key={w.code}
        className="bg-white border border-slate-200/90 rounded-2xl p-3.5 sm:p-5 space-y-3.5 sm:space-y-4 shadow-xs"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3.5 border-b border-slate-100">
          <div className="flex items-baseline gap-2.5 flex-wrap">
            <h2 className="text-base sm:text-[17px] font-bold tracking-[-0.015em] text-slate-900">
              {w.name}
            </h2>
            <span className="font-mono text-xs font-medium text-slate-400">{w.zoneLabel}</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-mono tabular-nums text-slate-600">
            <span className="text-emerald-700 font-semibold">{st.empty} kosong</span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className="text-amber-700 font-semibold">{st.partial} sebagian</span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className="text-rose-700 font-semibold">{st.full} full</span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className="text-slate-900 font-bold">
              {formatNumber(st.totalZak)} zak
            </span>
          </div>
        </div>

        {/* Facing pallet bays + forklift aisle */}
        <div className="space-y-3">
          <div className={`grid gap-2.5 ${gridColsClass}`}>{topRow.map(renderSlotCard)}</div>

          {hasAisle && bottomRow.length > 0 && (
            <>
              <div
                className="flex items-center gap-3 py-1.5 px-3 rounded-lg bg-slate-50 border border-dashed border-slate-200 select-none"
                aria-hidden="true"
              >
                <div className="flex-1 border-t border-dashed border-slate-300" />
                <span className="text-[11px] font-medium text-slate-400 whitespace-nowrap tracking-wide">
                  Jalur Forklift · Gang {w.code}
                </span>
                <div className="flex-1 border-t border-dashed border-slate-300" />
              </div>

              <div className={`grid gap-2.5 ${gridColsClass}`}>{bottomRow.map(renderSlotCard)}</div>
            </>
          )}
        </div>
      </section>
    );
  };

  const inspectorHeaderTone =
    selectedSlot.status === 'empty'
      ? 'bg-emerald-50/80 border-emerald-200'
      : selectedSlot.status === 'partial'
      ? 'bg-amber-50/80 border-amber-200'
      : 'bg-rose-50/80 border-rose-200';

  return (
    <div className="wms-map-theme space-y-6">
      {/* Page Title */}
      <div className="grid grid-cols-1 lg:grid-cols-3 items-center gap-3">
        <div className="hidden lg:block" aria-hidden="true" />

        <div className="text-center">
          <h1 className="text-2xl sm:text-[28px] font-extrabold tracking-[-0.025em] text-slate-900">
            Dashboard
          </h1>
        </div>

        <div className="flex flex-wrap items-center justify-center lg:justify-end gap-2">
          <button
            type="button"
            onClick={() => setCapacityModalOpen(true)}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 min-h-[42px] sm:min-h-0 text-xs font-semibold bg-white text-emerald-950 border border-emerald-300 rounded-xl hover:bg-yellow-50 hover:border-emerald-600 hover:text-emerald-800 transition-colors whitespace-nowrap shrink-0 shadow-2xs"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-700" />
            <span>
              Atur Kapasitas Lokasi
              {locationCapacities.length > 0 ? ` (${locationCapacities.length})` : ''}
            </span>
          </button>

          {isEmpty && onSeedDemo && (
            <button
              type="button"
              onClick={onSeedDemo}
              disabled={seeding}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 min-h-[42px] sm:min-h-0 text-xs font-bold bg-yellow-400 text-emerald-950 rounded-xl hover:bg-yellow-300 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              <Database className="w-3.5 h-3.5" />
              <span>{seeding ? 'Memuat...' : 'Muat Data Contoh'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Unified Total Stock & Warehouse Capacity Usage Card */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
        <div className="h-1 bg-gradient-to-r from-emerald-700 via-emerald-500 to-yellow-400" />
        <div className="p-4 sm:px-6 sm:py-4 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex flex-col md:flex-row md:items-center gap-4 md:gap-0 md:divide-x md:divide-slate-200">
              {/* Total Stok Tersimpan */}
              <div className="md:pr-6 tabular-nums">
                <p className="text-xs font-semibold text-slate-500">Total Stok Tersimpan</p>
                <p className="mt-0.5 text-xl sm:text-2xl font-bold font-mono text-slate-900 leading-tight">
                  {formatNumber(globalCounts.totalZak)}
                  <span className="text-xs sm:text-sm font-sans font-normal text-slate-400 ml-1">
                    zak
                  </span>
                </p>
                <p className="mt-0.5 text-xs font-mono text-slate-500">
                  {formatNumber(globalCounts.totalKg)} kg (
                  {formatDecimal(globalCounts.totalKg / 1000, 2)} ton)
                </p>
              </div>

              {/* Pemakaian Kapasitas Gudang */}
              <div className="md:pl-6 tabular-nums space-y-0.5">
                <p className="text-xs font-semibold text-slate-500">Pemakaian Kapasitas Gudang</p>
                <p className="text-base sm:text-lg font-mono font-bold text-slate-900 leading-tight">
                  {formatNumber(globalCounts.totalKg)} kg{' '}
                  <span className="font-normal text-slate-400">/</span>{' '}
                  {formatNumber(WAREHOUSE_MAX_CAPACITY_KG)} kg
                </p>
                <p className="text-xs sm:text-sm text-slate-600">
                  Sisa kapasitas:{' '}
                  <span className="font-mono font-bold text-slate-900">
                    {formatNumber(Math.max(0, WAREHOUSE_MAX_CAPACITY_KG - globalCounts.totalKg))} kg
                  </span>
                </p>
              </div>
            </div>

            {/* Percentage Readout */}
            <div
              className={`self-start lg:self-auto px-4 py-2 rounded-xl border tabular-nums shrink-0 ${
                globalCounts.usagePct >= 95
                  ? 'bg-rose-50 border-rose-200 text-rose-700'
                  : globalCounts.usagePct >= 75
                  ? 'bg-amber-50 border-amber-200 text-amber-700'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-700'
              }`}
            >
              <span className="font-mono text-2xl sm:text-3xl font-extrabold tracking-tight leading-none">
                {formatDecimal(globalCounts.usagePct, 2)}%
              </span>
            </div>
          </div>

          <div className="h-3 w-full bg-slate-100 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                globalCounts.usagePct >= 95
                  ? 'bg-rose-600'
                  : globalCounts.usagePct >= 75
                  ? 'bg-amber-500'
                  : 'bg-emerald-500'
              }`}
              style={{
                width: `${
                  globalCounts.totalKg > 0
                    ? Math.max(1, Math.min(100, globalCounts.usagePct))
                    : 0
                }%`,
              }}
            />
          </div>
        </div>
      </div>

      {/* Zone Selector Grid */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-4 space-y-2.5 shadow-xs">
        {/* Top Row: Semua + Karantina + Perbaikan */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => setSelectedWarehouse('ALL')}
            className={`group text-left px-3 py-2.5 sm:py-1.5 min-h-[42px] sm:min-h-0 rounded-lg border transition-all flex items-center justify-between gap-2 ${
              selectedWarehouse === 'ALL'
                ? 'bg-emerald-800 border-emerald-900 text-white shadow-2xs ring-2 ring-yellow-400/50'
                : 'bg-emerald-50/50 border-emerald-200 text-emerald-950 hover:bg-emerald-100/70 hover:border-emerald-300'
            }`}
          >
            <span className="text-xs font-bold leading-tight truncate">Semua Zona</span>
            <span
              className={`font-mono text-[11px] font-bold tabular-nums shrink-0 ${
                selectedWarehouse === 'ALL' ? 'text-yellow-300' : 'text-emerald-700'
              }`}
            >
              {globalCounts.occupied}/{TOTAL_RACK_COUNT}
            </span>
          </button>

          {SPECIAL_WAREHOUSES.map((w) => {
            const st = warehouseStats.get(w.code);
            const occupied = st?.occupied ?? 0;
            const totalZak = st?.totalZak ?? 0;
            const active = selectedWarehouse === w.code;
            const isQuarantine = w.code === 'KR';
            return (
              <button
                key={w.code}
                type="button"
                onClick={() => {
                  setSelectedWarehouse(w.code);
                  setSelectedRack(w.racks[0]);
                }}
                className={`text-left px-3 py-2.5 sm:py-1.5 min-h-[42px] sm:min-h-0 rounded-lg border transition-all flex items-center justify-between gap-2 ${
                  active
                    ? isQuarantine
                      ? 'bg-amber-600 border-amber-700 text-white shadow-2xs'
                      : 'bg-orange-600 border-orange-700 text-white shadow-2xs'
                    : isQuarantine
                    ? 'bg-amber-50/55 border-amber-200/80 text-slate-800 hover:bg-amber-50 hover:border-amber-300'
                    : 'bg-orange-50/55 border-orange-200/80 text-slate-800 hover:bg-orange-50 hover:border-orange-300'
                }`}
              >
                <div className="flex items-baseline gap-1.5 min-w-0">
                  <span className="text-xs font-bold leading-tight truncate">{w.name}</span>
                  {totalZak > 0 && (
                    <span
                      className={`text-[10px] font-mono tabular-nums truncate ${
                        active
                          ? 'text-white/85'
                          : isQuarantine
                          ? 'text-amber-800/80'
                          : 'text-orange-800/80'
                      }`}
                    >
                      · {formatNumber(totalZak)} zak
                    </span>
                  )}
                </div>
                <span
                  className={`font-mono text-[11px] font-bold tabular-nums shrink-0 ${
                    active ? 'text-white' : 'text-slate-800'
                  }`}
                >
                  {occupied}/{w.rackCount}
                </span>
              </button>
            );
          })}
        </div>

        {/* Regular Warehouses A - H (Compact Aligned 8-Column Grid) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-1.5">
          {REGULAR_WAREHOUSES.map((w) => {
            const st = warehouseStats.get(w.code);
            const occupied = st?.occupied ?? 0;
            const totalZak = st?.totalZak ?? 0;
            const fillPct = Math.round((occupied / w.rackCount) * 100);
            const active = selectedWarehouse === w.code;

            return (
              <button
                key={w.code}
                type="button"
                onClick={() => {
                  setSelectedWarehouse(w.code);
                  setSelectedRack(w.racks[0]);
                }}
                className={`text-left px-2.5 py-2 sm:py-1.5 min-h-[48px] sm:min-h-0 rounded-lg border transition-all flex flex-col justify-between gap-1 ${
                  active
                    ? 'bg-emerald-700 border-emerald-800 text-white shadow-2xs ring-2 ring-yellow-400/60'
                    : occupied > 0
                    ? 'bg-white border-emerald-300/80 text-slate-900 hover:border-emerald-600 hover:bg-yellow-50/40'
                    : 'bg-slate-50/70 border-slate-200 text-slate-700 hover:bg-emerald-50/40 hover:border-emerald-300'
                }`}
              >
                <div className="flex items-baseline justify-between gap-1 w-full">
                  <span className="text-[11px] font-bold leading-none whitespace-nowrap">
                    {w.name}
                  </span>
                  <span
                    className={`font-mono text-[10px] font-bold tabular-nums leading-none shrink-0 ${
                      active
                        ? 'text-yellow-300'
                        : occupied > 0
                        ? 'text-emerald-700'
                        : 'text-slate-400'
                    }`}
                  >
                    {occupied}/{w.rackCount}
                  </span>
                </div>

                <div className="space-y-1 w-full">
                  <p
                    className={`text-[10px] font-mono tabular-nums leading-none truncate ${
                      active
                        ? 'text-emerald-100'
                        : totalZak > 0
                        ? 'text-slate-600 font-medium'
                        : 'text-slate-400'
                    }`}
                  >
                    {totalZak > 0 ? `${formatNumber(totalZak)} zak` : 'Kosong'}
                  </p>
                  <div
                    className={`h-0.5 w-full rounded-full overflow-hidden ${
                      active ? 'bg-emerald-950/40' : 'bg-slate-200/80'
                    }`}
                  >
                    <div
                      className={`h-full transition-all ${
                        active
                          ? 'bg-yellow-400'
                          : occupied > 0
                          ? 'bg-emerald-600'
                          : 'bg-transparent'
                      }`}
                      style={{ width: `${occupied > 0 ? Math.max(10, fillPct) : 0}%` }}
                    />
                  </div>
                </div>
              </button>
            );
          })}
        </div>

      </div>

      {/* Mobile & Tablet Active Slot Quick Bar (< xl) */}
      <div className="xl:hidden bg-white border border-emerald-200 rounded-2xl p-3.5 flex items-center justify-between gap-3 shadow-xs">
        <div className="min-w-0">
          <p className="text-[11px] font-medium text-slate-500">
            Lokasi Terpilih · {getWarehouseDisplayName(selectedWarehouseCode)}
          </p>
          <div className="flex items-center gap-2 mt-0.5 flex-wrap">
            <span className="font-mono text-base font-extrabold text-emerald-950">
              {selectedRack}
            </span>
            <span
              className={`text-xs font-bold ${
                selectedSlot.status === 'empty'
                  ? 'text-emerald-700'
                  : selectedSlot.status === 'partial'
                  ? 'text-amber-700'
                  : 'text-rose-700'
              }`}
            >
              {selectedSlot.status === 'empty'
                ? 'Kosong'
                : `${formatNumber(selectedSlot.totalZak)}/${formatNumber(selectedSlot.capacityZak)} zak`}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onInboundToRack(selectedRack)}
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-semibold bg-emerald-700 text-white rounded-xl hover:bg-emerald-800 transition-colors"
          >
            <ArrowDownToLine className="w-3.5 h-3.5" />
            <span>Isi</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileInspectorOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-bold bg-yellow-400 text-emerald-950 rounded-xl hover:bg-yellow-300 transition-colors"
          >
            <span>Detail</span>
          </button>
        </div>
      </div>

      {/* Main Split: Floor Plan + Sticky Slot Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-8 space-y-4 sm:space-y-6">
          {visibleRegular.map(renderWarehouseSection)}

          {visibleSpecial.length > 0 && (
            <div className="space-y-4">
              {selectedWarehouse === 'ALL' && (
                <div className="pt-2 flex items-baseline justify-between border-b border-slate-200 pb-2">
                  <h2 className="text-sm font-bold text-slate-800">
                    Zona Khusus — Karantina &amp; Perbaikan
                  </h2>
                </div>
              )}
              {visibleSpecial.map(renderWarehouseSection)}
            </div>
          )}
        </div>

        {/* Desktop Sticky Slot Inspector */}
        <aside className="hidden xl:block xl:col-span-4 xl:sticky xl:top-20 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
          <div className={`p-5 border-b flex items-start justify-between gap-3 ${inspectorHeaderTone}`}>
            <div>
              <p className="text-xs font-medium text-slate-600">
                {getWarehouseDisplayName(selectedWarehouseCode)}
                {selectedIsHold ? ' · Non-FIFO' : ''}
              </p>
              <div className="flex items-baseline gap-2.5 mt-0.5">
                <h3 className="text-2xl font-bold font-mono text-slate-900">{selectedRack}</h3>
                <span
                  className={`text-xs font-bold ${
                    selectedSlot.status === 'empty'
                      ? 'text-emerald-800'
                      : selectedSlot.status === 'partial'
                      ? 'text-amber-800'
                      : 'text-rose-800'
                  }`}
                >
                  {selectedSlot.status === 'empty'
                    ? 'Kosong'
                    : selectedSlot.status === 'partial'
                    ? 'Terisi Sebagian'
                    : 'Full'}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onInboundToRack(selectedRack)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-xl hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0 shadow-2xs"
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
              <span>Isi Lokasi</span>
            </button>
          </div>

          <div className="p-5 space-y-5">
            {/* Capacity Meter & Inline Editor */}
            <div className="space-y-2.5 pb-4 border-b border-slate-100">
              <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-slate-600 font-medium truncate">
                    {selectedSlot.status === 'empty'
                      ? selectedSlot.isCustomCapacity
                        ? 'Kapasitas Lokasi (Kustom)'
                        : 'Kapasitas Lokasi'
                      : `${selectedSlot.palletType === 'palletan' ? 'Palletan' : 'Curah'} · ${formatNumber(selectedSlot.capacityZak)} zak`}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono font-bold text-slate-900">
                    {selectedSlot.status === 'empty'
                      ? `${formatNumber(selectedSlot.curahCapacityZak)} / ${formatNumber(selectedSlot.palletanCapacityZak)} zak`
                      : `${formatNumber(selectedSlot.totalZak)} / ${formatNumber(selectedSlot.capacityZak)} zak (${selectedSlot.fillPct}%)`}
                  </span>
                  {editingCapRack !== selectedRack && (
                    <button
                      type="button"
                      onClick={openInlineCapEditor}
                      title={`Edit kapasitas lokasi ${selectedRack}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-emerald-500 hover:bg-emerald-50 hover:text-emerald-800 transition-colors"
                    >
                      <Pencil className="w-3 h-3" />
                      <span>Edit</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    selectedSlot.status === 'empty'
                      ? 'bg-emerald-500'
                      : selectedSlot.status === 'partial'
                      ? 'bg-amber-500'
                      : 'bg-rose-600'
                  }`}
                  style={{ width: `${selectedSlot.fillPct}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-xs text-slate-500 font-mono tabular-nums">
                <span>Berat: {formatNumber(selectedSlot.totalKg)} kg</span>
                {selectedSlot.status === 'empty' ? (
                  <span>
                    {formatNumber(zakToKg(selectedSlot.curahCapacityZak))} /{' '}
                    {formatNumber(zakToKg(selectedSlot.palletanCapacityZak))} kg
                  </span>
                ) : selectedSlot.remainingCapacityZak > 0 ? (
                  <span>Sisa muat {formatNumber(selectedSlot.remainingCapacityZak)} zak</span>
                ) : selectedSlot.totalZak > selectedSlot.capacityZak ? (
                  <span className="text-rose-700 font-semibold">
                    +{formatNumber(selectedSlot.totalZak - selectedSlot.capacityZak)} zak over
                  </span>
                ) : (
                  <span className="text-rose-700 font-semibold">Lokasi penuh</span>
                )}
              </div>

              {/* Dual Curah & Palletan Limits Strip */}
              <div className="grid grid-cols-2 gap-2 pt-0.5 text-[11px] font-mono tabular-nums">
                <div
                  className={`rounded-lg border px-2.5 py-1.5 ${
                    selectedSlot.status !== 'empty' && selectedSlot.palletType === 'curah'
                      ? 'border-emerald-400 bg-emerald-50/70 text-emerald-950'
                      : 'border-slate-200 bg-slate-50/80 text-slate-700'
                  }`}
                >
                  <span className="font-sans text-[10px] font-semibold uppercase tracking-wide text-slate-500 block">
                    Maks Curah
                  </span>
                  <span className="font-bold">{formatNumber(selectedSlot.curahCapacityZak)} zak</span>{' '}
                  <span className="text-slate-500">
                    ({formatNumber(zakToKg(selectedSlot.curahCapacityZak))} kg)
                  </span>
                </div>
                <div
                  className={`rounded-lg border px-2.5 py-1.5 ${
                    selectedSlot.status !== 'empty' && selectedSlot.palletType === 'palletan'
                      ? 'border-emerald-400 bg-emerald-50/70 text-emerald-950'
                      : 'border-slate-200 bg-slate-50/80 text-slate-700'
                  }`}
                >
                  <span className="font-sans text-[10px] font-semibold uppercase tracking-wide text-slate-500 block">
                    Maks Palletan
                  </span>
                  <span className="font-bold">
                    {formatNumber(selectedSlot.palletanCapacityZak)} zak
                  </span>{' '}
                  <span className="text-slate-500">
                    ({formatNumber(zakToKg(selectedSlot.palletanCapacityZak))} kg)
                  </span>
                </div>
              </div>

              {selectedCapDoc?.notes && editingCapRack !== selectedRack && (
                <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-1.5">
                  Catatan kapasitas: {selectedCapDoc.notes}
                </p>
              )}

              {editingCapRack === selectedRack && (
                <form
                  onSubmit={handleSaveInlineCapacity}
                  className="mt-2 p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-emerald-950">
                      Edit Kapasitas {selectedRack}
                    </span>
                    <span className="text-[10px] font-mono text-emerald-700">1 zak = 25 kg</span>
                  </div>
                  {capError && (
                    <p className="text-[11px] text-rose-700 font-medium">{capError}</p>
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block space-y-1">
                      <span className="text-[11px] font-medium text-slate-700">
                        Maks Curah (Zak) *
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={100000}
                        required
                        value={capInputCurah}
                        onChange={(e) => setCapInputCurah(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-sm font-mono font-bold bg-white border border-emerald-300 rounded-lg focus:outline-none focus:border-emerald-600"
                        autoFocus
                      />
                      <span className="block text-[10px] font-mono text-slate-500">
                        = {formatNumber(zakToKg(Number(capInputCurah) || 0))} kg
                      </span>
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] font-medium text-slate-700">
                        Maks Palletan (Zak) *
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={100000}
                        required
                        value={capInputPalletan}
                        onChange={(e) => setCapInputPalletan(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-sm font-mono font-bold bg-white border border-emerald-300 rounded-lg focus:outline-none focus:border-emerald-600"
                      />
                      <span className="block text-[10px] font-mono text-slate-500">
                        = {formatNumber(zakToKg(Number(capInputPalletan) || 0))} kg
                      </span>
                    </label>
                  </div>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-slate-700">
                      Catatan (Opsional)
                    </span>
                    <input
                      type="text"
                      maxLength={LIMITS.CAPACITY_NOTES_MAX}
                      value={capInputNotes}
                      onChange={(e) => setCapInputNotes(e.target.value)}
                      placeholder="Mis. Pallet susun 2 / area besar"
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
                    />
                  </label>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    {selectedCapDoc ? (
                      <button
                        type="button"
                        disabled={savingCap}
                        onClick={() => void handleResetInlineCapacity()}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 hover:text-amber-800 disabled:opacity-50"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Reset Default</span>
                      </button>
                    ) : (
                      <span />
                    )}
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={savingCap}
                        onClick={() => {
                          setEditingCapRack(null);
                          setCapError(null);
                        }}
                        className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-200/70 rounded-lg"
                      >
                        Batal
                      </button>
                      <button
                        type="submit"
                        disabled={savingCap}
                        className="px-3 py-1.5 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50"
                      >
                        {savingCap ? 'Menyimpan...' : 'Simpan'}
                      </button>
                    </div>
                  </div>
                </form>
              )}
            </div>

            {selectedRackBatches.length === 0 ? (
              <div className="py-6 text-center space-y-3">
                <p className="text-sm font-semibold text-emerald-800">
                  Lokasi {selectedRack} kosong &amp; siap diisi
                </p>
                <p className="text-xs text-slate-500 max-w-xs mx-auto leading-relaxed">
                  Kapasitas {selectedRack}:{' '}
                  <strong className="font-mono text-slate-700">
                    {formatNumber(selectedSlot.curahCapacityZak)} zak
                  </strong>{' '}
                  curah atau{' '}
                  <strong className="font-mono text-slate-700">
                    {formatNumber(selectedSlot.palletanCapacityZak)} zak
                  </strong>{' '}
                  palletan. Klik Edit untuk menyesuaikan.
                </p>
                <button
                  type="button"
                  onClick={() => onInboundToRack(selectedRack)}
                  className="px-4 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-xl transition-colors"
                >
                  Barang Masuk ke {selectedRack}
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {selectedSlot.distinctProductCount > 1 && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 space-y-1.5">
                    <p className="text-[11px] font-bold text-emerald-950">
                      Berisi {selectedSlot.distinctProductCount} SKU di {selectedRack}
                    </p>
                    <div className="space-y-1">
                      {selectedSlot.skuSummaries.map((s) => {
                        const grade = productById.get(s.productId)?.grade?.trim();
                        return (
                          <div
                            key={s.sku}
                            className="flex items-center justify-between gap-2 text-xs bg-white/90 rounded-lg px-2.5 py-1.5 border border-emerald-100"
                          >
                            <div className="min-w-0">
                              <span className="font-mono text-[11px] font-bold text-emerald-800">
                                {s.sku}
                              </span>
                              {grade && (
                                <span className="ml-1.5 rounded bg-yellow-50 border border-yellow-300 px-1 py-0.5 text-[10px] font-semibold text-amber-900">
                                  {grade}
                                </span>
                              )}
                              <p className="text-[11px] text-slate-700 truncate">{s.productName}</p>
                            </div>
                            <span className="font-mono font-bold text-slate-900 shrink-0 tabular-nums">
                              {formatNumber(s.totalZak)} zak
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="divide-y divide-slate-200 -mt-2">
                  {selectedRackBatches.map((batch) => {
                    const rank = fifoRanks.get(batch.id);
                    const exp = getExpiryInfo(batch.expiryDate);
                    const ageDays = getAgeInDays(batch.receivedAtMs);
                    const pt = getPalletType(batch.palletType);
                    const batchGrade = productById.get(batch.productId)?.grade?.trim();

                    return (
                      <div key={batch.id} className="py-4 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-xs font-mono">
                              <span
                                className={`font-bold ${
                                  selectedIsHold
                                    ? 'text-slate-600'
                                    : rank === 1
                                    ? 'text-amber-700'
                                    : 'text-slate-500'
                                }`}
                              >
                                {selectedIsHold
                                  ? getWarehouseDisplayName(batch.warehouse)
                                  : `FIFO #${rank ?? '-'}`}
                              </span>
                              <span className="text-slate-300">·</span>
                              <button
                                type="button"
                                onClick={() => onTrackBatch(batch.batchCode)}
                                className="text-emerald-700 hover:underline truncate"
                              >
                                {batch.batchCode}
                              </button>
                            </div>
                            <p className="text-sm font-bold text-slate-900 mt-0.5 leading-snug">
                              {batch.productName}
                            </p>
                            <p className="text-xs text-slate-500 font-mono mt-0.5 flex flex-wrap items-center gap-1.5">
                              <span>
                                {batch.sku} ·{' '}
                                {pt === 'palletan'
                                  ? `Palletan (${selectedSlot.palletanCapacityZak})`
                                  : `Curah (${selectedSlot.curahCapacityZak})`}
                              </span>
                              {batchGrade && (
                                <span className="font-sans rounded bg-yellow-50 border border-yellow-300 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                                  {batchGrade}
                                </span>
                              )}
                            </p>
                          </div>
                        <div className="text-right shrink-0 font-mono tabular-nums">
                          <p className="text-base font-bold text-slate-900">
                            {formatNumber(batch.remainingQty)}{' '}
                            <span className="text-xs font-sans font-medium text-slate-500">zak</span>
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {formatNumber(zakToKg(batch.remainingQty))} kg
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-slate-600">
                        <div>
                          <span className="text-slate-400">Masuk: </span>
                          <span className="tabular-nums">{formatDateOnly(batch.receivedAtMs)}</span>
                        </div>
                        <div>
                          <span className="text-slate-400">Umur: </span>
                          <span className="tabular-nums">{ageDays} hari</span>
                        </div>
                        <div className="col-span-2">
                          <span className="text-slate-400">Kadaluarsa: </span>
                          <span
                            className={
                              exp.state === 'expired'
                                ? 'text-rose-700 font-semibold'
                                : exp.state === 'warning'
                                ? 'text-amber-700 font-semibold'
                                : 'text-slate-700'
                            }
                          >
                            {exp.label}
                          </span>
                        </div>
                        {batch.supplier && (
                          <div className="col-span-2 truncate">
                            <span className="text-slate-400">Pemasok: </span>
                            <span>{batch.supplier}</span>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => onOutboundForProduct(batch.productId)}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-bold text-emerald-950 bg-yellow-300 border border-yellow-400 hover:bg-yellow-400 rounded-lg transition-colors whitespace-nowrap"
                        >
                          <ArrowUpFromLine className="w-3.5 h-3.5" />
                          <span>Keluar FIFO</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onTransferBatch(batch)}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg transition-colors whitespace-nowrap"
                        >
                          <ArrowLeftRight className="w-3.5 h-3.5" />
                          <span>Pindah</span>
                        </button>
                      </div>

                      {!selectedIsHold && (
                        <div className="flex items-center gap-3 pt-0.5 text-[11px] text-slate-500">
                          <span>Kirim cepat:</span>
                          <button
                            type="button"
                            onClick={() => onTransferBatch(batch, 'KR')}
                            className="text-slate-700 hover:text-emerald-700 hover:underline font-medium"
                          >
                            Karantina
                          </button>
                          <span aria-hidden="true">·</span>
                          <button
                            type="button"
                            onClick={() => onTransferBatch(batch, 'PB')}
                            className="text-slate-700 hover:text-emerald-700 hover:underline font-medium"
                          >
                            Perbaikan
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Mobile & Tablet Bottom Sheet Inspector (< xl) */}
      {mobileInspectorOpen && (
        <div className="xl:hidden fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4">
          <div
            className="fixed inset-0 bg-emerald-950/60 backdrop-blur-[2px]"
            onClick={() => setMobileInspectorOpen(false)}
            aria-hidden="true"
          />
          <div className="relative w-full sm:max-w-lg max-h-[88dvh] bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col z-10">
            <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0 bg-white">
              <span className="w-10 h-1 rounded-full bg-slate-300" />
            </div>

            <div className={`px-4 py-3.5 border-b flex items-start justify-between gap-3 shrink-0 ${inspectorHeaderTone}`}>
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-600 truncate">
                  {getWarehouseDisplayName(selectedWarehouseCode)}
                  {selectedIsHold ? ' · Non-FIFO' : ''}
                </p>
                <div className="flex items-baseline gap-2.5 mt-0.5">
                  <h3 className="text-xl font-bold font-mono text-slate-900">{selectedRack}</h3>
                  <span
                    className={`text-xs font-bold ${
                      selectedSlot.status === 'empty'
                        ? 'text-emerald-800'
                        : selectedSlot.status === 'partial'
                        ? 'text-amber-800'
                        : 'text-rose-800'
                    }`}
                  >
                    {selectedSlot.status === 'empty'
                      ? 'Kosong'
                      : selectedSlot.status === 'partial'
                      ? 'Terisi Sebagian'
                      : 'Full'}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setMobileInspectorOpen(false);
                    onInboundToRack(selectedRack);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-semibold bg-emerald-700 text-white rounded-xl hover:bg-emerald-800 transition-colors whitespace-nowrap shadow-2xs"
                >
                  <ArrowDownToLine className="w-3.5 h-3.5" />
                  <span>Isi Lokasi</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMobileInspectorOpen(false)}
                  aria-label="Tutup detail lokasi"
                  className="p-2 min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl bg-white/90 border border-slate-200 text-slate-600 hover:text-slate-900"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
              <div className="space-y-2.5 pb-4 border-b border-slate-100">
                <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                  <span className="text-slate-600 font-medium truncate">
                    {selectedSlot.status === 'empty'
                      ? 'Kapasitas Lokasi'
                      : `${selectedSlot.palletType === 'palletan' ? 'Palletan' : 'Curah'} · ${formatNumber(selectedSlot.capacityZak)} zak`}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono font-bold text-slate-900">
                      {selectedSlot.status === 'empty'
                        ? `${formatNumber(selectedSlot.curahCapacityZak)} / ${formatNumber(selectedSlot.palletanCapacityZak)} zak`
                        : `${formatNumber(selectedSlot.totalZak)} / ${formatNumber(selectedSlot.capacityZak)} zak (${selectedSlot.fillPct}%)`}
                    </span>
                    {editingCapRack !== selectedRack && (
                      <button
                        type="button"
                        onClick={openInlineCapEditor}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:border-emerald-500 hover:bg-emerald-50"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>Edit</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      selectedSlot.status === 'empty'
                        ? 'bg-emerald-500'
                        : selectedSlot.status === 'partial'
                        ? 'bg-amber-500'
                        : 'bg-rose-600'
                    }`}
                    style={{ width: `${selectedSlot.fillPct}%` }}
                  />
                </div>

                <div className="flex items-center justify-between text-xs text-slate-500 font-mono tabular-nums">
                  <span>Berat: {formatNumber(selectedSlot.totalKg)} kg</span>
                  {selectedSlot.status === 'empty' ? (
                    <span>
                      {formatNumber(zakToKg(selectedSlot.curahCapacityZak))} /{' '}
                      {formatNumber(zakToKg(selectedSlot.palletanCapacityZak))} kg
                    </span>
                  ) : selectedSlot.remainingCapacityZak > 0 ? (
                    <span>Sisa muat {formatNumber(selectedSlot.remainingCapacityZak)} zak</span>
                  ) : (
                    <span className="text-rose-700 font-semibold">Lokasi penuh</span>
                  )}
                </div>

                {editingCapRack === selectedRack && (
                  <form
                    onSubmit={handleSaveInlineCapacity}
                    className="mt-2 p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-emerald-950">
                        Edit Kapasitas {selectedRack}
                      </span>
                      <span className="text-[10px] font-mono text-emerald-700">1 zak = 25 kg</span>
                    </div>
                    {capError && (
                      <p className="text-[11px] text-rose-700 font-medium">{capError}</p>
                    )}
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block space-y-1">
                        <span className="text-[11px] font-medium text-slate-700">
                          Maks Curah *
                        </span>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={100000}
                          required
                          value={capInputCurah}
                          onChange={(e) => setCapInputCurah(e.target.value)}
                          className="w-full px-2.5 py-2 text-sm font-mono font-bold bg-white border border-emerald-300 rounded-lg focus:outline-none focus:border-emerald-600"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[11px] font-medium text-slate-700">
                          Maks Palletan *
                        </span>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={100000}
                          required
                          value={capInputPalletan}
                          onChange={(e) => setCapInputPalletan(e.target.value)}
                          className="w-full px-2.5 py-2 text-sm font-mono font-bold bg-white border border-emerald-300 rounded-lg focus:outline-none focus:border-emerald-600"
                        />
                      </label>
                    </div>
                    <input
                      type="text"
                      maxLength={LIMITS.CAPACITY_NOTES_MAX}
                      value={capInputNotes}
                      onChange={(e) => setCapInputNotes(e.target.value)}
                      placeholder="Catatan (opsional)"
                      className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      {selectedCapDoc ? (
                        <button
                          type="button"
                          disabled={savingCap}
                          onClick={() => void handleResetInlineCapacity()}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 hover:text-amber-800 py-1.5"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Reset</span>
                        </button>
                      ) : (
                        <span />
                      )}
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={savingCap}
                          onClick={() => {
                            setEditingCapRack(null);
                            setCapError(null);
                          }}
                          className="px-3 py-2 text-xs font-medium text-slate-600 bg-slate-100 rounded-lg"
                        >
                          Batal
                        </button>
                        <button
                          type="submit"
                          disabled={savingCap}
                          className="px-3.5 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg"
                        >
                          {savingCap ? 'Menyimpan...' : 'Simpan'}
                        </button>
                      </div>
                    </div>
                  </form>
                )}
              </div>

              {selectedRackBatches.length === 0 ? (
                <div className="py-5 text-center space-y-3">
                  <p className="text-sm font-semibold text-emerald-800">
                    Lokasi {selectedRack} kosong &amp; siap diisi
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileInspectorOpen(false);
                      onInboundToRack(selectedRack);
                    }}
                    className="w-full py-2.5 min-h-[44px] text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl transition-colors"
                  >
                    Barang Masuk ke {selectedRack}
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-slate-200 -mt-2">
                  {selectedRackBatches.map((batch) => {
                    const rank = fifoRanks.get(batch.id);
                    const exp = getExpiryInfo(batch.expiryDate);
                    const ageDays = getAgeInDays(batch.receivedAtMs);
                    const pt = getPalletType(batch.palletType);
                    const batchGrade = productById.get(batch.productId)?.grade?.trim();

                    return (
                      <div key={batch.id} className="py-3.5 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-xs font-mono">
                              <span
                                className={`font-bold ${
                                  selectedIsHold
                                    ? 'text-slate-600'
                                    : rank === 1
                                    ? 'text-amber-700'
                                    : 'text-slate-500'
                                }`}
                              >
                                {selectedIsHold
                                  ? getWarehouseDisplayName(batch.warehouse)
                                  : `FIFO #${rank ?? '-'}`}
                              </span>
                              <span className="text-slate-300">·</span>
                              <button
                                type="button"
                                onClick={() => {
                                  setMobileInspectorOpen(false);
                                  onTrackBatch(batch.batchCode);
                                }}
                                className="text-emerald-700 hover:underline truncate"
                              >
                                {batch.batchCode}
                              </button>
                            </div>
                            <p className="text-sm font-bold text-slate-900 mt-0.5 leading-snug">
                              {batch.productName}
                            </p>
                            <p className="text-xs text-slate-500 font-mono mt-0.5 flex flex-wrap items-center gap-1.5">
                              <span>
                                {batch.sku} · {pt === 'palletan' ? 'Palletan' : 'Curah'}
                              </span>
                              {batchGrade && (
                                <span className="font-sans rounded bg-yellow-50 border border-yellow-300 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                                  {batchGrade}
                                </span>
                              )}
                            </p>
                          </div>
                          <div className="text-right shrink-0 font-mono tabular-nums">
                            <p className="text-base font-bold text-slate-900">
                              {formatNumber(batch.remainingQty)} zak
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {formatNumber(zakToKg(batch.remainingQty))} kg
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                          <span>Masuk: {formatDateOnly(batch.receivedAtMs)}</span>
                          <span>Umur: {ageDays} hari</span>
                          <span
                            className={
                              exp.state === 'expired'
                                ? 'text-rose-700 font-semibold'
                                : exp.state === 'warning'
                                ? 'text-amber-700 font-semibold'
                                : ''
                            }
                          >
                            ED: {exp.label}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              setMobileInspectorOpen(false);
                              onOutboundForProduct(batch.productId);
                            }}
                            className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] text-xs font-bold text-emerald-950 bg-yellow-300 border border-yellow-400 hover:bg-yellow-400 rounded-xl transition-colors"
                          >
                            <ArrowUpFromLine className="w-3.5 h-3.5" />
                            <span>Keluar FIFO</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMobileInspectorOpen(false);
                              onTransferBatch(batch);
                            }}
                            className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-xl transition-colors"
                          >
                            <ArrowLeftRight className="w-3.5 h-3.5" />
                            <span>Pindah</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Full Details Table for Karantina & Perbaikan */}
      {(selectedWarehouse === 'ALL' || selectedWarehouse === 'KR' || selectedWarehouse === 'PB') && (
        <HoldZonesDetailPanel
          products={products}
          batches={batches}
          defaultZoneFilter={
            selectedWarehouse === 'KR' || selectedWarehouse === 'PB' ? selectedWarehouse : 'ALL'
          }
          onSelectRack={(r) => {
            setSelectedRack(r);
            setMobileInspectorOpen(true);
          }}
          onInboundToRack={onInboundToRack}
          onTransferBatch={(batch) => onTransferBatch(batch)}
          onOutboundForProduct={onOutboundForProduct}
          onTrackBatch={onTrackBatch}
        />
      )}

      {capacityModalOpen && (
        <LocationCapacityModal
          ownerId={ownerId}
          batches={batches}
          locationCapacities={locationCapacities}
          onClose={() => setCapacityModalOpen(false)}
          onSuccess={onSuccess}
        />
      )}
    </div>
  );
}
