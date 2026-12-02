import { useEffect, useRef, useState } from 'react';
import {
  BookmarkPlus,
  CheckCircle2,
  Clock,
  Compass,
  ExternalLink,
  FileText,
  History,
  Link2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  DEFAULT_NICHES,
  SUPPORTED_PLATFORMS,
  VERIFICATION_STATUSES,
  type CampaignSource,
  type DiscoveredCampaign,
  type SavedCampaign,
  type SearchHistoryEntry,
  type UserPreferences,
} from '../types/clipforge';
import {
  discoverPublicCampaigns,
  verifyCampaignLink,
} from '../lib/apiClient';
import {
  createNotification,
  createSavedCampaign,
  createSearchHistoryEntry,
  deleteDiscoveredCampaign,
  saveDiscoveredCampaign,
  updateDiscoveredVerification,
} from '../lib/firestoreService';
import {
  buildDedupKey,
  computeMatchScores,
  evaluateCampaignMatch,
  sanitizeHref,
  type CampaignMatchReport,
} from '../utils/scoring';

interface DiscoveryViewProps {
  uid: string;
  discoveredCampaigns: DiscoveredCampaign[];
  savedCampaigns: SavedCampaign[];
  sources: CampaignSource[];
  preferences: UserPreferences;
  searchHistory: SearchHistoryEntry[];
  universalSearch: string;
  onAnalyzeLeadUrl: (
    url: string,
    campaignName: string,
    creator: string,
    tab?: 'url' | 'text' | 'file',
  ) => void;
}

const VERIFICATION_RANK: Record<DiscoveredCampaign['verificationStatus'], number> = {
  'Campaign details confirmed': 5,
  'Source accessible': 4,
  'Unverified lead': 3,
  'Potentially expired': 2,
  Expired: 1,
  Unavailable: 0,
};

