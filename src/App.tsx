import { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { AlertTriangle, Bell, Compass, Menu, Search, X } from 'lucide-react';
import { auth, extractReadableFirestoreError } from './lib/firebase';
import {
  createNotification,
  createSavedCampaign,
  createSearchHistoryEntry,
  ensureUserDocument,
  markNotificationRead,
  saveDiscoveredCampaign,
  subscribeCampaignAnalyses,
  subscribeCampaignSources,
  subscribeClipPerformance,
  subscribeDiscoveredCampaigns,
  subscribeEarnings,
  subscribeNotifications,
  subscribeSavedCampaigns,
  subscribeSearchHistory,
  subscribeSubmissions,
  subscribeUserPreferences,
} from './lib/firestoreService';
import { discoverPublicCampaigns } from './lib/apiClient';
import type {
  AppSection,
  CampaignAnalysis,
  CampaignSource,
  CampaignSubmission,
  ClipPerformance,
  DiscoveredCampaign,
  EarningRecord,
  NotificationItem,
  SavedCampaign,
  SearchHistoryEntry,
  UserPreferences,
} from './types/clipforge';
import { buildDedupKey, DEFAULT_USER_PREFERENCES } from './utils/scoring';
import { buildDemoSampleCampaigns } from './utils/demoData';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthGate } from './components/AuthGate';
import { Sidebar } from './components/Sidebar';
import { DashboardView } from './components/DashboardView';
import { DiscoveryView } from './components/DiscoveryView';
import { SourcesView } from './components/SourcesView';
import { ImporterView } from './components/ImporterView';
import { WorkspaceView } from './components/WorkspaceView';
import { CompareView } from './components/CompareView';
import { EarningsView } from './components/EarningsView';
import { PreferencesView } from './components/PreferencesView';
import { CampaignDetailModal } from './components/CampaignDetailModal';

