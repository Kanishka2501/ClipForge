import { useEffect, useMemo, useState } from 'react';
import { Columns3, RefreshCw, Sparkles } from 'lucide-react';
import type {
  CampaignAnalysis,
  SavedCampaign,
  UserPreferences,
} from '../types/clipforge';
import { requestComparisonRecommendation } from '../lib/apiClient';
import { evaluateCampaignMatch, formatCurrency, type CampaignMatchReport } from '../utils/scoring';

interface CompareViewProps {
  savedCampaigns: SavedCampaign[];
  analyses: CampaignAnalysis[];
  preferences: UserPreferences;
}

export function CompareView({
  savedCampaigns,
  analyses,
  preferences,
}: CompareViewProps) {
  const activeCampaigns = useMemo(
    () => savedCampaigns.filter((c) => c.status !== 'Archived' && c.status !== 'Rejected'),
    [savedCampaigns],
  );

  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    activeCampaigns.slice(0, 3).map((c) => c.id),
  );
  const [sortField, setSortField] = useState<'overall' | 'payout' | 'budget' | 'risk'>('overall');
  const [nicheFilter, setNicheFilter] = useState('All');
  const [recommending, setRecommending] = useState(false);
  const [recommendation, setRecommendation] = useState<{
    recommendedCampaignName: string;
    rationale: string;
    caveats: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const activeSet = new Set(activeCampaigns.map((c) => c.id));
    setSelectedIds((prev) => {
      const valid = prev.filter((id) => activeSet.has(id));
      if (valid.length === 0 && activeCampaigns.length >= 2) {
        return activeCampaigns.slice(0, 3).map((c) => c.id);
      }
      if (valid.length !== prev.length) {
        return valid;
      }
      return prev;
    });
  }, [activeCampaigns]);

  const toggleSelect = (id: string) => {
    setError(null);
    setSelectedIds((prev) =>
      prev.includes(id)
        ? prev.filter((x) => x !== id)
        : prev.length < 4
          ? [...prev, id]
          : prev,
    );
  };

  const availableNiches = Array.from(
    new Set(activeCampaigns.flatMap((c) => c.niches)),
  );

  const getAnalysisFor = (c: SavedCampaign) =>
    analyses.find((a) => a.id === c.analysisId || a.savedCampaignId === c.id);

  const evalById = useMemo(() => {
    const map = new Map<string, CampaignMatchReport>();
    for (const c of activeCampaigns) {
      map.set(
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
            analysis: analyses.find((a) => a.id === c.analysisId || a.savedCampaignId === c.id) || null,
          },
          preferences,
        ),
      );
    }
    return map;
  }, [activeCampaigns, analyses, preferences]);

  const candidatePool = activeCampaigns
    .filter((c) => (nicheFilter === 'All' ? true : c.niches.includes(nicheFilter)))
    .sort((a, b) => {
      if (sortField === 'payout') return (b.payoutPer1k || 0) - (a.payoutPer1k || 0);
      if (sortField === 'budget') return (b.remainingBudget || 0) - (a.remainingBudget || 0);
      if (sortField === 'risk') {
        return (evalById.get(b.id)?.scores.risk ?? b.matchScores.risk) -
          (evalById.get(a.id)?.scores.risk ?? a.matchScores.risk);
      }
      return (evalById.get(b.id)?.scores.overall ?? b.matchScores.overall) -
        (evalById.get(a.id)?.scores.overall ?? a.matchScores.overall);
    });

  const selectedCampaigns = activeCampaigns.filter((c) => selectedIds.includes(c.id));

  const handleGenerateRecommendation = async () => {
    if (selectedCampaigns.length < 2) return;
    setRecommending(true);
    setError(null);
    try {
      const payload = {
        campaigns: selectedCampaigns.map((c) => {
          const evalRes = evalById.get(c.id)!;
          return {
            campaignName: c.campaignName,
            creatorOrBrand: c.creatorOrBrand,
            payoutPer1k: c.payoutPer1k,
            flatPayout: c.flatPayout,
            totalBudget: c.totalBudget,
            remainingBudget: c.remainingBudget,
            platforms: c.platforms,
            niches: c.niches,
            difficultyLevel: c.difficultyLevel,
            deadline: c.deadline,
            verificationStatus: c.verificationStatus,
            matchScores: {
              overall: evalRes.scores.overall,
              profitability: evalRes.scores.profitability,
              difficulty: evalRes.scores.difficulty,
              risk: evalRes.scores.risk,
              confidence: evalRes.scores.confidence,
            },
          };
        }),
        preferencesSummary: `Preferred niches: ${[...preferences.preferredNiches, ...(preferences.customNiches || [])].join(', ')}. Preferred platforms: ${preferences.preferredPlatforms.join(', ')}. Min payout: $${preferences.minPayout}/1K. Difficulty tolerance: ${preferences.difficultyTolerance}. Ranking weights: payout ${preferences.scoringWeights.profitability}, budget/deadline ${preferences.scoringWeights.budget}, difficulty ${preferences.scoringWeights.difficulty}, risk/restrictions ${preferences.scoringWeights.risk}, niche ${preferences.scoringWeights.nicheCompatibility}, platform ${preferences.scoringWeights.platformCompatibility}.`,
      };
      const res = await requestComparisonRecommendation(payload);
      setRecommendation(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate comparison recommendation.');
    } finally {
      setRecommending(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/[0.08] pb-6">
        <div className="space-y-1">
          <p className="text-xs font-medium text-blue-400">Side-by-Side Decision Matrix</p>
          <h1 className="font-display text-2xl font-bold text-white tracking-tight">
            Campaign Comparison
          </h1>
          <p className="text-sm text-slate-400">
            Select 2 to 4 campaigns to evaluate payout, remaining budget, difficulty, risks, and AI match scores side-by-side.
          </p>
        </div>

        <button
          type="button"
          disabled={selectedCampaigns.length < 2 || recommending}
          onClick={handleGenerateRecommendation}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white transition-colors whitespace-nowrap shrink-0"
        >
          {recommending ? (
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Sparkles className="w-3.5 h-3.5" />
          )}
          <span>{recommending ? 'Comparing...' : 'Get AI Recommendation'}</span>
        </button>
      </div>

      {/* Selector & Sort Controls */}
      <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-medium text-slate-300">
              Select Campaigns ({selectedCampaigns.length}/4 selected)
            </p>
            {candidatePool.length >= 2 && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setSelectedIds(candidatePool.slice(0, 3).map((c) => c.id));
                  }}
                  className="px-2 py-0.5 text-[11px] rounded bg-white/[0.06] hover:bg-white/[0.1] text-slate-300"
                >
                  Select Top 3
                </button>
                {selectedIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setRecommendation(null);
                      setSelectedIds([]);
                    }}
                    className="px-2 py-0.5 text-[11px] rounded bg-white/[0.04] hover:bg-white/[0.08] text-slate-400"
                  >
                    Clear
                  </button>
                )}
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            <select
              value={nicheFilter}
              onChange={(e) => setNicheFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-slate-200"
            >
              <option value="All">All Niches</option>
              {availableNiches.map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
            <select
              value={sortField}
              onChange={(e) => setSortField(e.target.value as typeof sortField)}
              className="px-2.5 py-1.5 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-slate-200"
            >
              <option value="overall">Sort: Overall Match</option>
              <option value="payout">Sort: Payout / 1K</option>
              <option value="budget">Sort: Remaining Budget</option>
              <option value="risk">Sort: Lowest Risk</option>
            </select>
          </div>
        </div>

        {candidatePool.length === 0 ? (
          <p className="text-xs text-slate-500 py-4">
            No active campaigns in your workspace yet. Save or import at least 2 campaigns to compare.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {candidatePool.map((c) => {
              const checked = selectedIds.includes(c.id);
              const liveOverall = evalById.get(c.id)?.scores.overall ?? c.matchScores.overall;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => toggleSelect(c.id)}
                  className={`text-left p-3 rounded-lg border transition-colors flex items-start justify-between gap-3 ${
                    checked
                      ? 'bg-blue-600/15 border-blue-500/40 text-white'
                      : 'bg-[#080A0F] border-white/[0.08] text-slate-300 hover:border-white/20'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium truncate">{c.campaignName}</p>
                    <p className="text-[11px] text-slate-400 truncate">
                      {c.creatorOrBrand} · {c.payoutPer1k !== null ? `${formatCurrency(c.payoutPer1k)}/1K` : c.flatPayout !== null ? `${formatCurrency(c.flatPayout)} flat` : 'Unverified'}
                    </p>
                  </div>
                  <span className="font-mono text-xs text-blue-400 shrink-0 tabular-nums">
                    {liveOverall}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-rose-950/50 border border-rose-500/30 text-xs text-rose-300">
          {error}
        </div>
      )}

      {recommendation && (
        <div className="bg-blue-950/25 border border-blue-500/30 rounded-xl p-5 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-blue-300">
            <Sparkles className="w-4 h-4" />
            <span>Recommended Opportunity: {recommendation.recommendedCampaignName}</span>
          </div>
          <p className="text-sm text-slate-200 leading-relaxed">{recommendation.rationale}</p>
          <p className="text-xs text-amber-300/90">Caveats &amp; Missing Info: {recommendation.caveats}</p>
        </div>
      )}

      {/* Comparison Matrix Table */}
      {selectedCampaigns.length >= 2 ? (
        <div className="bg-[#10131C] border border-white/[0.08] rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[680px]">
            <thead>
              <tr className="border-b border-white/[0.08]">
                <th className="py-3.5 px-4 text-xs font-semibold text-slate-400 w-44">Dimension</th>
                {selectedCampaigns.map((c) => (
                  <th key={c.id} className="py-3.5 px-4 text-sm font-semibold text-white">
                    <div className="truncate max-w-[220px]">{c.campaignName}</div>
                    <div className="text-[11px] font-normal text-slate-400">{c.creatorOrBrand}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-xs">
              <tr>
                <td className="py-3 px-4 text-slate-400 font-medium">AI Match Score</td>
                {selectedCampaigns.map((c) => {
                  const evalRes = evalById.get(c.id)!;
                  return (
                    <td key={c.id} className="py-3 px-4 font-mono tabular-nums">
                      <span className="text-sm font-bold text-blue-400">{evalRes.scores.overall}/100</span>
                      <span className="text-slate-500 ml-2">
                        ({evalRes.matchVerdict} · {evalRes.scores.confidence}% conf.)
                      </span>
                    </td>
                  );
                })}
              </tr>
              <tr>
                <td className="py-3 px-4 text-slate-400 font-medium">Payout Rate</td>
                {selectedCampaigns.map((c) => (
                  <td key={c.id} className="py-3 px-4 font-mono text-slate-200 tabular-nums">
                    {c.payoutPer1k !== null ? `${formatCurrency(c.payoutPer1k)} / 1K views` : 'Not specified'}
                    {c.flatPayout !== null ? ` + ${formatCurrency(c.flatPayout)} flat` : ''}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 px-4 text-slate-400 font-medium">Total Budget</td>
                {selectedCampaigns.map((c) => (
                  <td key={c.id} className="py-3 px-4 font-mono text-slate-200 tabular-nums">
                    {formatCurrency(c.totalBudget)}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 px-4 text-slate-400 font-medium">Remaining Budget</td>
                {selectedCampaigns.map((c) => (
                  <td key={c.id} className="py-3 px-4 font-mono text-slate-200 tabular-nums">
                    {formatCurrency(c.remainingBudget)}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 px-4 text-slate-400 font-medium">Platforms</td>
                {selectedCampaigns.map((c) => (
                  <td key={c.id} className="py-3 px-4 text-slate-300">
                    {c.platforms.join(', ') || 'Not specified'}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 px-4 text-slate-400 font-medium">Requirements &amp; Duration</td>
                {selectedCampaigns.map((c) => {
                  const an = getAnalysisFor(c);
                  return (
                    <td key={c.id} className="py-3 px-4 text-slate-300">
                      {an
                        ? `${an.contentRequirements.videoDuration} · ${an.contentRequirements.editingRequirements}`
                        : c.notes || 'Not yet analyzed'}
                    </td>
                  );
                })}
              </tr>
              <tr>
                <td className="py-3 px-4 text-slate-400 font-medium">Difficulty</td>
                {selectedCampaigns.map((c) => {
                  const evalRes = evalById.get(c.id)!;
                  return (
                    <td key={c.id} className="py-3 px-4 text-slate-200">
                      {c.difficultyLevel} (Score {evalRes.scores.difficulty}/100)
                    </td>
                  );
                })}
              </tr>
              <tr>
                <td className="py-3 px-4 text-slate-400 font-medium">Deadline</td>
                {selectedCampaigns.map((c) => (
                  <td key={c.id} className="py-3 px-4 font-mono text-amber-300 tabular-nums">
                    {c.deadline}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 px-4 text-slate-400 font-medium">Risks &amp; Verification</td>
                {selectedCampaigns.map((c) => {
                  const an = getAnalysisFor(c);
                  const evalRes = evalById.get(c.id)!;
                  return (
                    <td key={c.id} className="py-3 px-4 text-slate-300">
                      <p className="text-white font-medium mb-1">
                        {c.verificationStatus} · Risk Safety {evalRes.scores.risk}/100
                      </p>
                      <p className="text-slate-400">
                        {an ? an.verdict.riskAssessment : 'Run Gemini analysis to inspect copyright & approval risks.'}
                      </p>
                    </td>
                  );
                })}
              </tr>
              <tr>
                <td className="py-3 px-4 text-slate-400 font-medium">Match Rationale &amp; Missing Info</td>
                {selectedCampaigns.map((c) => {
                  const evalRes = evalById.get(c.id)!;
                  return (
                    <td key={c.id} className="py-3 px-4 text-slate-300 align-top space-y-1.5">
                      {evalRes.matchedReasons.length > 0 && (
                        <p className="text-emerald-300">
                          + {evalRes.matchedReasons.slice(0, 2).join('; ')}
                        </p>
                      )}
                      {evalRes.mismatchReasons.length > 0 && (
                        <p className="text-rose-300">
                          - {evalRes.mismatchReasons.slice(0, 2).join('; ')}
                        </p>
                      )}
                      {evalRes.missingInformation.length > 0 && (
                        <p className="text-amber-300/90">
                          Missing: {evalRes.missingInformation.slice(0, 3).join(', ')}
                        </p>
                      )}
                    </td>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>
      ) : (
        <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-10 text-center space-y-2">
          <Columns3 className="w-6 h-6 text-slate-500 mx-auto" />
          <p className="text-sm text-slate-300">Select at least 2 campaigns above to compare side-by-side.</p>
        </div>
      )}
    </div>
  );
}
