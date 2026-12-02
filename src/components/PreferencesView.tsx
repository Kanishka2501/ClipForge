import { useEffect, useState } from 'react';
import { Check, Plus, Save, X } from 'lucide-react';
import {
  DEFAULT_NICHES,
  SUPPORTED_PLATFORMS,
  type CampaignAnalysis,
  type CampaignSource,
  type SavedCampaign,
  type ScoringWeights,
  type UserPreferences,
} from '../types/clipforge';
import { saveUserPreferences, updateSavedCampaignDetails } from '../lib/firestoreService';
import { computeMatchScores, DEFAULT_SCORING_WEIGHTS } from '../utils/scoring';

interface PreferencesViewProps {
  uid: string;
  userDisplayName: string;
  userEmail: string;
  preferences: UserPreferences;
  sources: CampaignSource[];
  savedCampaigns: SavedCampaign[];
  analyses: CampaignAnalysis[];
}

const CAMPAIGN_TYPE_OPTIONS = [
  'RPM / View-Based',
  'Flat Fee + Bonus',
  'Flat Fee',
  'Retainer',
  'Contest / Bounty',
];

export function PreferencesView({
  uid,
  userDisplayName,
  userEmail,
  preferences,
  sources,
  savedCampaigns,
  analyses,
}: PreferencesViewProps) {
  const [preferredNiches, setPreferredNiches] = useState<string[]>(preferences.preferredNiches);
  const [customNiches, setCustomNiches] = useState<string[]>(preferences.customNiches || []);
  const [newCustomNiche, setNewCustomNiche] = useState('');
  const [preferredPlatforms, setPreferredPlatforms] = useState<string[]>(
    preferences.preferredPlatforms,
  );
  const [minPayout, setMinPayout] = useState(String(preferences.minPayout));
  const [preferredCampaignTypes, setPreferredCampaignTypes] = useState<string[]>(
    preferences.preferredCampaignTypes,
  );
  const [difficultyTolerance, setDifficultyTolerance] = useState<
    UserPreferences['difficultyTolerance']
  >(preferences.difficultyTolerance);
  const [preferredDuration, setPreferredDuration] = useState(preferences.preferredDuration);
  const [searchKeywords, setSearchKeywords] = useState<string[]>(preferences.searchKeywords);
  const [newKeyword, setNewKeyword] = useState('');
  const [preferredSources, setPreferredSources] = useState<string[]>(preferences.preferredSources);
  const [weights, setWeights] = useState<ScoringWeights>(preferences.scoringWeights);
  const [recurringEnabled, setRecurringEnabled] = useState(
    Boolean(preferences.recurringScheduleEnabled),
  );
  const [recurringInterval, setRecurringInterval] = useState(
    String(preferences.recurringIntervalMinutes || 60),
  );
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    setPreferredNiches(preferences.preferredNiches || []);
    setCustomNiches(preferences.customNiches || []);
    setPreferredPlatforms(preferences.preferredPlatforms || []);
    setMinPayout(String(preferences.minPayout ?? 0));
    setPreferredCampaignTypes(preferences.preferredCampaignTypes || []);
    setDifficultyTolerance(preferences.difficultyTolerance || 'Medium');
    setPreferredDuration(preferences.preferredDuration || '15s - 60s');
    setSearchKeywords(preferences.searchKeywords || []);
    setPreferredSources(preferences.preferredSources || []);
    setWeights(preferences.scoringWeights);
    setRecurringEnabled(Boolean(preferences.recurringScheduleEnabled));
    setRecurringInterval(String(preferences.recurringIntervalMinutes || 60));
  }, [preferences]);

  const toggleItem = (list: string[], setList: (v: string[]) => void, item: string) => {
    setList(list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
  };

  const addCustomNiche = () => {
    const clean = newCustomNiche.trim();
    if (!clean) return;
    if (!customNiches.includes(clean)) setCustomNiches((prev) => [...prev, clean]);
    if (!preferredNiches.includes(clean)) setPreferredNiches((prev) => [...prev, clean]);
    setNewCustomNiche('');
  };

  const addKeyword = () => {
    const clean = newKeyword.trim();
    if (!clean) return;
    if (!searchKeywords.includes(clean)) setSearchKeywords((prev) => [...prev, clean]);
    setNewKeyword('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavedNotice(false);
    setSaveError(null);

    const parsedMinPayout = minPayout.trim() === '' ? 0 : Number(minPayout);
    if (!Number.isFinite(parsedMinPayout) || parsedMinPayout < 0) {
      setSaveError('Minimum payout ($/1K) must be a non-negative number.');
      return;
    }
    const parsedInterval = Number(recurringInterval || '60');
    if (!Number.isFinite(parsedInterval) || parsedInterval < 5 || parsedInterval > 10080) {
      setSaveError('Auto-refresh interval must be between 5 and 10,080 minutes.');
      return;
    }

    setSaving(true);
    try {
      const nextPrefs: Omit<UserPreferences, 'userId' | 'updatedAt'> = {
        preferredNiches,
        customNiches,
        preferredPlatforms,
        minPayout: Math.min(1000000, parsedMinPayout),
        preferredCampaignTypes,
        difficultyTolerance,
        preferredDuration: preferredDuration.trim() || '15s - 60s',
        searchKeywords,
        preferredSources,
        scoringWeights: weights,
        recurringScheduleEnabled: recurringEnabled,
        recurringIntervalMinutes: Math.max(5, Math.min(10080, Math.round(parsedInterval))),
      };

      await saveUserPreferences(uid, nextPrefs);

      // Recompute match scores on saved campaigns using the updated preferences, weights, and linked analysis
      const fullPrefs: UserPreferences = { userId: uid, ...nextPrefs };
      await Promise.all(
        savedCampaigns.map((camp) => {
          const linkedAnalysis =
            analyses.find((a) => a.id === camp.analysisId || a.savedCampaignId === camp.id) || null;
          const updatedScores = computeMatchScores(
            {
              payoutPer1k: camp.payoutPer1k,
              flatPayout: camp.flatPayout,
              totalBudget: camp.totalBudget,
              remainingBudget: camp.remainingBudget,
              deadline: camp.deadline,
              difficultyLevel: camp.difficultyLevel,
              niches: camp.niches,
              platforms: camp.platforms,
              verificationStatus: camp.verificationStatus,
              campaignType: camp.campaignType,
              analysis: linkedAnalysis,
            },
            fullPrefs,
          );
          return updateSavedCampaignDetails(camp.id, { matchScores: updatedScores });
        }),
      );

      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 3000);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save preferences.');
    } finally {
      setSaving(false);
    }
  };

  const allNiches = Array.from(new Set([...DEFAULT_NICHES, ...customNiches]));

  return (
    <form onSubmit={handleSave} className="space-y-6 max-w-5xl">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/[0.08] pb-6">
        <div className="space-y-1">
          <p className="text-xs font-medium text-blue-400">Editor Profile &amp; Match Engine</p>
          <h1 className="font-display text-2xl font-bold text-white tracking-tight">
            Preferences &amp; Scoring Weights
          </h1>
          <p className="text-sm text-slate-400">
            Signed in as {userDisplayName} ({userEmail}) · Preferences persist across sessions and drive search queries and match rankings.
          </p>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white transition-colors whitespace-nowrap shrink-0"
        >
          {savedNotice ? <Check className="w-4 h-4" /> : <Save className="w-4 h-4" />}
          <span>{saving ? 'Saving & Rescoring...' : savedNotice ? 'Saved!' : 'Save Preferences'}</span>
        </button>
      </div>

      {saveError && (
        <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-500/30 text-xs text-rose-300">
          {saveError}
        </div>
      )}

      {/* Multi-Niche Preferences */}
      <section className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-white">Preferred Niches</h2>
            <p className="text-xs text-slate-400">
              Prioritize multiple niches simultaneously without excluding other strong opportunities.
            </p>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={newCustomNiche}
              onChange={(e) => setNewCustomNiche(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addCustomNiche();
                }
              }}
              placeholder="Add custom niche..."
              className="px-3 py-1.5 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
            />
            <button
              type="button"
              onClick={addCustomNiche}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-slate-200"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {allNiches.map((niche) => {
            const active = preferredNiches.includes(niche);
            return (
              <button
                key={niche}
                type="button"
                onClick={() => toggleItem(preferredNiches, setPreferredNiches, niche)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                  active
                    ? 'bg-blue-600/20 border-blue-500/40 text-blue-300'
                    : 'bg-[#080A0F] border-white/[0.08] text-slate-400 hover:text-white'
                }`}
              >
                {niche}
              </button>
            );
          })}
        </div>
      </section>

      {/* Platforms & Campaign Parameters */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-4">
          <h2 className="font-display text-base font-semibold text-white">
            Platforms &amp; Campaign Types
          </h2>

          <div className="space-y-2">
            <p className="text-xs text-slate-400">Preferred Platforms</p>
            <div className="flex flex-wrap gap-2">
              {SUPPORTED_PLATFORMS.map((plat) => {
                const active = preferredPlatforms.includes(plat);
                return (
                  <button
                    key={plat}
                    type="button"
                    onClick={() => toggleItem(preferredPlatforms, setPreferredPlatforms, plat)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                      active
                        ? 'bg-blue-600/20 border-blue-500/40 text-blue-300'
                        : 'bg-[#080A0F] border-white/[0.08] text-slate-400 hover:text-white'
                    }`}
                  >
                    {plat}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs text-slate-400">Preferred Campaign Types</p>
            <div className="flex flex-wrap gap-2">
              {CAMPAIGN_TYPE_OPTIONS.map((ct) => {
                const active = preferredCampaignTypes.includes(ct);
                return (
                  <button
                    key={ct}
                    type="button"
                    onClick={() => toggleItem(preferredCampaignTypes, setPreferredCampaignTypes, ct)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                      active
                        ? 'bg-violet-600/20 border-violet-500/40 text-violet-300'
                        : 'bg-[#080A0F] border-white/[0.08] text-slate-400 hover:text-white'
                    }`}
                  >
                    {ct}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
            <div className="space-y-1">
              <label className="block text-xs text-slate-400">Min Payout ($/1K)</label>
              <input
                type="number"
                min="0"
                step="0.25"
                value={minPayout}
                onChange={(e) => setMinPayout(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-[#080A0F] border border-white/10 rounded-lg text-white"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs text-slate-400">Difficulty Tolerance</label>
              <select
                value={difficultyTolerance}
                onChange={(e) =>
                  setDifficultyTolerance(e.target.value as UserPreferences['difficultyTolerance'])
                }
                className="w-full px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
              >
                <option value="Low">Low (Simple clips)</option>
                <option value="Medium">Medium (Captions &amp; B-roll)</option>
                <option value="High">High (Motion graphics)</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-xs text-slate-400">Preferred Duration</label>
              <input
                type="text"
                value={preferredDuration}
                onChange={(e) => setPreferredDuration(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
              />
            </div>
          </div>
        </section>

        {/* Match Engine Scoring Weights */}
        <section className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Match Engine Scoring Weights
              </h2>
              <p className="text-xs text-slate-400">
                Customize how strongly each criterion influences campaign rankings.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setWeights(DEFAULT_SCORING_WEIGHTS)}
              className="text-xs text-blue-400 hover:text-blue-300 font-medium"
            >
              Reset Defaults
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {[
              {
                label: 'Balanced',
                values: DEFAULT_SCORING_WEIGHTS,
              },
              {
                label: 'Maximize Payout',
                values: { profitability: 40, budget: 20, difficulty: 10, risk: 15, nicheCompatibility: 10, platformCompatibility: 5 },
              },
              {
                label: 'Verified & Low Risk',
                values: { profitability: 15, budget: 25, difficulty: 15, risk: 35, nicheCompatibility: 5, platformCompatibility: 5 },
              },
              {
                label: 'Niche & Platform Fit',
                values: { profitability: 15, budget: 10, difficulty: 15, risk: 10, nicheCompatibility: 25, platformCompatibility: 25 },
              },
            ].map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => setWeights(preset.values)}
                className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-[#080A0F] border border-white/10 hover:border-blue-500/40 text-slate-300 hover:text-white transition-colors"
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="space-y-3">
            {(() => {
              const totalWeight =
                weights.profitability +
                weights.budget +
                weights.difficulty +
                weights.risk +
                weights.nicheCompatibility +
                weights.platformCompatibility;
              const safeTotal = totalWeight > 0 ? totalWeight : 100;
              return (
                [
                  ['profitability', 'Payout Potential (Realizability-Adjusted)'],
                  ['budget', 'Remaining Budget & Deadlines'],
                  ['difficulty', 'Production Difficulty Fit'],
                  ['risk', 'Payment Clarity, Restrictions & Risk'],
                  ['nicheCompatibility', 'Multi-Niche Compatibility'],
                  ['platformCompatibility', 'Platform Compatibility'],
                ] as Array<[keyof ScoringWeights, string]>
              ).map(([key, label]) => {
                const sharePct = Math.round((weights[key] / safeTotal) * 100);
                return (
                  <div key={key} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300">{label}</span>
                      <span className="font-mono text-blue-400 tabular-nums">
                        {weights[key]} ({sharePct}%)
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="50"
                      value={weights[key]}
                      onChange={(e) =>
                        setWeights((prev) => ({ ...prev, [key]: Number(e.target.value) }))
                      }
                      className="w-full accent-blue-600"
                    />
                  </div>
                );
              });
            })()}
          </div>
        </section>
      </div>

      {/* Saved Search Keywords, Preferred Sources, and Session Discovery Schedule */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-4">
          <h2 className="font-display text-base font-semibold text-white">
            Saved Search Keywords
          </h2>
          <div className="flex gap-2">
            <input
              type="text"
              value={newKeyword}
              onChange={(e) => setNewKeyword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addKeyword();
                }
              }}
              placeholder="Add discovery keyword..."
              className="flex-1 px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
            />
            <button
              type="button"
              onClick={addKeyword}
              className="px-3.5 py-2 text-xs font-medium rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-slate-200"
            >
              Add
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {searchKeywords.map((kw) => (
              <span
                key={kw}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs bg-[#080A0F] border border-white/10 rounded-md text-slate-300"
              >
                <span>{kw}</span>
                <button
                  type="button"
                  onClick={() => setSearchKeywords((prev) => prev.filter((x) => x !== kw))}
                  className="text-slate-500 hover:text-rose-400"
                  aria-label={`Remove ${kw}`}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        </section>

        <section className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-4">
          <h2 className="font-display text-base font-semibold text-white">
            Preferred Sources &amp; Active-Session Auto-Refresh
          </h2>

          <div className="space-y-2">
            <p className="text-xs text-slate-400">Preferred Directory Sources</p>
            {sources.length === 0 ? (
              <p className="text-xs text-slate-500">Add sources in the Source Directory first.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {sources.map((src) => {
                  const active = preferredSources.includes(src.name);
                  return (
                    <button
                      key={src.id}
                      type="button"
                      onClick={() => toggleItem(preferredSources, setPreferredSources, src.name)}
                      className={`px-2.5 py-1 text-xs rounded-md border transition-colors ${
                        active
                          ? 'bg-blue-600/20 border-blue-500/40 text-blue-300'
                          : 'bg-[#080A0F] border-white/[0.08] text-slate-400'
                      }`}
                    >
                      {src.name}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="border-t border-white/[0.06] pt-3 space-y-2">
            <label className="flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={recurringEnabled}
                onChange={(e) => setRecurringEnabled(e.target.checked)}
                className="accent-blue-600"
              />
              <span>Enable automatic discovery refresh while CLIPFORGE is open</span>
            </label>
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <span>Refresh interval (minutes):</span>
              <input
                type="number"
                min="5"
                max="1440"
                value={recurringInterval}
                onChange={(e) => setRecurringInterval(e.target.value)}
                className="w-20 px-2 py-1 text-xs font-mono bg-[#080A0F] border border-white/10 rounded text-white"
              />
            </div>
            <p className="text-[11px] text-slate-500">
              Runs real Google Search-grounded discovery queries only while your browser session is active; every run is logged in Search History.
            </p>
          </div>
        </section>
      </div>
    </form>
  );
}
