import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let readable = error.message || 'Terjadi kesalahan yang tidak terduga.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string; path?: string };
      if (parsed?.error) {
        if (parsed.error.includes('Quota exceeded')) {
          readable =
            'Kuota harian database Firestore telah tercapai. Kuota akan direset besok pukul 00.00 Pacific Time.';
        } else if (parsed.error.toLowerCase().includes('permission')) {
          readable = `Akses database ditolak (${parsed.operationType ?? 'read'} pada ${parsed.path ?? 'koleksi'}). Silakan muat ulang atau periksa aturan Firestore.`;
        } else {
          readable = parsed.error;
        }
      }
    } catch {
      // keep raw message
    }
    return { hasError: true, message: readable };
  }

  componentDidCatch(error: Error) {
    console.error('ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#f4f7f2] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-emerald-200 rounded-xl p-6 shadow-sm">
            <h1 className="text-lg font-semibold text-emerald-950">Terjadi Gangguan Koneksi</h1>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 px-4 py-2 text-sm font-bold bg-yellow-400 text-emerald-950 rounded-lg hover:bg-yellow-300 transition-colors"
            >
              Muat Ulang Aplikasi
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