export function DiscoveryView({
  uid,
  discoveredCampaigns,
  savedCampaigns,
  sources,
  preferences,
  searchHistory,
  universalSearch,
  onAnalyzeLeadUrl,
}: DiscoveryViewProps) {
  const [keywords, setKeywords] = useState(preferences.searchKeywords?.[0] || '');
  const [selectedNiches, setSelectedNiches] = useState<string[]>(
    preferences.preferredNiches?.length ? preferences.preferredNiches : ['Podcasts', 'Gaming'],
  );
  const [customNicheInput, setCustomNicheInput] = useState('');
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [lastRunSummary, setLastRunSummary] = useState<{
    queriesGenerated: string[];
    newCount: number;
    duplicatesFiltered: number;
    groundingChunksCount: number;
  } | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [showManualFallback, setShowManualFallback] = useState(false);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [localVerificationOverrides, setLocalVerificationOverrides] = useState<
    Record<
      string,
      {
        status: DiscoveredCampaign['verificationStatus'];
        lastCheckedAt: string;
        reason?: string;
        finalUrl?: string;
      }
    >
  >({});

  // Manual lead fallback form
  const [manualUrl, setManualUrl] = useState('');
  const [manualTitle, setManualTitle] = useState('');
  const [manualCreator, setManualCreator] = useState('');
  const [manualPayout, setManualPayout] = useState('');
  const [manualSnippet, setManualSnippet] = useState('');
  const [addingManual, setAddingManual] = useState(false);

  // Filters & sorting for displayed persistent results
  const [filterNiche, setFilterNiche] = useState('All');
  const [filterCreator, setFilterCreator] = useState('');
  const [filterPlatform, setFilterPlatform] = useState('All');
  const [filterStatus, setFilterStatus] = useState('All');
  const [filterSource, setFilterSource] = useState('All');
  const [filterType, setFilterType] = useState('All');
  const [filterMinPayout, setFilterMinPayout] = useState('');
  const [filterHasDeadline, setFilterHasDeadline] = useState(false);
  const [sortBy, setSortBy] = useState<'newest' | 'match' | 'verified' | 'payout'>('newest');

  const syncedPrefsUidRef = useRef<string>('');
  useEffect(() => {
    if (preferences.userId && syncedPrefsUidRef.current !== preferences.userId) {
      syncedPrefsUidRef.current = preferences.userId;
      if (preferences.searchKeywords?.[0]) {
        setKeywords(preferences.searchKeywords[0]);
      }
      if (preferences.preferredNiches?.length) {
        setSelectedNiches(preferences.preferredNiches);
      }
    }
  }, [preferences.userId, preferences.searchKeywords, preferences.preferredNiches]);

  const allNiches = Array.from(
    new Set([...DEFAULT_NICHES, ...(preferences.customNiches || []), ...selectedNiches]),
  );

  const filterNicheOptions = Array.from(
    new Set(
      [...allNiches, ...discoveredCampaigns.flatMap((d) => d.niches || [])]
        .map((n) => n.trim())
        .filter(Boolean),
    ),
  ).sort((a, b) => a.localeCompare(b));

  const filterPlatformOptions = Array.from(
    new Set(
      [...SUPPORTED_PLATFORMS, ...discoveredCampaigns.flatMap((d) => d.supportedPlatforms || [])]
        .map((p) => p.trim())
        .filter(Boolean),
    ),
  );

  const toggleNiche = (niche: string) => {
    setSelectedNiches((prev) =>
      prev.includes(niche) ? prev.filter((n) => n !== niche) : [...prev, niche],
    );
  };

  const addCustomNiche = () => {
    const clean = customNicheInput.trim();
    if (!clean) return;
    if (!selectedNiches.some((n) => n.toLowerCase() === clean.toLowerCase())) {
      setSelectedNiches((prev) => [...prev, clean]);
    }
    setCustomNicheInput('');
  };

  const executeDiscovery = async (triggerType: 'manual' | 'scheduled' = 'manual') => {
    if (searching) return;
    setSearching(true);
    setError(null);
    setStatusBanner(null);
    try {
      const activeSources = sources
        .filter((s) => s.isActive)
        .map((s) => ({ name: s.name, url: s.url, category: s.category }));

      const existingKeys = Array.from(
        new Set([
          ...discoveredCampaigns.map((d) => d.dedupKey),
          ...savedCampaigns.map((s) => s.dedupKey),
        ]),
      );
      const existingSlugs = Array.from(
        new Set(
          [...discoveredCampaigns, ...savedCampaigns]
            .map((item) => buildDedupKey('', item.creatorOrBrand, item.campaignName))
            .filter((slug) => slug && slug !== 'text:untitled'),
        ),
      );

      const response = await discoverPublicCampaigns({
        keywords,
        savedKeywords: preferences.searchKeywords || [],
        niches: selectedNiches,
        customNiches: preferences.customNiches || [],
        platforms: preferences.preferredPlatforms || [],
        campaignTypes: preferences.preferredCampaignTypes || [],
        sources: activeSources,
        preferredSources: preferences.preferredSources || [],
        existingDedupKeys: existingKeys,
        existingSlugs,
      });

      let savedCount = 0;
      let failedSaves = 0;
      let firstSaveError = '';
      const existingKeySet = new Set(existingKeys);

      for (const lead of response.leads) {
        if (!lead.originalUrl || existingKeySet.has(lead.dedupKey)) continue;
        existingKeySet.add(lead.dedupKey);
        try {
          await saveDiscoveredCampaign(uid, lead);
          savedCount += 1;
        } catch (saveErr) {
          failedSaves += 1;
          if (!firstSaveError) {
            firstSaveError = saveErr instanceof Error ? saveErr.message : 'Failed to save lead.';
          }
        }
      }

      try {
        await createSearchHistoryEntry(uid, {
          keywords,
          niches: selectedNiches,
          queriesGenerated: response.queriesGenerated,
          resultCount: response.leads.length + response.duplicatesFilteredCount,
          newDiscoveriesCount: savedCount,
          triggerType,
        });
      } catch (histErr) {
        console.error('Could not record search history:', histErr);
      }

      if (savedCount > 0) {
        try {
          await createNotification(uid, {
            title: `${savedCount} new campaign lead${savedCount === 1 ? '' : 's'} discovered`,
            message: `Grounded search across ${selectedNiches.slice(0, 3).join(', ') || 'public web'} returned ${savedCount} unique lead${savedCount === 1 ? '' : 's'}.`,
            type: 'discovery',
            relatedCampaignId: '',
          });
        } catch (notifErr) {
          console.error('Could not create discovery notification:', notifErr);
        }
      }

      setLastRunSummary({
        queriesGenerated: response.queriesGenerated,
        newCount: savedCount,
        duplicatesFiltered: response.duplicatesFilteredCount,
        groundingChunksCount: response.groundingChunksCount,
      });

      if (failedSaves > 0) {
        setError(
          `${failedSaves} discovered lead${failedSaves === 1 ? '' : 's'} could not be saved: ${firstSaveError}`,
        );
      }

      if (savedCount === 0 && response.leads.length === 0 && response.duplicatesFilteredCount === 0) {
        setShowManualFallback(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Discovery search failed.');
      setShowManualFallback(true);
    } finally {
      setSearching(false);
    }
  };

  const handleManualLeadAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatusBanner(null);

    const safeUrl = sanitizeHref(manualUrl);
    if (!safeUrl) {
      setError('Enter a valid public http:// or https:// campaign URL for manual fallback.');
      return;
    }
    const cleanTitle = manualTitle.trim();
    const cleanCreator = manualCreator.trim() || new URL(safeUrl).hostname.replace(/^www\./, '');
    if (!cleanTitle) {
      setError('Enter a campaign name for the manual lead.');
      return;
    }

    let parsedPayout: number | null = null;
    if (manualPayout.trim()) {
      const numericPayout = Number(manualPayout);
      if (!Number.isFinite(numericPayout) || numericPayout < 0) {
        setError('Known $/1K payout must be a non-negative number.');
        return;
      }
      parsedPayout = numericPayout;
    }

    const initialDedupKey = buildDedupKey(safeUrl, cleanCreator, cleanTitle);
    if (discoveredCampaigns.some((d) => d.dedupKey === initialDedupKey)) {
      setError('This campaign URL is already tracked in your discovered leads.');
      return;
    }
    if (savedCampaigns.some((s) => s.dedupKey === initialDedupKey)) {
      setError('This campaign URL is already saved in your workspace.');
      return;
    }

    setAddingManual(true);
    try {
      const verification = await verifyCampaignLink(safeUrl);
      const resolvedUrl = sanitizeHref(verification.finalUrl || safeUrl) || safeUrl;
      const finalDedupKey = buildDedupKey(resolvedUrl, cleanCreator, cleanTitle);

      if (
        finalDedupKey !== initialDedupKey &&
        discoveredCampaigns.some((d) => d.dedupKey === finalDedupKey)
      ) {
        setError('This campaign redirects to a URL already tracked in your discovered leads.');
        return;
      }
      if (
        finalDedupKey !== initialDedupKey &&
        savedCampaigns.some((s) => s.dedupKey === finalDedupKey)
      ) {
        setError('This campaign redirects to a URL already saved in your workspace.');
        return;
      }

      const nowIso = new Date().toISOString();
      const host = new URL(resolvedUrl).hostname.replace(/^www\./, '');

      await saveDiscoveredCampaign(uid, {
        dedupKey: finalDedupKey,
        campaignName: cleanTitle,
        creatorOrBrand: cleanCreator,
        sourceName: host,
        originalUrl: resolvedUrl,
        niches: selectedNiches.slice(0, 3),
        payoutSummary:
          parsedPayout !== null ? `$${parsedPayout.toFixed(2)} / 1K views` : 'Not specified (manual lead)',
        verifiedPayoutPer1k: parsedPayout,
        supportedPlatforms: preferences.preferredPlatforms.slice(0, 3),
        campaignType: 'Manual Import',
        deadline: 'Not specified',
        snippet:
          manualSnippet.trim() ||
          'Manually imported campaign lead. Run Gemini analysis to extract full payout & rule details.',
        verificationStatus: verification.verificationStatus,
        discoveredAt: nowIso,
        lastCheckedAt: verification.lastCheckedAt,
      });

      setManualUrl('');
      setManualTitle('');
      setManualCreator('');
      setManualPayout('');
      setManualSnippet('');
      setStatusBanner(`Manual lead "${cleanTitle}" verified (${verification.verificationStatus}) and added.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save manual lead.');
    } finally {
      setAddingManual(false);
    }
  };

  const handleVerifyLink = async (lead: DiscoveredCampaign) => {
    setCheckingId(lead.id);
    setError(null);
    try {
      const targetUrl = localVerificationOverrides[lead.id]?.finalUrl || lead.originalUrl;
      const res = await verifyCampaignLink(targetUrl);
      setLocalVerificationOverrides((prev) => ({
        ...prev,
        [lead.id]: {
          status: res.verificationStatus,
          lastCheckedAt: res.lastCheckedAt,
          reason: res.reason || undefined,
          finalUrl: res.finalUrl || undefined,
        },
      }));
      if (lead.discoveredByUid === uid) {
        await updateDiscoveredVerification(lead.id, res.verificationStatus, res.lastCheckedAt);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not verify link.');
    } finally {
      setCheckingId(null);
    }
  };

  const handleDeleteLead = async (lead: DiscoveredCampaign) => {
    if (lead.discoveredByUid !== uid) return;
    setDeletingId(lead.id);
    setError(null);
    setStatusBanner(null);
    try {
      await deleteDiscoveredCampaign(lead.id);
      setLocalVerificationOverrides((prev) => {
        if (!(lead.id in prev)) return prev;
        const next = { ...prev };
        delete next[lead.id];
        return next;
      });
      setStatusBanner(`Removed "${lead.campaignName}" from your discovery feed.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete lead.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleSaveToWorkspace = async (lead: DiscoveredCampaign) => {
    setSavingId(lead.id);
    setError(null);
    setStatusBanner(null);
    try {
      const override = localVerificationOverrides[lead.id];
      const effectiveStatus = override?.status || lead.verificationStatus;
      const effectiveChecked = override?.lastCheckedAt || lead.lastCheckedAt;
      const effectiveUrl = sanitizeHref(override?.finalUrl || lead.originalUrl) || lead.originalUrl;
      const scores = computeMatchScores(
        {
          payoutPer1k: lead.verifiedPayoutPer1k,
          flatPayout: null,
          totalBudget: null,
          remainingBudget: null,
          deadline: lead.deadline,
          difficultyLevel: 'Unknown',
          niches: lead.niches,
          platforms: lead.supportedPlatforms,
          verificationStatus: effectiveStatus,
        },
        preferences,
      );

      await createSavedCampaign(uid, {
        discoveredCampaignId: lead.id,
        analysisId: '',
        dedupKey: lead.dedupKey,
        campaignName: lead.campaignName,
        creatorOrBrand: lead.creatorOrBrand,
        sourceName: lead.sourceName,
        originalUrl: effectiveUrl,
        campaignType: lead.campaignType,
        status: 'Saved',
        verificationStatus: effectiveStatus,
        niches: lead.niches,
        platforms: lead.supportedPlatforms,
        payoutPer1k: lead.verifiedPayoutPer1k,
        flatPayout: null,
        totalBudget: null,
        remainingBudget: null,
        deadline: lead.deadline,
        notes: lead.snippet,
        difficultyLevel: 'Unknown',
        matchScores: scores,
        isDemoData: false,
        discoveredAt: lead.discoveredAt,
        lastCheckedAt: effectiveChecked,
      });
      setStatusBanner(`Saved "${lead.campaignName}" to your workspace.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save campaign.');
    } finally {
      setSavingId(null);
    }
  };

  const resetFilters = () => {
    setFilterNiche('All');
    setFilterCreator('');
    setFilterPlatform('All');
    setFilterStatus('All');
    setFilterSource('All');
    setFilterType('All');
    setFilterMinPayout('');
    setFilterHasDeadline(false);
    setSortBy('newest');
  };

  const hasActiveFilters =
    filterNiche !== 'All' ||
    Boolean(filterCreator.trim()) ||
    filterPlatform !== 'All' ||
    filterStatus !== 'All' ||
    filterSource !== 'All' ||
    filterType !== 'All' ||
    Boolean(filterMinPayout.trim()) ||
    filterHasDeadline;

  const uniqueSources = Array.from(
    new Set(discoveredCampaigns.map((d) => d.sourceName).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b));
  const uniqueTypes = Array.from(
    new Set(discoveredCampaigns.map((d) => d.campaignType).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b));

  const leadMatchById = new Map<string, CampaignMatchReport>();
  for (const lead of discoveredCampaigns) {
    const effectiveStatus = localVerificationOverrides[lead.id]?.status || lead.verificationStatus;
    leadMatchById.set(
      lead.id,
      evaluateCampaignMatch(
        {
          payoutPer1k: lead.verifiedPayoutPer1k,
          flatPayout: null,
          totalBudget: null,
          remainingBudget: null,
          deadline: lead.deadline,
          difficultyLevel: 'Unknown',
          niches: lead.niches,
          platforms: lead.supportedPlatforms,
          verificationStatus: effectiveStatus,
          campaignType: lead.campaignType,
        },
        preferences,
      ),
    );
  }

  const filteredLeads = discoveredCampaigns
    .filter((lead) => {
      const effectiveStatus = localVerificationOverrides[lead.id]?.status || lead.verificationStatus;
      const uq = universalSearch.trim().toLowerCase();
      if (uq) {
        const hay = `${lead.campaignName} ${lead.creatorOrBrand} ${lead.sourceName} ${lead.niches.join(' ')} ${lead.snippet}`.toLowerCase();
        if (!hay.includes(uq)) return false;
      }
      if (filterNiche !== 'All' && !lead.niches.some((n) => n.toLowerCase() === filterNiche.toLowerCase())) {
        return false;
      }
      const cq = filterCreator.trim().toLowerCase();
      if (cq) {
        const creatorHay = `${lead.creatorOrBrand} ${lead.campaignName} ${lead.sourceName} ${lead.snippet}`.toLowerCase();
        if (!creatorHay.includes(cq)) return false;
      }
      if (filterPlatform !== 'All') {
        const fp = filterPlatform.toLowerCase();
        const matchesPlatform = lead.supportedPlatforms.some((p) => {
          const lp = p.toLowerCase();
          return lp === fp || lp.includes(fp) || fp.includes(lp);
        });
        if (!matchesPlatform) return false;
      }
      if (filterStatus !== 'All' && effectiveStatus !== filterStatus) {
        return false;
      }
      if (filterSource !== 'All' && lead.sourceName !== filterSource) {
        return false;
      }
      if (filterType !== 'All' && lead.campaignType !== filterType) {
        return false;
      }
      if (filterMinPayout.trim()) {
        const minVal = Number(filterMinPayout);
        if (Number.isFinite(minVal) && minVal > 0) {
          if (lead.verifiedPayoutPer1k === null || lead.verifiedPayoutPer1k < minVal) {
            return false;
          }
        }
      }
      if (filterHasDeadline && (!lead.deadline || lead.deadline === 'Not specified')) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'match') {
        const scoreB = leadMatchById.get(b.id)?.scores.overall ?? 0;
        const scoreA = leadMatchById.get(a.id)?.scores.overall ?? 0;
        return scoreB - scoreA;
      }
      if (sortBy === 'verified') {
        const statusA = localVerificationOverrides[a.id]?.status || a.verificationStatus;
        const statusB = localVerificationOverrides[b.id]?.status || b.verificationStatus;
        return VERIFICATION_RANK[statusB] - VERIFICATION_RANK[statusA];
      }
      if (sortBy === 'payout') {
        return (b.verifiedPayoutPer1k ?? -1) - (a.verifiedPayoutPer1k ?? -1);
      }
      return (b.discoveredAt || '').localeCompare(a.discoveredAt || '');
    });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/[0.08] pb-6">
        <div className="space-y-1">
          <p className="text-xs font-medium text-blue-400">Google Search Grounded Discovery</p>
          <h1 className="font-display text-2xl font-bold text-white tracking-tight">
            Public Campaign Discovery Engine
          </h1>
          <p className="text-sm text-slate-400 max-w-2xl">
            Generates multi-query public web searches from your saved preferences, custom keywords, and active directory sources. Results are persisted, deduplicated, and verified without claiming private platform access.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowManualFallback((v) => !v)}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-slate-200 transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Manual Fallback</span>
          </button>
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-slate-200 transition-colors whitespace-nowrap"
          >
            <History className="w-3.5 h-3.5" />
            <span>History ({searchHistory.length})</span>
          </button>
          <button
            type="button"
            onClick={() => executeDiscovery('manual')}
            disabled={searching}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white transition-colors whitespace-nowrap"
          >
            {searching ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Compass className="w-3.5 h-3.5" />
            )}
            <span>{searching ? 'Searching Web...' : 'Search Now'}</span>
          </button>
        </div>
      </div>

      {/* Search Configuration Panel */}
      <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 space-y-1.5">
            <label className="block text-xs font-medium text-slate-300">
              Creator Names or Custom Keywords
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={keywords}
                onChange={(e) => setKeywords(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !searching) {
                    e.preventDefault();
                    void executeDiscovery('manual');
                  }
                }}
                placeholder="e.g. paid podcast clipping program, creator bounty, MrBeast, Iman Gadzhi..."
                className="w-full pl-9 pr-8 py-2 text-sm bg-[#080A0F] border border-white/10 rounded-lg text-white placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
              />
              {keywords && (
                <button
                  type="button"
                  onClick={() => setKeywords('')}
                  aria-label="Clear keywords"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200 p-0.5"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            {(preferences.searchKeywords?.length || 0) > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-[11px] text-slate-500">Saved keywords:</span>
                {preferences.searchKeywords.map((kw) => (
                  <button
                    key={kw}
                    type="button"
                    onClick={() => setKeywords(kw)}
                    className={`px-2 py-0.5 text-[11px] rounded border transition-colors ${
                      keywords.trim().toLowerCase() === kw.toLowerCase()
                        ? 'bg-blue-600/20 border-blue-500/40 text-blue-300'
                        : 'bg-[#080A0F] border-white/[0.08] text-slate-400 hover:text-white'
                    }`}
                  >
                    {kw}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-5 space-y-1.5">
            <label className="block text-xs font-medium text-slate-300">
              Add Custom Niche Tag
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={customNicheInput}
                onChange={(e) => setCustomNicheInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addCustomNiche();
                  }
                }}
                placeholder="e.g. Crypto, Real Estate, Esports..."
                className="flex-1 px-3 py-2 text-sm bg-[#080A0F] border border-white/10 rounded-lg text-white placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
              />
              <button
                type="button"
                onClick={addCustomNiche}
                className="px-3.5 py-2 text-xs font-medium rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 text-slate-200 whitespace-nowrap"
              >
                Add Niche
              </button>
            </div>
            <p className="text-[11px] text-slate-500 pt-1">
              Targeting {sources.filter((s) => s.isActive).length} active directory sources ·{' '}
              {(preferences.preferredPlatforms || []).join(', ') || 'All platforms'}
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-medium text-slate-400">
            Search Multiple Niches Simultaneously ({selectedNiches.length} selected)
          </p>
          <div className="flex flex-wrap gap-1.5">
            {allNiches.map((niche) => {
              const active = selectedNiches.includes(niche);
              return (
                <button
                  key={niche}
                  type="button"
                  onClick={() => toggleNiche(niche)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors ${
                    active
                      ? 'bg-blue-600/20 border-blue-500/40 text-blue-300'
                      : 'bg-[#080A0F] border-white/[0.08] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {niche}
                </button>
              );
            })}
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-500/30 text-xs text-rose-300 flex items-center justify-between gap-2">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              aria-label="Dismiss error"
              className="text-rose-300 hover:text-white p-0.5 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {statusBanner && (
          <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-500/30 text-xs text-emerald-300 flex items-center justify-between gap-2">
            <span>{statusBanner}</span>
            <button
              type="button"
              onClick={() => setStatusBanner(null)}
              aria-label="Dismiss notice"
              className="text-emerald-300 hover:text-white p-0.5 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {lastRunSummary && (
          <div className="p-3.5 rounded-lg bg-blue-950/25 border border-blue-500/25 text-xs text-slate-300 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-blue-300">
                Search completed · {lastRunSummary.newCount} new unique leads saved ·{' '}
                {lastRunSummary.duplicatesFiltered} duplicates skipped ·{' '}
                {lastRunSummary.groundingChunksCount} grounded web sources checked
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Queries executed: {lastRunSummary.queriesGenerated.join(' | ')}
            </p>
          </div>
        )}
      </div>

      {/* Manual Source Importing Fallback Panel */}
      {showManualFallback && (
        <div className="bg-[#10131C] border border-violet-500/30 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/[0.08] pb-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                Manual Source Import Fallback
              </h2>
              <p className="text-xs text-slate-400">
                Found a campaign in a private Discord, Telegram channel, or link not indexed by public search? Log the lead here or run deep extraction in the Universal Importer.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onAnalyzeLeadUrl('', '', '', 'text')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-violet-600/20 hover:bg-violet-600/30 border border-violet-500/30 text-violet-200"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Paste Brief / Screenshot</span>
              </button>
              <button
                type="button"
                onClick={() => onAnalyzeLeadUrl(manualUrl.trim(), manualTitle.trim(), manualCreator.trim(), 'url')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 text-slate-200"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>Open Full Importer</span>
              </button>
            </div>
          </div>

          <form onSubmit={handleManualLeadAdd} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <input
              type="url"
              value={manualUrl}
              onChange={(e) => setManualUrl(e.target.value)}
              placeholder="Public source URL (https://...)"
              className="px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white placeholder:text-slate-600"
            />
            <input
              type="text"
              value={manualTitle}
              onChange={(e) => setManualTitle(e.target.value)}
              placeholder="Campaign title..."
              className="px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white placeholder:text-slate-600"
            />
            <input
              type="text"
              value={manualCreator}
              onChange={(e) => setManualCreator(e.target.value)}
              placeholder="Creator or brand..."
              className="px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white placeholder:text-slate-600"
            />
            <input
              type="number"
              min="0"
              step="0.25"
              value={manualPayout}
              onChange={(e) => setManualPayout(e.target.value)}
              placeholder="Known $/1K (optional)"
              className="px-3 py-2 text-xs font-mono bg-[#080A0F] border border-white/10 rounded-lg text-white placeholder:text-slate-600"
            />
            <input
              type="text"
              value={manualSnippet}
              onChange={(e) => setManualSnippet(e.target.value)}
              placeholder="Short factual summary or payout notes..."
              className="sm:col-span-2 lg:col-span-3 px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white placeholder:text-slate-600"
            />
            <button
              type="submit"
              disabled={addingManual}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{addingManual ? 'Verifying & Saving...' : 'Save Manual Lead'}</span>
            </button>
          </form>
        </div>
      )}

      {/* Search History Drawer */}
      {showHistory && (
        <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-3">
          <h2 className="font-display text-sm font-semibold text-white">Recent Search History</h2>
          {searchHistory.length === 0 ? (
            <p className="text-xs text-slate-500">No discovery searches logged yet.</p>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {searchHistory.slice(0, 8).map((entry) => (
                <div key={entry.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="space-y-0.5">
                    <p className="text-slate-200 font-medium">
                      {entry.keywords || 'Niche-only discovery'} · {entry.niches.join(', ')}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {entry.queriesGenerated.join(' · ')}
                    </p>
                  </div>
                  <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                    {entry.newDiscoveriesCount} new / {entry.resultCount} found ({entry.triggerType})
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Result Filters & Sorting */}
      <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2.5">
          <input
            type="text"
            value={filterCreator}
            onChange={(e) => setFilterCreator(e.target.value)}
            placeholder="Search creator, title, or keyword..."
            className="sm:col-span-2 lg:col-span-1 px-2.5 py-1.5 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
          />
          <select
            value={filterNiche}
            onChange={(e) => setFilterNiche(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-slate-200"
          >
            <option value="All">All Niches</option>
            {filterNicheOptions.map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
          <select
            value={filterPlatform}
            onChange={(e) => setFilterPlatform(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-slate-200"
          >
            <option value="All">All Platforms</option>
            {filterPlatformOptions.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-slate-200"
          >
            <option value="All">All Verification</option>
            {VERIFICATION_STATUSES.map((st) => (
              <option key={st} value={st}>{st}</option>
            ))}
          </select>
          <select
            value={filterSource}
            onChange={(e) => setFilterSource(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-slate-200"
          >
            <option value="All">All Sources</option>
            {uniqueSources.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-slate-200"
          >
            <option value="All">All Types</option>
            {uniqueTypes.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
          <input
            type="number"
            min="0"
            step="0.25"
            value={filterMinPayout}
            onChange={(e) => setFilterMinPayout(e.target.value)}
            placeholder="Min $/1K..."
            className="px-2.5 py-1.5 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white placeholder:text-slate-600"
          />
          <label className="flex items-center gap-2 px-2.5 py-1.5 text-xs text-slate-300 bg-[#080A0F] border border-white/10 rounded-lg cursor-pointer">
            <input
              type="checkbox"
              checked={filterHasDeadline}
              onChange={(e) => setFilterHasDeadline(e.target.checked)}
              className="accent-blue-600"
            />
            <span className="truncate">Has deadline</span>
          </label>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'newest' | 'match' | 'verified' | 'payout')}
            className="px-2.5 py-1.5 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-slate-200"
          >
            <option value="newest">Sort: Newest</option>
            <option value="match">Sort: Best Match</option>
            <option value="verified">Sort: Verified First</option>
            <option value="payout">Sort: Highest Payout</option>
          </select>
        </div>

        <div className="flex items-center justify-between text-[11px] text-slate-500">
          <span>
            Showing {filteredLeads.length} of {discoveredCampaigns.length} persisted leads
          </span>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="text-blue-400 hover:text-blue-300 font-medium"
            >
              Reset Filters
            </button>
          )}
        </div>
      </div>

      {/* Results List */}
      <div className="space-y-3">
        {filteredLeads.length === 0 ? (
          <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-10 text-center space-y-3">
            <p className="text-sm font-medium text-slate-200">
              {discoveredCampaigns.length === 0
                ? 'No public campaign leads discovered yet.'
                : 'No leads match your current filters.'}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Click Search Now above to run Google Search-grounded discovery, or use Manual Fallback to import a URL, pasted brief, or screenshot directly.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowManualFallback(true)}
                className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 text-slate-200"
              >
                Import Source Manually
              </button>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-blue-600/20 border border-blue-500/40 text-blue-300"
                >
                  Clear Active Filters
                </button>
              )}
            </div>
          </div>
        ) : (
          filteredLeads.map((lead) => {
            const override = localVerificationOverrides[lead.id];
            const effectiveStatus = override?.status || lead.verificationStatus;
            const effectiveChecked = override?.lastCheckedAt || lead.lastCheckedAt;
            const verificationReason = override?.reason;
            const effectiveUrlRaw = override?.finalUrl || lead.originalUrl;
            const safeUrl = sanitizeHref(effectiveUrlRaw);
            const effectiveDedupKey = buildDedupKey(
              effectiveUrlRaw,
              lead.creatorOrBrand,
              lead.campaignName,
            );
            const alreadySaved = savedCampaigns.some((s) => {
              const savedDerived = buildDedupKey(s.originalUrl, s.creatorOrBrand, s.campaignName);
              return (
                s.dedupKey === lead.dedupKey ||
                s.dedupKey === effectiveDedupKey ||
                savedDerived === lead.dedupKey ||
                savedDerived === effectiveDedupKey
              );
            });
            const matchReport = leadMatchById.get(lead.id)!;
            const statusColor =
              effectiveStatus === 'Campaign details confirmed' ||
              effectiveStatus === 'Source accessible'
                ? 'text-emerald-400'
                : effectiveStatus === 'Potentially expired'
                  ? 'text-amber-400'
                  : effectiveStatus === 'Expired' ||
                      effectiveStatus === 'Unavailable'
                    ? 'text-rose-400'
                    : 'text-slate-400';

            return (
              <div
                key={lead.id}
                className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-3"
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className={`inline-flex items-center gap-1 font-medium ${statusColor}`}>
                        {effectiveStatus === 'Source accessible' ||
                        effectiveStatus === 'Campaign details confirmed' ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <ShieldAlert className="w-3.5 h-3.5" />
                        )}
                        {effectiveStatus}
                      </span>
                      <span className="text-slate-600">·</span>
                      <span className="text-slate-400">{lead.sourceName}</span>
                      <span className="text-slate-600">·</span>
                      <span className="text-slate-400">{lead.campaignType}</span>
                    </div>

                    <h3 className="font-display text-base font-semibold text-white">
                      {lead.campaignName}
                    </h3>

                    <p className="text-xs text-slate-300">
                      Creator / Brand: <span className="text-white font-medium">{lead.creatorOrBrand}</span>
                      <span className="text-slate-600 mx-2">·</span>
                      Payout: <span className="font-mono text-blue-300">{lead.payoutSummary}</span>
                      <span className="text-slate-600 mx-2">·</span>
                      Deadline: <span className="font-mono text-slate-300">{lead.deadline}</span>
                    </p>

                    <p className="text-xs text-slate-400 leading-relaxed">{lead.snippet}</p>

                    {verificationReason && (
                      <p className="text-[11px] text-amber-300/90 bg-amber-950/30 border border-amber-500/20 rounded-md px-2.5 py-1.5">
                        Link check note: {verificationReason}
                      </p>
                    )}

                    <div className="mt-2 bg-[#080A0F] border border-white/[0.06] rounded-lg px-3 py-2 space-y-1 text-[11px]">
                      <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                        <span className="text-blue-400 font-semibold">
                          Match {matchReport.scores.overall}/100
                        </span>
                        <span className="text-slate-600">·</span>
                        <span className="font-sans text-slate-200 font-medium">
                          {matchReport.matchVerdict}
                        </span>
                        <span className="text-slate-600">·</span>
                        <span
                          className={
                            matchReport.confidenceLabel === 'High'
                              ? 'text-emerald-400'
                              : matchReport.confidenceLabel === 'Medium'
                                ? 'text-amber-300'
                                : 'text-rose-400'
                          }
                        >
                          Confidence {matchReport.scores.confidence}% ({matchReport.confidenceLabel})
                        </span>
                      </div>
                      <p className="text-slate-300">
                        {matchReport.matchedReasons[0] && (
                          <span className="text-emerald-300">
                            Fit: {matchReport.matchedReasons[0]}.{' '}
                          </span>
                        )}
                        {matchReport.mismatchReasons[0] && (
                          <span className="text-rose-300">
                            Caution: {matchReport.mismatchReasons[0]}.{' '}
                          </span>
                        )}
                      </p>
                      {matchReport.advertisedVsGuaranteedNote && (
                        <p className="text-amber-300">
                          {matchReport.advertisedVsGuaranteedNote}
                        </p>
                      )}
                      {matchReport.missingInformation.length > 0 && (
                        <p className="text-slate-500">
                          Missing info: {matchReport.missingInformation.slice(0, 4).join(', ')}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 pt-1">
                      <span>Niches: {lead.niches.join(', ') || 'General'}</span>
                      <span>·</span>
                      <span>Platforms: {lead.supportedPlatforms.join(', ') || 'Not specified'}</span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1 font-mono">
                        <Clock className="w-3 h-3" />
                        Discovered {lead.discoveredAt ? lead.discoveredAt.slice(0, 10) : 'Recently'}
                      </span>
                      {effectiveChecked && (
                        <>
                          <span>·</span>
                          <span className="font-mono">Checked {effectiveChecked.slice(0, 10)}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap lg:flex-col items-stretch gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={alreadySaved || savingId === lead.id}
                      onClick={() => handleSaveToWorkspace(lead)}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 disabled:bg-white/[0.06] disabled:text-slate-400 text-white transition-colors whitespace-nowrap"
                    >
                      <BookmarkPlus className="w-3.5 h-3.5" />
                      <span>
                        {alreadySaved
                          ? 'In Workspace'
                          : savingId === lead.id
                            ? 'Saving...'
                            : 'Save to Workspace'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onAnalyzeLeadUrl(effectiveUrlRaw, lead.campaignName, lead.creatorOrBrand, 'url')
                      }
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-violet-600/20 hover:bg-violet-600/30 border border-violet-500/30 text-violet-200 transition-colors whitespace-nowrap"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Analyze with Gemini</span>
                    </button>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={checkingId === lead.id}
                        onClick={() => handleVerifyLink(lead)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-slate-300 transition-colors whitespace-nowrap"
                      >
                        <RefreshCw className={`w-3 h-3 ${checkingId === lead.id ? 'animate-spin' : ''}`} />
                        <span>Verify Link</span>
                      </button>

                      {safeUrl && (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-slate-300 transition-colors whitespace-nowrap"
                        >
                          <span>Open</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}

                      {lead.discoveredByUid === uid && (
                        <button
                          type="button"
                          disabled={deletingId === lead.id}
                          onClick={() => handleDeleteLead(lead)}
                          aria-label={`Remove ${lead.campaignName}`}
                          title="Remove lead"
                          className="inline-flex items-center justify-center p-1.5 text-xs font-medium rounded-lg bg-white/[0.04] hover:bg-rose-950/50 border border-white/10 hover:border-rose-500/30 text-slate-400 hover:text-rose-300 transition-colors disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
