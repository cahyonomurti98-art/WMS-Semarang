import {
  getPalletCapacity,
  getPalletType,
  getWarehouseDisplayName,
  isHoldWarehouse,
  normalizeQty,
  resolveLocationCapacities,
  zakToKg,
  type FifoAllocationLine,
  type LocationCapacity,
  type Movement,
  type SlotStatusSummary,
  type StockBatch,
} from '../types/wms';

/**
 * Mengurutkan batch sesuai kaidah FIFO (First-In, First-Out):
 * waktu diterima paling lama berada di urutan pertama.
 */
export function sortBatchesFifo(batches: StockBatch[]): StockBatch[] {
  return [...batches].sort((a, b) => {
    if (a.receivedAtMs !== b.receivedAtMs) {
      return a.receivedAtMs - b.receivedAtMs;
    }
    return a.batchCode.localeCompare(b.batchCode);
  });
}

/**
 * Menghitung peringkat antrean FIFO per SKU untuk semua batch aktif di zona reguler (A–H).
 * Batch di zona Karantina (KR) & Perbaikan (PB) tidak diberi nomor antrean keluar utama.
 */
export function computeFifoRanks(batches: StockBatch[]): Map<string, number> {
  const rankMap = new Map<string, number>();
  const byProduct = new Map<string, StockBatch[]>();

  for (const batch of batches) {
    if (batch.status !== 'active' || batch.remainingQty <= 0) continue;
    if (isHoldWarehouse(batch.warehouse)) continue;
    const list = byProduct.get(batch.productId) ?? [];
    list.push(batch);
    byProduct.set(batch.productId, list);
  }

  for (const [, list] of byProduct) {
    const sorted = sortBatchesFifo(list);
    sorted.forEach((b, idx) => {
      rankMap.set(b.id, idx + 1);
    });
  }

  return rankMap;
}

/**
 * Menghitung rencana alokasi pengambilan barang otomatis berdasarkan FIFO.
 */
export function calculateFifoAllocation(
  activeBatchesForProduct: StockBatch[],
  requestedQty: number
): {
  lines: FifoAllocationLine[];
  totalAvailable: number;
  shortfall: number;
} {
  const sorted = sortBatchesFifo(
    activeBatchesForProduct.filter((b) => b.status === 'active' && b.remainingQty > 0)
  );
  const totalAvailable = normalizeQty(sorted.reduce((sum, b) => sum + b.remainingQty, 0));

  if (requestedQty <= 0) {
    return { lines: [], totalAvailable, shortfall: 0 };
  }

  let needed = normalizeQty(requestedQty);
  const lines: FifoAllocationLine[] = [];

  sorted.forEach((batch, index) => {
    if (needed <= 0) return;
    const takeQty = normalizeQty(Math.min(batch.remainingQty, needed));
    if (takeQty <= 0) return;
    lines.push({
      batch,
      takeQty,
      remainingAfter: normalizeQty(batch.remainingQty - takeQty),
      fifoRank: index + 1,
    });
    needed = normalizeQty(needed - takeQty);
  });

  return {
    lines,
    totalAvailable,
    shortfall: normalizeQty(Math.max(0, needed)),
  };
}

/**
 * Menghitung status okupansi satu lokasi pallet lantai:
 * - 'empty'   (Hijau)  : 0 zak
 * - 'partial' (Kuning) : > 0 dan < kapasitas pallet (50 curah / 55 palletan)
 * - 'full'    (Merah)  : >= kapasitas pallet
 */
