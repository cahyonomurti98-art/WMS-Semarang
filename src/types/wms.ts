import type { Timestamp } from 'firebase/firestore';

export type WarehouseCode = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'KR' | 'PB';

export type WarehouseZoneType = 'regular' | 'quarantine' | 'repair';

export type PalletType = 'curah' | 'palletan';

export type GoodsOwner = 'Bukit' | 'Alokasi' | 'Tokoplas';
export const INBOUND_GOODS_OWNERS: readonly ('Bukit' | 'Alokasi')[] = ['Bukit', 'Alokasi'];
export const OUTBOUND_GOODS_OWNERS: readonly GoodsOwner[] = ['Bukit', 'Alokasi', 'Tokoplas'];
export const BILLING_RATE_PER_ZAK = 130;

export const KG_PER_ZAK = 25;

export const PALLET_CAPACITY: Record<PalletType, number> = {
  curah: 50,
  palletan: 55,
};

export const PALLET_LABELS: Record<PalletType, string> = {
  curah: 'Barang Curah (50 zak / pallet)',
  palletan: 'Barang Palletan (55 zak / pallet)',
};

export const PALLET_SHORT_LABELS: Record<PalletType, string> = {
  curah: 'Curah · 50 zak',
  palletan: 'Palletan · 55 zak',
};

export interface WarehouseDefinition {
  code: WarehouseCode;
  name: string;
  shortName: string;
  rackCount: number;
  zoneLabel: string;
  zoneType: WarehouseZoneType;
  description: string;
  racks: string[];
}

export const WAREHOUSE_DEFINITIONS: WarehouseDefinition[] = [
  {
    code: 'A',
    name: 'Gudang A',
    shortName: 'Gdg A',
    rackCount: 16,
    zoneLabel: 'A1 – A16',
    zoneType: 'regular',
    description: 'Zona penyimpanan utama lantai pallet',
    racks: Array.from({ length: 16 }, (_, i) => `A${i + 1}`),
  },
  {
    code: 'B',
    name: 'Gudang B',
    shortName: 'Gdg B',
    rackCount: 20,
    zoneLabel: 'B1 – B20',
    zoneType: 'regular',
    description: 'Zona penyimpanan utama lantai pallet',
    racks: Array.from({ length: 20 }, (_, i) => `B${i + 1}`),
  },
  {
    code: 'C',
    name: 'Gudang C',
    shortName: 'Gdg C',
    rackCount: 19,
    zoneLabel: 'C1 – C19',
    zoneType: 'regular',
    description: 'Zona penyimpanan utama lantai pallet',
    racks: Array.from({ length: 19 }, (_, i) => `C${i + 1}`),
  },
  {
    code: 'D',
    name: 'Gudang D',
    shortName: 'Gdg D',
    rackCount: 16,
    zoneLabel: 'D1 – D16',
    zoneType: 'regular',
    description: 'Zona penyimpanan utama lantai pallet',
    racks: Array.from({ length: 16 }, (_, i) => `D${i + 1}`),
  },
  {
    code: 'E',
    name: 'Gudang E',
    shortName: 'Gdg E',
    rackCount: 16,
    zoneLabel: 'E1 – E16',
    zoneType: 'regular',
    description: 'Zona penyimpanan utama lantai pallet',
    racks: Array.from({ length: 16 }, (_, i) => `E${i + 1}`),
  },
  {
    code: 'F',
    name: 'Gudang F',
    shortName: 'Gdg F',
    rackCount: 11,
    zoneLabel: 'F1 – F11',
    zoneType: 'regular',
    description: 'Zona penyimpanan utama lantai pallet',
    racks: Array.from({ length: 11 }, (_, i) => `F${i + 1}`),
  },
  {
    code: 'G',
    name: 'Gudang G',
    shortName: 'Gdg G',
    rackCount: 5,
    zoneLabel: 'G1 – G5',
    zoneType: 'regular',
    description: 'Zona penyimpanan utama lantai pallet',
    racks: Array.from({ length: 5 }, (_, i) => `G${i + 1}`),
  },
  {
    code: 'H',
    name: 'Gudang H',
    shortName: 'Gdg H',
    rackCount: 12,
    zoneLabel: 'H1 – H12',
    zoneType: 'regular',
    description: 'Zona penyimpanan utama lantai pallet',
    racks: Array.from({ length: 12 }, (_, i) => `H${i + 1}`),
  },
  {
    code: 'KR',
    name: 'Karantina',
    shortName: 'Karantina',
    rackCount: 8,
    zoneLabel: 'KR1 – KR8',
    zoneType: 'quarantine',
    description: 'Area tahan / inspeksi mutu (QC Hold)',
    racks: Array.from({ length: 8 }, (_, i) => `KR${i + 1}`),
  },
  {
    code: 'PB',
    name: 'Perbaikan',
    shortName: 'Perbaikan',
    rackCount: 8,
    zoneLabel: 'PB1 – PB8',
    zoneType: 'repair',
    description: 'Area sortir, re-pack, & perbaikan zak rusak',
    racks: Array.from({ length: 8 }, (_, i) => `PB${i + 1}`),
  },
];

