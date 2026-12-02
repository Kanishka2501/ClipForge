import { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { ArrowRight, Compass, FileSearch, Layers, TrendingUp } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';

export function AuthGate() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGoogleLogin = async () => {
    setLoading(true);
    setError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in failed. Please try again.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#080A0F] text-slate-100 flex flex-col justify-between p-6 md:p-12">
      <header className="max-w-6xl w-full mx-auto flex items-center justify-between gap-8 py-2 border-b border-white/[0.08]">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <div className="w-7 h-7 rounded-md bg-blue-600 flex items-center justify-center text-white font-display font-bold text-sm">
            CF
          </div>
          <span className="font-display text-lg font-bold tracking-tight text-white">
            CLIPFORGE
          </span>
        </div>
        <button
          type="button"
          onClick={handleGoogleLogin}
          disabled={loading}
          className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white transition-colors whitespace-nowrap shrink-0"
        >
          {loading ? 'Connecting...' : 'Sign In'}
        </button>
      </header>

      <main className="max-w-6xl w-full mx-auto my-12 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
        <div className="lg:col-span-7 space-y-6">
          <p className="text-xs font-medium tracking-wider text-blue-400">
            AI Campaign Discovery &amp; Intelligence
          </p>
          <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-white leading-[1.12] [text-wrap:balance]">
            Find better campaigns. Spend less time searching. Earn smarter.
          </h1>
          <p className="text-base text-slate-400 max-w-2xl leading-relaxed">
            Consolidate public campaign discovery, URL and document rule extraction, personalized opportunity scoring, side-by-side comparisons, and realized earnings analytics in one workspace built for multi-niche video editors.
          </p>

          {error && (
            <div className="p-3.5 rounded-lg bg-rose-950/50 border border-rose-500/30 text-sm text-rose-300">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-4 pt-2">
            <button
              type="button"
              onClick={handleGoogleLogin}
              disabled={loading}
              className="inline-flex items-center gap-2.5 px-6 py-3 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white transition-colors"
            >
              <span>{loading ? 'Signing in with Google...' : 'Continue with Google'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <span className="text-xs text-slate-500">
              Cloud Firestore persistence · Private workspace per account
            </span>
          </div>
        </div>

        <div className="lg:col-span-5 bg-[#10131C] border border-white/[0.08] rounded-xl p-6 space-y-5">
          <div className="space-y-1 border-b border-white/[0.08] pb-4">
            <h2 className="font-display text-base font-semibold text-white">
              Editor Workflow Modules
            </h2>
            <p className="text-xs text-slate-400">
              Platform-agnostic discovery and structured rule intelligence.
            </p>
          </div>

          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <Compass className="w-4 h-4 text-blue-400 mt-0.5 shrink-0" />
              <div>
                <p className="text-sm font-medium text-slate-200">Grounded Web Discovery</p>
                <p className="text-xs text-slate-400">
                  Multi-query public search across your niches and custom directory sources with duplicate filtering.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <FileSearch className="w-4 h-4 text-violet-400 mt-0.5 shrink-0" />
              <div>
                <p className="text-sm font-medium text-slate-200">Universal Importer &amp; Analyzer</p>
                <p className="text-xs text-slate-400">
                  Extract RPMs, budgets, copyright restrictions, deadlines, and risk verdicts from URLs, text, screenshots, or PDFs.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Layers className="w-4 h-4 text-blue-400 mt-0.5 shrink-0" />
              <div>
                <p className="text-sm font-medium text-slate-200">Match Engine &amp; Comparison</p>
                <p className="text-xs text-slate-400">
                  Rank and compare opportunities side-by-side using customizable weights and transparent confidence scores.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <TrendingUp className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
              <div>
                <p className="text-sm font-medium text-slate-200">Realized Earnings Ledger</p>
                <p className="text-xs text-slate-400">
                  Track clip submissions, views, pending payouts, and realized RPM across platforms.
                </p>
              </div>
            </div>
          </div>
        </div>
      </main>

      <footer className="max-w-6xl w-full mx-auto pt-6 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
        <span>CLIPFORGE</span>
        <span>FIND BETTER CAMPAIGNS. SPEND LESS TIME SEARCHING. EARN SMARTER.</span>
      </footer>
    </div>
  );
}