export function getSlotStatus(
  batchesInSlot: StockBatch[],
  customCap?: LocationCapacity | number
): SlotStatusSummary {
  const resolved =
    typeof customCap === 'number'
      ? Number.isFinite(customCap) && customCap >= 1
        ? {
            curahZak: Math.round(customCap),
            palletanZak: Math.round(customCap),
            isCustom: true,
          }
        : resolveLocationCapacities(undefined)
      : resolveLocationCapacities(customCap);

  const curahCapacityZak = resolved.curahZak;
  const palletanCapacityZak = resolved.palletanZak;
  const hasCustomCap = resolved.isCustom;

  const active = batchesInSlot.filter((b) => b.status === 'active' && b.remainingQty > 0);
  if (active.length === 0) {
    return {
      status: 'empty',
      totalZak: 0,
      totalKg: 0,
      capacityZak: curahCapacityZak,
      capacityKg: zakToKg(curahCapacityZak),
      curahCapacityZak,
      palletanCapacityZak,
      isCustomCapacity: hasCustomCap,
      palletType: 'curah',
      fillPct: 0,
      remainingCapacityZak: curahCapacityZak,
      primaryProductName: '',
      distinctProductCount: 0,
      skuSummaries: [],
    };
  }

  const totalZak = normalizeQty(active.reduce((sum, b) => sum + b.remainingQty, 0));
  // If any batch on this pallet is explicitly 'palletan', use palletan capacity; else curah capacity.
  const hasPalletan = active.some((b) => getPalletType(b.palletType) === 'palletan');
  const palletType = hasPalletan ? 'palletan' : 'curah';
  const capacityZak = palletType === 'palletan' ? palletanCapacityZak : curahCapacityZak;
  const fillPct = Math.min(100, Math.round((totalZak / capacityZak) * 100));
  const status = totalZak >= capacityZak ? 'full' : 'partial';

  const skuGroupMap = new Map<
    string,
    { productId: string; sku: string; productName: string; totalZak: number }
  >();
  for (const b of active) {
    const key = b.productId || b.sku;
    const prev = skuGroupMap.get(key);
    if (prev) {
      prev.totalZak = normalizeQty(prev.totalZak + b.remainingQty);
    } else {
      skuGroupMap.set(key, {
        productId: b.productId,
        sku: b.sku,
        productName: b.productName,
        totalZak: normalizeQty(b.remainingQty),
      });
    }
  }
  const skuSummaries = Array.from(skuGroupMap.values()).sort((a, b) => {
    if (b.totalZak !== a.totalZak) return b.totalZak - a.totalZak;
    return a.sku.localeCompare(b.sku, 'id');
  });

  return {
    status,
    totalZak,
    totalKg: zakToKg(totalZak),
    capacityZak,
    capacityKg: zakToKg(capacityZak),
    curahCapacityZak,
    palletanCapacityZak,
    isCustomCapacity: hasCustomCap,
    palletType,
    fillPct,
    remainingCapacityZak: normalizeQty(Math.max(0, capacityZak - totalZak)),
    primaryProductName: skuSummaries[0]?.productName ?? active[0].productName,
    distinctProductCount: skuSummaries.length,
    skuSummaries,
  };
}

export type ExpiryState = 'none' | 'ok' | 'warning' | 'expired';

export function getExpiryInfo(expiryDate: string): {
  state: ExpiryState;
  daysLeft: number | null;
  label: string;
} {
  if (!expiryDate) {
    return { state: 'none', daysLeft: null, label: 'Tanpa ED' };
  }

  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const parts = expiryDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    return { state: 'none', daysLeft: null, label: '—' };
  }
  const targetMs = new Date(parts[0], parts[1] - 1, parts[2]).getTime();
  const daysLeft = Math.ceil((targetMs - todayStart) / 86_400_000);

  if (daysLeft < 0) {
    return { state: 'expired', daysLeft, label: `Kadaluarsa ${Math.abs(daysLeft)} hr lalu` };
  }
  if (daysLeft === 0) {
    return { state: 'expired', daysLeft: 0, label: 'Kadaluarsa hari ini' };
  }
  if (daysLeft <= 30) {
    return { state: 'warning', daysLeft, label: `${daysLeft} hari lagi` };
  }
  return { state: 'ok', daysLeft, label: formatShortDate(expiryDate) };
}

