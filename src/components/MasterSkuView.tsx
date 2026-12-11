import {
  AlertCircle,
  ArrowDownToLine,
  BookMarked,
  CheckCircle2,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { createProduct, updateProduct } from '../services/wmsService';
import {
  LIMITS,
  sanitizeCode,
  zakToKg,
  type Product,
  type StockBatch,
} from '../types/wms';
import { formatNumber } from '../utils/fifo';

interface MasterSkuViewProps {
  ownerId: string;
  products: Product[];
  batches: StockBatch[];
  onSuccess: (msg: string) => void;
  onRequestDelete: (product: Product) => void;
  onQuickInbound: (productId: string) => void;
}

export function MasterSkuView({
  ownerId,
  products,
  batches,
  onSuccess,
  onRequestDelete,
  onQuickInbound,
}: MasterSkuViewProps) {
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [grade, setGrade] = useState('');
  const [supplier, setSupplier] = useState('');
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  // Hitung stok aktif & fallback pemasok dari batch lama (jika produk lama belum punya field supplier)
  const {
    stockByProductId,
    fallbackSupplierByProductId,
    knownSuppliers,
    knownGrades,
    totalActiveZak,
  } = useMemo(() => {
    const stockMap = new Map<string, number>();
    const fallbackSup = new Map<string, string>();
    const suppliers = new Set<string>();
    const grades = new Set<string>();
    let totalZak = 0;

    for (const p of products) {
      if (p.supplier?.trim()) suppliers.add(p.supplier.trim());
      if (p.grade?.trim()) grades.add(p.grade.trim());
    }

    const sortedBatches = [...batches].sort((a, b) => b.receivedAtMs - a.receivedAtMs);
    for (const b of sortedBatches) {
      if (b.supplier.trim()) {
        suppliers.add(b.supplier.trim());
        if (!fallbackSup.has(b.productId)) fallbackSup.set(b.productId, b.supplier.trim());
      }
      if (b.status === 'active' && b.remainingQty > 0) {
        stockMap.set(b.productId, (stockMap.get(b.productId) ?? 0) + b.remainingQty);
        totalZak += b.remainingQty;
      }
    }

    return {
      stockByProductId: stockMap,
      fallbackSupplierByProductId: fallbackSup,
      knownSuppliers: Array.from(suppliers).sort((a, b) => a.localeCompare(b, 'id')),
      knownGrades: Array.from(grades).sort((a, b) => a.localeCompare(b, 'id')),
      totalActiveZak: totalZak,
    };
  }, [products, batches]);

  const getDisplaySupplier = (p: Product): string =>
    p.supplier?.trim() || fallbackSupplierByProductId.get(p.id) || '';

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sorted = [...products].sort((a, b) => a.sku.localeCompare(b.sku, 'id'));
    if (!q) return sorted;
    return sorted.filter((p) => {
      const sup = getDisplaySupplier(p).toLowerCase();
      const grd = (p.grade ?? '').toLowerCase();
      return (
        p.sku.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        grd.includes(q) ||
        sup.includes(q)
      );
    });
  }, [products, search, fallbackSupplierByProductId]);

  const startEdit = (p: Product) => {
    setEditingProduct(p);
    setSku(p.sku);
    setName(p.name);
    setGrade(p.grade?.trim() ?? '');
    setSupplier(getDisplaySupplier(p));
    setError(null);
    setSavedNotice(null);
  };

  const cancelEdit = () => {
    setEditingProduct(null);
    setSku('');
    setName('');
    setGrade('');
    setSupplier('');
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedNotice(null);

    const cleanName = name.trim();
    const cleanGrade = grade.trim();
    const cleanSupplier = supplier.trim();
    if (cleanName.length < 2) {
      setError('Nama bahan minimal 2 karakter.');
      return;
    }

    setSaving(true);
    try {
      if (editingProduct) {
        await updateProduct({
          productId: editingProduct.id,
          name: cleanName,
          grade: cleanGrade,
          supplier: cleanSupplier,
        });
        const msg = `Master SKU ${editingProduct.sku} berhasil diperbarui.`;
        setSavedNotice(msg);
        onSuccess(msg);
        cancelEdit();
      } else {
        const cleanSku = sanitizeCode(sku, LIMITS.SKU_MAX);
        if (cleanSku.length < 2) {
          setError('Kode SKU minimal 2 karakter (huruf kapital, angka, tanda - atau _).');
          setSaving(false);
          return;
        }
        const duplicate = products.some((p) => p.sku.toUpperCase() === cleanSku);
        if (duplicate) {
          setError(`Kode SKU "${cleanSku}" sudah terdaftar. Gunakan kode lain atau edit data yang ada.`);
          setSaving(false);
          return;
        }
        await createProduct({
          ownerId,
          sku: cleanSku,
          name: cleanName,
          grade: cleanGrade,
          supplier: cleanSupplier,
        });
        const msg = `Master SKU ${cleanSku} — ${cleanName} berhasil ditambahkan.`;
        setSavedNotice(msg);
        onSuccess(msg);
        setSku('');
        setName('');
        setGrade('');
        setSupplier('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan Master SKU.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Green & Yellow Hero Banner */}
      <div className="bg-gradient-to-r from-emerald-950 via-emerald-800 to-emerald-700 rounded-2xl p-4 sm:p-6 text-white flex flex-col lg:flex-row lg:items-center justify-between gap-4 sm:gap-5 shadow-sm">
        <div className="flex items-start gap-3 sm:gap-4">
          <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-yellow-400 text-emerald-950 flex items-center justify-center shrink-0 shadow-xs">
            <BookMarked className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">Master SKU</h1>
            <p className="text-xs sm:text-sm text-emerald-100/90 mt-1">
              Kelola Kode SKU, Nama Bahan, Grade, dan Pemasok / Asal Barang agar otomatis tampil saat Barang Masuk &amp; Barang Keluar
            </p>
          </div>
        </div>

        <div className="flex items-center gap-6 lg:border-l lg:border-white/20 lg:pl-6 tabular-nums">
          <div>
            <p className="text-xs text-emerald-200">Total SKU Terdaftar</p>
            <p className="text-xl font-bold font-mono text-yellow-300 mt-0.5">
              {formatNumber(products.length)}{' '}
              <span className="text-xs font-sans font-medium text-emerald-100">SKU</span>
            </p>
            <p className="text-[11px] font-mono text-emerald-100/90">
              {formatNumber(totalActiveZak)} zak ({formatNumber(zakToKg(totalActiveZak))} kg) aktif
            </p>
          </div>
        </div>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 sm:gap-6 items-start">
        {/* Left: Add / Edit Master SKU Form */}
        <form
          onSubmit={handleSubmit}
          className="xl:col-span-4 xl:sticky xl:top-20 bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 space-y-4 shadow-xs"
        >
          <div className="flex items-center justify-between gap-2 pb-3.5 border-b border-slate-100">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {editingProduct ? `Edit SKU ${editingProduct.sku}` : 'Tambah Master SKU'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {editingProduct
                  ? 'Perbarui nama bahan, grade, atau pemasok default.'
                  : 'Isi data utama agar otomatis tampil di Barang Masuk & Keluar.'}
              </p>
            </div>
            {editingProduct && (
              <button
                type="button"
                onClick={cancelEdit}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
                title="Batal edit"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {error && (
            <div className="p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {savedNotice && !error && (
            <div className="p-3 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>{savedNotice}</span>
            </div>
          )}

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">Kode SKU *</span>
            <input
              type="text"
              required
              disabled={Boolean(editingProduct)}
              value={sku}
              onChange={(e) => setSku(e.target.value.toUpperCase())}
              maxLength={LIMITS.SKU_MAX}
              className="w-full px-3.5 py-2.5 text-sm font-mono font-semibold bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100 disabled:bg-slate-100 disabled:text-slate-500"
            />
            {editingProduct && (
              <p className="text-[11px] text-slate-400">Kode SKU tidak dapat diubah setelah dibuat.</p>
            )}
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">Nama Bahan *</span>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={LIMITS.NAME_MAX}
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">Grade</span>
            <input
              type="text"
              list="master-sku-grade-list"
              value={grade}
              onChange={(e) => setGrade(e.target.value)}
              maxLength={LIMITS.GRADE_MAX}
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
            />
            {knownGrades.length > 0 && (
              <datalist id="master-sku-grade-list">
                {knownGrades.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            )}
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">Pemasok / Asal Barang *</span>
            <input
              type="text"
              required
              list="master-sku-supplier-list"
              value={supplier}
              onChange={(e) => setSupplier(e.target.value)}
              maxLength={LIMITS.SUPPLIER_MAX}
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
            />
            {knownSuppliers.length > 0 && (
              <datalist id="master-sku-supplier-list">
                {knownSuppliers.map((sup) => (
                  <option key={sup} value={sup} />
                ))}
              </datalist>
            )}
          </label>

          <div className="flex items-center gap-2.5 pt-2">
            {editingProduct && (
              <button
                type="button"
                onClick={cancelEdit}
                className="px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-100 rounded-xl transition-colors"
              >
                Batal
              </button>
            )}
            <button
              type="submit"
              disabled={saving}
              className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] text-sm font-semibold bg-emerald-700 text-white rounded-xl hover:bg-emerald-800 transition-colors shadow-xs disabled:opacity-55"
            >
              {editingProduct ? <CheckCircle2 className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
              <span>
                {saving
                  ? 'Menyimpan...'
                  : editingProduct
                  ? 'Simpan Perubahan'
                  : 'Simpan Master SKU'}
              </span>
            </button>
          </div>
        </form>

        {/* Right: Master SKU Table */}
        <section className="xl:col-span-8 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
          <div className="px-4 sm:px-5 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Daftar Master SKU ({filteredProducts.length})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Grade dan pemasok otomatis tampil di menu Barang Masuk &amp; Barang Keluar.
              </p>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari SKU, bahan, grade, pemasok..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-emerald-600"
              />
            </div>
          </div>

          {filteredProducts.length === 0 ? (
            <div className="py-12 px-6 text-center">
              <p className="text-sm font-medium text-slate-700">
                {products.length === 0
                  ? 'Belum ada Master SKU terdaftar.'
                  : 'Tidak ada SKU yang cocok dengan pencarian.'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {products.length === 0
                  ? 'Tambahkan Kode SKU, Nama Bahan, dan Pemasok melalui formulir di samping.'
                  : 'Coba kata kunci lain.'}
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Cards (< md) */}
              <div className="md:hidden divide-y divide-slate-100">
                {filteredProducts.map((p) => {
                  const displaySup = getDisplaySupplier(p);
                  const displayGrade = p.grade?.trim() || '';
                  const activeZak = stockByProductId.get(p.id) ?? 0;
                  const isEditing = editingProduct?.id === p.id;
                  return (
                    <div
                      key={p.id}
                      className={`p-4 space-y-2.5 ${isEditing ? 'bg-yellow-50/70' : ''}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-xs font-bold text-emerald-800">
                              {p.sku}
                            </span>
                            {displayGrade && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                {displayGrade}
                              </span>
                            )}
                          </div>
                          <p className="font-semibold text-sm text-slate-900 mt-0.5">{p.name}</p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {displaySup || 'Pemasok belum diisi'}
                          </p>
                        </div>
                        <div className="text-right font-mono text-xs tabular-nums shrink-0">
                          <p className="font-bold text-slate-900">{formatNumber(activeZak)} zak</p>
                          <p className="text-[11px] text-slate-400">
                            {formatNumber(zakToKg(activeZak))} kg
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => onQuickInbound(p.id)}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl"
                        >
                          <ArrowDownToLine className="w-3.5 h-3.5" />
                          <span>Masuk</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => startEdit(p)}
                          className="inline-flex items-center justify-center gap-1 px-3 py-2 min-h-[40px] text-xs font-semibold text-slate-700 bg-slate-100 rounded-xl"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onRequestDelete(p)}
                          className="p-2 min-h-[40px] min-w-[40px] inline-flex items-center justify-center text-rose-600 bg-rose-50 rounded-xl"
                          aria-label={`Hapus ${p.sku}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table (md+) */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                      <th className="py-3 px-4">Kode SKU</th>
                      <th className="py-3 px-4">Nama Bahan</th>
                      <th className="py-3 px-4">Grade</th>
                      <th className="py-3 px-4">Pemasok / Asal Barang</th>
                      <th className="py-3 px-4 text-right">Stok Aktif</th>
                      <th className="py-3 px-4 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredProducts.map((p) => {
                      const displaySup = getDisplaySupplier(p);
                      const displayGrade = p.grade?.trim() || '';
                      const activeZak = stockByProductId.get(p.id) ?? 0;
                      const isEditing = editingProduct?.id === p.id;
                      return (
                        <tr
                          key={p.id}
                          className={`transition-colors ${
                            isEditing ? 'bg-yellow-50/70' : 'hover:bg-emerald-50/35'
                          }`}
                        >
                          <td className="py-3 px-4 font-mono text-xs font-bold text-emerald-800 whitespace-nowrap">
                            {p.sku}
                          </td>
                          <td className="py-3 px-4 font-medium text-slate-900">{p.name}</td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            {displayGrade ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                {displayGrade}
                              </span>
                            ) : (
                              <span className="text-xs text-slate-400 italic">-</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600">
                            {displaySup || <span className="text-slate-400 italic">Belum diisi</span>}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                            <span className="font-semibold text-slate-900">
                              {formatNumber(activeZak)} zak
                            </span>
                            <span className="block text-[11px] text-slate-400">
                              {formatNumber(zakToKg(activeZak))} kg
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => onQuickInbound(p.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-lg transition-colors"
                                title="Catat barang masuk untuk SKU ini"
                              >
                                <ArrowDownToLine className="w-3.5 h-3.5" />
                                <span>Masuk</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => startEdit(p)}
                                className="p-1.5 text-slate-500 hover:text-emerald-800 hover:bg-yellow-100/70 rounded-lg transition-colors"
                                title="Edit SKU"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onRequestDelete(p)}
                                className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                                title="Hapus SKU"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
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
    </div>
  );
}
