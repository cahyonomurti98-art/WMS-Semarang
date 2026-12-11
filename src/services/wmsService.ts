import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  DATE_PATTERN,
  DEFAULT_UNIT,
  LIMITS,
  RACK_CODE_PATTERN,
  SKU_PATTERN,
  getPalletType,
  getWarehouseFromRack,
  normalizeQty,
  sanitizeCode,
  type BillingRecap,
  type FifoAllocationLine,
  type GoodsOwner,
  type LocationCapacity,
  type Movement,
  type PalletType,
  type Product,
  type StockBatch,
  type WarehouseCode,
} from '../types/wms';
import { formatNumber, generateBatchCode, generateDocId, generateReferenceNo } from '../utils/fifo';

export interface CreateProductInput {
  ownerId: string;
  sku: string;
  name: string;
  supplier?: string;
  grade?: string;
  category?: string;
  unit?: string;
  palletType?: PalletType;
  minStock?: number;
  shelfLifeDays?: number;
}

export async function createProduct(input: CreateProductInput): Promise<string> {
  const productId = generateDocId('prd');
  const sku = sanitizeCode(input.sku, LIMITS.SKU_MAX);
  const name = input.name.trim().slice(0, LIMITS.NAME_MAX);
  const supplier = (input.supplier?.trim() || '').slice(0, LIMITS.SUPPLIER_MAX);
  const grade = (input.grade?.trim() || '').slice(0, LIMITS.GRADE_MAX);
  const category = (input.category?.trim() || 'Bahan Baku').slice(0, LIMITS.CATEGORY_MAX);
  const unit = (input.unit?.trim() || DEFAULT_UNIT).slice(0, LIMITS.UNIT_MAX);
  const palletType = getPalletType(input.palletType);
  const minStock = Math.max(0, Math.min(100_000_000, Math.round(Number(input.minStock) || 0)));
  const shelfLifeDays = Math.max(0, Math.min(36_500, Math.round(Number(input.shelfLifeDays) || 0)));

  if (sku.length < 2 || !SKU_PATTERN.test(sku)) {
    throw new Error('Kode SKU minimal 2 karakter (huruf kapital, angka, tanda - atau _).');
  }
  if (name.length < 2) {
    throw new Error('Nama bahan minimal 2 karakter.');
  }

  try {
    await setDoc(doc(db, 'products', productId), {
      ownerId: input.ownerId,
      sku,
      name,
      supplier,
      grade,
      category,
      unit,
      palletType,
      minStock,
      shelfLifeDays,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return productId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `products/${productId}`);
  }
}

export interface UpdateProductInput {
  productId: string;
  name: string;
  supplier?: string;
  grade?: string;
  category?: string;
  unit?: string;
  palletType?: PalletType;
  minStock?: number;
  shelfLifeDays?: number;
}

export async function updateProduct(input: UpdateProductInput): Promise<void> {
  const name = input.name.trim().slice(0, LIMITS.NAME_MAX);
  if (name.length < 2) {
    throw new Error('Nama bahan minimal 2 karakter.');
  }

  const payload: Record<string, unknown> = {
    name,
    updatedAt: serverTimestamp(),
  };

  if (input.supplier !== undefined) {
    payload.supplier = input.supplier.trim().slice(0, LIMITS.SUPPLIER_MAX);
  }
  if (input.grade !== undefined) {
    payload.grade = input.grade.trim().slice(0, LIMITS.GRADE_MAX);
  }
  if (input.category !== undefined) {
    payload.category = (input.category.trim() || 'Bahan Baku').slice(0, LIMITS.CATEGORY_MAX);
  }
  if (input.unit !== undefined) {
    payload.unit = (input.unit.trim() || DEFAULT_UNIT).slice(0, LIMITS.UNIT_MAX);
  }
  if (input.palletType !== undefined) {
    payload.palletType = getPalletType(input.palletType);
  }
  if (input.minStock !== undefined) {
    payload.minStock = Math.max(0, Math.min(100_000_000, Math.round(Number(input.minStock) || 0)));
  }
  if (input.shelfLifeDays !== undefined) {
    payload.shelfLifeDays = Math.max(
      0,
      Math.min(36_500, Math.round(Number(input.shelfLifeDays) || 0))
    );
  }

  try {
    await updateDoc(doc(db, 'products', input.productId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${input.productId}`);
  }
}

export async function deleteProduct(productId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'products', productId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `products/${productId}`);
  }
}

export interface RecordInboundInput {
  ownerId: string;
  operatorName: string;
  product: Product;
  palletType: PalletType;
  rackCode: string;
  quantity: number;
  batchCode?: string;
  supplier: string;
  receivedAtMs: number;
  expiryDate: string;
  notes: string;
  sageTransactionNo?: string;
  goodsOwner?: GoodsOwner;
  referenceNo?: string;
}

export async function recordInbound(
  input: RecordInboundInput
): Promise<{ batchId: string; referenceNo: string }> {
  const rackCode = input.rackCode.trim().toUpperCase();
  const warehouse = getWarehouseFromRack(rackCode);
  if (!warehouse || !RACK_CODE_PATTERN.test(rackCode)) {
    throw new Error(`Kode lokasi "${rackCode}" tidak valid (Gudang A–H, Karantina KR1–KR8, Perbaikan PB1–PB8).`);
  }

  const quantity = normalizeQty(Number(input.quantity));
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 100_000_000) {
    throw new Error('Jumlah barang masuk harus lebih dari 0 zak.');
  }

  const expiryDate = input.expiryDate.trim();
  if (!DATE_PATTERN.test(expiryDate)) {
    throw new Error('Format tanggal kadaluarsa harus YYYY-MM-DD.');
  }

  const batchCode = sanitizeCode(
    input.batchCode?.trim() || generateBatchCode(input.product.sku),
    LIMITS.BATCH_CODE_MAX
  );
  const referenceNo = sanitizeCode(
    input.referenceNo?.trim() || generateReferenceNo('IN'),
    LIMITS.REF_MAX
  );
  const supplier = input.supplier.trim().slice(0, LIMITS.SUPPLIER_MAX);
  const notes = input.notes.trim().slice(0, LIMITS.NOTES_MAX);
  const sageTransactionNo = (input.sageTransactionNo?.trim() || '').slice(0, LIMITS.SAGE_NO_MAX);
  const goodsOwner = input.goodsOwner;
  const operatorName = (input.operatorName.trim() || 'Operator').slice(0, LIMITS.OPERATOR_MAX);
  const palletType = getPalletType(input.palletType);
  const unit = DEFAULT_UNIT;

  if (batchCode.length < 2) {
    throw new Error('Kode batch minimal 2 karakter.');
  }

  const batchId = generateDocId('bch');
  const movementId = generateDocId('mov');
  const nowTs = serverTimestamp();

  const wb = writeBatch(db);
  wb.set(doc(db, 'stockBatches', batchId), {
    ownerId: input.ownerId,
    batchCode,
    productId: input.product.id,
    sku: input.product.sku,
    productName: input.product.name.slice(0, LIMITS.NAME_MAX),
    unit,
    palletType,
    warehouse,
    rackCode,
    supplier,
    initialQty: quantity,
    remainingQty: quantity,
    receivedAtMs: Math.max(1, Math.round(input.receivedAtMs)),
    expiryDate,
    status: 'active',
    notes,
    ...(sageTransactionNo ? { sageTransactionNo } : {}),
    ...(goodsOwner ? { goodsOwner } : {}),
    createdAt: nowTs,
    updatedAt: nowTs,
  });

  wb.set(doc(db, 'movements', movementId), {
    ownerId: input.ownerId,
    referenceNo,
    type: 'IN',
    productId: input.product.id,
    sku: input.product.sku,
    productName: input.product.name.slice(0, LIMITS.NAME_MAX),
    unit,
    batchId,
    batchCode,
    warehouse,
    rackCode,
    fromRackCode: '',
    quantity,
    balanceAfter: quantity,
    counterparty: supplier || 'Pemasok Umum',
    operatorName,
    notes,
    ...(sageTransactionNo ? { sageTransactionNo } : {}),
    ...(goodsOwner ? { goodsOwner } : {}),
    occurredAtMs: Math.max(1, Math.round(input.receivedAtMs)),
    createdAt: nowTs,
  });

  try {
    await wb.commit();
    return { batchId, referenceNo };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `stockBatches/${batchId}`);
  }
}

export interface RecordInboundWithNewProductInput {
  ownerId: string;
  operatorName: string;
  sku: string;
  name: string;
  grade?: string;
  category: string;
  palletType: PalletType;
  minStock: number;
  shelfLifeDays: number;
  rackCode: string;
  quantity: number;
  batchCode?: string;
  supplier: string;
  receivedAtMs: number;
  expiryDate: string;
  notes: string;
  sageTransactionNo?: string;
  goodsOwner?: GoodsOwner;
}

export async function recordInboundWithNewProduct(
  input: RecordInboundWithNewProductInput
): Promise<{ productId: string; batchId: string; referenceNo: string }> {
  const sku = sanitizeCode(input.sku, LIMITS.SKU_MAX);
  const name = input.name.trim().slice(0, LIMITS.NAME_MAX);
  const category = (input.category.trim() || 'Lainnya').slice(0, LIMITS.CATEGORY_MAX);
  const unit = DEFAULT_UNIT;
  const palletType = getPalletType(input.palletType);
  const minStock = Math.max(0, Math.min(100_000_000, Math.round(Number(input.minStock) || 0)));
  const shelfLifeDays = Math.max(0, Math.min(36_500, Math.round(Number(input.shelfLifeDays) || 0)));

  if (sku.length < 2 || !SKU_PATTERN.test(sku)) {
    throw new Error('Kode SKU minimal 2 karakter (huruf kapital, angka, tanda - atau _).');
  }
  if (name.length < 2) {
    throw new Error('Nama barang minimal 2 karakter.');
  }

  const rackCode = input.rackCode.trim().toUpperCase();
  const warehouse = getWarehouseFromRack(rackCode);
  if (!warehouse || !RACK_CODE_PATTERN.test(rackCode)) {
    throw new Error(`Kode lokasi "${rackCode}" tidak valid (Gudang A–H, Karantina KR1–KR8, Perbaikan PB1–PB8).`);
  }

  const quantity = normalizeQty(Number(input.quantity));
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 100_000_000) {
    throw new Error('Jumlah barang masuk harus lebih dari 0 zak.');
  }

  const expiryDate = input.expiryDate.trim();
  if (!DATE_PATTERN.test(expiryDate)) {
    throw new Error('Format tanggal kadaluarsa harus YYYY-MM-DD.');
  }

  const batchCode = sanitizeCode(
    input.batchCode?.trim() || generateBatchCode(sku),
    LIMITS.BATCH_CODE_MAX
  );
  if (batchCode.length < 2) {
    throw new Error('Kode Lot / Batch minimal 2 karakter (huruf, angka, - atau _).');
  }
  const referenceNo = sanitizeCode(generateReferenceNo('IN'), LIMITS.REF_MAX);
  const supplier = input.supplier.trim().slice(0, LIMITS.SUPPLIER_MAX);
  const grade = (input.grade?.trim() || '').slice(0, LIMITS.GRADE_MAX);
  const notes = input.notes.trim().slice(0, LIMITS.NOTES_MAX);
  const sageTransactionNo = (input.sageTransactionNo?.trim() || '').slice(0, LIMITS.SAGE_NO_MAX);
  const goodsOwner = input.goodsOwner;
  const operatorName = (input.operatorName.trim() || 'Operator').slice(0, LIMITS.OPERATOR_MAX);

  const productId = generateDocId('prd');
  const batchId = generateDocId('bch');
  const movementId = generateDocId('mov');
  const nowTs = serverTimestamp();

  const wb = writeBatch(db);

  wb.set(doc(db, 'products', productId), {
    ownerId: input.ownerId,
    sku,
    name,
    supplier,
    grade,
    category,
    unit,
    palletType,
    minStock,
    shelfLifeDays,
    createdAt: nowTs,
    updatedAt: nowTs,
  });

  wb.set(doc(db, 'stockBatches', batchId), {
    ownerId: input.ownerId,
    batchCode,
    productId,
    sku,
    productName: name,
    unit,
    palletType,
    warehouse,
    rackCode,
    supplier,
    initialQty: quantity,
    remainingQty: quantity,
    receivedAtMs: Math.max(1, Math.round(input.receivedAtMs)),
    expiryDate,
    status: 'active',
    notes,
    ...(sageTransactionNo ? { sageTransactionNo } : {}),
    ...(goodsOwner ? { goodsOwner } : {}),
    createdAt: nowTs,
    updatedAt: nowTs,
  });

  wb.set(doc(db, 'movements', movementId), {
    ownerId: input.ownerId,
    referenceNo,
    type: 'IN',
    productId,
    sku,
    productName: name,
    unit,
    batchId,
    batchCode,
    warehouse,
    rackCode,
    fromRackCode: '',
    quantity,
    balanceAfter: quantity,
    counterparty: supplier || 'Pemasok Umum',
    operatorName,
    notes,
    ...(sageTransactionNo ? { sageTransactionNo } : {}),
    ...(goodsOwner ? { goodsOwner } : {}),
    occurredAtMs: Math.max(1, Math.round(input.receivedAtMs)),
    createdAt: nowTs,
  });

  try {
    await wb.commit();
    return { productId, batchId, referenceNo };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `stockBatches/${batchId}`);
  }
}

export interface InboundLotLine {
  lotCode: string;
  quantity: number;
}

export interface RecordMultiLotInboundInput {
  ownerId: string;
  operatorName: string;
  product: Product;
  palletType: PalletType;
  rackCode: string;
  lots: InboundLotLine[];
  supplier: string;
  receivedAtMs: number;
  notes: string;
  sageTransactionNo?: string;
  referenceNo?: string;
}

export async function recordMultiLotInbound(
  input: RecordMultiLotInboundInput
): Promise<{ batchIds: string[]; referenceNo: string; totalQty: number; lotCount: number }> {
  const rackCode = input.rackCode.trim().toUpperCase();
  const warehouse = getWarehouseFromRack(rackCode);
  if (!warehouse || !RACK_CODE_PATTERN.test(rackCode)) {
    throw new Error(
      `Kode lokasi "${rackCode}" tidak valid (Gudang A–H, Karantina KR1–KR8, Perbaikan PB1–PB8).`
    );
  }

  if (!input.lots.length) {
    throw new Error('Tambahkan minimal 1 baris Lot.');
  }
  if (input.lots.length > 25) {
    throw new Error('Maksimal 25 Lot dalam satu kali simpan.');
  }

  const normalizedLots = input.lots.map((line, idx) => {
    const lotCode = sanitizeCode(line.lotCode.trim(), LIMITS.BATCH_CODE_MAX);
    if (lotCode.length < 2) {
      throw new Error(`No. Lot baris #${idx + 1} minimal 2 karakter (huruf/angka/-/_).`);
    }
    const quantity = normalizeQty(Number(line.quantity));
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 100_000_000) {
      throw new Error(`Jumlah pada Lot "${lotCode}" harus lebih dari 0 zak.`);
    }
    return { lotCode, quantity };
  });

  const referenceNo = sanitizeCode(
    input.referenceNo?.trim() || generateReferenceNo('IN'),
    LIMITS.REF_MAX
  );
  const supplier = input.supplier.trim().slice(0, LIMITS.SUPPLIER_MAX);
  const notes = input.notes.trim().slice(0, LIMITS.NOTES_MAX);
  const sageTransactionNo = (input.sageTransactionNo?.trim() || '').slice(0, LIMITS.SAGE_NO_MAX);
  const operatorName = (input.operatorName.trim() || 'Operator').slice(0, LIMITS.OPERATOR_MAX);
  const palletType = getPalletType(input.palletType);
  const unit = DEFAULT_UNIT;
  const baseMs = Math.max(1, Math.round(input.receivedAtMs));
  const nowTs = serverTimestamp();

  const wb = writeBatch(db);
  const batchIds: string[] = [];
  let totalQty = 0;

  normalizedLots.forEach((lot, idx) => {
    const batchId = generateDocId('bch');
    const movementId = generateDocId('mov');
    batchIds.push(batchId);
    totalQty = normalizeQty(totalQty + lot.quantity);
    const occurredAtMs = baseMs + idx;

    wb.set(doc(db, 'stockBatches', batchId), {
      ownerId: input.ownerId,
      batchCode: lot.lotCode,
      productId: input.product.id,
      sku: input.product.sku,
      productName: input.product.name.slice(0, LIMITS.NAME_MAX),
      unit,
      palletType,
      warehouse,
      rackCode,
      supplier,
      initialQty: lot.quantity,
      remainingQty: lot.quantity,
      receivedAtMs: occurredAtMs,
      expiryDate: '',
      status: 'active',
      notes,
      ...(sageTransactionNo ? { sageTransactionNo } : {}),
      createdAt: nowTs,
      updatedAt: nowTs,
    });

    wb.set(doc(db, 'movements', movementId), {
      ownerId: input.ownerId,
      referenceNo,
      type: 'IN',
      productId: input.product.id,
      sku: input.product.sku,
      productName: input.product.name.slice(0, LIMITS.NAME_MAX),
      unit,
      batchId,
      batchCode: lot.lotCode,
      warehouse,
      rackCode,
      fromRackCode: '',
      quantity: lot.quantity,
      balanceAfter: lot.quantity,
      counterparty: supplier || 'Pemasok Umum',
      operatorName,
      notes,
      ...(sageTransactionNo ? { sageTransactionNo } : {}),
      occurredAtMs,
      createdAt: nowTs,
    });
  });

  try {
    await wb.commit();
    return { batchIds, referenceNo, totalQty, lotCount: normalizedLots.length };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `stockBatches/${batchIds[0] ?? 'multi'}`);
  }
}