export function getAgeInDays(receivedAtMs: number): number {
  const diff = Date.now() - receivedAtMs;
  return Math.max(0, Math.floor(diff / 86_400_000));
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 4,
  }).format(n);
}

export function formatDecimal(n: number, maxFraction = 2): string {
  return new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxFraction,
  }).format(n);
}

export function formatKgFromZak(zak: number): string {
  return `${formatNumber(zakToKg(zak))} kg`;
}

export function formatDateTime(ms: number): string {
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms));
}

export function formatDateOnly(ms: number): string {
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(ms));
}

export function formatShortDate(isoDate: string): string {
  if (!isoDate) return '—';
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(y, m - 1, d));
}

export function toIsoDateInput(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function generateBatchCode(skuPrefix = ''): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.floor(100 + Math.random() * 900);
  const clean = skuPrefix.replace(/[^A-Z0-9]/g, '').slice(0, 6);
  return clean ? `BCH-${clean}-${y}${m}${d}-${rand}` : `BCH-${y}${m}${d}-${rand}`;
}

export function generateReferenceNo(type: 'IN' | 'OUT' | 'TRANSFER' | 'OPN'): string {
  const prefix = type === 'TRANSFER' ? 'MOV' : type;
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const rand = Math.floor(10 + Math.random() * 90);
  return `${prefix}-${y}${m}${d}-${hh}${mm}${rand}`;
}