export const REGULAR_WAREHOUSES = WAREHOUSE_DEFINITIONS.filter((w) => w.zoneType === 'regular');
export const SPECIAL_WAREHOUSES = WAREHOUSE_DEFINITIONS.filter((w) => w.zoneType !== 'regular');

export const REGULAR_RACK_COUNT = REGULAR_WAREHOUSES.reduce((acc, w) => acc + w.rackCount, 0); // 115
export const TOTAL_RACK_COUNT = WAREHOUSE_DEFINITIONS.reduce((acc, w) => acc + w.rackCount, 0); // 131

export const ALL_RACK_CODES: string[] = WAREHOUSE_DEFINITIONS.flatMap((w) => w.racks);

export const WAREHOUSE_MAP: Record<WarehouseCode, WarehouseDefinition> = WAREHOUSE_DEFINITIONS.reduce(
  (acc, def) => {
    acc[def.code] = def;
    return acc;
  },
  {} as Record<WarehouseCode, WarehouseDefinition>
);

export function isHoldWarehouse(code: WarehouseCode): boolean {
  return code === 'KR' || code === 'PB';
}

export function getWarehouseDisplayName(code: WarehouseCode): string {
  return WAREHOUSE_MAP[code]?.name ?? `Gudang ${code}`;
}

export function getWarehouseShortName(code: WarehouseCode): string {
  return WAREHOUSE_MAP[code]?.shortName ?? code;
}

export function getPalletType(type?: PalletType | string): PalletType {
  return type === 'palletan' ? 'palletan' : 'curah';
}

export function getPalletCapacity(type?: PalletType | string): number {
  return PALLET_CAPACITY[getPalletType(type)];
}

export function normalizeQty(qty: number): number {
  if (!Number.isFinite(qty) || qty <= 0) return 0;
  const rounded = Math.round(qty * 10_000) / 10_000;
  return rounded < 0.0001 ? 0 : rounded;
}

export function kgToZak(kg: number): number {
  if (!Number.isFinite(kg) || kg <= 0) return 0;
  return normalizeQty(kg / KG_PER_ZAK);
}

export function zakToKg(zak: number): number {
  if (!Number.isFinite(zak)) return 0;
  return Math.round(zak * KG_PER_ZAK * 1000) / 1000;
}

// Validation patterns synchronized verbatim with firebase-blueprint.json & firestore.rules
export const SKU_PATTERN = /^[A-Z0-9\-_]+$/;
export const RACK_CODE_PATTERN =
  /^(A([1-9]|1[0-6])|B([1-9]|1[0-9]|20)|C([1-9]|1[0-9])|D([1-9]|1[0-6])|E([1-9]|1[0-6])|F([1-9]|1[0-1])|G[1-5]|H([1-9]|1[0-2])|KR[1-8]|PB[1-8])$/;
export const DATE_PATTERN = /^(|[0-9]{4}-[0-9]{2}-[0-9]{2})$/;

export const LIMITS = {
  SKU_MAX: 40,
  NAME_MAX: 120,
  CATEGORY_MAX: 60,
  UNIT_MAX: 20,
  BATCH_CODE_MAX: 50,
  SUPPLIER_MAX: 100,
  GRADE_MAX: 50,
  NOTES_MAX: 240,
  SAGE_NO_MAX: 60,
  DO_NO_MAX: 60,
  KERANI_MAX: 100,
  DURATION_MAX: 40,
  TIME_MAX: 10,
  REF_MAX: 50,
  OPERATOR_MAX: 100,
  CAPACITY_NOTES_MAX: 160,
} as const;

export const DEFAULT_UNIT = 'Zak';
export const COMMON_UNITS = ['Zak', 'Karung', 'Kg'];
export const COMMON_CATEGORIES = [
  'Bahan Baku',
  'Barang Jadi',
  'Tepung & Biji-bijian',
  'Gula & Pemanis',
  'Pakan & Pertanian',
  'Kimia & Resin',
  'Mineral & Semen',
  'Lainnya',
];