export interface RecordMultiLotInboundWithNewProductInput {
  ownerId: string;
  operatorName: string;
  sku: string;
  name: string;
  grade?: string;
  category?: string;
  palletType: PalletType;
  minStock?: number;
  rackCode: string;
  lots: InboundLotLine[];
  supplier: string;
  receivedAtMs: number;
  notes: string;
  sageTransactionNo?: string;
}

export async function recordMultiLotInboundWithNewProduct(
  input: RecordMultiLotInboundWithNewProductInput
): Promise<{
  productId: string;
  batchIds: string[];
  referenceNo: string;
  totalQty: number;
  lotCount: number;
}> {
  const sku = sanitizeCode(input.sku, LIMITS.SKU_MAX);
  const name = input.name.trim().slice(0, LIMITS.NAME_MAX);
  const category = (input.category?.trim() || 'Bahan Baku').slice(0, LIMITS.CATEGORY_MAX);
  const unit = DEFAULT_UNIT;
  const palletType = getPalletType(input.palletType);
  const minStock = Math.max(0, Math.min(100_000_000, Math.round(Number(input.minStock) || 0)));

  if (sku.length < 2 || !SKU_PATTERN.test(sku)) {
    throw new Error('Kode SKU minimal 2 karakter (huruf kapital, angka, tanda - atau _).');
  }
  if (name.length < 2) {
    throw new Error('Nama bahan minimal 2 karakter.');
  }

  const rackCode = input.rackCode.trim().toUpperCase();
  const warehouse = getWarehouseFromRack(rackCode);
  if (!warehouse || !RACK_CODE_PATTERN.test(rackCode)) {
    throw new Error(
      `Kode lokasi "${rackCode}" tidak valid (Gudang A–H, Karantina KR1–KR8, Perbaikan PB1–PB8).`
    );
  }

  if (!input.lots.length) {
    throw new Error('Tambahkan minimal 1 baris Lot.');
  }
  if (input.lots.length > 25) {
    throw new Error('Maksimal 25 Lot dalam satu kali simpan.');
  }

  const normalizedLots = input.lots.map((line, idx) => {
    const lotCode = sanitizeCode(line.lotCode.trim(), LIMITS.BATCH_CODE_MAX);
    if (lotCode.length < 2) {
      throw new Error(`No. Lot baris #${idx + 1} minimal 2 karakter (huruf/angka/-/_).`);
    }
    const quantity = normalizeQty(Number(line.quantity));
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 100_000_000) {
      throw new Error(`Jumlah pada Lot "${lotCode}" harus lebih dari 0 zak.`);
    }
    return { lotCode, quantity };
  });

  const referenceNo = generateReferenceNo('IN');
  const supplier = input.supplier.trim().slice(0, LIMITS.SUPPLIER_MAX);
  const grade = (input.grade?.trim() || '').slice(0, LIMITS.GRADE_MAX);
  const notes = input.notes.trim().slice(0, LIMITS.NOTES_MAX);
  const sageTransactionNo = (input.sageTransactionNo?.trim() || '').slice(0, LIMITS.SAGE_NO_MAX);
  const operatorName = (input.operatorName.trim() || 'Operator').slice(0, LIMITS.OPERATOR_MAX);
  const baseMs = Math.max(1, Math.round(input.receivedAtMs));
  const productId = generateDocId('prd');
  const nowTs = serverTimestamp();

  const wb = writeBatch(db);
  wb.set(doc(db, 'products', productId), {
    ownerId: input.ownerId,
    sku,
    name,
    supplier,
    grade,
    category,
    unit,
    palletType,
    minStock,
    shelfLifeDays: 0,
    createdAt: nowTs,
    updatedAt: nowTs,
  });

  const batchIds: string[] = [];
  let totalQty = 0;

  normalizedLots.forEach((lot, idx) => {
    const batchId = generateDocId('bch');
    const movementId = generateDocId('mov');
    batchIds.push(batchId);
    totalQty = normalizeQty(totalQty + lot.quantity);
    const occurredAtMs = baseMs + idx;

    wb.set(doc(db, 'stockBatches', batchId), {
      ownerId: input.ownerId,
      batchCode: lot.lotCode,
      productId,
      sku,
      productName: name,
      unit,
      palletType,
      warehouse,
      rackCode,
      supplier,
      initialQty: lot.quantity,
      remainingQty: lot.quantity,
      receivedAtMs: occurredAtMs,
      expiryDate: '',
      status: 'active',
      notes,
      ...(sageTransactionNo ? { sageTransactionNo } : {}),
      createdAt: nowTs,
      updatedAt: nowTs,
    });

    wb.set(doc(db, 'movements', movementId), {
      ownerId: input.ownerId,
      referenceNo,
      type: 'IN',
      productId,
      sku,
      productName: name,
      unit,
      batchId,
      batchCode: lot.lotCode,
      warehouse,
      rackCode,
      fromRackCode: '',
      quantity: lot.quantity,
      balanceAfter: lot.quantity,
      counterparty: supplier || 'Pemasok Umum',
      operatorName,
      notes,
      ...(sageTransactionNo ? { sageTransactionNo } : {}),
      occurredAtMs,
      createdAt: nowTs,
    });
  });

  try {
    await wb.commit();
    return { productId, batchIds, referenceNo, totalQty, lotCount: normalizedLots.length };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `products/${productId}`);
  }
}

