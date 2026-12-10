import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  BookMarked,
  BookOpenText,
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  FileSpreadsheet,
  LayoutDashboard,
  Map as MapIcon,
  Menu,
  ReceiptText,
  ScanSearch,
  Tags,
  UserRound,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { DashboardView } from './components/DashboardView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { InboundPageView } from './components/InboundPageView';
import { InventoryFifoView } from './components/InventoryFifoView';
import { KartuStokView } from './components/KartuStokView';
import { MasterLotView } from './components/MasterLotView';
import { MasterSkuView } from './components/MasterSkuView';
import { OutboundPageView } from './components/OutboundPageView';
import { ReportsView } from './components/ReportsView';
import { RincianRekapView } from './components/RincianRekapView';
import { StokOpnameView } from './components/StokOpnameView';
import { TrackingView } from './components/TrackingView';
import { TransactionEditModal } from './components/TransactionEditModal';
import { ProductModal, TransferModal } from './components/TransactionModals';
import { WarehouseMapView } from './components/WarehouseMapView';
import { db, handleFirestoreError, OperationType, WORKSPACE_OWNER_ID } from './firebase';
import { deleteProduct, resetAllTransactions, seedDemoData } from './services/wmsService';
import {
  TOTAL_RACK_COUNT,
  WAREHOUSE_DEFINITIONS,
  type BillingRecap,
  type LocationCapacity,
  type Movement,
  type NavSection,
  type Product,
  type StockBatch,
  type WarehouseCode,
} from './types/wms';
import { computeFifoRanks, getSlotStatus } from './utils/fifo';

interface NavItemDef {
  id: NavSection;
  label: string;
  icon: typeof LayoutDashboard;
  group: 'Operasional' | 'Transaksi' | 'Data & Laporan';
  accent?: 'emerald' | 'rose' | 'indigo' | 'teal' | 'amber' | 'blue' | 'cyan';
}

const NAV_ITEMS: NavItemDef[] = [
  { id: 'warehouses', label: 'Denah Lokasi', icon: MapIcon, group: 'Operasional' },
  { id: 'dashboard', label: 'Stok Gudang', icon: LayoutDashboard, group: 'Operasional' },
  {
    id: 'inbound',
    label: 'Barang Masuk',
    icon: ArrowDownToLine,
    group: 'Transaksi',
    accent: 'emerald',
  },
  {
    id: 'outbound',
    label: 'Barang Keluar',
    icon: ArrowUpFromLine,
    group: 'Transaksi',
    accent: 'rose',
  },
  {
    id: 'master-sku',
    label: 'Master SKU',
    icon: BookMarked,
    group: 'Data & Laporan',
    accent: 'indigo',
  },
  {
    id: 'master-lot',
    label: 'Master Lot',
    icon: Tags,
    group: 'Data & Laporan',
    accent: 'cyan',
  },
  { id: 'inventory', label: 'Stok & FIFO', icon: Boxes, group: 'Data & Laporan' },
  {
    id: 'kartu-stok',
    label: 'Kartu Stok',
    icon: BookOpenText,
    group: 'Data & Laporan',
    accent: 'teal',
  },
  {
    id: 'stok-opname',
    label: 'Stok Opname',
    icon: ClipboardCheck,
    group: 'Data & Laporan',
    accent: 'amber',
  },
  {
    id: 'rincian-rekap',
    label: 'Rincian Rekap',
    icon: ReceiptText,
    group: 'Data & Laporan',
    accent: 'blue',
  },
  { id: 'tracking', label: 'Lacak Barang', icon: ScanSearch, group: 'Data & Laporan' },
  { id: 'reports', label: 'Laporan', icon: FileSpreadsheet, group: 'Data & Laporan' },
];

const NAV_GROUPS: NavItemDef['group'][] = ['Operasional', 'Transaksi', 'Data & Laporan'];

const OPERATOR_STORAGE_KEY = 'gudangflow_operator_name';