function ClipforgeApp() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [activeSection, setActiveSection] = useState<AppSection>('dashboard');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [universalSearch, setUniversalSearch] = useState('');
  const [showNotifications, setShowNotifications] = useState(false);
  const [inspectedCampaignId, setInspectedCampaignId] = useState<string | null>(null);
  const [prefillImport, setPrefillImport] = useState<{
    url: string;
    title: string;
    creator: string;
    tab?: 'url' | 'text' | 'file';
  } | null>(null);
  const [loadingDemo, setLoadingDemo] = useState(false);

  // Firestore synchronized state
  const [preferences, setPreferences] = useState<UserPreferences>({
    userId: '',
    ...DEFAULT_USER_PREFERENCES,
  });
  const [sources, setSources] = useState<CampaignSource[]>([]);
  const [discoveredCampaigns, setDiscoveredCampaigns] = useState<DiscoveredCampaign[]>([]);
  const [savedCampaigns, setSavedCampaigns] = useState<SavedCampaign[]>([]);
  const [analyses, setAnalyses] = useState<CampaignAnalysis[]>([]);
  const [submissions, setSubmissions] = useState<CampaignSubmission[]>([]);
  const [clipPerformance, setClipPerformance] = useState<ClipPerformance[]>([]);
  const [earnings, setEarnings] = useState<EarningRecord[]>([]);
  const [searchHistory, setSearchHistory] = useState<SearchHistoryEntry[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const [syncError, setSyncError] = useState<string | null>(null);
  const [hydrationState, setHydrationState] = useState({
    prefs: false,
    saved: false,
    discovered: false,
  });

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        setSyncError(null);
        setHydrationState({ prefs: false, saved: false, discovered: false });
        try {
          await ensureUserDocument(nextUser);
        } catch (err) {
          setSyncError(extractReadableFirestoreError(err, 'Failed to initialize user workspace.'));
        }
      } else {
        setHydrationState({ prefs: false, saved: false, discovered: false });
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!authReady || !user) return;
    const uid = user.uid;
    const onSubError = (err: unknown) => {
      setSyncError(extractReadableFirestoreError(err, 'Workspace database sync error.'));
    };

    const unsubs = [
      subscribeUserPreferences(
        uid,
        (nextPrefs) => {
          setPreferences(nextPrefs);
          setHydrationState((prev) => (prev.prefs ? prev : { ...prev, prefs: true }));
        },
        onSubError,
      ),
      subscribeCampaignSources(uid, setSources, onSubError),
      subscribeDiscoveredCampaigns(
        (items) => {
          setDiscoveredCampaigns(items);
          setHydrationState((prev) => (prev.discovered ? prev : { ...prev, discovered: true }));
        },
        onSubError,
      ),
      subscribeSavedCampaigns(
        uid,
        (items) => {
          setSavedCampaigns(items);
          setHydrationState((prev) => (prev.saved ? prev : { ...prev, saved: true }));
        },
        onSubError,
      ),
      subscribeCampaignAnalyses(uid, setAnalyses, onSubError),
      subscribeSubmissions(uid, setSubmissions, onSubError),
      subscribeClipPerformance(uid, setClipPerformance, onSubError),
      subscribeEarnings(uid, setEarnings, onSubError),
      subscribeSearchHistory(uid, setSearchHistory, onSubError),
      subscribeNotifications(uid, setNotifications, onSubError),
    ];

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, user]);

  // Real active-session scheduled discovery refresh when enabled by user
  const latestDiscoveryStateRef = useRef({
    discoveredCampaigns,
    savedCampaigns,
    sources,
    preferences,
  });
  latestDiscoveryStateRef.current = {
    discoveredCampaigns,
    savedCampaigns,
    sources,
    preferences,
  };

  useEffect(() => {
    if (!authReady || !user || !preferences.recurringScheduleEnabled) return;
    const intervalMs = Math.max(5, preferences.recurringIntervalMinutes || 60) * 60_000;

    const timer = setInterval(async () => {
      try {
        const snap = latestDiscoveryStateRef.current;
        const activeSources = snap.sources
          .filter((s) => s.isActive)
          .map((s) => ({ name: s.name, url: s.url, category: s.category }));
        const existingKeys = Array.from(
          new Set([
            ...snap.discoveredCampaigns.map((d) => d.dedupKey),
            ...snap.savedCampaigns.map((s) => s.dedupKey),
          ]),
        );
        const existingSlugs = Array.from(
          new Set(
            [...snap.discoveredCampaigns, ...snap.savedCampaigns].map((d) =>
              buildDedupKey('', d.creatorOrBrand, d.campaignName),
            ),
          ),
        );
        const res = await discoverPublicCampaigns({
          keywords: snap.preferences.searchKeywords?.[0] || '',
          savedKeywords: snap.preferences.searchKeywords || [],
          niches: snap.preferences.preferredNiches || [],
          customNiches: snap.preferences.customNiches || [],
          platforms: snap.preferences.preferredPlatforms || [],
          campaignTypes: snap.preferences.preferredCampaignTypes || [],
          sources: activeSources,
          preferredSources: snap.preferences.preferredSources || [],
          existingDedupKeys: existingKeys,
          existingSlugs,
        });

        let savedCount = 0;
        const existingKeySet = new Set(existingKeys);
        for (const lead of res.leads) {
          if (!lead.originalUrl || existingKeySet.has(lead.dedupKey)) continue;
          existingKeySet.add(lead.dedupKey);
          try {
            await saveDiscoveredCampaign(user.uid, lead);
            savedCount += 1;
          } catch (saveErr) {
            console.error('Scheduled discovery lead save failed:', saveErr);
          }
        }

        await createSearchHistoryEntry(user.uid, {
          keywords: snap.preferences.searchKeywords?.[0] || '',
          niches: snap.preferences.preferredNiches || [],
          queriesGenerated: res.queriesGenerated,
          resultCount: res.leads.length + res.duplicatesFilteredCount,
          newDiscoveriesCount: savedCount,
          triggerType: 'scheduled',
        });

        if (savedCount > 0) {
          await createNotification(user.uid, {
            title: `Scheduled discovery found ${savedCount} new lead${savedCount === 1 ? '' : 's'}`,
            message: 'Automatic session refresh indexed new public opportunities.',
            type: 'discovery',
            relatedCampaignId: '',
          });
        }
      } catch (err) {
        console.error('Scheduled discovery refresh failed:', err);
      }
    }, intervalMs);

    return () => clearInterval(timer);
  }, [authReady, user, preferences.recurringScheduleEnabled, preferences.recurringIntervalMinutes]);

  const handleLoadDemoSamples = async () => {
    if (!user) return;
    setLoadingDemo(true);
    try {
      const samples = buildDemoSampleCampaigns(preferences);
      for (const sample of samples) {
        const alreadyExists = savedCampaigns.some((c) => c.dedupKey === sample.dedupKey);
        if (!alreadyExists) {
          await createSavedCampaign(user.uid, sample);
        }
      }
    } catch (err) {
      setSyncError(extractReadableFirestoreError(err, 'Could not load demo sample campaigns.'));
    } finally {
      setLoadingDemo(false);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#080A0F] text-slate-300 flex items-center justify-center">
        <div className="text-center space-y-2">
          <div className="w-9 h-9 rounded-lg bg-blue-600 flex items-center justify-center text-white font-display font-bold text-sm mx-auto">
            CF
          </div>
          <p className="text-xs text-slate-400">Initializing CLIPFORGE workspace...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthGate />;
  }

  const initialHydrationDone =
    (hydrationState.prefs && hydrationState.saved && hydrationState.discovered) || Boolean(syncError);

  const unreadNotifs = notifications.filter((n) => !n.isRead);
  const inspectedCampaign =
    savedCampaigns.find((c) => c.id === inspectedCampaignId) || null;
  const inspectedAnalysis = inspectedCampaign
    ? analyses.find(
        (a) => a.id === inspectedCampaign.analysisId || a.savedCampaignId === inspectedCampaign.id,
      ) || null
    : null;

  const activeCount = savedCampaigns.filter(
    (c) => c.status !== 'Archived' && c.status !== 'Rejected' && c.status !== 'Paid',
  ).length;

  return (
    <div className="min-h-screen bg-[#080A0F] text-slate-100 flex">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        userDisplayName={user.displayName || user.email?.split('@')[0] || 'Editor'}
        userEmail={user.email || ''}
        userPhotoUrl={user.photoURL || ''}
        onSignOut={() => signOut(auth)}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        counts={{
          discovered: discoveredCampaigns.length,
          saved: savedCampaigns.length,
          active: activeCount,
        }}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Workspace Header */}
        <header className="sticky top-0 z-30 h-16 bg-[#080A0F]/95 backdrop-blur border-b border-white/[0.08] px-4 sm:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 text-slate-400 hover:text-white rounded-lg border border-white/10"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="relative max-w-md w-full">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={universalSearch}
                onChange={(e) => setUniversalSearch(e.target.value)}
                placeholder="Universal search across campaigns, creators, niches..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-[#10131C] border border-white/[0.08] rounded-lg text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0 relative">
            <button
              type="button"
              onClick={() => setShowNotifications((v) => !v)}
              className="relative p-2 text-slate-300 hover:text-white bg-[#10131C] border border-white/[0.08] rounded-lg"
              aria-label="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadNotifs.length > 0 && (
                <span className="absolute -top-1 -right-1 px-1.5 min-w-[18px] h-[18px] rounded-full bg-blue-600 text-[10px] font-mono font-bold text-white flex items-center justify-center">
                  {unreadNotifs.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveSection('discovery')}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap"
            >
              <Compass className="w-3.5 h-3.5" />
              <span>Discover</span>
            </button>

            {showNotifications && (
              <div className="absolute right-0 top-12 w-80 bg-[#10131C] border border-white/15 rounded-xl shadow-2xl p-4 space-y-3 z-50">
                <div className="flex items-center justify-between border-b border-white/[0.08] pb-2">
                  <span className="text-xs font-semibold text-white">Notifications</span>
                  <button
                    type="button"
                    onClick={() => setShowNotifications(false)}
                    className="text-[11px] text-slate-400 hover:text-white"
                  >
                    Close
                  </button>
                </div>
                {notifications.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3">No notifications yet.</p>
                ) : (
                  <div className="max-h-72 overflow-y-auto divide-y divide-white/[0.06]">
                    {notifications.slice(0, 10).map((n) => (
                      <div key={n.id} className="py-2.5 space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <p
                            className={`text-xs font-medium ${
                              n.isRead ? 'text-slate-400' : 'text-white'
                            }`}
                          >
                            {n.title}
                          </p>
                          {!n.isRead && (
                            <button
                              type="button"
                              onClick={() => markNotificationRead(n.id)}
                              className="text-[10px] text-blue-400 hover:text-blue-300 shrink-0"
                            >
                              Mark read
                            </button>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500">{n.message}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-8 max-w-[1440px] w-full mx-auto space-y-5">
          {!user.emailVerified && (
            <div className="p-3.5 rounded-xl bg-amber-950/40 border border-amber-500/30 text-xs text-amber-200 flex items-center gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                Your account email is not verified. Verify your email address and sign back in to enable saving campaigns and running Gemini analyses.
              </span>
            </div>
          )}

          {syncError && (
            <div className="p-3.5 rounded-xl bg-rose-950/40 border border-rose-500/30 text-xs text-rose-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{syncError}</span>
              </div>
              <button
                type="button"
                onClick={() => setSyncError(null)}
                className="text-rose-300 hover:text-white p-1"
                aria-label="Dismiss error"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {!initialHydrationDone ? (
            <div className="space-y-6 animate-pulse">
              <div className="h-16 bg-[#10131C] border border-white/[0.06] rounded-xl" />
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[1, 2, 3, 4].map((idx) => (
                  <div
                    key={idx}
                    className="h-24 bg-[#10131C] border border-white/[0.06] rounded-xl"
                  />
                ))}
              </div>
              <div className="h-64 bg-[#10131C] border border-white/[0.06] rounded-xl" />
            </div>
          ) : (
            <>
              {activeSection === 'dashboard' && (
                <DashboardView
                  discoveredCampaigns={discoveredCampaigns}
                  savedCampaigns={savedCampaigns}
                  analyses={analyses}
                  preferences={preferences}
                  submissions={submissions}
                  clipPerformance={clipPerformance}
                  earnings={earnings}
                  searchHistory={searchHistory}
                  notifications={notifications}
                  universalSearch={universalSearch}
                  onNavigate={setActiveSection}
                  onInspectCampaign={(camp) => setInspectedCampaignId(camp.id)}
                  onLoadDemoSamples={handleLoadDemoSamples}
                  loadingDemo={loadingDemo}
                />
              )}

          {activeSection === 'discovery' && (
            <DiscoveryView
              uid={user.uid}
              discoveredCampaigns={discoveredCampaigns}
              savedCampaigns={savedCampaigns}
              sources={sources}
              preferences={preferences}
              searchHistory={searchHistory}
              universalSearch={universalSearch}
              onAnalyzeLeadUrl={(url, title, creator, tab) => {
                setPrefillImport({ url, title, creator, tab });
                setActiveSection('importer');
              }}
            />
          )}

          {activeSection === 'sources' && <SourcesView uid={user.uid} sources={sources} />}

          {activeSection === 'importer' && (
            <ImporterView
              uid={user.uid}
              preferences={preferences}
              savedCampaigns={savedCampaigns}
              prefillUrl={prefillImport}
              onClearPrefill={() => setPrefillImport(null)}
            />
          )}

          {activeSection === 'workspace' && (
            <WorkspaceView
              uid={user.uid}
              savedCampaigns={savedCampaigns}
              analyses={analyses}
              submissions={submissions}
              clipPerformance={clipPerformance}
              earnings={earnings}
              preferences={preferences}
              universalSearch={universalSearch}
              onInspectCampaign={(camp) => setInspectedCampaignId(camp.id)}
            />
          )}

          {activeSection === 'compare' && (
            <CompareView
              savedCampaigns={savedCampaigns}
              analyses={analyses}
              preferences={preferences}
            />
          )}

              {activeSection === 'earnings' && (
                <EarningsView
                  uid={user.uid}
                  savedCampaigns={savedCampaigns}
                  analyses={analyses}
                  submissions={submissions}
                  clipPerformance={clipPerformance}
                  earnings={earnings}
                />
              )}

              {activeSection === 'preferences' && (
                <PreferencesView
                  uid={user.uid}
                  userDisplayName={user.displayName || 'Editor'}
                  userEmail={user.email || ''}
                  preferences={preferences}
                  sources={sources}
                  savedCampaigns={savedCampaigns}
                  analyses={analyses}
                />
              )}
            </>
          )}
        </main>
      </div>

      {inspectedCampaign && (
        <CampaignDetailModal
          uid={user.uid}
          campaign={inspectedCampaign}
          analysis={inspectedAnalysis}
          analyses={analyses}
          submissions={submissions}
          clipPerformance={clipPerformance}
          earnings={earnings}
          preferences={preferences}
          onClose={() => setInspectedCampaignId(null)}
          onAnalyzeInImporter={(url, title, creator) => {
            setPrefillImport({ url, title, creator });
            setActiveSection('importer');
          }}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ClipforgeApp />
    </ErrorBoundary>
  );
}