export interface RecordFifoOutboundInput {
  ownerId: string;
  operatorName: string;
  allocations: FifoAllocationLine[];
  recipient: string;
  notes: string;
  doNumber?: string;
  goodsOwner?: GoodsOwner;
  referenceNo?: string;
}

export async function recordFifoOutbound(
  input: RecordFifoOutboundInput
): Promise<{ referenceNo: string }> {
  if (input.allocations.length === 0) {
    throw new Error('Tidak ada alokasi batch FIFO yang dapat diproses.');
  }

  const referenceNo = sanitizeCode(
    input.referenceNo?.trim() || generateReferenceNo('OUT'),
    LIMITS.REF_MAX
  );
  const recipient = (input.recipient.trim() || 'Pengiriman / Produksi').slice(0, LIMITS.SUPPLIER_MAX);
  const notes = input.notes.trim().slice(0, LIMITS.NOTES_MAX);
  const doNumber = (input.doNumber?.trim() || '').slice(0, LIMITS.DO_NO_MAX);
  const goodsOwner = input.goodsOwner;
  const operatorName = (input.operatorName.trim() || 'Operator').slice(0, LIMITS.OPERATOR_MAX);
  const occurredAtMs = Date.now();
  const nowTs = serverTimestamp();

  const wb = writeBatch(db);

  for (const line of input.allocations) {
    const takeQty = normalizeQty(line.takeQty);
    const rawRemaining = line.batch.remainingQty - takeQty;
    if (rawRemaining < -0.00005 || takeQty <= 0) {
      throw new Error(`Jumlah keluar untuk batch ${line.batch.batchCode} tidak valid.`);
    }
    const newRemaining = normalizeQty(Math.max(0, rawRemaining));
    const newStatus = newRemaining === 0 ? 'depleted' : 'active';

    wb.update(doc(db, 'stockBatches', line.batch.id), {
      remainingQty: newRemaining,
      status: newStatus,
      updatedAt: nowTs,
    });

    const movementId = generateDocId('mov');
    wb.set(doc(db, 'movements', movementId), {
      ownerId: input.ownerId,
      referenceNo,
      type: 'OUT',
      productId: line.batch.productId,
      sku: line.batch.sku,
      productName: line.batch.productName.slice(0, LIMITS.NAME_MAX),
      unit: DEFAULT_UNIT,
      batchId: line.batch.id,
      batchCode: line.batch.batchCode,
      warehouse: line.batch.warehouse,
      rackCode: line.batch.rackCode,
      fromRackCode: '',
      quantity: takeQty,
      balanceAfter: newRemaining,
      counterparty: recipient,
      operatorName,
      notes: notes || `Pengeluaran otomatis FIFO #${line.fifoRank}`,
      ...(doNumber ? { doNumber } : {}),
      ...(goodsOwner ? { goodsOwner } : {}),
      occurredAtMs,
      createdAt: nowTs,
    });
  }

  try {
    await wb.commit();
    return { referenceNo };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'stockBatches');
  }
}