function BrandMark() {
  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0">
      <svg
        width="28"
        height="28"
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect width="28" height="28" rx="8" fill="#2563EB" />
        <path
          d="M8.5 11.2L14 8L19.5 11.2V16.8L14 20L8.5 16.8V11.2Z"
          stroke="white"
          strokeWidth="1.9"
          strokeLinejoin="round"
        />
        <path
          d="M8.5 11.2L14 14.4L19.5 11.2M14 14.4V20"
          stroke="white"
          strokeWidth="1.9"
          strokeLinejoin="round"
        />
      </svg>
      <span className="font-display text-[17px] font-semibold tracking-tight text-white">
        BM Semarang
      </span>
    </span>
  );
}

function getNavButtonClasses(item: NavItemDef, active: boolean): string {
  if (item.accent === 'emerald') {
    return active
      ? 'bg-emerald-500 text-white font-semibold shadow-sm'
      : 'bg-emerald-500/12 text-emerald-300 border border-emerald-500/25 font-semibold hover:bg-emerald-500/22 hover:text-emerald-200';
  }
  if (item.accent === 'rose') {
    return active
      ? 'bg-rose-500 text-white font-semibold shadow-sm'
      : 'bg-rose-500/12 text-rose-300 border border-rose-500/25 font-semibold hover:bg-rose-500/22 hover:text-rose-200';
  }
  if (item.accent === 'indigo') {
    return active
      ? 'bg-indigo-500 text-white font-semibold shadow-sm'
      : 'bg-indigo-500/12 text-indigo-300 border border-indigo-500/25 font-semibold hover:bg-indigo-500/22 hover:text-indigo-200';
  }
  if (item.accent === 'teal') {
    return active
      ? 'bg-teal-500 text-white font-semibold shadow-sm'
      : 'bg-teal-500/12 text-teal-300 border border-teal-500/25 font-semibold hover:bg-teal-500/22 hover:text-teal-200';
  }
  if (item.accent === 'amber') {
    return active
      ? 'bg-amber-500 text-white font-semibold shadow-sm'
      : 'bg-amber-500/12 text-amber-300 border border-amber-500/25 font-semibold hover:bg-amber-500/22 hover:text-amber-200';
  }
  if (item.accent === 'blue') {
    return active
      ? 'bg-blue-600 text-white font-semibold shadow-sm'
      : 'bg-blue-500/12 text-blue-300 border border-blue-500/25 font-semibold hover:bg-blue-500/22 hover:text-blue-200';
  }
  if (item.accent === 'cyan') {
    return active
      ? 'bg-cyan-600 text-white font-semibold shadow-sm'
      : 'bg-cyan-500/12 text-cyan-300 border border-cyan-500/25 font-semibold hover:bg-cyan-500/22 hover:text-cyan-200';
  }
  return active
    ? 'bg-white/12 text-white font-semibold'
    : 'text-slate-300/85 font-medium hover:bg-white/6 hover:text-white';
}

function getNavIconClasses(item: NavItemDef, active: boolean): string {
  if (item.accent === 'emerald') {
    return active ? 'text-white' : 'text-emerald-400';
  }
  if (item.accent === 'rose') {
    return active ? 'text-white' : 'text-rose-400';
  }
  if (item.accent === 'indigo') {
    return active ? 'text-white' : 'text-indigo-400';
  }
  if (item.accent === 'teal') {
    return active ? 'text-white' : 'text-teal-400';
  }
  if (item.accent === 'amber') {
    return active ? 'text-white' : 'text-amber-400';
  }
  if (item.accent === 'blue') {
    return active ? 'text-white' : 'text-blue-400';
  }
  if (item.accent === 'cyan') {
    return active ? 'text-white' : 'text-cyan-400';
  }
  return active ? 'text-blue-400' : 'text-slate-400';
}

