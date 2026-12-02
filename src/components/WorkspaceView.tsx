import { Fragment, useEffect, useState } from 'react';
import {
  Archive,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Kanban,
  Plus,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Table as TableIcon,
  Trash2,
  X,
} from 'lucide-react';
import {
  CAMPAIGN_STATUSES,
  DEFAULT_NICHES,
  SUPPORTED_PLATFORMS,
  type CampaignAnalysis,
  type CampaignStatus,
  type CampaignSubmission,
  type ClipPerformance,
  type EarningRecord,
  type SavedCampaign,
  type ScoringWeights,
  type UserPreferences,
} from '../types/clipforge';
import {
  createSavedCampaign,
  deleteSavedCampaignWithCascade,
  saveUserPreferences,
  updateSavedCampaignDetails,
  updateSavedCampaignStatus,
} from '../lib/firestoreService';
import { extractReadableFirestoreError } from '../lib/firebase';
import {
  buildDedupKey,
  computeMatchScores,
  DEFAULT_SCORING_WEIGHTS,
  evaluateCampaignMatch,
  formatCurrency,
  parseDeadlineTimestamp,
  sanitizeHref,
  type CampaignMatchReport,
} from '../utils/scoring';
import { MatchExplanationPanel } from './MatchExplanationPanel';

interface WorkspaceViewProps {
  uid: string;
  savedCampaigns: SavedCampaign[];
  analyses: CampaignAnalysis[];
  submissions: CampaignSubmission[];
  clipPerformance: ClipPerformance[];
  earnings: EarningRecord[];
  preferences: UserPreferences;
  universalSearch: string;
  onInspectCampaign: (campaign: SavedCampaign) => void;
}

const KANBAN_COLUMNS: CampaignStatus[] = [
  'Discovered',
  'Saved',
  'Analyzing',
  'Ready to Start',
  'In Progress',
  'Submitted',
  'Under Review',
  'Approved',
  'Paid',
  'Rejected',
  'Archived',
];

const WEIGHT_FIELDS: { key: keyof ScoringWeights; label: string }[] = [
  { key: 'profitability', label: 'Payout & Realizability' },
  { key: 'budget', label: 'Budget & Deadline' },
  { key: 'difficulty', label: 'Production Difficulty' },
  { key: 'risk', label: 'Risk & Restrictions' },
  { key: 'nicheCompatibility', label: 'Niche Fit' },
  { key: 'platformCompatibility', label: 'Platform Fit' },
];

const WEIGHT_PRESETS: { label: string; weights: ScoringWeights }[] = [
  { label: 'Balanced', weights: { ...DEFAULT_SCORING_WEIGHTS } },
  {
    label: 'Max Payout',
    weights: {
      profitability: 40,
      budget: 20,
      difficulty: 10,
      risk: 10,
      nicheCompatibility: 10,
      platformCompatibility: 10,
    },
  },
  {
    label: 'Verified & Low Risk',
    weights: {
      profitability: 15,
      budget: 20,
      difficulty: 15,
      risk: 30,
      nicheCompatibility: 10,
      platformCompatibility: 10,
    },
  },
  {
    label: 'Niche & Platform',
    weights: {
      profitability: 15,
      budget: 10,
      difficulty: 15,
      risk: 10,
      nicheCompatibility: 25,
      platformCompatibility: 25,
    },
  },
];