export interface UpdateInboundTransactionInput {
  ownerId: string;
  operatorName: string;
  movement: Movement;
  product: Product;
  batchCode: string;
  rackCode: string;
  palletType: PalletType;
  quantity: number;
  supplier: string;
  occurredAtMs: number;
  notes: string;
  sageTransactionNo?: string;
  goodsOwner?: GoodsOwner;
}

export async function updateInboundTransaction(
  input: UpdateInboundTransactionInput
): Promise<void> {
  const { movement } = input;
  if (movement.type !== 'IN' || movement.referenceNo.startsWith('OPN-')) {
    throw new Error('Hanya transaksi barang masuk reguler yang dapat diedit.');
  }

  const rackCode = input.rackCode.trim().toUpperCase();
  const warehouse = getWarehouseFromRack(rackCode);
  if (!warehouse || !RACK_CODE_PATTERN.test(rackCode)) {
    throw new Error(
      `Kode lokasi "${rackCode}" tidak valid (Gudang A–H, Karantina KR1–KR8, Perbaikan PB1–PB8).`
    );
  }

  const quantity = normalizeQty(Number(input.quantity));
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 100_000_000) {
    throw new Error('Jumlah barang masuk harus lebih dari 0 zak.');
  }

  const batchCode = sanitizeCode(input.batchCode.trim(), LIMITS.BATCH_CODE_MAX);
  if (batchCode.length < 2) {
    throw new Error('Kode Lot minimal 2 karakter (huruf kapital, angka, - atau _).');
  }

  const occurredAtMs = Math.max(1, Math.round(Number(input.occurredAtMs)));
  if (!Number.isFinite(occurredAtMs) || occurredAtMs <= 0 || occurredAtMs > 4_102_444_800_000) {
    throw new Error('Tanggal transaksi tidak valid.');
  }

  const batchRef = doc(db, 'stockBatches', movement.batchId);
  let batchData: StockBatch;
  let hasOtherMovements = false;

  try {
    const [batchSnap, movSnap] = await Promise.all([
      getDoc(batchRef),
      getDocs(query(collection(db, 'movements'), where('ownerId', '==', input.ownerId))),
    ]);
    if (!batchSnap.exists()) {
      throw new Error('Data batch stok terkait transaksi ini tidak ditemukan.');
    }
    batchData = { id: batchSnap.id, ...(batchSnap.data() as Omit<StockBatch, 'id'>) };
    hasOtherMovements = movSnap.docs.some(
      (d) => d.id !== movement.id && d.data().batchId === movement.batchId
    );
  } catch (error) {
    if (error instanceof Error && !('code' in error)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.GET, `stockBatches/${movement.batchId}`);
  }

  if (hasOtherMovements) {
    if (
      input.product.id !== batchData.productId ||
      rackCode !== batchData.rackCode ||
      batchCode !== batchData.batchCode
    ) {
      throw new Error(
        'SKU, No. Lot, dan Lokasi tidak dapat diubah karena stok batch ini sudah pernah keluar atau dipindah.'
      );
    }
  }

  const delta = quantity - movement.quantity;
  const rawNewInitial = batchData.initialQty + delta;
  const rawNewRemaining = batchData.remainingQty + delta;
  const usedQty = normalizeQty(Math.max(0, batchData.initialQty - batchData.remainingQty));

  if (rawNewRemaining < -0.00005) {
    throw new Error(
      `Jumlah masuk minimal ${formatNumber(usedQty)} zak karena ${formatNumber(usedQty)} zak dari batch ini sudah keluar.`
    );
  }
  const newInitialQty = normalizeQty(rawNewInitial);
  const newRemainingQty = Math.min(newInitialQty, normalizeQty(Math.max(0, rawNewRemaining)));
  if (newInitialQty <= 0 || newRemainingQty > newInitialQty) {
    throw new Error('Perubahan jumlah tidak sesuai dengan riwayat stok batch.');
  }

  const newStatus = newRemainingQty === 0 ? 'depleted' : 'active';
  const supplier = input.supplier.trim().slice(0, LIMITS.SUPPLIER_MAX);
  const notes = input.notes.trim().slice(0, LIMITS.NOTES_MAX);
  const sageTransactionNo = (input.sageTransactionNo?.trim() || '').slice(0, LIMITS.SAGE_NO_MAX);
  const operatorName = (input.operatorName.trim() || movement.operatorName || 'Operator').slice(
    0,
    LIMITS.OPERATOR_MAX
  );
  const palletType = getPalletType(input.palletType);
  const goodsOwner = input.goodsOwner;

  const batchUpdate: Record<string, unknown> = {
    productId: input.product.id,
    sku: input.product.sku,
    productName: input.product.name.slice(0, LIMITS.NAME_MAX),
    batchCode,
    palletType,
    warehouse,
    rackCode,
    supplier,
    initialQty: newInitialQty,
    remainingQty: newRemainingQty,
    receivedAtMs: occurredAtMs,
    status: newStatus,
    notes,
    sageTransactionNo,
    updatedAt: serverTimestamp(),
  };

  if (goodsOwner) {
    batchUpdate.goodsOwner = goodsOwner;
  } else if (batchData.goodsOwner) {
    batchUpdate.goodsOwner = deleteField();
  }

  const movementUpdate: Record<string, unknown> = {
    productId: input.product.id,
    sku: input.product.sku,
    productName: input.product.name.slice(0, LIMITS.NAME_MAX),
    batchCode,
    warehouse,
    rackCode,
    quantity,
    balanceAfter: normalizeQty(Math.max(0, movement.balanceAfter + delta)),
    counterparty: supplier || 'Pemasok Umum',
    operatorName,
    notes,
    sageTransactionNo,
    occurredAtMs,
  };

  if (goodsOwner) {
    movementUpdate.goodsOwner = goodsOwner;
  } else if (movement.goodsOwner) {
    movementUpdate.goodsOwner = deleteField();
  }

  const wb = writeBatch(db);
  wb.update(batchRef, batchUpdate);
  wb.update(doc(db, 'movements', movement.id), movementUpdate);

  try {
    await wb.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `movements/${movement.id}`);
  }
}

