import { Check, ChevronDown, Search, X } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';

export interface ProductComboboxOption {
  id: string;
  sku: string;
  name: string;
  grade?: string;
  subtitle?: string;
  badge?: string;
}

interface ProductSearchComboboxProps {
  options: ProductComboboxOption[];
  value: string;
  onChange: (id: string) => void;
  accent?: 'emerald' | 'rose';
  placeholder?: string;
  emptyText?: string;
}

export function ProductSearchCombobox({
  options,
  value,
  onChange,
  accent = 'emerald',
  placeholder = 'Ketik kode SKU, nama bahan, atau pemasok...',
  emptyText = 'Bahan tidak ditemukan.',
}: ProductSearchComboboxProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selected = useMemo(() => options.find((o) => o.id === value) ?? null, [options, value]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIndex, setHighlightIndex] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.sku.toLowerCase().includes(q) ||
        o.name.toLowerCase().includes(q) ||
        (o.grade && o.grade.toLowerCase().includes(q)) ||
        (o.subtitle && o.subtitle.toLowerCase().includes(q))
    );
  }, [options, query]);

  useEffect(() => {
    setHighlightIndex(0);
  }, [query, open]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelect = (opt: ProductComboboxOption) => {
    onChange(opt.id);
    setOpen(false);
    setQuery('');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'Enter')) {
      setOpen(true);
      return;
    }
    if (!open) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === 'Enter') {
      if (filtered[highlightIndex]) {
        e.preventDefault();
        handleSelect(filtered[highlightIndex]);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      setQuery('');
      inputRef.current?.blur();
    }
  };

  const focusRing =
    accent === 'rose'
      ? 'focus:border-rose-600 focus:ring-2 focus:ring-rose-100'
      : 'focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100';

  const activeItemBg =
    accent === 'rose' ? 'bg-rose-50 text-rose-950' : 'bg-emerald-50 text-emerald-950';

  const activeCheckTone = accent === 'rose' ? 'text-rose-600' : 'text-emerald-600';
  const skuTone = accent === 'rose' ? 'text-rose-700' : 'text-emerald-700';

  const displayValue = open
    ? query
    : selected
    ? `${selected.sku} — ${selected.name}`
    : '';

  return (
    <div ref={containerRef} className="relative">
      <div className="relative flex items-center">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          value={displayValue}
          onFocus={() => {
            setOpen(true);
            setQuery('');
          }}
          onChange={(e) => {
            if (!open) setOpen(true);
            setQuery(e.target.value);
          }}
          onKeyDown={handleKeyDown}
          placeholder={
            open && selected ? `Terpilih: ${selected.sku} — ${selected.name}` : placeholder
          }
          className={`w-full pl-10 pr-16 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white transition-all ${focusRing} ${
            !open && selected ? 'font-medium text-slate-900' : 'text-slate-900'
          }`}
        />

        <div className="absolute right-2 flex items-center gap-0.5">
          {open && query && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
              title="Hapus ketikan"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (open) {
                setOpen(false);
                setQuery('');
              } else {
                setOpen(true);
                setQuery('');
                inputRef.current?.focus();
              }
            }}
            className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
            aria-label="Buka daftar bahan"
          >
            <ChevronDown
              className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`}
            />
          </button>
        </div>
      </div>

      {open && (
        <div
          role="listbox"
          className="absolute z-40 mt-1.5 w-full max-h-64 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-lg py-1"
        >
          {filtered.length === 0 ? (
            <p className="px-4 py-5 text-center text-xs text-slate-500">{emptyText}</p>
          ) : (
            filtered.map((opt, idx) => {
              const isSelected = opt.id === value;
              const isHighlighted = idx === highlightIndex;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setHighlightIndex(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleSelect(opt);
                  }}
                  className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 transition-colors ${
                    isHighlighted
                      ? activeItemBg
                      : isSelected
                      ? 'bg-slate-50 text-slate-900'
                      : 'text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`font-mono text-xs font-bold shrink-0 ${skuTone}`}>
                        {opt.sku}
                      </span>
                      <span className="text-sm font-medium truncate">{opt.name}</span>
                      {opt.grade && (
                        <span className="shrink-0 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                          {opt.grade}
                        </span>
                      )}
                    </div>
                    {opt.subtitle && (
                      <p className="text-[11px] text-slate-500 truncate mt-0.5">{opt.subtitle}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {opt.badge && (
                      <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                        {opt.badge}
                      </span>
                    )}
                    {isSelected && <Check className={`w-4 h-4 ${activeCheckTone}`} />}
                  </div>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
