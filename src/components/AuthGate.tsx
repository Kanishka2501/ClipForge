import { useEffect, useState } from 'react';
import { getRedirectResult, signInWithPopup, signInWithRedirect } from 'firebase/auth';
import { AlertTriangle, ArrowRight, Compass, FileSearch, Layers, TrendingUp } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';

interface AuthErrorDetails {
  title: string;
  message: string;
  actionHint?: string;
  showRedirectFallback?: boolean;
}

function mapFirebaseAuthError(err: unknown): AuthErrorDetails {
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code || '') : '';
  const host = typeof window !== 'undefined' ? window.location.hostname : '';

  if (code === 'auth/unauthorized-domain') {
    return {
      title: 'Domain Not Authorized for Google Sign-In',
      message: `This deployment domain (${host || 'current host'}) is not yet listed under Authorized Domains in Firebase Authentication.`,
      actionHint: `Project owner step: Open Firebase Console -> Authentication -> Settings -> Authorized domains and add "${host || 'clipforge-pi-five.vercel.app'}".`,
    };
  }
  if (code === 'auth/popup-blocked') {
    return {
      title: 'Sign-In Popup Was Blocked',
      message: 'Your browser blocked the Google Sign-In popup window.',
      actionHint: 'Allow popups for this site or use redirect sign-in below.',
      showRedirectFallback: true,
    };
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return {
      title: 'Sign-In Cancelled',
      message: 'The Google Sign-In window was closed before completing authentication. Try again whenever ready.',
    };
  }
  if (code === 'auth/network-request-failed') {
    return {
      title: 'Network Error',
      message: 'Could not reach Firebase Authentication servers. Check your internet connection or VPN/ad-blocker settings and retry.',
    };
  }
  if (code === 'auth/user-disabled') {
    return {
      title: 'Account Disabled',
      message: 'This account has been disabled in Firebase Authentication.',
    };
  }
  if (code === 'auth/operation-not-allowed') {
    return {
      title: 'Google Provider Disabled',
      message: 'Google Sign-In is not enabled in Firebase Authentication -> Sign-in method.',
    };
  }
  const fallbackMsg = err instanceof Error ? err.message : 'Sign-in failed. Please try again.';
  return {
    title: 'Authentication Failed',
    message: fallbackMsg,
  };
}

export function AuthGate() {
  const [loading, setLoading] = useState(false);
  const [authError, setAuthError] = useState<AuthErrorDetails | null>(null);

  useEffect(() => {
    let active = true;
    getRedirectResult(auth).catch((err) => {
      if (!active) return;
      setAuthError(mapFirebaseAuthError(err));
    });
    return () => {
      active = false;
    };
  }, []);

  const handleGoogleLogin = async () => {
    setLoading(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(mapFirebaseAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleRedirectLogin = async () => {
    setLoading(true);
    setAuthError(null);
    try {
      await signInWithRedirect(auth, googleProvider);
    } catch (err) {
      setAuthError(mapFirebaseAuthError(err));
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

          {authError && (
            <div className="p-4 rounded-xl bg-rose-950/50 border border-rose-500/30 text-xs text-rose-200 space-y-2">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold text-rose-100">{authError.title}</p>
                  <p className="leading-relaxed text-rose-200/90">{authError.message}</p>
                  {authError.actionHint && (
                    <p className="font-mono text-[11px] text-amber-200 bg-black/30 border border-white/10 rounded px-2.5 py-1.5 mt-1">
                      {authError.actionHint}
                    </p>
                  )}
                </div>
              </div>
              {authError.showRedirectFallback && (
                <button
                  type="button"
                  onClick={handleRedirectLogin}
                  disabled={loading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white/10 hover:bg-white/15 text-white transition-colors"
                >
                  Continue with Redirect Sign-In
                </button>
              )}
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