export function generateDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function escapeCsvCell(val: string | number): string {
  const str = String(val ?? '');
  if (/[",\n\r;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportMovementsToCsv(movements: Movement[], filename: string): void {
  const headers = [
    'No Transaksi Sage',
    'Waktu',
    'Tipe',
    'SKU',
    'Nama Barang',
    'Kode Batch',
    'Zona / Gudang',
    'Lokasi Asal',
    'Lokasi Tujuan/Aktif',
    'Jumlah (Zak)',
    'Berat (Kg)',
    'Sisa Saldo Batch (Zak)',
    'Sisa Saldo Batch (Kg)',
    'Pemasok / Penerima',
    'Operator',
    'Catatan',
  ];

  const rows = movements.map((m) => [
    m.sageTransactionNo || '-',
    formatDateTime(m.occurredAtMs),
    m.type === 'IN' ? 'MASUK' : m.type === 'OUT' ? 'KELUAR' : 'PINDAH LOKASI',
    m.sku,
    m.productName,
    m.batchCode,
    getWarehouseDisplayName(m.warehouse),
    m.fromRackCode || '-',
    m.rackCode,
    m.type === 'OUT' ? -m.quantity : m.quantity,
    m.type === 'OUT' ? -zakToKg(m.quantity) : zakToKg(m.quantity),
    m.balanceAfter,
    zakToKg(m.balanceAfter),
    m.counterparty || '-',
    m.operatorName,
    m.notes || '-',
  ]);

  const csvContent =
    '\uFEFF' +
    [headers, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportStockBatchesToCsv(
  batches: StockBatch[],
  ranks: Map<string, number>,
  filename: string
): void {
  const headers = [
    'Prioritas FIFO',
    'Kode Batch',
    'SKU',
    'Nama Barang',
    'Tipe Pallet',
    'Kapasitas/Pallet (Zak)',
    'Zona / Gudang',
    'Kode Lokasi',
    'Stok Awal (Zak)',
    'Sisa Stok (Zak)',
    'Berat Sisa (Kg)',
    'Tanggal Masuk',
    'Umur (Hari)',
    'Kadaluarsa',
    'Status',
    'Pemasok',
    'Catatan',
  ];

  const rows = batches.map((b) => {
    const pt = getPalletType(b.palletType);
    const priority =
      b.status === 'depleted'
        ? 'Habis'
        : isHoldWarehouse(b.warehouse)
        ? getWarehouseDisplayName(b.warehouse)
        : `FIFO #${ranks.get(b.id) ?? '-'}`;
    return [
      priority,
      b.batchCode,
      b.sku,
      b.productName,
      pt === 'palletan' ? 'Palletan' : 'Curah',
      getPalletCapacity(pt),
      getWarehouseDisplayName(b.warehouse),
      b.rackCode,
      b.initialQty,
      b.remainingQty,
      zakToKg(b.remainingQty),
      formatDateTime(b.receivedAtMs),
      getAgeInDays(b.receivedAtMs),
      b.expiryDate || '-',
      b.status === 'active' ? 'Aktif' : 'Habis',
      b.supplier || '-',
      b.notes || '-',
    ];
  });

  const csvContent =
    '\uFEFF' +
    [headers, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export interface KartuStokCsvRow {
  occurredAtMs: number;
  referenceNo: string;
  jenisLabel: string;
  batchCode: string;
  lokasiLabel: string;
  keterangan: string;
  masukZak: number;
  keluarZak: number;
  saldoZak: number;
}

export function exportKartuStokToCsv(
  sku: string,
  productName: string,
  openingBalanceZak: number,
  rows: KartuStokCsvRow[],
  filename: string
): void {
  const headers = [
    'SKU',
    'Nama Bahan',
    'Tanggal & Jam',
    'Jenis Mutasi',
    'Lot',
    'Lokasi',
    'Keterangan',
    'Masuk (Zak)',
    'Masuk (Kg)',
    'Keluar (Zak)',
    'Keluar (Kg)',
    'Saldo (Zak)',
    'Saldo (Kg)',
  ];

  const dataRows: (string | number)[][] = [
    [
      sku,
      productName,
      '-',
      'SALDO AWAL',
      '-',
      '-',
      'Saldo awal periode',
      0,
      0,
      0,
      0,
      openingBalanceZak,
      zakToKg(openingBalanceZak),
    ],
    ...rows.map((r) => [
      sku,
      productName,
      formatDateTime(r.occurredAtMs),
      r.jenisLabel,
      r.batchCode,
      r.lokasiLabel,
      r.keterangan || '-',
      r.masukZak,
      zakToKg(r.masukZak),
      r.keluarZak,
      zakToKg(r.keluarZak),
      r.saldoZak,
      zakToKg(r.saldoZak),
    ]),
  ];

  const csvContent =
    '\uFEFF' +
    [headers, ...dataRows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function formatRupiah(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount);
}

export interface BillingRecapCsvRow {
  ownerLabel: string;
  occurredAtMs: number;
  referenceNo: string;
  sageTransactionNo: string;
  doNumber: string;
  productName: string;
  masukZak: number;
  keluarZak: number;
  startTime: string;
  endTime: string;
  durationText: string;
  kerani: string;
  ratePerZak: number;
}

export function exportBillingRecapToCsv(rows: BillingRecapCsvRow[], filename: string): void {
  const headers = [
    'Kepemilikan Barang',
    'Tanggal & Jam',
    'Transaksi Sage',
    'No DO',
    'Nama Barang',
    'Jumlah Masuk (Zak)',
    'Jumlah Keluar (Zak)',
    'Total Masuk + Keluar (Zak)',
    'Tarif (Rp/Zak)',
    'Biaya Penagihan (Rp)',
    'Jam Mulai',
    'Jam Selesai',
    'Lama Waktu',
    'Kerani',
  ];

  const dataRows = rows.map((r) => {
    const totalZak = r.masukZak + r.keluarZak;
    const fee = totalZak * r.ratePerZak;
    return [
      r.ownerLabel,
      formatDateTime(r.occurredAtMs),
      r.sageTransactionNo || '-',
      r.doNumber || '-',
      r.productName,
      r.masukZak,
      r.keluarZak,
      totalZak,
      r.ratePerZak,
      fee,
      r.startTime || '-',
      r.endTime || '-',
      r.durationText || '-',
      r.kerani || '-',
    ];
  });

  const csvContent =
    '\uFEFF' +
    [headers, ...dataRows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