export interface UpdateOutboundTransactionInput {
  ownerId: string;
  operatorName: string;
  movement: Movement;
  quantity: number;
  recipient: string;
  occurredAtMs: number;
  doNumber?: string;
  goodsOwner?: GoodsOwner;
  notes: string;
}

export async function updateOutboundTransaction(
  input: UpdateOutboundTransactionInput
): Promise<void> {
  const { movement } = input;
  if (movement.type !== 'OUT' || movement.referenceNo.startsWith('OPN-')) {
    throw new Error('Hanya transaksi barang keluar reguler yang dapat diedit.');
  }

  const quantity = normalizeQty(Number(input.quantity));
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 100_000_000) {
    throw new Error('Jumlah barang keluar harus lebih dari 0 zak.');
  }

  const occurredAtMs = Math.max(1, Math.round(Number(input.occurredAtMs)));
  if (!Number.isFinite(occurredAtMs) || occurredAtMs <= 0 || occurredAtMs > 4_102_444_800_000) {
    throw new Error('Tanggal transaksi tidak valid.');
  }

  const batchRef = doc(db, 'stockBatches', movement.batchId);
  let batchData: StockBatch;

  try {
    const batchSnap = await getDoc(batchRef);
    if (!batchSnap.exists()) {
      throw new Error('Batch stok asal transaksi keluar ini tidak ditemukan.');
    }
    batchData = { id: batchSnap.id, ...(batchSnap.data() as Omit<StockBatch, 'id'>) };
  } catch (error) {
    if (error instanceof Error && !('code' in error)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.GET, `stockBatches/${movement.batchId}`);
  }

  const delta = quantity - movement.quantity;
  const rawNewRemaining = batchData.remainingQty - delta;
  const maxEditableQty = normalizeQty(batchData.remainingQty + movement.quantity);

  if (rawNewRemaining < -0.00005) {
    throw new Error(
      `Stok batch ${batchData.batchCode} tidak mencukupi. Maksimal jumlah keluar untuk transaksi ini adalah ${formatNumber(maxEditableQty)} zak.`
    );
  }
  const normalizedRemaining = normalizeQty(Math.max(0, rawNewRemaining));
  if (normalizedRemaining > batchData.initialQty + 0.00005) {
    throw new Error(
      `Jumlah pengembalian melebihi jumlah awal batch ${batchData.batchCode} (${formatNumber(batchData.initialQty)} zak).`
    );
  }

  const newRemainingQty = Math.min(batchData.initialQty, normalizedRemaining);
  const newStatus = newRemainingQty === 0 ? 'depleted' : 'active';
  const newBalanceAfter = normalizeQty(Math.max(0, movement.balanceAfter - delta));
  const recipient = (input.recipient.trim() || 'Pengiriman / Produksi').slice(
    0,
    LIMITS.SUPPLIER_MAX
  );
  const doNumber = (input.doNumber?.trim() || '').slice(0, LIMITS.DO_NO_MAX);
  const notes = input.notes.trim().slice(0, LIMITS.NOTES_MAX);
  const operatorName = (input.operatorName.trim() || movement.operatorName || 'Operator').slice(
    0,
    LIMITS.OPERATOR_MAX
  );
  const goodsOwner = input.goodsOwner;

  const movementUpdate: Record<string, unknown> = {
    quantity,
    balanceAfter: newBalanceAfter,
    counterparty: recipient,
    operatorName,
    notes,
    doNumber,
    occurredAtMs,
  };

  if (goodsOwner) {
    movementUpdate.goodsOwner = goodsOwner;
  } else if (movement.goodsOwner) {
    movementUpdate.goodsOwner = deleteField();
  }

  const wb = writeBatch(db);
  if (Math.abs(delta) >= 0.0001) {
    wb.update(batchRef, {
      remainingQty: newRemainingQty,
      status: newStatus,
      updatedAt: serverTimestamp(),
    });
  }
  wb.update(doc(db, 'movements', movement.id), movementUpdate);

  try {
    await wb.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `movements/${movement.id}`);
  }
}