export function WorkspaceView({
  uid,
  savedCampaigns,
  analyses,
  submissions,
  clipPerformance,
  earnings,
  preferences,
  universalSearch,
  onInspectCampaign,
}: WorkspaceViewProps) {
  const [viewMode, setViewMode] = useState<'table' | 'kanban'>('table');
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('Active');
  const [nicheFilter, setNicheFilter] = useState<string>('All');
  const [sortBy, setSortBy] = useState<'score' | 'payout' | 'deadline' | 'recent'>('score');

  // Personalized weight customization state
  const [showWeights, setShowWeights] = useState(false);
  const [draftWeights, setDraftWeights] = useState<ScoringWeights>(
    preferences.scoringWeights || DEFAULT_SCORING_WEIGHTS,
  );
  const [savingWeights, setSavingWeights] = useState(false);
  const [weightsMessage, setWeightsMessage] = useState<string | null>(null);
  const [weightsError, setWeightsError] = useState<string | null>(null);
  const [expandedMatchId, setExpandedMatchId] = useState<string | null>(null);

  // Quick manual add modal
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCreator, setNewCreator] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newPayout, setNewPayout] = useState('');
  const [newNiche, setNewNiche] = useState<string>(DEFAULT_NICHES[0]);
  const [newPlatform, setNewPlatform] = useState<string>(SUPPORTED_PLATFORMS[0]);
  const [newDeadline, setNewDeadline] = useState('');
  const [adding, setAdding] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (preferences.scoringWeights) {
      setDraftWeights(preferences.scoringWeights);
    }
  }, [preferences.scoringWeights]);

  const effectivePreferences: UserPreferences = {
    ...preferences,
    scoringWeights: draftWeights,
  };

  const allNicheOptions = Array.from(
    new Set([
      ...DEFAULT_NICHES,
      ...(preferences.customNiches || []),
      ...savedCampaigns.flatMap((c) => c.niches),
    ]),
  ).filter(Boolean);

  const totalDraftWeight =
    draftWeights.profitability +
    draftWeights.budget +
    draftWeights.difficulty +
    draftWeights.risk +
    draftWeights.nicheCompatibility +
    draftWeights.platformCompatibility;

  const findLinkedAnalysis = (c: SavedCampaign): CampaignAnalysis | null =>
    analyses.find((a) => a.id === c.analysisId) ||
    analyses.find((a) => a.savedCampaignId === c.id) ||
    analyses.find((a) => c.originalUrl && a.sourceUrl === c.originalUrl) ||
    null;

  const matchById = new Map<string, CampaignMatchReport>();
  for (const c of savedCampaigns) {
    matchById.set(
      c.id,
      evaluateCampaignMatch(
        {
          payoutPer1k: c.payoutPer1k,
          flatPayout: c.flatPayout,
          totalBudget: c.totalBudget,
          remainingBudget: c.remainingBudget,
          deadline: c.deadline,
          difficultyLevel: c.difficultyLevel,
          niches: c.niches,
          platforms: c.platforms,
          verificationStatus: c.verificationStatus,
          campaignType: c.campaignType,
          analysis: findLinkedAnalysis(c),
        },
        effectivePreferences,
      ),
    );
  }

  const handleSaveWeights = async () => {
    setSavingWeights(true);
    setWeightsError(null);
    setWeightsMessage(null);
    try {
      const updatedPrefs: UserPreferences = {
        ...preferences,
        scoringWeights: draftWeights,
      };
      await saveUserPreferences(uid, updatedPrefs);

      await Promise.all(
        savedCampaigns.map((c) => {
          const updatedScores = computeMatchScores(
            {
              payoutPer1k: c.payoutPer1k,
              flatPayout: c.flatPayout,
              totalBudget: c.totalBudget,
              remainingBudget: c.remainingBudget,
              deadline: c.deadline,
              difficultyLevel: c.difficultyLevel,
              niches: c.niches,
              platforms: c.platforms,
              verificationStatus: c.verificationStatus,
              campaignType: c.campaignType,
              analysis: findLinkedAnalysis(c),
            },
            updatedPrefs,
          );
          return updateSavedCampaignDetails(c.id, { matchScores: updatedScores });
        }),
      );

      setWeightsMessage(
        `Ranking weights saved and ${savedCampaigns.length} workspace campaign${savedCampaigns.length === 1 ? '' : 's'} rescored.`,
      );
    } catch (err) {
      setWeightsError(err instanceof Error ? err.message : 'Failed to save ranking weights.');
    } finally {
      setSavingWeights(false);
    }
  };

  const combinedSearch = `${universalSearch} ${searchTerm}`.trim().toLowerCase();

  const filtered = savedCampaigns
    .filter((c) => {
      if (statusFilter === 'Active') {
        if (c.status === 'Archived' || c.status === 'Rejected') return false;
      } else if (statusFilter !== 'All' && c.status !== statusFilter) {
        return false;
      }

      if (
        nicheFilter !== 'All' &&
        !c.niches.some((n) => n.toLowerCase() === nicheFilter.toLowerCase())
      ) {
        return false;
      }

      if (combinedSearch) {
        const hay = `${c.campaignName} ${c.creatorOrBrand} ${c.notes} ${c.niches.join(' ')} ${c.platforms.join(' ')}`.toLowerCase();
        if (!hay.includes(combinedSearch)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'score') {
        const scoreB = matchById.get(b.id)?.scores.overall ?? b.matchScores.overall;
        const scoreA = matchById.get(a.id)?.scores.overall ?? a.matchScores.overall;
        return scoreB - scoreA;
      }
      if (sortBy === 'payout') {
        const valB = b.payoutPer1k ?? -1;
        const valA = a.payoutPer1k ?? -1;
        if (valB !== valA) return valB - valA;
        return (b.flatPayout ?? -1) - (a.flatPayout ?? -1);
      }
      if (sortBy === 'deadline') {
        const tsA = parseDeadlineTimestamp(a.deadline);
        const tsB = parseDeadlineTimestamp(b.deadline);
        if (tsA !== null && tsB !== null) return tsA - tsB;
        if (tsA !== null) return -1;
        if (tsB !== null) return 1;
        const aMissing = !a.deadline || a.deadline === 'Not specified';
        const bMissing = !b.deadline || b.deadline === 'Not specified';
        if (aMissing !== bMissing) return aMissing ? 1 : -1;
        return a.deadline.localeCompare(b.deadline);
      }
      const toEpoch = (c: SavedCampaign) => {
        const ts = c.updatedAt as { toMillis?: () => number; seconds?: number } | undefined;
        if (ts && typeof ts.toMillis === 'function') return ts.toMillis();
        if (ts && typeof ts.seconds === 'number') return ts.seconds * 1000;
        const parsed = Date.parse(c.discoveredAt || '');
        return Number.isNaN(parsed) ? 0 : parsed;
      };
      return toEpoch(b) - toEpoch(a);
    });

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newCreator.trim()) return;
    if (newUrl.trim() && !sanitizeHref(newUrl.trim())) {
      setActionError('Original URL must start with http:// or https://.');
      return;
    }
    let payoutNum: number | null = null;
    if (newPayout.trim() !== '') {
      const parsedPayout = Number(newPayout);
      if (!Number.isFinite(parsedPayout) || parsedPayout < 0) {
        setActionError('Payout per 1K must be a non-negative number.');
        return;
      }
      payoutNum = parsedPayout;
    }

    const dedupKey = buildDedupKey(newUrl.trim(), newCreator.trim(), newName.trim());
    const slugKey = buildDedupKey('', newCreator.trim(), newName.trim());
    const existingDuplicate = savedCampaigns.find(
      (c) =>
        c.dedupKey === dedupKey ||
        buildDedupKey('', c.creatorOrBrand, c.campaignName) === slugKey,
    );
    if (existingDuplicate) {
      setActionError(
        `A matching campaign ("${existingDuplicate.campaignName}") already exists in your workspace.`,
      );
      return;
    }

    setActionError(null);
    setAdding(true);
    try {
      const scores = computeMatchScores(
        {
          payoutPer1k: payoutNum,
          flatPayout: null,
          totalBudget: null,
          remainingBudget: null,
          deadline: newDeadline.trim() || 'Not specified',
          difficultyLevel: 'Unknown',
          niches: [newNiche],
          platforms: [newPlatform],
          verificationStatus: newUrl.trim() ? 'Unverified lead' : 'Campaign details confirmed',
        },
        effectivePreferences,
      );

      await createSavedCampaign(uid, {
        discoveredCampaignId: '',
        analysisId: '',
        dedupKey,
        campaignName: newName.trim(),
        creatorOrBrand: newCreator.trim(),
        sourceName: 'Manual Entry',
        originalUrl: newUrl.trim(),
        campaignType: 'Not specified',
        status: 'Saved',
        verificationStatus: newUrl.trim() ? 'Unverified lead' : 'Campaign details confirmed',
        niches: [newNiche],
        platforms: [newPlatform],
        payoutPer1k: payoutNum,
        flatPayout: null,
        totalBudget: null,
        remainingBudget: null,
        deadline: newDeadline.trim() || 'Not specified',
        notes: '',
        difficultyLevel: 'Unknown',
        matchScores: scores,
        isDemoData: false,
        discoveredAt: new Date().toISOString(),
        lastCheckedAt: new Date().toISOString(),
      });

      setNewName('');
      setNewCreator('');
      setNewUrl('');
      setNewPayout('');
      setNewDeadline('');
      setShowQuickAdd(false);
    } catch (err) {
      setActionError(extractReadableFirestoreError(err, 'Failed to save campaign.'));
    } finally {
      setAdding(false);
    }
  };

  const handleStatusChange = async (id: string, nextStatus: CampaignStatus) => {
    setActionError(null);
    try {
      await updateSavedCampaignStatus(id, nextStatus);
    } catch (err) {
      setActionError(extractReadableFirestoreError(err, 'Failed to update campaign status.'));
    }
  };

  const handleDeleteCampaign = async (id: string) => {
    setActionError(null);
    try {
      await deleteSavedCampaignWithCascade(id, {
        analyses,
        submissions,
        clipPerformance,
        earnings,
      });
      setConfirmDeleteId(null);
    } catch (err) {
      setActionError(extractReadableFirestoreError(err, 'Failed to delete campaign.'));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/[0.08] pb-6">
        <div className="space-y-1">
          <p className="text-xs font-medium text-blue-400">Persistent Campaign Pipeline</p>
          <h1 className="font-display text-2xl font-bold text-white tracking-tight">
            Campaign Workspace
          </h1>
          <p className="text-sm text-slate-400">
            Track opportunities from discovery through submission, customize ranking weights live, and inspect personalized fit explanations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowWeights((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
              showWeights
                ? 'bg-violet-600/20 border-violet-500/40 text-violet-200'
                : 'bg-[#10131C] border-white/10 text-slate-300 hover:text-white'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Customize Weights</span>
          </button>

          <div className="flex items-center p-1 bg-[#10131C] border border-white/10 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                viewMode === 'table' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              <TableIcon className="w-3.5 h-3.5" />
              <span>Table</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('kanban')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                viewMode === 'kanban' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Kanban className="w-3.5 h-3.5" />
              <span>Kanban</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowQuickAdd((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Campaign</span>
          </button>
        </div>
      </div>

      {showWeights && (
        <div className="bg-[#10131C] border border-violet-500/30 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/[0.06] pb-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                Live Ranking Weights ({preferences.preferredNiches.slice(0, 3).join(', ') || 'All Niches'})
              </h2>
              <p className="text-xs text-slate-400">
                Adjusting sliders re-ranks campaigns immediately below. Save to persist weights and update dashboard rankings.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {WEIGHT_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setDraftWeights({ ...preset.weights })}
                  className="px-2.5 py-1 text-[11px] font-medium rounded bg-[#080A0F] border border-white/10 text-slate-300 hover:text-white hover:border-blue-500/40"
                >
                  {preset.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setDraftWeights({ ...DEFAULT_SCORING_WEIGHTS })}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded bg-[#080A0F] border border-white/10 text-slate-400 hover:text-white"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {WEIGHT_FIELDS.map(({ key, label }) => {
              const val = draftWeights[key];
              const sharePct = totalDraftWeight > 0 ? Math.round((val / totalDraftWeight) * 100) : 0;
              return (
                <div key={key} className="space-y-1.5 bg-[#080A0F] border border-white/[0.06] rounded-lg p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">{label}</span>
                    <span className="font-mono text-blue-300 tabular-nums">
                      {val} ({sharePct}%)
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="50"
                    step="5"
                    value={val}
                    onChange={(e) =>
                      setDraftWeights((prev) => ({ ...prev, [key]: Number(e.target.value) }))
                    }
                    className="w-full accent-blue-600"
                  />
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs">
              {weightsError ? (
                <span className="text-rose-400">{weightsError}</span>
              ) : weightsMessage ? (
                <span className="text-emerald-400">{weightsMessage}</span>
              ) : (
                <span className="text-slate-500">
                  Weights are normalized automatically (total points: {totalDraftWeight}).
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={handleSaveWeights}
              disabled={savingWeights}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{savingWeights ? 'Saving...' : 'Save Weights & Rescore'}</span>
            </button>
          </div>
        </div>
      )}

      {showQuickAdd && (
        <form
          onSubmit={handleQuickAdd}
          className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
        >
          <input
            type="text"
            required
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Campaign name *"
            className="px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
          />
          <input
            type="text"
            required
            value={newCreator}
            onChange={(e) => setNewCreator(e.target.value)}
            placeholder="Creator or brand *"
            className="px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
          />
          <input
            type="url"
            value={newUrl}
            onChange={(e) => setNewUrl(e.target.value)}
            placeholder="Original URL (optional)"
            className="px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
          />
          <input
            type="number"
            min="0"
            step="0.05"
            value={newPayout}
            onChange={(e) => setNewPayout(e.target.value)}
            placeholder="Payout per 1K ($)"
            className="px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
          />
          <select
            value={newNiche}
            onChange={(e) => setNewNiche(e.target.value)}
            className="px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
          >
            {allNicheOptions.map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
          <select
            value={newPlatform}
            onChange={(e) => setNewPlatform(e.target.value)}
            className="px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
          >
            {SUPPORTED_PLATFORMS.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
          <input
            type="text"
            value={newDeadline}
            onChange={(e) => setNewDeadline(e.target.value)}
            placeholder="Deadline (e.g. 2026-12-31)"
            className="px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={adding}
              className="flex-1 px-3 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 text-white"
            >
              {adding ? 'Saving...' : 'Save'}
            </button>
            <button
              type="button"
              onClick={() => setShowQuickAdd(false)}
              className="px-3 py-2 text-xs font-medium rounded-lg bg-white/[0.05] text-slate-300"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {actionError && (
        <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-500/30 text-xs text-rose-300">
          {actionError}
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search workspace campaigns, creators, notes..."
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-1.5 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-slate-200"
        >
          <option value="Active">Active Pipeline (Excl. Archived/Rejected)</option>
          <option value="All">All Statuses</option>
          {CAMPAIGN_STATUSES.map((st) => (
            <option key={st} value={st}>{st}</option>
          ))}
        </select>

        <select
          value={nicheFilter}
          onChange={(e) => setNicheFilter(e.target.value)}
          className="px-3 py-1.5 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-slate-200"
        >
          <option value="All">All Niches</option>
          {allNicheOptions.map((n) => (
            <option key={n} value={n}>{n}</option>
          ))}
        </select>

        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
          className="px-3 py-1.5 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-slate-200"
        >
          <option value="score">Sort: Personalized Match</option>
          <option value="payout">Sort: Highest RPM</option>
          <option value="deadline">Sort: Earliest Deadline</option>
          <option value="recent">Sort: Recently Updated</option>
        </select>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-12 text-center space-y-2">
          <p className="text-sm font-medium text-slate-200">No campaigns in this view.</p>
          <p className="text-xs text-slate-500">
            Save leads from Campaign Discovery, import briefs via the Universal Importer, or click Add Campaign above.
          </p>
        </div>
      ) : viewMode === 'table' ? (
        <div className="bg-[#10131C] border border-white/[0.08] rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[920px]">
            <thead>
              <tr className="border-b border-white/[0.08] text-[11px] font-medium text-slate-400">
                <th className="py-3 px-4">Campaign / Fit Rationale</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-3">Niches &amp; Platforms</th>
                <th className="py-3 px-3 text-right">Payout / 1K</th>
                <th className="py-3 px-3 text-right">Rem. Budget</th>
                <th className="py-3 px-3 text-right">Match (Conf.)</th>
                <th className="py-3 px-3">Deadline</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-xs">
              {filtered.map((item) => {
                const matchReport = matchById.get(item.id)!;
                const isExpanded = expandedMatchId === item.id;

                return (
                  <Fragment key={item.id}>
                    <tr className="hover:bg-white/[0.02] transition-colors">
                      <td className="py-3 px-4 max-w-[290px]">
                        <button
                          type="button"
                          onClick={() => onInspectCampaign(item)}
                          className="text-left group block w-full"
                        >
                          <p className="font-medium text-white group-hover:text-blue-400 truncate">
                            {item.campaignName}
                          </p>
                          <p className="text-[11px] text-slate-400 truncate">
                            {item.creatorOrBrand} · {item.verificationStatus}
                            {item.isDemoData ? ' · DEMO DATA' : ''}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate mt-0.5">
                            {matchReport.advertisedVsGuaranteedNote
                              ? matchReport.advertisedVsGuaranteedNote
                              : matchReport.summary}
                          </p>
                        </button>
                      </td>
                      <td className="py-3 px-3">
                        <select
                          value={item.status}
                          onChange={(e) =>
                            void handleStatusChange(item.id, e.target.value as CampaignStatus)
                          }
                          className="px-2 py-1 text-[11px] bg-[#080A0F] border border-white/10 rounded text-slate-200"
                        >
                          {CAMPAIGN_STATUSES.map((st) => (
                            <option key={st} value={st}>{st}</option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3 px-3 max-w-[200px]">
                        <p className="text-slate-300 truncate">{item.niches.join(', ') || 'General'}</p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {item.platforms.join(', ') || 'Not specified'}
                        </p>
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-blue-300 tabular-nums">
                        {item.payoutPer1k !== null
                          ? formatCurrency(item.payoutPer1k)
                          : item.flatPayout !== null
                            ? `${formatCurrency(item.flatPayout)} flat`
                            : '—'}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-slate-300 tabular-nums">
                        {item.remainingBudget !== null ? formatCurrency(item.remainingBudget) : '—'}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        <div className="text-white font-semibold">
                          {matchReport.scores.overall}{' '}
                          <span className="text-slate-500 text-[11px] font-normal">
                            ({matchReport.scores.confidence}%)
                          </span>
                        </div>
                        <div className="text-[10px] font-sans text-slate-400">
                          {matchReport.matchVerdict}
                          {matchReport.missingInformation.length > 0
                            ? ` · ${matchReport.missingInformation.length} missing`
                            : ''}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-400 tabular-nums whitespace-nowrap">
                        {item.deadline}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setExpandedMatchId(isExpanded ? null : item.id)}
                            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors ${
                              isExpanded
                                ? 'bg-blue-600/20 border-blue-500/40 text-blue-300'
                                : 'bg-white/[0.04] border-white/10 text-slate-300 hover:text-white'
                            }`}
                          >
                            <span>Why?</span>
                            {isExpanded ? (
                              <ChevronUp className="w-3 h-3" />
                            ) : (
                              <ChevronDown className="w-3 h-3" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => onInspectCampaign(item)}
                            className="px-2.5 py-1 text-[11px] font-medium rounded bg-white/[0.06] hover:bg-white/[0.12] text-slate-200"
                          >
                            Open
                          </button>
                          {sanitizeHref(item.originalUrl) && (
                            <a
                              href={sanitizeHref(item.originalUrl)!}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1.5 text-slate-400 hover:text-blue-400"
                              aria-label="Open source URL"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleStatusChange(item.id, 'Archived')}
                            className="p-1.5 text-slate-400 hover:text-amber-400"
                            aria-label="Archive campaign"
                          >
                            <Archive className="w-3.5 h-3.5" />
                          </button>
                          {confirmDeleteId === item.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleDeleteCampaign(item.id)}
                                className="px-2 py-0.5 text-[10px] font-semibold rounded bg-rose-600 hover:bg-rose-500 text-white"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="p-1 text-slate-400 hover:text-white"
                                aria-label="Cancel delete campaign"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(item.id)}
                              className="p-1.5 text-slate-400 hover:text-rose-400"
                              aria-label="Delete campaign"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="bg-[#080A0F]/80">
                        <td colSpan={8} className="p-4">
                          <MatchExplanationPanel
                            report={matchReport}
                            weights={draftWeights}
                            compact
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex gap-4 overflow-x-auto pb-4">
          {KANBAN_COLUMNS.filter((col) =>
            statusFilter === 'Active' ? col !== 'Archived' && col !== 'Rejected' : true,
          ).map((col) => {
            const colItems = filtered.filter((c) => c.status === col);
            return (
              <div
                key={col}
                className="w-72 shrink-0 bg-[#10131C] border border-white/[0.08] rounded-xl p-3.5 flex flex-col gap-3 max-h-[640px]"
              >
                <div className="flex items-center justify-between border-b border-white/[0.06] pb-2">
                  <h3 className="text-xs font-semibold text-white">{col}</h3>
                  <span className="font-mono text-xs text-slate-500 tabular-nums">
                    {colItems.length}
                  </span>
                </div>

                <div className="flex-1 overflow-y-auto space-y-2.5">
                  {colItems.length === 0 ? (
                    <p className="text-[11px] text-slate-600 py-4 text-center">Empty</p>
                  ) : (
                    colItems.map((item) => {
                      const matchReport = matchById.get(item.id)!;
                      return (
                        <div
                          key={item.id}
                          className="bg-[#080A0F] border border-white/[0.08] rounded-lg p-3 space-y-2"
                        >
                          <button
                            type="button"
                            onClick={() => onInspectCampaign(item)}
                            className="w-full text-left space-y-1"
                          >
                            <p className="text-xs font-medium text-white hover:text-blue-400 line-clamp-2">
                              {item.campaignName}
                            </p>
                            <p className="text-[11px] text-slate-400 truncate">
                              {item.creatorOrBrand}
                            </p>
                          </button>

                          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                            <span className="text-blue-400">
                              Match {matchReport.scores.overall}/100 ({matchReport.scores.confidence}%)
                            </span>
                            <span className="text-slate-400">
                              {item.payoutPer1k !== null
                                ? `${formatCurrency(item.payoutPer1k)}/1K`
                                : 'Unverified'}
                            </span>
                          </div>

                          <p className="text-[11px] text-slate-500 line-clamp-2">
                            {matchReport.summary}
                          </p>

                          <select
                            value={item.status}
                            onChange={(e) =>
                              void handleStatusChange(item.id, e.target.value as CampaignStatus)
                            }
                            className="w-full px-2 py-1 text-[11px] bg-[#10131C] border border-white/10 rounded text-slate-300"
                          >
                            {CAMPAIGN_STATUSES.map((st) => (
                              <option key={st} value={st}>{st}</option>
                            ))}
                          </select>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
