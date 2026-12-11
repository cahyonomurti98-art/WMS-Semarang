import {
  AlertCircle,
  ArrowDownToLine,
  BookMarked,
  CheckCircle2,
  MapPin,
  Package,
  PackagePlus,
  Pencil,
  Plus,
  RotateCcw,
  Scale,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { recordInbound, recordInboundWithNewProduct } from '../services/wmsService';
import {
  INBOUND_GOODS_OWNERS,
  KG_PER_ZAK,
  LIMITS,
  SKU_PATTERN,
  WAREHOUSE_DEFINITIONS,
  WAREHOUSE_MAP,
  getPalletCapacity,
  getPalletType,
  getWarehouseDisplayName,
  getWarehouseFromRack,
  kgToZak,
  normalizeQty,
  resolveLocationCapacities,
  sanitizeCode,
  zakToKg,
  type LocationCapacity,
  type Movement,
  type PalletType,
  type Product,
  type StockBatch,
  type WarehouseCode,
} from '../types/wms';
import {
  formatDateTime,
  formatDecimal,
  formatNumber,
  getSlotStatus,
  toIsoDateInput,
} from '../utils/fifo';
import { ProductSearchCombobox } from './ProductSearchCombobox';

interface InboundPageViewProps {
  ownerId: string;
  operatorName: string;
  products: Product[];
  batches: StockBatch[];
  movements: Movement[];
  locationCapacities?: LocationCapacity[];
  existingSkus: string[];
  defaultRackCode?: string;
  defaultProductId?: string;
  onSuccess: (msg: string) => void;
  onOpenMap: () => void;
  onOpenMasterSku?: () => void;
  onTrackBatch: (batchCode: string) => void;
  onEditTransaction?: (movement: Movement) => void;
}

function parseLotTokens(raw: string): string[] {
  return raw
    .split(/[\n,;]+/)
    .map((part) => sanitizeCode(part, LIMITS.BATCH_CODE_MAX))
    .filter((code) => code.length >= 2);
}

function sanitizeDecimalInput(raw: string): string {
  const normalized = raw.replace(/,/g, '.').replace(/[^0-9.]/g, '');
  const dotIdx = normalized.indexOf('.');
  if (dotIdx === -1) return normalized;
  const intPart = normalized.slice(0, dotIdx);
  const decPart = normalized.slice(dotIdx + 1).replace(/\./g, '').slice(0, 4);
  return `${intPart || '0'}.${decPart}`;
}

function parseDecimalInput(raw: string): number {
  const normalized = raw.replace(/,/g, '.').trim();
  if (!normalized) return 0;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatSaveError(err: unknown): string {
  if (!(err instanceof Error)) return 'Gagal mencatat barang masuk.';
  try {
    const parsed = JSON.parse(err.message) as { error?: string };
    if (parsed && typeof parsed.error === 'string') {
      if (parsed.error.toLowerCase().includes('permission')) {
        return 'Data ditolak aturan penyimpanan. Periksa kembali Kode SKU, No. Lot (min. 2 karakter), Tanggal, dan Lokasi.';
      }
      return `Gagal menyimpan ke server: ${parsed.error}`;
    }
  } catch {
    // plain error message
  }
  return err.message || 'Gagal mencatat barang masuk.';
}

export function InboundPageView({
  ownerId,
  operatorName,
  products,
  batches,
  movements,
  locationCapacities = [],
  existingSkus,
  defaultRackCode,
  defaultProductId,
  onSuccess,
  onOpenMap,
  onOpenMasterSku,
  onTrackBatch,
  onEditTransaction,
}: InboundPageViewProps) {
  const initWh: WarehouseCode = (defaultRackCode && getWarehouseFromRack(defaultRackCode)) || 'A';
  const initProd =
    (defaultProductId && products.find((p) => p.id === defaultProductId)) || products[0];

  const [mode, setMode] = useState<'existing' | 'new'>(products.length > 0 ? 'existing' : 'new');
  const [productId, setProductId] = useState(initProd?.id ?? '');

  // Quick new SKU fields (Kode SKU + Nama Bahan + Grade; Pemasok shares main supplier input)
  const [newSku, setNewSku] = useState('');
  const [newName, setNewName] = useState('');
  const [newGrade, setNewGrade] = useState('');

  const [palletType, setPalletType] = useState<PalletType>(getPalletType(initProd?.palletType));
  const [warehouse, setWarehouse] = useState<WarehouseCode>(initWh);
  const [rackCode, setRackCode] = useState(defaultRackCode || WAREHOUSE_MAP[initWh].racks[0]);

  // 1 Total Jumlah Gabungan (Zak / Kg)
  const [inputUnitMode, setInputUnitMode] = useState<'zak' | 'kg'>('zak');
  const [rawQty, setRawQty] = useState('');

  // Multi-Lot tanpa jumlah per lot (Mode Total Gabungan)
  const [lotCodes, setLotCodes] = useState<string[]>([]);
  const [lotInput, setLotInput] = useState('');

  const [receivedDate, setReceivedDate] = useState(() => toIsoDateInput(new Date()));
  const [supplier, setSupplier] = useState(initProd?.supplier?.trim() ?? '');
  const [supplierSource, setSupplierSource] = useState<'master' | 'history' | null>(
    initProd?.supplier?.trim() ? 'master' : null
  );
  const [supplierTouched, setSupplierTouched] = useState(false);
  const [goodsOwner, setGoodsOwner] = useState<'Bukit' | 'Alokasi'>('Bukit');
  const [sageTransactionNo, setSageTransactionNo] = useState('');
  const [poOrSjNumber, setPoOrSjNumber] = useState('');
  const [extraNotes, setExtraNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invalidField, setInvalidField] = useState<
    'product' | 'sku' | 'name' | 'date' | 'qty' | 'lot' | 'rack' | null
  >(null);
  const [lastSaved, setLastSaved] = useState(false);

  const formRef = useRef<HTMLFormElement>(null);
  const skuInputRef = useRef<HTMLInputElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const dateInputRef = useRef<HTMLInputElement>(null);
  const qtyInputRef = useRef<HTMLInputElement>(null);
  const lotInputRef = useRef<HTMLInputElement>(null);
  const historyDesktopScrollRef = useRef<HTMLDivElement>(null);
  const historyMobileScrollRef = useRef<HTMLDivElement>(null);
  const didAutoSelectModeRef = useRef(products.length > 0);

  // Map pemasok dari Master SKU (prioritas utama) & riwayat batch/transaksi (fallback)
  const { historySupplierByProductId, supplierByName, knownSuppliers } = useMemo(() => {
    const byId = new Map<string, string>();
    const byName = new Map<string, string>();
    const known = new Set<string>();

    for (const p of products) {
      const sup = p.supplier?.trim() ?? '';
      if (!sup) continue;
      known.add(sup);
      const normName = p.name.trim().toLowerCase();
      if (normName && !byName.has(normName)) byName.set(normName, sup);
    }

    const sortedBatches = [...batches].sort((a, b) => b.receivedAtMs - a.receivedAtMs);
    for (const b of sortedBatches) {
      const sup = b.supplier.trim();
      if (!sup) continue;
      known.add(sup);
      if (!byId.has(b.productId)) byId.set(b.productId, sup);
      const normName = b.productName.trim().toLowerCase();
      if (normName && !byName.has(normName)) byName.set(normName, sup);
    }

    const sortedInbound = movements
      .filter((m) => m.type === 'IN')
      .sort((a, b) => b.occurredAtMs - a.occurredAtMs);
    for (const m of sortedInbound) {
      const sup = m.counterparty.trim();
      if (!sup || sup.toLowerCase() === 'pemasok umum') continue;
      known.add(sup);
      if (!byId.has(m.productId)) byId.set(m.productId, sup);
      const normName = m.productName.trim().toLowerCase();
      if (normName && !byName.has(normName)) byName.set(normName, sup);
    }

    return {
      historySupplierByProductId: byId,
      supplierByName: byName,
      knownSuppliers: Array.from(known).sort((a, b) => a.localeCompare(b, 'id')),
    };
  }, [products, batches, movements]);

  const resolveSupplier = (
    prod?: Product
  ): { value: string; source: 'master' | 'history' | null } => {
    if (!prod) return { value: '', source: null };
    const masterSup = prod.supplier?.trim() ?? '';
    if (masterSup) return { value: masterSup, source: 'master' };
    const hist =
      historySupplierByProductId.get(prod.id) ??
      supplierByName.get(prod.name.trim().toLowerCase()) ??
      '';
    if (hist) return { value: hist, source: 'history' };
    return { value: '', source: null };
  };

  useEffect(() => {
    if (defaultRackCode) {
      const wh = getWarehouseFromRack(defaultRackCode);
      if (wh) {
        setWarehouse(wh);
        setRackCode(defaultRackCode);
      }
    }
  }, [defaultRackCode]);

  useEffect(() => {
    if (defaultProductId && products.some((p) => p.id === defaultProductId)) {
      const prod = products.find((p) => p.id === defaultProductId)!;
      setMode('existing');
      setProductId(prod.id);
      setPalletType(getPalletType(prod.palletType));
      setSupplierTouched(false);
      const res = resolveSupplier(prod);
      setSupplier(res.value);
      setSupplierSource(res.source);
      setLotCodes([]);
      setLotInput('');
    }
  }, [defaultProductId]);

  useEffect(() => {
    if (products.length > 0 && (!productId || !products.some((p) => p.id === productId))) {
      const first = products[0];
      setProductId(first.id);
      setPalletType(getPalletType(first.palletType));
      setLotCodes([]);
      if (!didAutoSelectModeRef.current && !newSku.trim() && !newName.trim()) {
        setMode('existing');
      }
      didAutoSelectModeRef.current = true;
    }
  }, [products, productId, newSku, newName]);

  useEffect(() => {
    if (mode !== 'existing' || supplierTouched) return;
    const prod = products.find((p) => p.id === productId);
    const res = resolveSupplier(prod);
    setSupplier(res.value);
    setSupplierSource(res.source);
  }, [mode, productId, products, historySupplierByProductId, supplierByName, supplierTouched]);

  const selectedProduct = products.find((p) => p.id === productId);
  const racksForWarehouse = WAREHOUSE_MAP[warehouse].racks;

  const capacityByRack = useMemo(() => {
    const map = new Map<string, LocationCapacity>();
    for (const c of locationCapacities) {
      map.set(c.rackCode, c);
    }
    return map;
  }, [locationCapacities]);

  const slotMap = useMemo(() => {
    const byRack = new Map<string, StockBatch[]>();
    for (const b of batches) {
      if (b.status !== 'active' || b.remainingQty <= 0) continue;
      const list = byRack.get(b.rackCode) ?? [];
      list.push(b);
      byRack.set(b.rackCode, list);
    }
    const result = new Map<string, ReturnType<typeof getSlotStatus>>();
    for (const r of racksForWarehouse) {
      result.set(r, getSlotStatus(byRack.get(r) ?? [], capacityByRack.get(r)));
    }
    return result;
  }, [batches, racksForWarehouse, capacityByRack]);

  const selectedRackCapDoc = capacityByRack.get(rackCode);
  const resolvedRackCaps = resolveLocationCapacities(selectedRackCapDoc);
  const palletCap =
    palletType === 'palletan' ? resolvedRackCaps.palletanZak : resolvedRackCaps.curahZak;
  const currentSlot = slotMap.get(rackCode) ?? getSlotStatus([], selectedRackCapDoc);
  const numericRaw = parseDecimalInput(rawQty);
  const qtyInZak =
    inputUnitMode === 'zak' ? normalizeQty(numericRaw) : kgToZak(numericRaw);

  const effectiveCap = palletCap;
  const projectedZak = normalizeQty(currentSlot.totalZak + qtyInZak);
  const projectedPct = Math.min(100, Math.round((projectedZak / effectiveCap) * 100));
  const projectedStatus: 'empty' | 'partial' | 'full' =
    projectedZak === 0 ? 'empty' : projectedZak >= effectiveCap ? 'full' : 'partial';

  const effectiveLotPreviewCount = useMemo(() => {
    const set = new Set(lotCodes);
    for (const tok of parseLotTokens(lotInput)) set.add(tok);
    return set.size;
  }, [lotCodes, lotInput]);

  const recentInbound = useMemo(
    () =>
      movements
        .filter((m) => m.type === 'IN')
        .slice()
        .sort((a, b) => b.occurredAtMs - a.occurredAtMs)
        .slice(0, 100),
    [movements]
  );

  const gradeByProductId = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of products) {
      const g = p.grade?.trim();
      if (g) map.set(p.id, g);
    }
    return map;
  }, [products]);

  const todayInboundStats = useMemo(() => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    let zak = 0;
    let count = 0;
    for (const m of movements) {
      if (m.type === 'IN' && m.occurredAtMs >= start) {
        zak = normalizeQty(zak + m.quantity);
        count += 1;
      }
    }
    return { zak, kg: zakToKg(zak), count };
  }, [movements]);

  const handleProductChange = (newId: string) => {
    setProductId(newId);
    setSupplierTouched(false);
    const prod = products.find((p) => p.id === newId);
    if (prod) {
      setPalletType(getPalletType(prod.palletType));
      const res = resolveSupplier(prod);
      setSupplier(res.value);
      setSupplierSource(res.source);
      setLotCodes([]);
      setLotInput('');
    }
  };

  const handleWarehouseChange = (newWh: WarehouseCode) => {
    setWarehouse(newWh);
    setRackCode(WAREHOUSE_MAP[newWh].racks[0]);
  };

  const setQuickZak = (zakVal: number) => {
    setRawQty(inputUnitMode === 'zak' ? String(zakVal) : String(zakToKg(zakVal)));
  };

  const commitLotInput = (rawText?: string) => {
    const source = rawText ?? lotInput;
    const tokens = parseLotTokens(source);
    if (!tokens.length) return;
    setLotCodes((prev) => {
      const next = [...prev];
      for (const tok of tokens) {
        if (!next.includes(tok) && next.length < 30) {
          next.push(tok);
        }
      }
      return next;
    });
    setLotInput('');
  };

  const handleLotInputChange = (val: string) => {
    const upper = val.toUpperCase();
    if (upper.includes(',') || upper.includes(';') || upper.includes('\n')) {
      commitLotInput(upper);
    } else {
      setLotInput(upper);
    }
  };

  const handleLotKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (lotInput.trim()) {
        commitLotInput();
      }
    } else if (e.key === 'Backspace' && !lotInput && lotCodes.length > 0) {
      setLotCodes((prev) => prev.slice(0, -1));
    }
  };

  const handleRemoveLot = (code: string) => {
    setLotCodes((prev) => prev.filter((c) => c !== code));
  };

  const handleReset = () => {
    setRawQty('');
    setLotInput('');
    setSageTransactionNo('');
    setPoOrSjNumber('');
    setExtraNotes('');
    setError(null);
    setInvalidField(null);
    setSupplierTouched(false);
    setLotCodes([]);
    if (mode === 'existing') {
      const res = resolveSupplier(selectedProduct);
      setSupplier(res.value);
      setSupplierSource(res.source);
    } else {
      setSupplier('');
      setSupplierSource(null);
    }
  };

  const failValidation = (
    msg: string,
    field: typeof invalidField,
    focusEl?: HTMLElement | null
  ) => {
    setError(msg);
    setInvalidField(field);
    if (focusEl && typeof focusEl.focus === 'function') {
      focusEl.focus({ preventScroll: false });
      focusEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setError(null);
    setInvalidField(null);
    setLastSaved(false);

    if (mode === 'new') {
      const cleanedSku = sanitizeCode(newSku, LIMITS.SKU_MAX);
      if (cleanedSku.length < 2 || !SKU_PATTERN.test(cleanedSku)) {
        failValidation(
          'Kode SKU baru wajib diisi (minimal 2 karakter huruf/angka/-/_).',
          'sku',
          skuInputRef.current
        );
        return;
      }
      if (newName.trim().length < 2) {
        failValidation(
          'Nama bahan baru wajib diisi (minimal 2 karakter).',
          'name',
          nameInputRef.current
        );
        return;
      }
      if (existingSkus.includes(cleanedSku)) {
        failValidation(
          `Kode SKU "${cleanedSku}" sudah terdaftar. Pilih di tab "Barang Terdaftar".`,
          'sku',
          skuInputRef.current
        );
        return;
      }
    } else if (!selectedProduct) {
      failValidation(
        'Pilih bahan terlebih dahulu dari daftar SKU atau daftarkan lewat "+ SKU Baru".',
        'product'
      );
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedDate)) {
      failValidation('Tanggal Terima wajib diisi dengan format yang valid.', 'date', dateInputRef.current);
      return;
    }
    const [y, m, d] = receivedDate.split('-').map(Number);
    const parsedDateCheck = new Date(y, m - 1, d, 9, 0, 0).getTime();
    if (!Number.isFinite(parsedDateCheck) || parsedDateCheck <= 0) {
      failValidation('Tanggal Terima tidak valid.', 'date', dateInputRef.current);
      return;
    }

    if (!getWarehouseFromRack(rackCode)) {
      failValidation('Pilih lokasi pallet tujuan terlebih dahulu.', 'rack');
      return;
    }

    if (!Number.isFinite(qtyInZak) || qtyInZak <= 0) {
      failValidation(
        `Masukkan total jumlah barang masuk yang valid (> 0 ${inputUnitMode === 'zak' ? 'zak' : 'kg'}).`,
        'qty',
        qtyInputRef.current
      );
      return;
    }

    // Gabungkan tag Lot yang sudah ditambahkan + yang masih diketik di kolom input
    const mergedLots: string[] = [...lotCodes];
    for (const tok of parseLotTokens(lotInput)) {
      if (!mergedLots.includes(tok)) mergedLots.push(tok);
    }

    if (mergedLots.length === 0) {
      const lotMsg =
        lotInput.trim().length > 0
          ? 'No. Lot minimal 2 karakter (huruf, angka, tanda - atau _).'
          : 'Masukkan minimal 1 No. Lot pada kolom Lot sebelum menyimpan.';
      failValidation(lotMsg, 'lot', lotInputRef.current);
      return;
    }

    const primaryLot = mergedLots[0];
    const multiLotText =
      mergedLots.length > 1
        ? `Multi-Lot (${mergedLots.length}): ${mergedLots.join(', ')}`
        : '';

    const combinedNotes = [
      multiLotText,
      poOrSjNumber.trim() ? `PO/SJ: ${poOrSjNumber.trim()}` : '',
      extraNotes.trim(),
    ]
      .filter(Boolean)
      .join(' · ')
      .slice(0, LIMITS.NOTES_MAX);

    const now = new Date();
    const isToday = receivedDate === toIsoDateInput(now);
    const receivedAtMs = isToday ? now.getTime() : parsedDateCheck;

    setSaving(true);
    try {
      if (mode === 'new') {
        const cleanedSku = sanitizeCode(newSku, LIMITS.SKU_MAX);
        await recordInboundWithNewProduct({
          ownerId,
          operatorName,
          sku: cleanedSku,
          name: newName,
          grade: newGrade,
          category: 'Bahan Baku',
          palletType,
          minStock: 0,
          shelfLifeDays: 0,
          rackCode,
          quantity: qtyInZak,
          batchCode: primaryLot,
          supplier,
          receivedAtMs,
          expiryDate: '',
          notes: combinedNotes,
          sageTransactionNo,
          goodsOwner,
        });
        setLastSaved(true);
        onSuccess(
          `SKU baru & ${formatNumber(qtyInZak)} zak (${formatNumber(zakToKg(qtyInZak))} kg · ${
            mergedLots.length
          } Lot · ${goodsOwner}) masuk ke ${rackCode}.`
        );
        setNewSku('');
        setNewName('');
        setNewGrade('');
        setRawQty('');
        setSupplier('');
        setSupplierSource(null);
        setSupplierTouched(false);
        setSageTransactionNo('');
        setPoOrSjNumber('');
        setExtraNotes('');
        setLotCodes([]);
        setLotInput('');
      } else {
        await recordInbound({
          ownerId,
          operatorName,
          product: selectedProduct!,
          palletType,
          rackCode,
          quantity: qtyInZak,
          batchCode: primaryLot,
          supplier,
          receivedAtMs,
          expiryDate: '',
          notes: combinedNotes,
          sageTransactionNo,
          goodsOwner,
        });
        setLastSaved(true);
        onSuccess(
          `Barang masuk ${formatNumber(qtyInZak)} zak (${formatNumber(zakToKg(qtyInZak))} kg · ${
            mergedLots.length
          } Lot · ${goodsOwner}) ke ${rackCode} tercatat.`
        );
        setRawQty('');
        setSageTransactionNo('');
        setPoOrSjNumber('');
        setExtraNotes('');
        setSupplierTouched(false);
        setLotCodes([]);
        setLotInput('');
      }
    } catch (err) {
      setError(formatSaveError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Green & Yellow Hero Header Banner */}
      <div className="bg-gradient-to-r from-emerald-950 via-emerald-800 to-emerald-600 rounded-2xl p-4 sm:p-6 text-white flex flex-col lg:flex-row lg:items-center justify-between gap-4 sm:gap-5 shadow-sm">
        <div className="flex items-start gap-3 sm:gap-4">
          <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-yellow-400 text-emerald-950 flex items-center justify-center shrink-0 shadow-xs">
            <ArrowDownToLine className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">Barang Masuk (Inbound)</h1>
            <p className="text-xs sm:text-sm text-emerald-50/90 mt-1">
              Mode Total Gabungan (Multi-Lot tanpa jumlah per lot) · otomatis masuk antrean FIFO &amp; memperbarui warna denah
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 lg:border-l lg:border-white/20 lg:pl-6 tabular-nums">
          <div className="flex items-baseline sm:block justify-between gap-2">
            <div>
              <p className="text-xs text-emerald-100">Masuk Hari Ini</p>
              <p className="text-xl font-bold font-mono text-yellow-300 mt-0.5">
                +{formatNumber(todayInboundStats.zak)}{' '}
                <span className="text-xs font-sans font-medium text-emerald-100">zak</span>
              </p>
            </div>
            <p className="text-[11px] font-mono text-emerald-100/90">
              {formatNumber(todayInboundStats.kg)} kg · {todayInboundStats.count} transaksi
            </p>
          </div>
          <div className="grid grid-cols-2 sm:flex sm:flex-row gap-2">
            {onOpenMasterSku && (
              <button
                type="button"
                onClick={onOpenMasterSku}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 sm:py-2 min-h-[40px] sm:min-h-0 text-xs font-semibold bg-white/15 hover:bg-white/25 text-white border border-white/25 rounded-xl sm:rounded-lg transition-colors whitespace-nowrap"
              >
                <BookMarked className="w-3.5 h-3.5" />
                <span>Master SKU</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenMap}
              className="inline-flex items-center justify-center px-3.5 py-2.5 sm:py-2 min-h-[40px] sm:min-h-0 text-xs font-bold bg-yellow-400 text-emerald-950 hover:bg-yellow-300 rounded-xl sm:rounded-lg transition-colors whitespace-nowrap"
            >
              Lihat Denah
            </button>
          </div>
        </div>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 sm:gap-6 items-start">
        {/* Left: Inbound Form */}
        <form
          ref={formRef}
          onSubmit={handleSubmit}
          noValidate
          className="xl:col-span-7 bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 space-y-5 shadow-xs"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-base font-bold text-slate-900">Formulir Penerimaan Barang</h2>
            </div>
            {products.length > 0 && (
              <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg self-start">
                <button
                  type="button"
                  onClick={() => {
                    setMode('existing');
                    setError(null);
                    setInvalidField(null);
                    setSupplierTouched(false);
                    const res = resolveSupplier(selectedProduct);
                    setSupplier(res.value);
                    setSupplierSource(res.source);
                  }}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    mode === 'existing'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Barang Terdaftar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('new');
                    setError(null);
                    setInvalidField(null);
                    setSupplierTouched(false);
                    const matched = supplierByName.get(newName.trim().toLowerCase()) ?? '';
                    setSupplier(matched);
                    setSupplierSource(matched ? 'history' : null);
                    setLotCodes([]);
                    setLotInput('');
                  }}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    mode === 'new'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  + SKU Baru
                </button>
              </div>
            )}
          </div>

          {error && (
            <div className="p-3.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {lastSaved && !error && (
            <div className="p-3.5 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2 font-medium">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                Penerimaan barang masuk berhasil dicatat &amp; denah diperbarui.
              </span>
              <button
                type="button"
                onClick={onOpenMap}
                className="text-emerald-700 hover:underline font-semibold whitespace-nowrap"
              >
                Cek Denah
              </button>
            </div>
          )}

          {mode === 'existing' ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-700">
                <span>Pilih Bahan *</span>
                {onOpenMasterSku && (
                  <button
                    type="button"
                    onClick={onOpenMasterSku}
                    className="text-[11px] font-semibold text-emerald-700 hover:underline"
                  >
                    Kelola Master SKU →
                  </button>
                )}
              </div>
              <ProductSearchCombobox
                accent="emerald"
                value={productId}
                onChange={(id) => handleProductChange(id)}
                placeholder="Ketik kode SKU, nama bahan, grade, atau pemasok..."
                emptyText="Bahan tidak ditemukan. Coba kata kunci lain atau tambah di Master SKU."
                options={products.map((p) => {
                  const sup = resolveSupplier(p).value;
                  return {
                    id: p.id,
                    sku: p.sku,
                    name: p.name,
                    grade: p.grade?.trim() || undefined,
                    subtitle: sup ? `Pemasok: ${sup}` : undefined,
                    badge: `${getPalletCapacity(p.palletType)} zak/plt`,
                  };
                })}
              />
              {selectedProduct && (
                <div className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl bg-amber-50/80 border border-amber-200/80 text-xs">
                  <span className="font-semibold text-amber-900">Grade Bahan</span>
                  {selectedProduct.grade?.trim() ? (
                    <span className="px-2.5 py-0.5 rounded-md bg-amber-600 text-white font-bold">
                      {selectedProduct.grade.trim()}
                    </span>
                  ) : (
                    <span className="text-amber-700/80 italic">Belum diatur</span>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3.5 p-4 bg-emerald-50/40 border border-emerald-200/80 rounded-xl">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800">
                <PackagePlus className="w-4 h-4" />
                <span>Daftarkan Master SKU Baru Sekaligus</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-700">Kode SKU *</span>
                  <input
                    ref={skuInputRef}
                    type="text"
                    value={newSku}
                    onChange={(e) => {
                      setNewSku(e.target.value.toUpperCase());
                      if (invalidField === 'sku') {
                        setInvalidField(null);
                        setError(null);
                      }
                    }}
                    placeholder="Mis. TPG-PRO-25"
                    maxLength={LIMITS.SKU_MAX}
                    className={`w-full px-3 py-2 text-sm font-mono bg-white border rounded-lg focus:outline-none focus:border-emerald-600 ${
                      invalidField === 'sku'
                        ? 'border-red-400 ring-2 ring-red-100'
                        : 'border-slate-200'
                    }`}
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-700">Nama Bahan *</span>
                  <input
                    ref={nameInputRef}
                    type="text"
                    value={newName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setNewName(val);
                      if (invalidField === 'name') {
                        setInvalidField(null);
                        setError(null);
                      }
                      if (!supplierTouched) {
                        const matched = supplierByName.get(val.trim().toLowerCase()) ?? '';
                        setSupplier(matched);
                        setSupplierSource(matched ? 'history' : null);
                      }
                    }}
                    placeholder="Mis. Tepung Terigu Protein Tinggi"
                    maxLength={LIMITS.NAME_MAX}
                    className={`w-full px-3 py-2 text-sm bg-white border rounded-lg focus:outline-none focus:border-emerald-600 ${
                      invalidField === 'name'
                        ? 'border-red-400 ring-2 ring-red-100'
                        : 'border-slate-200'
                    }`}
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-700">Grade</span>
                  <input
                    type="text"
                    value={newGrade}
                    onChange={(e) => setNewGrade(e.target.value)}
                    placeholder="Mis. Grade A / R1"
                    maxLength={LIMITS.GRADE_MAX}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
                  />
                </label>
              </div>
            </div>
          )}

          {/* Pemasok Otomatis & Tanggal Terima */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700 block">
                Pemasok / Asal Barang
              </span>
              <input
                type="text"
                list="inbound-supplier-suggestions"
                value={supplier}
                onChange={(e) => {
                  setSupplier(e.target.value);
                  setSupplierTouched(true);
                  setSupplierSource(null);
                }}
                placeholder="Mis. PT Bogasari Distribusi"
                maxLength={LIMITS.SUPPLIER_MAX}
                className={`w-full px-3.5 py-2.5 text-sm border rounded-xl focus:outline-none focus:bg-white focus:border-emerald-600 ${
                  supplierSource
                    ? 'bg-emerald-50/50 border-emerald-300 text-slate-900 font-medium'
                    : 'bg-slate-50 border-slate-200'
                }`}
              />
              {knownSuppliers.length > 0 && (
                <datalist id="inbound-supplier-suggestions">
                  {knownSuppliers.map((sup) => (
                    <option key={sup} value={sup} />
                  ))}
                </datalist>
              )}
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">Tanggal Terima *</span>
              <input
                ref={dateInputRef}
                type="date"
                value={receivedDate}
                onChange={(e) => {
                  setReceivedDate(e.target.value);
                  if (invalidField === 'date') {
                    setInvalidField(null);
                    setError(null);
                  }
                }}
                className={`w-full px-3.5 py-2.5 text-sm font-mono bg-slate-50 border rounded-xl focus:outline-none focus:bg-white focus:border-emerald-600 ${
                  invalidField === 'date'
                    ? 'border-red-400 ring-2 ring-red-100'
                    : 'border-slate-200'
                }`}
              />
            </label>
          </div>

          {/* Kepemilikan Barang: Bukit atau Alokasi */}
          <div className="space-y-1.5">
            <span className="text-xs font-semibold text-slate-700 block">
              Kepemilikan Barang *
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
              {INBOUND_GOODS_OWNERS.map((owner) => {
                const active = goodsOwner === owner;
                return (
                  <button
                    key={owner}
                    type="button"
                    onClick={() => setGoodsOwner(owner)}
                    className={`px-4 py-3 min-h-[44px] rounded-xl border text-left transition-all flex items-center justify-between ${
                      active
                        ? owner === 'Bukit'
                          ? 'bg-emerald-700 border-emerald-800 text-white shadow-xs ring-2 ring-emerald-200'
                          : 'bg-yellow-400 border-yellow-500 text-emerald-950 shadow-xs ring-2 ring-yellow-200'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span className="text-sm font-bold">Barang Punya {owner}</span>
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                        active
                          ? owner === 'Alokasi'
                            ? 'bg-emerald-950/15 text-emerald-950'
                            : 'bg-white/20 text-white'
                          : 'bg-white border border-slate-200 text-slate-500'
                      }`}
                    >
                      {owner}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tipe Susunan Pallet */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700">
                Susunan Pallet Lantai *
              </span>
              <span className="text-[11px] font-mono text-slate-500">
                Kapasitas {rackCode}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(['curah', 'palletan'] as const).map((pt) => {
                const active = palletType === pt;
                const cap =
                  pt === 'curah' ? resolvedRackCaps.curahZak : resolvedRackCaps.palletanZak;
                return (
                  <button
                    key={pt}
                    type="button"
                    onClick={() => setPalletType(pt)}
                    className={`p-3.5 text-left rounded-xl border transition-all ${
                      active
                        ? 'bg-emerald-50 border-emerald-600 text-emerald-950 ring-1 ring-emerald-600'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold">
                        {pt === 'curah' ? 'Barang Curah' : 'Barang Palletan'}
                      </p>
                      <span className="font-mono text-xs font-bold tabular-nums">
                        {formatNumber(cap)} zak
                      </span>
                    </div>
                    <p className="font-mono text-xs opacity-75 tabular-nums mt-1">
                      Maks {rackCode}: {formatNumber(cap)} zak · {formatNumber(zakToKg(cap))} kg
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 1 Total Jumlah Gabungan with Larger Colored Zak / Kg Toggle */}
          <div className="space-y-3">
            <span className="text-xs font-semibold text-slate-700 block">
              Satuan &amp; Total Jumlah Masuk ({inputUnitMode === 'zak' ? 'Zak' : 'Kg'}) *
            </span>

            <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
              <button
                type="button"
                onClick={() => {
                  if (inputUnitMode === 'kg' && qtyInZak > 0) setRawQty(String(qtyInZak));
                  setInputUnitMode('zak');
                }}
                className={`flex items-center gap-2.5 sm:gap-3 px-3 sm:px-4 py-3 min-h-[52px] rounded-xl border text-left transition-all ${
                  inputUnitMode === 'zak'
                    ? 'bg-emerald-600 border-emerald-700 text-white shadow-sm ring-2 ring-emerald-200'
                    : 'bg-emerald-50/70 border-emerald-200 text-emerald-900 hover:bg-emerald-100/80 hover:border-emerald-300'
                }`}
              >
                <span
                  className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center shrink-0 ${
                    inputUnitMode === 'zak'
                      ? 'bg-white/20 text-white'
                      : 'bg-emerald-100 text-emerald-700'
                  }`}
                >
                  <Package className="w-4 h-4 sm:w-4.5 sm:h-4.5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-bold leading-tight">Input Zak</span>
                  <span
                    className={`block text-[11px] font-mono tabular-nums mt-0.5 truncate ${
                      inputUnitMode === 'zak' ? 'text-emerald-100' : 'text-emerald-700/80'
                    }`}
                  >
                    1 zak = {KG_PER_ZAK} kg
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (inputUnitMode === 'zak' && qtyInZak > 0)
                    setRawQty(String(zakToKg(qtyInZak)));
                  setInputUnitMode('kg');
                }}
                className={`flex items-center gap-2.5 sm:gap-3 px-3 sm:px-4 py-3 min-h-[52px] rounded-xl border text-left transition-all ${
                  inputUnitMode === 'kg'
                    ? 'bg-yellow-400 border-yellow-500 text-emerald-950 shadow-sm ring-2 ring-yellow-200'
                    : 'bg-yellow-50/70 border-yellow-200 text-amber-950 hover:bg-yellow-100/80 hover:border-yellow-300'
                }`}
              >
                <span
                  className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center shrink-0 ${
                    inputUnitMode === 'kg'
                      ? 'bg-emerald-950/10 text-emerald-950'
                      : 'bg-yellow-100 text-amber-800'
                  }`}
                >
                  <Scale className="w-4 h-4 sm:w-4.5 sm:h-4.5" />
                </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-bold leading-tight">Input Kg</span>
                    <span
                      className={`block text-[11px] font-mono tabular-nums mt-0.5 truncate ${
                        inputUnitMode === 'kg' ? 'text-emerald-950/80' : 'text-amber-800/80'
                      }`}
                    >
                      Bebas (bisa &lt; {KG_PER_ZAK} kg)
                    </span>
                  </span>
                </button>
              </div>

              <div className="relative flex items-center">
                <input
                  ref={qtyInputRef}
                  type="text"
                  inputMode="decimal"
                  value={rawQty}
                  onChange={(e) => {
                    setRawQty(sanitizeDecimalInput(e.target.value));
                    if (invalidField === 'qty') {
                      setInvalidField(null);
                      setError(null);
                    }
                  }}
                  placeholder={
                    inputUnitMode === 'zak'
                      ? `Total sesuai SJ (mis. ${palletCap} zak)`
                      : `Total berat dalam kg (mis. 10 atau ${zakToKg(palletCap)} kg)`
                  }
                  className={`w-full pl-4 pr-20 sm:pr-40 py-3.5 text-lg font-mono font-bold tabular-nums rounded-xl border-2 focus:outline-none focus:bg-white transition-all ${
                    invalidField === 'qty'
                      ? 'bg-red-50/40 border-red-400 text-red-950 ring-2 ring-red-100'
                      : inputUnitMode === 'zak'
                      ? 'bg-emerald-50/35 border-emerald-300 text-emerald-950 placeholder:text-emerald-700/40 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100'
                      : 'bg-yellow-50/40 border-yellow-400 text-amber-950 placeholder:text-amber-700/40 focus:border-amber-600 focus:ring-2 focus:ring-yellow-100'
                  }`}
                />
                <div className="absolute right-2.5 flex items-center gap-2 pointer-events-none">
                  {qtyInZak > 0 && (
                    <span className="text-xs font-mono font-medium text-slate-500 tabular-nums hidden sm:inline">
                      ={' '}
                      {inputUnitMode === 'zak'
                        ? `${formatNumber(zakToKg(qtyInZak))} kg`
                        : `${formatNumber(qtyInZak)} zak`}
                    </span>
                  )}
                  <span
                    className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold uppercase tracking-wide ${
                      inputUnitMode === 'zak'
                        ? 'bg-emerald-700 text-white'
                        : 'bg-yellow-400 text-emerald-950'
                    }`}
                  >
                    {inputUnitMode === 'zak' ? 'ZAK' : 'KG'}
                  </span>
                </div>
              </div>

              {qtyInZak > 0 && (
                <p className="text-xs font-mono text-slate-600 tabular-nums sm:hidden">
                  ={' '}
                  {inputUnitMode === 'zak'
                    ? `${formatNumber(zakToKg(qtyInZak))} kg`
                    : `${formatNumber(qtyInZak)} zak`}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2">
                {inputUnitMode === 'kg' ? (
                  <>
                    {[5, 10, 15, 25].map((presetKg) => (
                      <button
                        key={presetKg}
                        type="button"
                        onClick={() => setRawQty(String(presetKg))}
                        className="px-3 py-2 sm:py-1.5 min-h-[38px] sm:min-h-0 text-xs font-mono font-medium rounded-lg transition-colors tabular-nums bg-yellow-50 hover:bg-yellow-100 text-amber-950 border border-yellow-200"
                      >
                        {presetKg} kg
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setQuickZak(palletCap)}
                      className="px-3 py-2 sm:py-1.5 min-h-[38px] sm:min-h-0 text-xs font-mono font-medium rounded-lg transition-colors tabular-nums bg-emerald-100 hover:bg-emerald-200 text-emerald-900"
                    >
                      1 Pallet ({formatNumber(zakToKg(palletCap))} kg)
                    </button>
                  </>
                ) : (
                  [10, 20, 25, palletCap].map((presetZak) => (
                    <button
                      key={presetZak}
                      type="button"
                      onClick={() => setQuickZak(presetZak)}
                      className={`px-3 py-2 sm:py-1.5 min-h-[38px] sm:min-h-0 text-xs font-mono font-medium rounded-lg transition-colors tabular-nums ${
                        presetZak === palletCap
                          ? 'bg-emerald-100 hover:bg-emerald-200 text-emerald-900'
                          : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                      }`}
                    >
                      {presetZak === palletCap
                        ? `1 Pallet Penuh (${palletCap} zak)`
                        : `${presetZak} zak`}
                    </button>
                  ))
                )}
                {currentSlot.status === 'partial' && currentSlot.remainingCapacityZak > 0 && (
                  <button
                    type="button"
                    onClick={() => setQuickZak(currentSlot.remainingCapacityZak)}
                    className="px-3 py-2 sm:py-1.5 min-h-[38px] sm:min-h-0 text-xs font-mono font-medium bg-amber-100 hover:bg-amber-200 text-amber-900 rounded-lg transition-colors tabular-nums"
                  >
                    Penuhkan {rackCode} (+
                    {inputUnitMode === 'kg'
                      ? `${formatNumber(zakToKg(currentSlot.remainingCapacityZak))} kg`
                      : `${formatNumber(currentSlot.remainingCapacityZak)} zak`}
                    )
                  </button>
                )}
              </div>
            </div>

          {/* Multi-Lot Tag Input (Mode Total Gabungan — tanpa jumlah per lot) */}
          <div
            className={`space-y-3 p-4 rounded-2xl border transition-colors ${
              invalidField === 'lot'
                ? 'bg-red-50/40 border-red-400 ring-2 ring-red-100'
                : 'bg-slate-50/80 border-slate-200'
            }`}
          >
            <div>
              <span className="text-xs font-bold text-slate-800 block">
                Lot — Total Gabungan ({effectiveLotPreviewCount} Lot) *
              </span>
              <span className="text-[11px] text-slate-500">
                Ketik No. Lot (minimal 2 karakter). Bisa langsung klik Simpan atau tekan Enter untuk multi-lot.
              </span>
            </div>

            <div className="flex gap-2">
              <input
                ref={lotInputRef}
                type="text"
                value={lotInput}
                onChange={(e) => {
                  handleLotInputChange(e.target.value);
                  if (invalidField === 'lot') {
                    setInvalidField(null);
                    setError(null);
                  }
                }}
                onKeyDown={handleLotKeyDown}
                placeholder="Ketik No. Lot (contoh: LOT-01)"
                className="flex-1 px-3.5 py-2.5 text-sm font-mono bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
              />
              <button
                type="button"
                onClick={() => commitLotInput()}
                disabled={parseLotTokens(lotInput).length === 0 || lotCodes.length >= 30}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl transition-colors disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Tambah</span>
              </button>
            </div>

            {lotCodes.length > 0 ? (
              <div className="flex flex-wrap gap-2 pt-0.5">
                {lotCodes.map((code, idx) => (
                  <span
                    key={code}
                    className={`inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1.5 rounded-lg border text-xs font-mono font-semibold ${
                      idx === 0
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                        : 'bg-white border-slate-200 text-slate-800'
                    }`}
                  >
                    <span className="text-[10px] font-sans font-medium opacity-65">
                      #{idx + 1}
                    </span>
                    <span>{code}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveLot(code)}
                      className="p-0.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors"
                      title={`Hapus Lot ${code}`}
                      aria-label={`Hapus Lot ${code}`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-slate-400 italic">
                Belum ada Lot ditambahkan. Ketik No. Lot di atas lalu tekan Enter.
              </p>
            )}

            {effectiveLotPreviewCount > 1 && (
              <p className="text-[11px] text-emerald-800 bg-emerald-50/80 border border-emerald-200/70 rounded-lg px-3 py-2">
                Seluruh <strong>{effectiveLotPreviewCount} Lot</strong> akan tercatat dalam 1 total
                jumlah{' '}
                {qtyInZak > 0 ? (
                  <strong className="font-mono">
                    {formatNumber(qtyInZak)} zak ({formatNumber(zakToKg(qtyInZak))} kg)
                  </strong>
                ) : (
                  'sesuai input di atas'
                )}{' '}
                dan semuanya bisa dicari di menu <strong>Lacak Barang</strong>.
              </p>
            )}
          </div>

          {/* No. Transaksi Sage & No. PO / No. Surat Jalan */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">No. Transaksi Sage</span>
              <input
                type="text"
                value={sageTransactionNo}
                onChange={(e) => setSageTransactionNo(e.target.value)}
                placeholder="Mis. GRN-2026-0012 / SAGE-IN-01"
                maxLength={LIMITS.SAGE_NO_MAX}
                className="w-full px-3.5 py-2.5 text-sm font-mono bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-emerald-600"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">No. PO / No. Surat Jalan</span>
              <input
                type="text"
                value={poOrSjNumber}
                onChange={(e) => setPoOrSjNumber(e.target.value)}
                placeholder="Mis. PO-2026-014 / SJ-0891"
                maxLength={80}
                className="w-full px-3.5 py-2.5 text-sm font-mono bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-emerald-600"
              />
            </label>
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">Catatan (Opsional)</span>
            <textarea
              rows={2}
              value={extraNotes}
              onChange={(e) => setExtraNotes(e.target.value)}
              placeholder="Plat truk, kondisi zak, atau keterangan tambahan (opsional)"
              maxLength={100}
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-emerald-600 resize-none"
            />
          </label>

          {error && (
            <div
              role="alert"
              className="p-3.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] text-sm font-medium text-slate-600 hover:text-slate-900 border border-slate-200 sm:border-transparent hover:bg-slate-100 rounded-xl transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Reset</span>
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center justify-center gap-2 px-6 py-2.5 min-h-[44px] text-sm font-semibold bg-emerald-600 text-white rounded-xl hover:bg-emerald-700 active:scale-[0.99] transition-all shadow-xs disabled:opacity-55 cursor-pointer"
            >
              <ArrowDownToLine className="w-4 h-4" />
              <span>
                {saving
                  ? 'Menyimpan...'
                  : effectiveLotPreviewCount > 1
                  ? `Simpan (${effectiveLotPreviewCount} Lot) ke ${rackCode}`
                  : `Simpan Masuk ke ${rackCode}`}
              </span>
            </button>
          </div>
        </form>

        {/* Right: Visual Floor Location Picker + Capacity Preview */}
        <div className="xl:col-span-5 space-y-5 xl:sticky xl:top-20">
          <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-emerald-600" />
                <h3 className="text-sm font-bold text-slate-900">Pilih Lokasi Pallet Tujuan</h3>
              </div>
              <span className="font-mono text-xs font-bold text-emerald-700">
                Terpilih: {rackCode}
              </span>
            </div>

            <select
              value={warehouse}
              onChange={(e) => handleWarehouseChange(e.target.value as WarehouseCode)}
              className="w-full px-3 py-2 text-sm font-medium bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-emerald-600"
            >
              {WAREHOUSE_DEFINITIONS.map((w) => (
                <option key={w.code} value={w.code}>
                  {w.name} ({w.zoneLabel}) — {w.rackCount} lokasi
                </option>
              ))}
            </select>

            {/* Interactive mini color-coded bay grid */}
            <div className="grid grid-cols-4 sm:grid-cols-5 gap-2">
              {racksForWarehouse.map((r) => {
                const st = slotMap.get(r)!;
                const isSelected = r === rackCode;
                const tone =
                  st.status === 'empty'
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900 hover:border-emerald-500'
                    : st.status === 'partial'
                    ? 'bg-amber-50 border-amber-400 text-amber-950 hover:border-amber-600'
                    : 'bg-red-50 border-red-400 text-red-900 hover:border-red-600';

                return (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRackCode(r)}
                    className={`p-2 rounded-lg border text-left transition-all ${tone} ${
                      isSelected ? 'ring-2 ring-emerald-900 border-emerald-900' : ''
                    }`}
                  >
                    <p className="font-mono text-[11px] font-bold leading-none">{r}</p>
                    <p className="font-mono text-[10px] opacity-80 tabular-nums mt-1 leading-none">
                      {st.status === 'empty'
                        ? st.isCustomCapacity
                          ? `0/${
                              palletType === 'palletan'
                                ? st.palletanCapacityZak
                                : st.curahCapacityZak
                            }`
                          : '0'
                        : `${formatNumber(st.totalZak)}/${st.capacityZak}`}
                    </p>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-200 border border-emerald-500" />
                Kosong
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-amber-200 border border-amber-500" />
                Sebagian
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-red-200 border border-red-500" />
                Full
              </span>
            </div>
          </section>

          {/* Live Projected Simulation Card */}
          <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3.5 shadow-xs">
            <div className="flex items-baseline justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  Simulasi Kapasitas {rackCode}
                </h3>
                {resolvedRackCaps.isCustom && (
                  <span className="rounded bg-yellow-50 border border-yellow-300 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                    Kustom
                  </span>
                )}
              </div>
              <span className="text-xs text-slate-500">{getWarehouseDisplayName(warehouse)}</span>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs font-mono tabular-nums">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <p className="font-sans text-slate-500 text-[11px]">
                  Masuk Baru ({effectiveLotPreviewCount} Lot)
                </p>
                <p className="text-base font-bold text-emerald-700 mt-0.5">
                  +{formatNumber(qtyInZak)} zak
                </p>
                <p className="text-[11px] text-slate-500">{formatNumber(zakToKg(qtyInZak))} kg</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <p className="font-sans text-slate-500 text-[11px]">Rasio Kapasitas</p>
                <p className="text-base font-bold text-slate-900 mt-0.5">
                  {formatDecimal(qtyInZak / palletCap, 2)} plt
                </p>
                <p className="text-[11px] text-slate-500">
                  {palletType === 'palletan'
                    ? `Palletan ${resolvedRackCaps.palletanZak}`
                    : `Curah ${resolvedRackCaps.curahZak}`}
                </p>
              </div>
            </div>

            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-xs tabular-nums">
                <span className="text-slate-600">Warna denah setelah simpan:</span>
                <span
                  className={`font-semibold ${
                    projectedStatus === 'empty'
                      ? 'text-emerald-700'
                      : projectedStatus === 'partial'
                      ? 'text-amber-700'
                      : 'text-red-700'
                  }`}
                >
                  {projectedStatus === 'empty'
                    ? 'Hijau (Kosong)'
                    : projectedStatus === 'partial'
                    ? 'Kuning (Sebagian)'
                    : 'Merah (Full)'}
                </span>
              </div>
              <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    projectedStatus === 'empty'
                      ? 'bg-emerald-500'
                      : projectedStatus === 'partial'
                      ? 'bg-amber-500'
                      : 'bg-red-600'
                  }`}
                  style={{ width: `${projectedPct}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 tabular-nums">
                <span>Saat ini: {formatNumber(currentSlot.totalZak)} zak</span>
                <span>
                  Total: {formatNumber(projectedZak)} / {effectiveCap} zak ({projectedPct}%)
                </span>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* Recent Inbound History (Scrollable on HP & PC) */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Riwayat Barang Masuk Terbaru ({recentInbound.length})
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Gulir ke bawah untuk cek riwayat barang masuk terbaru · tersimpan otomatis
            </p>
          </div>
          {recentInbound.length > 5 && (
            <button
              type="button"
              onClick={() => {
                historyMobileScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                historyDesktopScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="px-2.5 py-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors whitespace-nowrap"
            >
              Ke Teratas
            </button>
          )}
        </div>
        {recentInbound.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-500">
            Belum ada transaksi barang masuk yang tercatat.
          </p>
        ) : (
          <>
            {/* Mobile Scrollable Cards (< md) */}
            <div
              ref={historyMobileScrollRef}
              className="md:hidden max-h-[420px] overflow-y-auto overscroll-contain divide-y divide-slate-100"
            >
              {recentInbound.map((m) => (
                <div key={m.id} className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-900">
                          {m.rackCode}
                        </span>
                        {m.goodsOwner && (
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                              m.goodsOwner === 'Bukit'
                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                : 'bg-amber-50 text-amber-800 border border-amber-200'
                            }`}
                          >
                            {m.goodsOwner}
                          </span>
                        )}
                        <span className="text-[11px] text-slate-500 tabular-nums">
                          {formatDateTime(m.occurredAtMs)}
                        </span>
                      </div>
                      <p className="font-semibold text-sm text-slate-900 mt-1">{m.productName}</p>
                      <button
                        type="button"
                        onClick={() => onTrackBatch(m.batchCode)}
                        className="text-xs font-mono text-emerald-700 hover:underline"
                      >
                        {m.batchCode}
                      </button>
                    </div>
                    <div className="text-right font-mono text-xs tabular-nums shrink-0">
                      <p className="font-bold text-emerald-700">+{formatNumber(m.quantity)} zak</p>
                      <p className="text-[11px] text-slate-400">
                        {formatNumber(zakToKg(m.quantity))} kg
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500 pt-1">
                    <span className="truncate">{m.counterparty || m.notes || '—'}</span>
                    {onEditTransaction && !m.referenceNo.startsWith('OPN-') && (
                      <button
                        type="button"
                        onClick={() => onEditTransaction(m)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg shrink-0"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>Edit</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Scrollable Table (md+) */}
            <div
              ref={historyDesktopScrollRef}
              className="hidden md:block max-h-[440px] overflow-y-auto overflow-x-auto overscroll-contain"
            >
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-50 shadow-[0_1px_0_0_rgba(226,232,240,1)]">
                  <tr className="text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-5">Waktu &amp; Transaksi</th>
                    <th className="py-2.5 px-5">Bahan &amp; Lot</th>
                    <th className="py-2.5 px-5">Lokasi</th>
                    <th className="py-2.5 px-5 text-right">Jumlah</th>
                    <th className="py-2.5 px-5">Pemasok</th>
                    <th className="py-2.5 px-5">PO / SJ &amp; Catatan</th>
                    {onEditTransaction && <th className="py-2.5 px-5 text-right">Aksi</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {recentInbound.map((m) => (
                    <tr key={m.id} className="hover:bg-emerald-50/30 transition-colors">
                      <td className="py-2.5 px-5 whitespace-nowrap">
                        <p className="text-xs font-medium text-slate-800 tabular-nums">
                          {formatDateTime(m.occurredAtMs)}
                        </p>
                        <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                          {m.goodsOwner && (
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                m.goodsOwner === 'Bukit'
                                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                  : 'bg-amber-50 text-amber-800 border border-amber-200'
                              }`}
                            >
                              {m.goodsOwner}
                            </span>
                          )}
                          {m.sageTransactionNo && (
                            <span className="font-mono text-[11px] font-medium text-emerald-700">
                              Sage: {m.sageTransactionNo}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5 whitespace-nowrap">
                          <p className="font-medium text-slate-900 whitespace-nowrap">
                            {m.productName}
                          </p>
                          {gradeByProductId.get(m.productId) && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap shrink-0">
                              {gradeByProductId.get(m.productId)}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => onTrackBatch(m.batchCode)}
                          className="text-xs font-mono text-emerald-700 hover:underline whitespace-nowrap"
                        >
                          {m.batchCode}
                        </button>
                      </td>
                      <td className="py-2.5 px-5 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                        {m.rackCode}
                        <span className="font-sans font-normal text-slate-400 ml-1.5">
                          {getWarehouseDisplayName(m.warehouse)}
                        </span>
                      </td>
                      <td className="py-2.5 px-5 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                        <span className="font-bold text-emerald-700">
                          +{formatNumber(m.quantity)} zak
                        </span>
                        <span className="block text-[11px] text-slate-400">
                          {formatNumber(zakToKg(m.quantity))} kg
                        </span>
                      </td>
                      <td className="py-2.5 px-5 text-xs text-slate-600 truncate max-w-[160px]">
                        {m.counterparty || '—'}
                      </td>
                      <td
                        className="py-2.5 px-5 text-xs text-slate-500 truncate max-w-[260px]"
                        title={m.notes || ''}
                      >
                        {m.notes || '—'}
                      </td>
                      {onEditTransaction && (
                        <td className="py-2.5 px-5 text-right whitespace-nowrap">
                          {!m.referenceNo.startsWith('OPN-') ? (
                            <button
                              type="button"
                              onClick={() => onEditTransaction(m)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-400">Opname</span>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