export interface TransferBatchInput {
  ownerId: string;
  operatorName: string;
  batch: StockBatch;
  targetRackCode: string;
  reason: string;
}

export async function transferBatchRack(
  input: TransferBatchInput
): Promise<{ referenceNo: string }> {
  const targetRack = input.targetRackCode.trim().toUpperCase();
  const targetWarehouse = getWarehouseFromRack(targetRack) as WarehouseCode | null;
  if (!targetWarehouse || !RACK_CODE_PATTERN.test(targetRack)) {
    throw new Error(`Lokasi tujuan "${targetRack}" tidak valid.`);
  }
  if (targetRack === input.batch.rackCode) {
    throw new Error('Lokasi tujuan harus berbeda dari lokasi asal.');
  }
  if (input.batch.status !== 'active' || input.batch.remainingQty <= 0) {
    throw new Error('Hanya batch aktif yang dapat dipindahkan.');
  }

  const referenceNo = generateReferenceNo('TRANSFER');
  const reason = (input.reason.trim() || 'Penataan ulang pallet').slice(0, LIMITS.SUPPLIER_MAX);
  const operatorName = (input.operatorName.trim() || 'Operator').slice(0, LIMITS.OPERATOR_MAX);
  const occurredAtMs = Date.now();
  const nowTs = serverTimestamp();

  const updatedNote = `Pindah dari ${input.batch.rackCode} ke ${targetRack}: ${reason}`.slice(
    0,
    LIMITS.NOTES_MAX
  );

  const wb = writeBatch(db);
  wb.update(doc(db, 'stockBatches', input.batch.id), {
    warehouse: targetWarehouse,
    rackCode: targetRack,
    notes: updatedNote,
    updatedAt: nowTs,
  });

  const movementId = generateDocId('mov');
  wb.set(doc(db, 'movements', movementId), {
    ownerId: input.ownerId,
    referenceNo,
    type: 'TRANSFER',
    productId: input.batch.productId,
    sku: input.batch.sku,
    productName: input.batch.productName.slice(0, LIMITS.NAME_MAX),
    unit: DEFAULT_UNIT,
    batchId: input.batch.id,
    batchCode: input.batch.batchCode,
    warehouse: targetWarehouse,
    rackCode: targetRack,
    fromRackCode: input.batch.rackCode,
    quantity: input.batch.remainingQty,
    balanceAfter: input.batch.remainingQty,
    counterparty: reason,
    operatorName,
    notes: updatedNote,
    occurredAtMs,
    createdAt: nowTs,
  });

  try {
    await wb.commit();
    return { referenceNo };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `stockBatches/${input.batch.id}`);
  }
}

export interface StockOpnameAdjustmentLine {
  batch: StockBatch;
  physicalQty: number;
  note?: string;
}

export interface RecordStockOpnameInput {
  ownerId: string;
  operatorName: string;
  adjustments: StockOpnameAdjustmentLine[];
  globalNote?: string;
}

export async function recordStockOpname(
  input: RecordStockOpnameInput
): Promise<{
  referenceNo: string;
  adjustedCount: number;
  netDiffZak: number;
}> {
  const validLines = input.adjustments
    .map((line) => ({
      batch: line.batch,
      physicalQty: Math.max(0, Math.min(100_000_000, normalizeQty(Number(line.physicalQty)))),
      note: (line.note ?? '').trim(),
    }))
    .filter((line) => Math.abs(line.physicalQty - line.batch.remainingQty) >= 0.0001);

  if (validLines.length === 0) {
    throw new Error('Tidak ada selisih stok untuk disimpan.');
  }

  const referenceNo = generateReferenceNo('OPN');
  const operatorName = (input.operatorName.trim() || 'Operator').slice(0, LIMITS.OPERATOR_MAX);
  const globalNote = (input.globalNote ?? '').trim();
  const baseMs = Date.now();
  const nowTs = serverTimestamp();

  // Firestore writeBatch limit is 500 ops; each opname item creates 2 writes (update + create movement).
  // Chunk per 200 lines to safely stay below 500 ops per commit.
  const CHUNK_SIZE = 200;
  let netDiffZak = 0;

  for (let start = 0; start < validLines.length; start += CHUNK_SIZE) {
    const chunk = validLines.slice(start, start + CHUNK_SIZE);
    const wb = writeBatch(db);

    chunk.forEach((line, idx) => {
      const { batch, physicalQty, note } = line;
      const rawDiff = physicalQty - batch.remainingQty;
      const absDiff = normalizeQty(Math.abs(rawDiff));
      const isSurplus = rawDiff > 0;
      const diff = isSurplus ? absDiff : -absDiff;
      netDiffZak = Math.round((netDiffZak + diff) * 10_000) / 10_000;
      const newStatus = physicalQty === 0 ? 'depleted' : 'active';
      const newInitialQty = Math.max(batch.initialQty, physicalQty);
      const reasonDetail = [note, globalNote].filter(Boolean).join(' · ');
      const opnameNote = (
        `Opname (${isSurplus ? '+' : '-'}${absDiff} zak: ${batch.remainingQty} → ${physicalQty} zak)` +
        (reasonDetail ? ` · ${reasonDetail}` : '')
      ).slice(0, LIMITS.NOTES_MAX);

      wb.update(doc(db, 'stockBatches', batch.id), {
        remainingQty: physicalQty,
        initialQty: newInitialQty,
        status: newStatus,
        notes: opnameNote,
        updatedAt: nowTs,
      });

      const movementId = generateDocId('mov');
      wb.set(doc(db, 'movements', movementId), {
        ownerId: input.ownerId,
        referenceNo,
        type: isSurplus ? 'IN' : 'OUT',
        productId: batch.productId,
        sku: batch.sku,
        productName: batch.productName.slice(0, LIMITS.NAME_MAX),
        unit: DEFAULT_UNIT,
        batchId: batch.id,
        batchCode: batch.batchCode,
        warehouse: batch.warehouse,
        rackCode: batch.rackCode,
        fromRackCode: '',
        quantity: absDiff,
        balanceAfter: physicalQty,
        counterparty: isSurplus ? 'Stok Opname (+)' : 'Stok Opname (-)',
        operatorName,
        notes: opnameNote,
        occurredAtMs: baseMs + start + idx,
        createdAt: nowTs,
      });
    });

    try {
      await wb.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'stockBatches');
    }
  }

  return {
    referenceNo,
    adjustedCount: validLines.length,
    netDiffZak,
  };
}

export interface SaveBillingRecapInput {
  ownerId: string;
  recapKey: string;
  referenceNo: string;
  existing?: BillingRecap;
  goodsOwnerOverride: '' | GoodsOwner;
  startTime: string;
  endTime: string;
  durationText: string;
  kerani: string;
}

export function buildBillingRecapId(recapKey: string): string {
  return `recap_${sanitizeCode(recapKey, 110)}`;
}