export interface Product {
  id: string;
  ownerId: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  palletType?: PalletType;
  supplier?: string;
  grade?: string;
  minStock: number;
  shelfLifeDays: number;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type BatchStatus = 'active' | 'depleted';

export interface StockBatch {
  id: string;
  ownerId: string;
  batchCode: string;
  productId: string;
  sku: string;
  productName: string;
  unit: string;
  palletType?: PalletType;
  warehouse: WarehouseCode;
  rackCode: string;
  supplier: string;
  initialQty: number;
  remainingQty: number;
  receivedAtMs: number;
  expiryDate: string;
  status: BatchStatus;
  notes: string;
  sageTransactionNo?: string;
  goodsOwner?: GoodsOwner;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type MovementType = 'IN' | 'OUT' | 'TRANSFER';

export interface Movement {
  id: string;
  ownerId: string;
  referenceNo: string;
  type: MovementType;
  productId: string;
  sku: string;
  productName: string;
  unit: string;
  batchId: string;
  batchCode: string;
  warehouse: WarehouseCode;
  rackCode: string;
  fromRackCode: string;
  quantity: number;
  balanceAfter: number;
  counterparty: string;
  operatorName: string;
  notes: string;
  sageTransactionNo?: string;
  doNumber?: string;
  goodsOwner?: GoodsOwner;
  occurredAtMs: number;
  createdAt?: Timestamp | null;
}

export interface BillingRecap {
  id: string;
  ownerId: string;
  recapKey: string;
  referenceNo: string;
  goodsOwnerOverride: '' | GoodsOwner;
  startTime: string;
  endTime: string;
  durationText: string;
  kerani: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface LocationCapacity {
  id: string;
  ownerId: string;
  rackCode: string;
  curahCapacityZak?: number;
  palletanCapacityZak?: number;
  capacityZak?: number;
  notes: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export function resolveLocationCapacities(cap?: LocationCapacity): {
  curahZak: number;
  palletanZak: number;
  isCustom: boolean;
} {
  const rawCurah = cap?.curahCapacityZak ?? cap?.capacityZak;
  const rawPalletan = cap?.palletanCapacityZak ?? cap?.capacityZak;
  const hasCurah =
    typeof rawCurah === 'number' && Number.isFinite(rawCurah) && rawCurah >= 1;
  const hasPalletan =
    typeof rawPalletan === 'number' && Number.isFinite(rawPalletan) && rawPalletan >= 1;
  return {
    curahZak: hasCurah ? Math.round(rawCurah!) : PALLET_CAPACITY.curah,
    palletanZak: hasPalletan ? Math.round(rawPalletan!) : PALLET_CAPACITY.palletan,
    isCustom: hasCurah || hasPalletan,
  };
}

export interface FifoAllocationLine {
  batch: StockBatch;
  takeQty: number;
  remainingAfter: number;
  fifoRank: number;
}

export type SlotOccupancyStatus = 'empty' | 'partial' | 'full';

export interface SlotSkuSummary {
  productId: string;
  sku: string;
  productName: string;
  totalZak: number;
}

export interface SlotStatusSummary {
  status: SlotOccupancyStatus;
  totalZak: number;
  totalKg: number;
  capacityZak: number;
  capacityKg: number;
  curahCapacityZak: number;
  palletanCapacityZak: number;
  isCustomCapacity: boolean;
  palletType: PalletType;
  fillPct: number;
  remainingCapacityZak: number;
  primaryProductName: string;
  distinctProductCount: number;
  skuSummaries: SlotSkuSummary[];
}

export type NavSection =
  | 'dashboard'
  | 'warehouses'
  | 'inbound'
  | 'outbound'
  | 'master-sku'
  | 'master-lot'
  | 'inventory'
  | 'kartu-stok'
  | 'stok-opname'
  | 'rincian-rekap'
  | 'tracking'
  | 'reports';

export function sanitizeCode(raw: string, maxLen: number): string {
  return raw
    .toUpperCase()
    .trim()
    .replace(/[^A-Z0-9\-_]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, maxLen);
}

export function getWarehouseFromRack(rackCode: string): WarehouseCode | null {
  const clean = rackCode.trim().toUpperCase();
  if (!RACK_CODE_PATTERN.test(clean)) return null;
  const match = /^(KR|PB|[A-H])/.exec(clean);
  return match ? (match[1] as WarehouseCode) : null;
}