function WmsWorkspace() {
  const [section, setSection] = useState<NavSection>('warehouses');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [operatorName, setOperatorName] = useState<string>(() => {
    try {
      return window.localStorage.getItem(OPERATOR_STORAGE_KEY) || 'Operator Gudang';
    } catch {
      return 'Operator Gudang';
    }
  });
  const [editingOperator, setEditingOperator] = useState(false);

  const [products, setProducts] = useState<Product[]>([]);
  const [batches, setBatches] = useState<StockBatch[]>([]);
  const [movements, setMovements] = useState<Movement[]>([]);
  const [billingRecaps, setBillingRecaps] = useState<BillingRecap[]>([]);
  const [locationCapacities, setLocationCapacities] = useState<LocationCapacity[]>([]);
  const [loadedFlags, setLoadedFlags] = useState({ p: false, b: false, m: false });
  const [firestoreError, setFirestoreError] = useState<Error | null>(null);

  const [seeding, setSeeding] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [trackingQuery, setTrackingQuery] = useState('');

  // Pre-selected context when jumping to dedicated Inbound / Outbound pages
  const [inboundDefaultRack, setInboundDefaultRack] = useState<string | undefined>(undefined);
  const [inboundDefaultProduct, setInboundDefaultProduct] = useState<string | undefined>(undefined);
  const [outboundDefaultProduct, setOutboundDefaultProduct] = useState<string | undefined>(
    undefined
  );

  // Dialog states
  const [transferState, setTransferState] = useState<{
    batch: StockBatch;
    defaultTargetZone?: WarehouseCode;
  } | null>(null);
  const [editingMovement, setEditingMovement] = useState<Movement | null>(null);
  const [productModalState, setProductModalState] = useState<{
    open: boolean;
    product?: Product;
  }>({ open: false });
  const [confirmDeleteProduct, setConfirmDeleteProduct] = useState<Product | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [confirmResetTransactions, setConfirmResetTransactions] = useState(false);
  const [resettingTx, setResettingTx] = useState(false);

  const effectiveOperator = operatorName.trim() || 'Operator Gudang';

  if (firestoreError) {
    throw firestoreError;
  }

  useEffect(() => {
    const qProducts = query(
      collection(db, 'products'),
      where('ownerId', '==', WORKSPACE_OWNER_ID),
      limit(300)
    );
    const unsubProducts = onSnapshot(
      qProducts,
      (snap) => {
        const list: Product[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Product, 'id'>),
        }));
        setProducts(list.sort((a, b) => a.sku.localeCompare(b.sku)));
        setLoadedFlags((prev) => ({ ...prev, p: true }));
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'products');
        } catch (wrapped) {
          setFirestoreError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    );

    const qBatches = query(
      collection(db, 'stockBatches'),
      where('ownerId', '==', WORKSPACE_OWNER_ID),
      limit(500)
    );
    const unsubBatches = onSnapshot(
      qBatches,
      (snap) => {
        const list: StockBatch[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<StockBatch, 'id'>),
        }));
        setBatches(list);
        setLoadedFlags((prev) => ({ ...prev, b: true }));
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'stockBatches');
        } catch (wrapped) {
          setFirestoreError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    );

    const qMovements = query(
      collection(db, 'movements'),
      where('ownerId', '==', WORKSPACE_OWNER_ID),
      limit(500)
    );
    const unsubMovements = onSnapshot(
      qMovements,
      (snap) => {
        const list: Movement[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Movement, 'id'>),
        }));
        setMovements(list.sort((a, b) => b.occurredAtMs - a.occurredAtMs));
        setLoadedFlags((prev) => ({ ...prev, m: true }));
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'movements');
        } catch (wrapped) {
          setFirestoreError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    );

    const qBillingRecaps = query(
      collection(db, 'billingRecaps'),
      where('ownerId', '==', WORKSPACE_OWNER_ID),
      limit(500)
    );
    const unsubBillingRecaps = onSnapshot(
      qBillingRecaps,
      (snap) => {
        const list: BillingRecap[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<BillingRecap, 'id'>),
        }));
        setBillingRecaps(list);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'billingRecaps');
        } catch (wrapped) {
          setFirestoreError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    );

    const qLocationCapacities = query(
      collection(db, 'locationCapacities'),
      where('ownerId', '==', WORKSPACE_OWNER_ID),
      limit(200)
    );
    const unsubLocationCapacities = onSnapshot(
      qLocationCapacities,
      (snap) => {
        const list: LocationCapacity[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<LocationCapacity, 'id'>),
        }));
        setLocationCapacities(list);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'locationCapacities');
        } catch (wrapped) {
          setFirestoreError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    );

    return () => {
      unsubProducts();
      unsubBatches();
      unsubMovements();
      unsubBillingRecaps();
      unsubLocationCapacities();
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(t);
  }, [toast]);

  const saveOperatorName = (val: string) => {
    const cleaned = val.trim().slice(0, 60) || 'Operator Gudang';
    setOperatorName(cleaned);
    try {
      window.localStorage.setItem(OPERATOR_STORAGE_KEY, cleaned);
    } catch {
      // ignore storage errors
    }
    setEditingOperator(false);
  };

  const loading = !(loadedFlags.p && loadedFlags.b && loadedFlags.m);
  const fifoRanks = useMemo(() => computeFifoRanks(batches), [batches]);
  const existingSkus = useMemo(() => products.map((p) => p.sku.toUpperCase()), [products]);

  const occupancySummary = useMemo(() => {
    const byRack = new Map<string, StockBatch[]>();
    for (const b of batches) {
      if (b.status !== 'active' || b.remainingQty <= 0) continue;
      const list = byRack.get(b.rackCode) ?? [];
      list.push(b);
      byRack.set(b.rackCode, list);
    }
    const capByRack = new Map<string, LocationCapacity>();
    for (const c of locationCapacities) {
      capByRack.set(c.rackCode, c);
    }
    let empty = 0;
    let partial = 0;
    let full = 0;
    for (const def of WAREHOUSE_DEFINITIONS) {
      for (const r of def.racks) {
        const st = getSlotStatus(byRack.get(r) ?? [], capByRack.get(r));
        if (st.status === 'empty') empty += 1;
        else if (st.status === 'partial') partial += 1;
        else full += 1;
      }
    }
    return { empty, partial, full, occupied: partial + full };
  }, [batches, locationCapacities]);

  const showToast = (msg: string) => setToast(msg);

  const handleSeedDemo = async () => {
    if (seeding || products.length > 0) return;
    setSeeding(true);
    try {
      await seedDemoData(WORKSPACE_OWNER_ID, effectiveOperator);
      showToast('Data contoh berhasil dimuat (2 SKU, 5 batch di A, B, Karantina & Perbaikan).');
    } catch (err) {
      setFirestoreError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setSeeding(false);
    }
  };

  const handleConfirmDeleteSku = async () => {
    if (!confirmDeleteProduct) return;
    setDeleting(true);
    try {
      await deleteProduct(confirmDeleteProduct.id);
      showToast(`SKU ${confirmDeleteProduct.sku} berhasil dihapus.`);
      setConfirmDeleteProduct(null);
    } catch (err) {
      setFirestoreError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setDeleting(false);
    }
  };

  const handleConfirmResetTransactions = async () => {
    setResettingTx(true);
    try {
      const res = await resetAllTransactions(WORKSPACE_OWNER_ID);
      showToast(
        `Semua transaksi direset (${res.deletedMovements} riwayat, ${res.deletedBatches} batch stok). Master SKU tetap tersimpan.`
      );
      setConfirmResetTransactions(false);
    } catch (err) {
      setFirestoreError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setResettingTx(false);
    }
  };

  const openInbound = (rackCode?: string, productId?: string) => {
    setInboundDefaultRack(rackCode);
    setInboundDefaultProduct(productId);
    setSection('inbound');
    setMobileNavOpen(false);
  };

  const openOutbound = (productId?: string) => {
    setOutboundDefaultProduct(productId);
    setSection('outbound');
    setMobileNavOpen(false);
  };

  const handleTrackBatch = (queryText: string) => {
    setTrackingQuery(queryText);
    setSection('tracking');
    setMobileNavOpen(false);
  };

  const currentNavLabel = NAV_ITEMS.find((n) => n.id === section)?.label ?? 'Denah Lokasi';

  const renderSidebarNav = (closeMobile?: boolean) => (
    <nav className="flex-1 px-3 py-4 space-y-5 overflow-y-auto">
      {NAV_GROUPS.map((group) => {
        const items = NAV_ITEMS.filter((i) => i.group === group);
        return (
          <div key={group} className="space-y-1">
            <p className="px-3 pb-1 text-[11px] font-medium text-slate-400/80">{group}</p>
            {items.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id === 'inbound') setInboundDefaultRack(undefined);
                    if (item.id === 'outbound') setOutboundDefaultProduct(undefined);
                    setSection(item.id);
                    if (closeMobile) setMobileNavOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm rounded-xl transition-all text-left whitespace-nowrap ${getNavButtonClasses(
                    item,
                    active
                  )}`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${getNavIconClasses(item, active)}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen bg-[#f1f5f9] flex">
      {/* Executive Dark Midnight Slate Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 bg-slate-950 text-slate-100 shrink-0 sticky top-0 h-screen border-r border-slate-800/80 no-print">
        <div className="h-16 px-5 flex items-center border-b border-white/10">
          <BrandMark />
        </div>

        {renderSidebarNav(false)}

        <div className="p-4 border-t border-white/10 space-y-3.5">
          {/* Stacked Color-Coded Pallet Bar */}
          <div className="p-3 rounded-xl bg-white/5 border border-white/8 space-y-2">
            <div className="flex items-center justify-between text-xs tabular-nums">
              <span className="text-slate-300 font-medium">Okupansi Pallet</span>
              <span className="font-mono font-semibold text-white">
                {occupancySummary.occupied}/{TOTAL_RACK_COUNT}
              </span>
            </div>
            <div className="h-2 w-full bg-emerald-500/35 rounded-full overflow-hidden flex">
              <div
                className="h-full bg-rose-500 transition-all"
                style={{ width: `${(occupancySummary.full / TOTAL_RACK_COUNT) * 100}%` }}
                title={`Full: ${occupancySummary.full}`}
              />
              <div
                className="h-full bg-amber-400 transition-all"
                style={{ width: `${(occupancySummary.partial / TOTAL_RACK_COUNT) * 100}%` }}
                title={`Sebagian: ${occupancySummary.partial}`}
              />
              <div
                className="h-full bg-emerald-500 transition-all"
                style={{ width: `${(occupancySummary.empty / TOTAL_RACK_COUNT) * 100}%` }}
                title={`Kosong: ${occupancySummary.empty}`}
              />
            </div>
            <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-400">
              <span className="text-emerald-400">{occupancySummary.empty} Ksg</span>
              <span className="text-amber-300">{occupancySummary.partial} Sbg</span>
              <span className="text-rose-400">{occupancySummary.full} Full</span>
            </div>
          </div>

          {/* Operator Profile */}
          <div>
            {editingOperator ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  saveOperatorName(operatorName);
                }}
              >
                <input
                  type="text"
                  autoFocus
                  value={operatorName}
                  onChange={(e) => setOperatorName(e.target.value)}
                  onBlur={() => saveOperatorName(operatorName)}
                  maxLength={60}
                  placeholder="Nama operator"
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-900 text-white border border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setEditingOperator(true)}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-white/6 transition-colors text-left"
                title="Klik untuk ubah nama operator"
              >
                <span className="w-8 h-8 rounded-lg bg-white/10 text-slate-200 flex items-center justify-center shrink-0">
                  <UserRound className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white truncate">{effectiveOperator}</p>
                  <p className="text-[11px] text-slate-400">Ubah nama operator</p>
                </div>
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Mobile Dark Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-[1px]"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative w-64 max-w-[82vw] bg-slate-950 text-slate-100 border-r border-slate-800 flex flex-col h-full">
            <div className="h-16 px-5 flex items-center justify-between border-b border-white/10">
              <BrandMark />
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-white/10"
                aria-label="Tutup menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {renderSidebarNav(true)}
            <div className="p-4 border-t border-white/10">
              <label className="block space-y-1">
                <span className="text-[11px] text-slate-400">Nama Operator</span>
                <input
                  type="text"
                  value={operatorName}
                  onChange={(e) => setOperatorName(e.target.value)}
                  onBlur={() => saveOperatorName(operatorName)}
                  maxLength={60}
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-900 text-white border border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </label>
            </div>
          </aside>
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Crisp Top Header with Colored Quick Actions */}
        <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur-xs border-b border-slate-200/90 px-4 sm:px-6 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-100"
              aria-label="Buka navigasi"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-slate-400 hidden sm:inline whitespace-nowrap">BM Semarang</span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <span className="font-bold text-slate-900 truncate">{currentNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => openInbound()}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 ${
                section === 'inbound'
                  ? 'bg-emerald-700 text-white ring-2 ring-emerald-500/30'
                  : 'bg-emerald-600 text-white hover:bg-emerald-700'
              }`}
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
              <span>Barang Masuk</span>
            </button>
            <button
              type="button"
              onClick={() => openOutbound()}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 ${
                section === 'outbound'
                  ? 'bg-rose-700 text-white ring-2 ring-rose-500/30'
                  : 'bg-rose-600 text-white hover:bg-rose-700'
              }`}
            >
              <ArrowUpFromLine className="w-3.5 h-3.5" />
              <span>Barang Keluar</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1400px] w-full mx-auto">
          {section === 'warehouses' && (
            <WarehouseMapView
              ownerId={WORKSPACE_OWNER_ID}
              products={products}
              batches={batches}
              locationCapacities={locationCapacities}
              fifoRanks={fifoRanks}
              isEmpty={!loading && products.length === 0 && batches.length === 0}
              seeding={seeding}
              onSeedDemo={handleSeedDemo}
              onSuccess={showToast}
              onInboundToRack={(rack) => openInbound(rack)}
              onOutboundForProduct={(pid) => openOutbound(pid)}
              onTransferBatch={(batch, defaultTargetZone) =>
                setTransferState({ batch, defaultTargetZone })
              }
              onTrackBatch={handleTrackBatch}
            />
          )}

          {section === 'dashboard' && (
            <DashboardView
              products={products}
              batches={batches}
              movements={movements}
              loading={loading}
              seeding={seeding}
              onSeedDemo={handleSeedDemo}
              onNavigate={setSection}
              onOpenInbound={() => openInbound()}
              onOpenOutbound={(pid) => openOutbound(pid)}
              onTrackBatch={handleTrackBatch}
            />
          )}

          {section === 'inbound' && (
            <InboundPageView
              ownerId={WORKSPACE_OWNER_ID}
              operatorName={effectiveOperator}
              products={products}
              batches={batches}
              movements={movements}
              locationCapacities={locationCapacities}
              existingSkus={existingSkus}
              defaultRackCode={inboundDefaultRack}
              defaultProductId={inboundDefaultProduct}
              onSuccess={showToast}
              onOpenMap={() => setSection('warehouses')}
              onOpenMasterSku={() => setSection('master-sku')}
              onTrackBatch={handleTrackBatch}
              onEditTransaction={(mov) => setEditingMovement(mov)}
            />
          )}

          {section === 'outbound' && (
            <OutboundPageView
              ownerId={WORKSPACE_OWNER_ID}
              operatorName={effectiveOperator}
              products={products}
              batches={batches}
              movements={movements}
              defaultProductId={outboundDefaultProduct}
              onSuccess={showToast}
              onOpenInbound={() => openInbound()}
              onOpenMap={() => setSection('warehouses')}
              onTrackBatch={handleTrackBatch}
              onEditTransaction={(mov) => setEditingMovement(mov)}
            />
          )}

          {section === 'master-sku' && (
            <MasterSkuView
              ownerId={WORKSPACE_OWNER_ID}
              products={products}
              batches={batches}
              onSuccess={showToast}
              onRequestDelete={(prod) => setConfirmDeleteProduct(prod)}
              onQuickInbound={(pid) => openInbound(undefined, pid)}
            />
          )}

          {section === 'master-lot' && (
            <MasterLotView
              products={products}
              batches={batches}
              movements={movements}
              onTrackBatch={handleTrackBatch}
              onOpenInbound={() => openInbound()}
            />
          )}

          {section === 'inventory' && (
            <InventoryFifoView
              products={products}
              batches={batches}
              fifoRanks={fifoRanks}
              onOpenProductModal={(prod) => setProductModalState({ open: true, product: prod })}
              onDeleteProduct={(prod) => setConfirmDeleteProduct(prod)}
              onOpenOutbound={(pid) => openOutbound(pid)}
              onTransferBatch={(batch) => setTransferState({ batch })}
              onTrackBatch={handleTrackBatch}
            />
          )}

          {section === 'kartu-stok' && (
            <KartuStokView
              products={products}
              batches={batches}
              movements={movements}
              onTrackBatch={handleTrackBatch}
            />
          )}

          {section === 'stok-opname' && (
            <StokOpnameView
              ownerId={WORKSPACE_OWNER_ID}
              operatorName={effectiveOperator}
              batches={batches}
              movements={movements}
              onSuccess={showToast}
            />
          )}

          {section === 'rincian-rekap' && (
            <RincianRekapView
              ownerId={WORKSPACE_OWNER_ID}
              movements={movements}
              billingRecaps={billingRecaps}
              onSuccess={showToast}
            />
          )}

          {section === 'tracking' && (
            <TrackingView
              batches={batches}
              movements={movements}
              fifoRanks={fifoRanks}
              initialQuery={trackingQuery}
              onOutboundForProduct={(pid) => openOutbound(pid)}
              onTransferBatch={(batch) => setTransferState({ batch })}
            />
          )}

          {section === 'reports' && (
            <ReportsView
              movements={movements}
              batches={batches}
              hasTransactions={
                movements.length > 0 || batches.length > 0 || billingRecaps.length > 0
              }
              onTrackBatch={handleTrackBatch}
              onEditTransaction={(mov) => setEditingMovement(mov)}
              onRequestResetTransactions={() => setConfirmResetTransactions(true)}
            />
          )}
        </main>
      </div>

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 max-w-md bg-slate-900 text-white px-4 py-3 rounded-xl flex items-center gap-2.5 text-sm shadow-lg no-print">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toast}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="ml-2 text-slate-400 hover:text-white"
            aria-label="Tutup notifikasi"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Utility Modals */}
      {productModalState.open && (
        <ProductModal
          ownerId={WORKSPACE_OWNER_ID}
          product={productModalState.product}
          existingSkus={existingSkus}
          onClose={() => setProductModalState({ open: false })}
          onSuccess={showToast}
        />
      )}

      {transferState && (
        <TransferModal
          ownerId={WORKSPACE_OWNER_ID}
          operatorName={effectiveOperator}
          batch={transferState.batch}
          defaultTargetZone={transferState.defaultTargetZone}
          onClose={() => setTransferState(null)}
          onSuccess={showToast}
        />
      )}

      {editingMovement && (
        <TransactionEditModal
          ownerId={WORKSPACE_OWNER_ID}
          operatorName={effectiveOperator}
          movement={editingMovement}
          products={products}
          batches={batches}
          movements={movements}
          onClose={() => setEditingMovement(null)}
          onSuccess={showToast}
        />
      )}

      {confirmDeleteProduct && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-xl">
            <h2 className="text-base font-bold text-slate-900">Hapus Master SKU?</h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              SKU <strong className="font-mono text-slate-900">{confirmDeleteProduct.sku}</strong> (
              {confirmDeleteProduct.name}) akan dihapus dari katalog. Riwayat laporan transaksi yang sudah tercatat tetap tersimpan.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteProduct(null)}
                className="px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-xl"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteSku}
                disabled={deleting}
                className="px-3.5 py-2 text-sm font-semibold bg-rose-600 text-white rounded-xl hover:bg-rose-700 disabled:opacity-60"
              >
                {deleting ? 'Menghapus...' : 'Ya, Hapus'}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmResetTransactions && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl">
            <h2 className="text-base font-bold text-slate-900">
              Reset Semua Transaksi Masuk &amp; Keluar?
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Seluruh data transaksi barang masuk, barang keluar, transfer lokasi, batch stok di
              denah, dan catatan rincian rekap akan dihapus permanen. Data{' '}
              <strong className="text-slate-900">Master SKU</strong> tetap aman dan tidak dihapus.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmResetTransactions(false)}
                disabled={resettingTx}
                className="px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-xl disabled:opacity-60"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmResetTransactions}
                disabled={resettingTx}
                className="px-3.5 py-2 text-sm font-semibold bg-rose-600 text-white rounded-xl hover:bg-rose-700 disabled:opacity-60"
              >
                {resettingTx ? 'Mereset...' : 'Ya, Reset Semua Transaksi'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <WmsWorkspace />
    </ErrorBoundary>
  );
}