export async function saveBillingRecap(input: SaveBillingRecapInput): Promise<void> {
  const recapKey = input.recapKey.trim().slice(0, 120);
  const recapId = input.existing?.id ?? buildBillingRecapId(recapKey);
  const referenceNo = sanitizeCode(input.referenceNo, LIMITS.REF_MAX);
  const goodsOwnerOverride = input.goodsOwnerOverride;
  const startTime = input.startTime.trim().slice(0, LIMITS.TIME_MAX);
  const endTime = input.endTime.trim().slice(0, LIMITS.TIME_MAX);
  const durationText = input.durationText.trim().slice(0, LIMITS.DURATION_MAX);
  const kerani = input.kerani.trim().slice(0, LIMITS.KERANI_MAX);

  if (!recapKey || referenceNo.length < 2) {
    throw new Error('Referensi transaksi rekap tidak valid.');
  }

  try {
    if (input.existing) {
      await updateDoc(doc(db, 'billingRecaps', recapId), {
        goodsOwnerOverride,
        startTime,
        endTime,
        durationText,
        kerani,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'billingRecaps', recapId), {
        ownerId: input.ownerId,
        recapKey,
        referenceNo,
        goodsOwnerOverride,
        startTime,
        endTime,
        durationText,
        kerani,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(
      error,
      input.existing ? OperationType.UPDATE : OperationType.CREATE,
      `billingRecaps/${recapId}`
    );
  }
}

export function buildLocationCapacityId(ownerId: string, rackCode: string): string {
  const safeOwner = ownerId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  const cleanRack = rackCode.trim().toUpperCase();
  return `loc_${safeOwner}_${cleanRack}`;
}

export interface SaveLocationCapacityInput {
  ownerId: string;
  rackCode: string;
  curahCapacityZak: number;
  palletanCapacityZak: number;
  notes?: string;
  existing?: LocationCapacity;
}

export async function saveLocationCapacity(input: SaveLocationCapacityInput): Promise<void> {
  const rackCode = input.rackCode.trim().toUpperCase();
  if (!RACK_CODE_PATTERN.test(rackCode)) {
    throw new Error(`Kode lokasi "${rackCode}" tidak valid.`);
  }

  const curahCapacityZak = Math.round(Number(input.curahCapacityZak));
  const palletanCapacityZak = Math.round(Number(input.palletanCapacityZak));
  if (
    !Number.isFinite(curahCapacityZak) ||
    curahCapacityZak < 1 ||
    curahCapacityZak > 100_000 ||
    !Number.isFinite(palletanCapacityZak) ||
    palletanCapacityZak < 1 ||
    palletanCapacityZak > 100_000
  ) {
    throw new Error('Kapasitas Curah dan Palletan harus antara 1 sampai 100.000 zak.');
  }

  const notes = (input.notes?.trim() || '').slice(0, LIMITS.CAPACITY_NOTES_MAX);
  const docId = input.existing?.id ?? buildLocationCapacityId(input.ownerId, rackCode);

  try {
    if (input.existing) {
      await updateDoc(doc(db, 'locationCapacities', docId), {
        curahCapacityZak,
        palletanCapacityZak,
        notes,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'locationCapacities', docId), {
        ownerId: input.ownerId,
        rackCode,
        curahCapacityZak,
        palletanCapacityZak,
        notes,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(
      error,
      input.existing ? OperationType.UPDATE : OperationType.CREATE,
      `locationCapacities/${docId}`
    );
  }
}

export async function resetLocationCapacity(capacityId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'locationCapacities', capacityId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `locationCapacities/${capacityId}`);
  }
}

export async function saveBulkLocationCapacities(input: {
  ownerId: string;
  rackCodes: string[];
  curahCapacityZak: number;
  palletanCapacityZak: number;
  notes?: string;
  existingByRack: Map<string, LocationCapacity>;
}): Promise<number> {
  const curahCapacityZak = Math.round(Number(input.curahCapacityZak));
  const palletanCapacityZak = Math.round(Number(input.palletanCapacityZak));
  if (
    !Number.isFinite(curahCapacityZak) ||
    curahCapacityZak < 1 ||
    curahCapacityZak > 100_000 ||
    !Number.isFinite(palletanCapacityZak) ||
    palletanCapacityZak < 1 ||
    palletanCapacityZak > 100_000
  ) {
    throw new Error('Kapasitas Curah dan Palletan harus antara 1 sampai 100.000 zak.');
  }

  const validRacks = Array.from(
    new Set(
      input.rackCodes
        .map((r) => r.trim().toUpperCase())
        .filter((r) => RACK_CODE_PATTERN.test(r))
    )
  );
  if (validRacks.length === 0) {
    throw new Error('Tidak ada kode lokasi yang valid untuk diperbarui.');
  }

  const notes = (input.notes?.trim() || '').slice(0, LIMITS.CAPACITY_NOTES_MAX);
  const nowTs = serverTimestamp();

  for (let i = 0; i < validRacks.length; i += 400) {
    const chunk = validRacks.slice(i, i + 400);
    const wb = writeBatch(db);
    for (const rackCode of chunk) {
      const existing = input.existingByRack.get(rackCode);
      const docId = existing?.id ?? buildLocationCapacityId(input.ownerId, rackCode);
      if (existing) {
        wb.update(doc(db, 'locationCapacities', docId), {
          curahCapacityZak,
          palletanCapacityZak,
          notes,
          updatedAt: nowTs,
        });
      } else {
        wb.set(doc(db, 'locationCapacities', docId), {
          ownerId: input.ownerId,
          rackCode,
          curahCapacityZak,
          palletanCapacityZak,
          notes,
          createdAt: nowTs,
          updatedAt: nowTs,
        });
      }
    }
    try {
      await wb.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'locationCapacities');
    }
  }

  return validRacks.length;
}

export async function resetAllTransactions(ownerId: string): Promise<{
  deletedBatches: number;
  deletedMovements: number;
  deletedRecaps: number;
}> {
  const collectionsToClear = ['movements', 'stockBatches', 'billingRecaps'] as const;
  const counts = {
    deletedBatches: 0,
    deletedMovements: 0,
    deletedRecaps: 0,
  };

  for (const colName of collectionsToClear) {
    try {
      const snap = await getDocs(
        query(collection(db, colName), where('ownerId', '==', ownerId))
      );
      if (snap.empty) continue;

      const refs = snap.docs.map((d) => d.ref);
      for (let i = 0; i < refs.length; i += 400) {
        const wb = writeBatch(db);
        for (const ref of refs.slice(i, i + 400)) {
          wb.delete(ref);
        }
        await wb.commit();
      }

      if (colName === 'stockBatches') counts.deletedBatches = refs.length;
      if (colName === 'movements') counts.deletedMovements = refs.length;
      if (colName === 'billingRecaps') counts.deletedRecaps = refs.length;
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, colName);
    }
  }

  return counts;
}

/**
 * Mengisi tepat 10 dokumen contoh (2 SKU + 5 batch di Gudang A, B, Karantina, Perbaikan + 3 log masuk)
 * untuk memperlihatkan status denah Hijau (kosong), Kuning (sebagian), dan Merah (full) serta FIFO.
 */
export async function seedDemoData(ownerId: string, operatorName: string): Promise<void> {
  const now = Date.now();
  const day = 86_400_000;
  const nowTs = serverTimestamp();
  const op = (operatorName.trim() || 'Admin Gudang').slice(0, LIMITS.OPERATOR_MAX);

  const futureDate = (daysFromNow: number) => {
    const d = new Date(now + daysFromNow * day);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  const p1 = generateDocId('prd');
  const p2 = generateDocId('prd');

  const b1 = generateDocId('bch');
  const b2 = generateDocId('bch');
  const b3 = generateDocId('bch');
  const b4 = generateDocId('bch');
  const b5 = generateDocId('bch');

  const m1 = generateDocId('mov');
  const m2 = generateDocId('mov');
  const m3 = generateDocId('mov');

  const wb = writeBatch(db);

  // 2 Products (1 curah = 50 zak/pallet, 1 palletan = 55 zak/pallet)
  wb.set(doc(db, 'products', p1), {
    ownerId,
    sku: 'TPG-PRO-25',
    name: 'Tepung Terigu Protein Tinggi',
    category: 'Tepung & Biji-bijian',
    unit: 'Zak',
    palletType: 'curah',
    minStock: 60,
    shelfLifeDays: 180,
    createdAt: nowTs,
    updatedAt: nowTs,
  });
  wb.set(doc(db, 'products', p2), {
    ownerId,
    sku: 'GLA-RAF-25',
    name: 'Gula Rafinasi Industri R1',
    category: 'Gula & Pemanis',
    unit: 'Zak',
    palletType: 'palletan',
    minStock: 80,
    shelfLifeDays: 365,
    createdAt: nowTs,
    updatedAt: nowTs,
  });

  // 5 Active Batches (Full Merah, Sebagian Kuning, Karantina, Perbaikan)
  wb.set(doc(db, 'stockBatches', b1), {
    ownerId,
    batchCode: 'BCH-TPG-001',
    productId: p1,
    sku: 'TPG-PRO-25',
    productName: 'Tepung Terigu Protein Tinggi',
    unit: 'Zak',
    palletType: 'curah',
    warehouse: 'A',
    rackCode: 'A1',
    supplier: 'PT Bogasari Distribusi',
    initialQty: 50,
    remainingQty: 50, // Full curah (50/50 = Merah)
    receivedAtMs: now - 14 * day,
    expiryDate: futureDate(25),
    status: 'active',
    notes: '1 pallet penuh barang curah (1.250 kg) — FIFO #1',
    createdAt: nowTs,
    updatedAt: nowTs,
  });
  wb.set(doc(db, 'stockBatches', b2), {
    ownerId,
    batchCode: 'BCH-TPG-002',
    productId: p1,
    sku: 'TPG-PRO-25',
    productName: 'Tepung Terigu Protein Tinggi',
    unit: 'Zak',
    palletType: 'curah',
    warehouse: 'A',
    rackCode: 'A2',
    supplier: 'PT Bogasari Distribusi',
    initialQty: 32,
    remainingQty: 32, // Sebagian curah (32/50 = Kuning)
    receivedAtMs: now - 5 * day,
    expiryDate: futureDate(140),
    status: 'active',
    notes: 'Sisa kiriman tahap kedua (800 kg)',
    createdAt: nowTs,
    updatedAt: nowTs,
  });
  wb.set(doc(db, 'stockBatches', b3), {
    ownerId,
    batchCode: 'BCH-GLA-011',
    productId: p2,
    sku: 'GLA-RAF-25',
    productName: 'Gula Rafinasi Industri R1',
    unit: 'Zak',
    palletType: 'palletan',
    warehouse: 'B',
    rackCode: 'B1',
    supplier: 'PT Permata Dunia Sukses',
    initialQty: 55,
    remainingQty: 55, // Full palletan (55/55 = Merah)
    receivedAtMs: now - 9 * day,
    expiryDate: futureDate(280),
    status: 'active',
    notes: '1 pallet penuh barang palletan (1.375 kg) — FIFO #1',
    createdAt: nowTs,
    updatedAt: nowTs,
  });
  wb.set(doc(db, 'stockBatches', b4), {
    ownerId,
    batchCode: 'BCH-GLA-012',
    productId: p2,
    sku: 'GLA-RAF-25',
    productName: 'Gula Rafinasi Industri R1',
    unit: 'Zak',
    palletType: 'palletan',
    warehouse: 'KR',
    rackCode: 'KR1',
    supplier: 'PT Permata Dunia Sukses',
    initialQty: 20,
    remainingQty: 20, // Karantina sebagian (20/55 = Kuning)
    receivedAtMs: now - 2 * day,
    expiryDate: futureDate(320),
    status: 'active',
    notes: 'Menunggu hasil uji lab kadar air QC',
    createdAt: nowTs,
    updatedAt: nowTs,
  });
  wb.set(doc(db, 'stockBatches', b5), {
    ownerId,
    batchCode: 'BCH-TPG-003',
    productId: p1,
    sku: 'TPG-PRO-25',
    productName: 'Tepung Terigu Protein Tinggi',
    unit: 'Zak',
    palletType: 'curah',
    warehouse: 'PB',
    rackCode: 'PB1',
    supplier: 'PT Bogasari Distribusi',
    initialQty: 12,
    remainingQty: 12, // Perbaikan sebagian (12/50 = Kuning)
    receivedAtMs: now - 1 * day,
    expiryDate: futureDate(150),
    status: 'active',
    notes: 'Jahitan zak robek saat bongkar, perlu re-pack',
    createdAt: nowTs,
    updatedAt: nowTs,
  });

  // 3 Inbound Movement Logs (Total = 2 + 5 + 3 = 10 docs)
  wb.set(doc(db, 'movements', m1), {
    ownerId,
    referenceNo: 'IN-DEMO-001',
    type: 'IN',
    productId: p1,
    sku: 'TPG-PRO-25',
    productName: 'Tepung Terigu Protein Tinggi',
    unit: 'Zak',
    batchId: b1,
    batchCode: 'BCH-TPG-001',
    warehouse: 'A',
    rackCode: 'A1',
    fromRackCode: '',
    quantity: 50,
    balanceAfter: 50,
    counterparty: 'PT Bogasari Distribusi',
    operatorName: op,
    notes: '1 pallet penuh curah (1.250 kg)',
    occurredAtMs: now - 14 * day,
    createdAt: nowTs,
  });
  wb.set(doc(db, 'movements', m2), {
    ownerId,
    referenceNo: 'IN-DEMO-002',
    type: 'IN',
    productId: p2,
    sku: 'GLA-RAF-25',
    productName: 'Gula Rafinasi Industri R1',
    unit: 'Zak',
    batchId: b3,
    batchCode: 'BCH-GLA-011',
    warehouse: 'B',
    rackCode: 'B1',
    fromRackCode: '',
    quantity: 55,
    balanceAfter: 55,
    counterparty: 'PT Permata Dunia Sukses',
    operatorName: op,
    notes: '1 pallet penuh palletan (1.375 kg)',
    occurredAtMs: now - 9 * day,
    createdAt: nowTs,
  });
  wb.set(doc(db, 'movements', m3), {
    ownerId,
    referenceNo: 'IN-DEMO-003',
    type: 'IN',
    productId: p2,
    sku: 'GLA-RAF-25',
    productName: 'Gula Rafinasi Industri R1',
    unit: 'Zak',
    batchId: b4,
    batchCode: 'BCH-GLA-012',
    warehouse: 'KR',
    rackCode: 'KR1',
    fromRackCode: '',
    quantity: 20,
    balanceAfter: 20,
    counterparty: 'PT Permata Dunia Sukses',
    operatorName: op,
    notes: 'Penempatan sementara zona Karantina untuk cek QC',
    occurredAtMs: now - 2 * day,
    createdAt: nowTs,
  });

  try {
    await wb.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'products');
  }
}
