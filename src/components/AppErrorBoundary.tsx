import React from 'react';

interface AppErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    const message =
      error instanceof Error && error.message
        ? error.message
        : 'Si è verificato un errore imprevisto durante il caricamento.';
    return { hasError: true, message };
  }

  componentDidCatch(error: unknown) {
    // Keep error visible in dev console without leaving the root blank
    console.error('[Zeno Mail] Rendering error:', error);
  }

  private handleReset = () => {
    this.setState({ hasError: false, message: '' });
  };

  private handleReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-slate-50 p-6 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <h1 className="text-base font-semibold">Errore di visualizzazione</h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
            Zeno Mail ha riscontrato un problema durante il caricamento dell’interfaccia.
          </p>
          {this.state.message && (
            <p className="mt-3 break-words rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 font-mono text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
              {this.state.message}
            </p>
          )}
          <div className="mt-5 flex items-center gap-2.5">
            <button
              type="button"
              onClick={this.handleReset}
              className="rounded-lg bg-[#0F6CBD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0c5ca3]"
            >
              Riprova
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Ricarica pagina
            </button>
          </div>
        </div>
      </div>
    );
  }
}
