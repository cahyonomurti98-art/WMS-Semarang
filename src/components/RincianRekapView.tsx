import {
  Check,
  Download,
  Loader2,
  Printer,
  ReceiptText,
  Search,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { buildBillingRecapId, saveBillingRecap } from '../services/wmsService';
import {
  BILLING_RATE_PER_ZAK,
  LIMITS,
  OUTBOUND_GOODS_OWNERS,
  type BillingRecap,
  type GoodsOwner,
  type Movement,
} from '../types/wms';
import {
  exportBillingRecapToCsv,
  formatDateOnly,
  formatNumber,
  formatRupiah,
  toIsoDateInput,
} from '../utils/fifo';

interface RincianRekapViewProps {
  ownerId: string;
  movements: Movement[];
  billingRecaps: BillingRecap[];
  onSuccess: (msg: string) => void;
}

type RangePreset = 'today' | '7d' | '30d' | 'all' | 'custom';
type OwnerFilter = 'ALL' | GoodsOwner;

interface RecapGroupRow {
  recapKey: string;
  recapId: string;
  referenceNo: string;
  type: 'IN' | 'OUT';
  occurredAtMs: number;
  sageTransactionNo: string;
  doNumber: string;
  productName: string;
  sku: string;
  masukZak: number;
  keluarZak: number;
  effectiveOwner: GoodsOwner | '';
  existingRecap?: BillingRecap;
}

interface DraftValues {
  startTime: string;
  endTime: string;
  durationText: string;
  kerani: string;
  goodsOwnerOverride: '' | GoodsOwner;
}

function extractDoFromNotes(notes: string): string {
  const m = /(?:^|·\s*)DO:\s*([^·]+)/i.exec(notes);
  return m ? m[1].trim() : '';
}

function computeDuration(start: string, end: string): string {
  if (!start || !end) return '';
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  if ([sh, sm, eh, em].some((n) => Number.isNaN(n))) return '';
  let diffMin = eh * 60 + em - (sh * 60 + sm);
  const crossDay = diffMin < 0;
  if (crossDay) {
    diffMin += 24 * 60;
  }
  const hours = Math.floor(diffMin / 60);
  const mins = diffMin % 60;
  const base =
    hours > 0 && mins > 0
      ? `${hours} jam ${mins} mnt`
      : hours > 0
      ? `${hours} jam`
      : `${mins} mnt`;
  return crossDay ? `${base} (+1 hr)` : base;
}

const OWNER_STYLES: Record<
  GoodsOwner,
  {
    title: string;
    badge: string;
    headerBg: string;
    border: string;
    cardBg: string;
    cardText: string;
    accentText: string;
  }
> = {
  Bukit: {
    title: 'Barang Punya Bukit',
    badge: 'bg-emerald-100 text-emerald-900 border-emerald-200',
    headerBg: 'bg-emerald-50/90 border-emerald-200',
    border: 'border-emerald-200',
    cardBg: 'bg-emerald-50/80 border-emerald-200',
    cardText: 'text-emerald-950',
    accentText: 'text-emerald-700',
  },
  Alokasi: {
    title: 'Barang Punya Alokasi',
    badge: 'bg-lime-100 text-lime-950 border-lime-300',
    headerBg: 'bg-lime-50/90 border-lime-200',
    border: 'border-lime-200',
    cardBg: 'bg-lime-50/80 border-lime-200',
    cardText: 'text-lime-950',
    accentText: 'text-lime-800',
  },
  Tokoplas: {
    title: 'Barang Punya Tokoplas',
    badge: 'bg-yellow-100 text-amber-950 border-yellow-300',
    headerBg: 'bg-yellow-50/90 border-yellow-200',
    border: 'border-yellow-200',
    cardBg: 'bg-yellow-50/80 border-yellow-200',
    cardText: 'text-amber-950',
    accentText: 'text-amber-800',
  },
};

export function RincianRekapView({
  ownerId,
  movements,
  billingRecaps,
  onSuccess,
}: RincianRekapViewProps) {
  const [preset, setPreset] = useState<RangePreset>('30d');
  const [startDate, setStartDate] = useState(() =>
    toIsoDateInput(new Date(Date.now() - 30 * 86_400_000))
  );
  const [endDate, setEndDate] = useState(() => toIsoDateInput(new Date()));
  const [ownerFilter, setOwnerFilter] = useState<OwnerFilter>('ALL');
  const [search, setSearch] = useState('');

  const [drafts, setDrafts] = useState<Record<string, DraftValues>>({});
  const [savingKeys, setSavingKeys] = useState<Record<string, boolean>>({});
  const [savedKeys, setSavedKeys] = useState<Record<string, boolean>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const recapMap = useMemo(() => {
    const map = new Map<string, BillingRecap>();
    for (const r of billingRecaps) {
      map.set(r.recapKey, r);
      map.set(r.id, r);
    }
    return map;
  }, [billingRecaps]);

  const { minMs, maxMs } = useMemo(() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    let min = 0;
    let max = Number.MAX_SAFE_INTEGER;

    if (preset === 'today') {
      min = todayStart;
    } else if (preset === '7d') {
      min = todayStart - 6 * 86_400_000;
    } else if (preset === '30d') {
      min = todayStart - 29 * 86_400_000;
    } else if (preset === 'custom') {
      if (startDate) {
        const [y, m, d] = startDate.split('-').map(Number);
        min = new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
      }
      if (endDate) {
        const [y, m, d] = endDate.split('-').map(Number);
        max = new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
      }
    }
    return { minMs: min, maxMs: max };
  }, [preset, startDate, endDate]);

  // Group movements per transaksi (referenceNo + productId + type), excluding Stok Opname (OPN-) and TRANSFER
  const groupedRows = useMemo(() => {
    const map = new Map<string, RecapGroupRow>();

    for (const m of movements) {
      if (m.type !== 'IN' && m.type !== 'OUT') continue;
      if (m.referenceNo.startsWith('OPN-')) continue;
      if (m.occurredAtMs < minMs || m.occurredAtMs > maxMs) continue;

      const recapKey = `${m.referenceNo}__${m.productId}__${m.type}`;
      const recapId = buildBillingRecapId(recapKey);
      const existingRecap = recapMap.get(recapKey) ?? recapMap.get(recapId);
      const parsedDo = m.doNumber?.trim() || (m.type === 'OUT' ? extractDoFromNotes(m.notes) : '');
      const existingEntry = map.get(recapKey);

      if (existingEntry) {
        if (m.type === 'IN') existingEntry.masukZak += m.quantity;
        else existingEntry.keluarZak += m.quantity;
        if (!existingEntry.sageTransactionNo && m.sageTransactionNo) {
          existingEntry.sageTransactionNo = m.sageTransactionNo.trim();
        }
        if (!existingEntry.doNumber && parsedDo) {
          existingEntry.doNumber = parsedDo;
        }
        if (!existingEntry.effectiveOwner) {
          existingEntry.effectiveOwner =
            existingRecap?.goodsOwnerOverride || m.goodsOwner || '';
        }
      } else {
        map.set(recapKey, {
          recapKey,
          recapId,
          referenceNo: m.referenceNo,
          type: m.type,
          occurredAtMs: m.occurredAtMs,
          sageTransactionNo: m.sageTransactionNo?.trim() || '',
          doNumber: parsedDo,
          productName: m.productName,
          sku: m.sku,
          masukZak: m.type === 'IN' ? m.quantity : 0,
          keluarZak: m.type === 'OUT' ? m.quantity : 0,
          effectiveOwner: existingRecap?.goodsOwnerOverride || m.goodsOwner || '',
          existingRecap,
        });
      }
    }

    const q = search.trim().toLowerCase();
    return Array.from(map.values())
      .filter((row) => {
        if (!q) return true;
        const draft = drafts[row.recapKey];
        const keraniText = draft?.kerani ?? row.existingRecap?.kerani ?? '';
        return (
          row.sageTransactionNo.toLowerCase().includes(q) ||
          row.doNumber.toLowerCase().includes(q) ||
          row.productName.toLowerCase().includes(q) ||
          row.sku.toLowerCase().includes(q) ||
          row.referenceNo.toLowerCase().includes(q) ||
          keraniText.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.occurredAtMs - a.occurredAtMs);
  }, [movements, minMs, maxMs, recapMap, search, drafts]);

  // Keep draft sync clean when existingRecap updates from Firestore
  useEffect(() => {
    setDrafts((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const row of groupedRows) {
        if (!next[row.recapKey] && row.existingRecap) {
          next[row.recapKey] = {
            startTime: row.existingRecap.startTime,
            endTime: row.existingRecap.endTime,
            durationText: row.existingRecap.durationText,
            kerani: row.existingRecap.kerani,
            goodsOwnerOverride: row.existingRecap.goodsOwnerOverride,
          };
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [groupedRows]);

  const getRowValues = (row: RecapGroupRow): DraftValues => {
    const d = drafts[row.recapKey];
    if (d) return d;
    return {
      startTime: row.existingRecap?.startTime ?? '',
      endTime: row.existingRecap?.endTime ?? '',
      durationText: row.existingRecap?.durationText ?? '',
      kerani: row.existingRecap?.kerani ?? '',
      goodsOwnerOverride: row.existingRecap?.goodsOwnerOverride ?? '',
    };
  };

  const persistRow = async (row: RecapGroupRow, nextValues: DraftValues) => {
    const saved = row.existingRecap;
    const isUnchanged = saved
      ? saved.startTime === nextValues.startTime &&
        saved.endTime === nextValues.endTime &&
        saved.durationText === nextValues.durationText &&
        saved.kerani === nextValues.kerani &&
        saved.goodsOwnerOverride === nextValues.goodsOwnerOverride
      : !nextValues.startTime &&
        !nextValues.endTime &&
        !nextValues.durationText &&
        !nextValues.kerani &&
        !nextValues.goodsOwnerOverride;

    if (isUnchanged) return;

    setErrorMsg(null);
    setSavingKeys((prev) => ({ ...prev, [row.recapKey]: true }));
    try {
      await saveBillingRecap({
        ownerId,
        recapKey: row.recapKey,
        referenceNo: row.referenceNo,
        existing: saved,
        goodsOwnerOverride: nextValues.goodsOwnerOverride,
        startTime: nextValues.startTime,
        endTime: nextValues.endTime,
        durationText: nextValues.durationText,
        kerani: nextValues.kerani,
      });
      setSavedKeys((prev) => ({ ...prev, [row.recapKey]: true }));
      window.setTimeout(() => {
        setSavedKeys((prev) => ({ ...prev, [row.recapKey]: false }));
      }, 2000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan data rekap.');
    } finally {
      setSavingKeys((prev) => ({ ...prev, [row.recapKey]: false }));
    }
  };

  const updateRowField = (
    row: RecapGroupRow,
    field: keyof DraftValues,
    value: string,
    autoSaveNow = false
  ) => {
    const current = getRowValues(row);
    const updated: DraftValues = { ...current, [field]: value };

    if (field === 'startTime' || field === 'endTime') {
      const computed = computeDuration(
        field === 'startTime' ? value : current.startTime,
        field === 'endTime' ? value : current.endTime
      );
      if (computed) {
        updated.durationText = computed;
      }
    }

    setDrafts((prev) => ({ ...prev, [row.recapKey]: updated }));
    if (autoSaveNow) {
      void persistRow(row, updated);
    }
  };

  const sectionsData = useMemo(() => {
    const byOwner: Record<GoodsOwner, RecapGroupRow[]> = {
      Bukit: [],
      Alokasi: [],
      Tokoplas: [],
    };
    const unassigned: RecapGroupRow[] = [];

    for (const row of groupedRows) {
      if (row.effectiveOwner === 'Bukit') byOwner.Bukit.push(row);
      else if (row.effectiveOwner === 'Alokasi') byOwner.Alokasi.push(row);
      else if (row.effectiveOwner === 'Tokoplas') byOwner.Tokoplas.push(row);
      else unassigned.push(row);
    }

    const calcTotals = (rows: RecapGroupRow[]) => {
      let masuk = 0;
      let keluar = 0;
      for (const r of rows) {
        masuk += r.masukZak;
        keluar += r.keluarZak;
      }
      const totalZak = masuk + keluar;
      return {
        rows,
        masuk,
        keluar,
        totalZak,
        billingAmount: totalZak * BILLING_RATE_PER_ZAK,
      };
    };

    const bukit = calcTotals(byOwner.Bukit);
    const alokasi = calcTotals(byOwner.Alokasi);
    const tokoplas = calcTotals(byOwner.Tokoplas);
    const grandMasuk = bukit.masuk + alokasi.masuk + tokoplas.masuk;
    const grandKeluar = bukit.keluar + alokasi.keluar + tokoplas.keluar;
    const grandTotalZak = grandMasuk + grandKeluar;
    const grandBilling = grandTotalZak * BILLING_RATE_PER_ZAK;

    return {
      byOwner: { Bukit: bukit, Alokasi: alokasi, Tokoplas: tokoplas },
      unassigned,
      grandMasuk,
      grandKeluar,
      grandTotalZak,
      grandBilling,
    };
  }, [groupedRows]);

  const visibleOwners: GoodsOwner[] =
    ownerFilter === 'ALL' ? [...OUTBOUND_GOODS_OWNERS] : [ownerFilter];

  const handleExportCsv = () => {
    const csvRows = visibleOwners.flatMap((owner) =>
      sectionsData.byOwner[owner].rows.map((row) => {
        const v = getRowValues(row);
        return {
          ownerLabel: `Barang Punya ${owner}`,
          occurredAtMs: row.occurredAtMs,
          referenceNo: row.referenceNo,
          sageTransactionNo: row.sageTransactionNo,
          doNumber: row.doNumber,
          productName: row.productName,
          masukZak: row.masukZak,
          keluarZak: row.keluarZak,
          startTime: v.startTime,
          endTime: v.endTime,
          durationText: v.durationText || computeDuration(v.startTime, v.endTime),
          kerani: v.kerani,
          ratePerZak: BILLING_RATE_PER_ZAK,
        };
      })
    );
    const tag = ownerFilter === 'ALL' ? 'semua-pemilik' : ownerFilter.toLowerCase();
    exportBillingRecapToCsv(
      csvRows,
      `rincian-rekap-tagihan-${tag}-${toIsoDateInput(new Date())}.csv`
    );
    onSuccess(`CSV rincian rekap tagihan (${csvRows.length} baris) berhasil diunduh.`);
  };

  const renderRecapTable = (
    rows: RecapGroupRow[],
    ownerLabel: GoodsOwner | null,
    masukSum: number,
    keluarSum: number,
    totalZakSum: number,
    billingAmount: number
  ) => {
    const style = ownerLabel ? OWNER_STYLES[ownerLabel] : null;
    return (
      <section
        key={ownerLabel ?? 'unassigned'}
        className={`bg-white border rounded-2xl overflow-hidden shadow-xs ${
          style ? style.border : 'border-slate-200'
        }`}
      >
        <div
          className={`px-4 sm:px-6 py-4 border-b flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
            style ? style.headerBg : 'bg-slate-50 border-slate-200'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className={`text-sm font-bold px-3 py-1 rounded-lg border ${
                style
                  ? style.badge
                  : 'bg-slate-100 text-slate-800 border-slate-300'
              }`}
            >
              {style ? style.title : 'Data Transaksi Lama (Pilih Kepemilikan)'}
            </span>
            <span className="text-xs text-slate-600 font-medium">
              {rows.length} transaksi
            </span>
          </div>

          {ownerLabel && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums">
              <span className="text-emerald-700 font-semibold">
                Masuk: {formatNumber(masukSum)} zak
              </span>
              <span className="text-rose-700 font-semibold">
                Keluar: {formatNumber(keluarSum)} zak
              </span>
              <span className="text-slate-700 font-semibold">
                Total: {formatNumber(totalZakSum)} zak × Rp {BILLING_RATE_PER_ZAK}
              </span>
              <span className={`text-sm font-bold ${style?.accentText}`}>
                = {formatRupiah(billingAmount)}
              </span>
            </div>
          )}
        </div>

        {rows.length === 0 ? (
          <p className="py-10 px-6 text-center text-sm text-slate-500">
            Belum ada transaksi {ownerLabel ? `milik ${ownerLabel} ` : ''}pada periode yang dipilih.
          </p>
        ) : (
          <>
            {/* Mobile Billing Cards */}
            <div className="md:hidden divide-y divide-slate-100">
              {rows.map((row) => {
                const v = getRowValues(row);
                const computedDur = v.durationText || computeDuration(v.startTime, v.endTime);
                const isSaving = Boolean(savingKeys[row.recapKey]);
                const isSaved = Boolean(savedKeys[row.recapKey]);

                return (
                  <div key={row.recapKey} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
                          <span className="font-bold text-slate-900">
                            {row.sageTransactionNo || '—'}
                          </span>
                          <span className="text-slate-400">· {formatDateOnly(row.occurredAtMs)}</span>
                          {row.doNumber && (
                            <span className="text-emerald-700 font-semibold">
                              DO: {row.doNumber}
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-semibold text-slate-900 mt-1">{row.productName}</p>
                        <p className="text-[11px] font-mono text-slate-400">{row.sku}</p>
                      </div>

                      <div className="text-right shrink-0 font-mono text-xs font-bold tabular-nums">
                        {row.masukZak > 0 && (
                          <p className="text-emerald-700">+{formatNumber(row.masukZak)} zak</p>
                        )}
                        {row.keluarZak > 0 && (
                          <p className="text-rose-700">-{formatNumber(row.keluarZak)} zak</p>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <label className="block space-y-1">
                        <span className="text-[10px] font-medium text-slate-500 block">Jam Mulai</span>
                        <input
                          type="time"
                          value={v.startTime}
                          onChange={(e) => updateRowField(row, 'startTime', e.target.value)}
                          onBlur={() => void persistRow(row, getRowValues(row))}
                          aria-label={`Jam Mulai ${row.referenceNo}`}
                          className="w-full px-2 py-1.5 min-h-[38px] text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[10px] font-medium text-slate-500 block">Jam Selesai</span>
                        <input
                          type="time"
                          value={v.endTime}
                          onChange={(e) => updateRowField(row, 'endTime', e.target.value)}
                          onBlur={() => void persistRow(row, getRowValues(row))}
                          aria-label={`Jam Selesai ${row.referenceNo}`}
                          className="w-full px-2 py-1.5 min-h-[38px] text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[10px] font-medium text-slate-500 block">Lama Waktu</span>
                        <input
                          type="text"
                          value={computedDur}
                          onChange={(e) => updateRowField(row, 'durationText', e.target.value)}
                          onBlur={() => void persistRow(row, getRowValues(row))}
                          placeholder="Otomatis"
                          maxLength={LIMITS.DURATION_MAX}
                          aria-label={`Lama Waktu ${row.referenceNo}`}
                          className="w-full px-2 py-1.5 min-h-[38px] text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
                        />
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex-1 min-w-[160px] flex items-center gap-1.5">
                        <input
                          type="text"
                          value={v.kerani}
                          onChange={(e) => updateRowField(row, 'kerani', e.target.value)}
                          onBlur={() => void persistRow(row, getRowValues(row))}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.currentTarget.blur();
                            }
                          }}
                          placeholder="Nama Kerani..."
                          maxLength={LIMITS.KERANI_MAX}
                          aria-label={`Kerani ${row.referenceNo}`}
                          className="w-full px-3 py-2 min-h-[38px] text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
                        />
                        {isSaving && (
                          <Loader2 className="w-3.5 h-3.5 text-emerald-600 animate-spin shrink-0" />
                        )}
                        {!isSaving && isSaved && (
                          <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        )}
                      </div>

                      {!ownerLabel && (
                        <select
                          value={v.goodsOwnerOverride}
                          onChange={(e) =>
                            updateRowField(
                              row,
                              'goodsOwnerOverride',
                              e.target.value as '' | GoodsOwner,
                              true
                            )
                          }
                          className="px-2.5 py-2 min-h-[38px] text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-600"
                        >
                          <option value="">Pilih Pemilik...</option>
                          {OUTBOUND_GOODS_OWNERS.map((ow) => (
                            <option key={ow} value={ow}>
                              {ow}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>
                );
              })}

              {ownerLabel && (
                <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-600">
                    Total Tagihan ({formatNumber(totalZakSum)} zak)
                  </span>
                  <span className={`font-mono text-base font-bold ${style?.accentText}`}>
                    {formatRupiah(billingAmount)}
                  </span>
                </div>
              )}
            </div>

            {/* Desktop Billing Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-600">
                    <th className="py-3 px-4 whitespace-nowrap">Transaksi Sage</th>
                  <th className="py-3 px-4 whitespace-nowrap">No. DO</th>
                  <th className="py-3 px-4 min-w-[190px]">Nama Barang</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Jumlah Masuk (Zak)</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Jumlah Keluar (Zak)</th>
                  <th className="py-3 px-3 whitespace-nowrap">Jam Mulai</th>
                  <th className="py-3 px-3 whitespace-nowrap">Jam Selesai</th>
                  <th className="py-3 px-3 whitespace-nowrap">Lama Waktu</th>
                  <th className="py-3 px-4 min-w-[150px]">Kerani</th>
                  {!ownerLabel && <th className="py-3 px-4 whitespace-nowrap">Tetapkan Milik</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {rows.map((row) => {
                  const v = getRowValues(row);
                  const computedDur = v.durationText || computeDuration(v.startTime, v.endTime);
                  const isSaving = Boolean(savingKeys[row.recapKey]);
                  const isSaved = Boolean(savedKeys[row.recapKey]);

                  return (
                    <tr key={row.recapKey} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <p className="font-mono font-semibold text-slate-900">
                          {row.sageTransactionNo || '—'}
                        </p>
                        <p className="text-[10px] font-mono text-slate-400">
                          {formatDateOnly(row.occurredAtMs)}
                        </p>
                      </td>

                      <td className="py-2.5 px-4 font-mono font-medium text-slate-800 whitespace-nowrap">
                        {row.doNumber || '—'}
                      </td>

                      <td className="py-2.5 px-4">
                        <p className="font-semibold text-slate-900 text-xs">{row.productName}</p>
                        <p className="font-mono text-[10px] text-slate-400">{row.sku}</p>
                      </td>

                      <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                        {row.masukZak > 0 ? (
                          <span className="text-emerald-700">+{formatNumber(row.masukZak)}</span>
                        ) : (
                          <span className="text-slate-300">0</span>
                        )}
                      </td>

                      <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                        {row.keluarZak > 0 ? (
                          <span className="text-rose-700">-{formatNumber(row.keluarZak)}</span>
                        ) : (
                          <span className="text-slate-300">0</span>
                        )}
                      </td>

                      <td className="py-2 px-3 whitespace-nowrap">
                        <input
                          type="time"
                          value={v.startTime}
                          onChange={(e) => updateRowField(row, 'startTime', e.target.value)}
                          onBlur={() => void persistRow(row, getRowValues(row))}
                          aria-label={`Jam Mulai ${row.referenceNo}`}
                          className="px-2 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
                        />
                      </td>

                      <td className="py-2 px-3 whitespace-nowrap">
                        <input
                          type="time"
                          value={v.endTime}
                          onChange={(e) => updateRowField(row, 'endTime', e.target.value)}
                          onBlur={() => void persistRow(row, getRowValues(row))}
                          aria-label={`Jam Selesai ${row.referenceNo}`}
                          className="px-2 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
                        />
                      </td>

                      <td className="py-2 px-3 whitespace-nowrap">
                        <input
                          type="text"
                          value={computedDur}
                          onChange={(e) => updateRowField(row, 'durationText', e.target.value)}
                          onBlur={() => void persistRow(row, getRowValues(row))}
                          placeholder="Otomatis / isi"
                          maxLength={LIMITS.DURATION_MAX}
                          aria-label={`Lama Waktu ${row.referenceNo}`}
                          className="w-28 px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
                        />
                      </td>

                      <td className="py-2 px-4">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={v.kerani}
                            onChange={(e) => updateRowField(row, 'kerani', e.target.value)}
                            onBlur={() => void persistRow(row, getRowValues(row))}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.currentTarget.blur();
                              }
                            }}
                            placeholder="Nama Kerani..."
                            maxLength={LIMITS.KERANI_MAX}
                            aria-label={`Kerani ${row.referenceNo}`}
                            className="w-full min-w-[120px] px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
                          />
                          {isSaving && (
                            <Loader2 className="w-3.5 h-3.5 text-emerald-600 animate-spin shrink-0" />
                          )}
                          {!isSaving && isSaved && (
                            <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          )}
                        </div>
                      </td>

                      {!ownerLabel && (
                        <td className="py-2 px-4 whitespace-nowrap">
                          <select
                            value={v.goodsOwnerOverride}
                            onChange={(e) =>
                              updateRowField(
                                row,
                                'goodsOwnerOverride',
                                e.target.value as '' | GoodsOwner,
                                true
                              )
                            }
                            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-600"
                          >
                            <option value="">Pilih Pemilik...</option>
                            {OUTBOUND_GOODS_OWNERS.map((ow) => (
                              <option key={ow} value={ow}>
                                {ow}
                              </option>
                            ))}
                          </select>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
              {ownerLabel && (
                <tfoot>
                  <tr className="border-t-2 border-slate-200 bg-slate-50 font-mono text-xs tabular-nums">
                    <td colSpan={3} className="py-3.5 px-4 font-sans font-bold text-slate-900">
                      Total Tagihan {style?.title} (Masuk + Keluar ={' '}
                      {formatNumber(totalZakSum)} zak × Rp {BILLING_RATE_PER_ZAK})
                    </td>
                    <td className="py-3.5 px-4 text-right font-bold text-emerald-700">
                      +{formatNumber(masukSum)} zak
                    </td>
                    <td className="py-3.5 px-4 text-right font-bold text-rose-700">
                      -{formatNumber(keluarSum)} zak
                    </td>
                    <td colSpan={4} className="py-3.5 px-4 text-right">
                      <span className="font-sans text-slate-500 font-medium mr-2">
                        Total Biaya Penagihan:
                      </span>
                      <span className={`text-base font-bold ${style?.accentText}`}>
                        {formatRupiah(billingAmount)}
                      </span>
                    </td>
                  </tr>
                </tfoot>
              )}
              </table>
            </div>
          </>
        )}
      </section>
    );
  };

  return (
    <div className="space-y-6">
      {/* Green & Yellow Billing Recap Hero Header */}
      <div className="bg-gradient-to-r from-emerald-950 via-emerald-800 to-emerald-700 rounded-2xl p-4 sm:p-6 text-white flex flex-col lg:flex-row lg:items-center justify-between gap-4 sm:gap-5 shadow-sm">
        <div className="flex items-start gap-3 sm:gap-4">
          <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-yellow-400 text-emerald-950 flex items-center justify-center shrink-0 shadow-xs">
            <ReceiptText className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">Rincian Rekap Tagihan</h1>
            <p className="text-xs sm:text-sm text-emerald-100/90 mt-1">
              Rekapitulasi transaksi masuk &amp; keluar dipisah per kepemilikan (Bukit, Alokasi, Tokoplas) · Tarif Rp {BILLING_RATE_PER_ZAK}/zak
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0 no-print">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 min-h-[42px] text-xs font-semibold bg-white/15 hover:bg-white/25 text-white border border-white/25 rounded-lg transition-colors whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Cetak Tagihan</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={groupedRows.length === 0}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[42px] text-xs font-bold bg-yellow-400 text-emerald-950 hover:bg-yellow-300 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Unduh CSV</span>
          </button>
        </div>
      </div>

      {/* 4 Billing Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
        {OUTBOUND_GOODS_OWNERS.map((owner) => {
          const data = sectionsData.byOwner[owner];
          const st = OWNER_STYLES[owner];
          return (
            <div key={owner} className={`p-4 rounded-2xl border ${st.cardBg}`}>
              <div className="flex items-center justify-between gap-2">
                <p className={`text-xs font-bold ${st.cardText}`}>{st.title}</p>
                <span className="text-[11px] font-mono text-slate-600">
                  {formatNumber(data.totalZak)} zak
                </span>
              </div>
              <p className={`mt-1.5 text-xl font-bold font-mono ${st.accentText}`}>
                {formatRupiah(data.billingAmount)}
              </p>
              <p className="mt-1 text-[11px] font-mono text-slate-600">
                Masuk {formatNumber(data.masuk)} + Keluar {formatNumber(data.keluar)} × Rp{' '}
                {BILLING_RATE_PER_ZAK}
              </p>
            </div>
          );
        })}

        <div className="p-4 rounded-2xl bg-emerald-950 border border-emerald-800 text-white shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-emerald-200">Total Semua Tagihan</p>
            <span className="text-[11px] font-mono text-yellow-300 font-semibold">
              {formatNumber(sectionsData.grandTotalZak)} zak
            </span>
          </div>
          <p className="mt-1.5 text-xl font-bold font-mono text-white">
            {formatRupiah(sectionsData.grandBilling)}
          </p>
          <p className="mt-1 text-[11px] font-mono text-emerald-200/80">
            Masuk {formatNumber(sectionsData.grandMasuk)} + Keluar{' '}
            {formatNumber(sectionsData.grandKeluar)} × Rp {BILLING_RATE_PER_ZAK}
          </p>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-xs no-print">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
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
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg max-w-full overflow-x-auto">
              {(['ALL', ...OUTBOUND_GOODS_OWNERS] as const).map((ow) => (
                <button
                  key={ow}
                  type="button"
                  onClick={() => setOwnerFilter(ow)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    ownerFilter === ow
                      ? 'bg-emerald-700 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {ow === 'ALL' ? 'Semua (Terpisah)' : ow}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-auto sm:min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari Sage, No DO, Barang, Kerani..."
                className="w-full pl-8 pr-8 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-emerald-600"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  aria-label="Hapus pencarian"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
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

        <p className="text-[11px] text-slate-500">
          Isi <strong>Jam Mulai</strong>, <strong>Jam Selesai</strong>, <strong>Lama Waktu</strong> (otomatis terhitung dari selisih jam), dan <strong>Kerani</strong> langsung pada baris tabel — otomatis tersimpan saat berpindah kolom atau tekan Enter.
        </p>
      </div>

      {errorMsg && (
        <div className="p-3.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl">
          {errorMsg}
        </div>
      )}

      {/* Separated Sections per Kepemilikan Barang */}
      <div className="space-y-6">
        {visibleOwners.map((owner) => {
          const d = sectionsData.byOwner[owner];
          return renderRecapTable(d.rows, owner, d.masuk, d.keluar, d.totalZak, d.billingAmount);
        })}

        {ownerFilter === 'ALL' &&
          sectionsData.unassigned.length > 0 &&
          renderRecapTable(sectionsData.unassigned, null, 0, 0, 0, 0)}
      </div>
    </div>
  );
}
