import { useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Calculator,
  CheckCircle2,
  HelpCircle,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { CampaignAnalysis, CampaignRedFlag, EarningScenario } from '../types/clipforge';
import {
  calculateRuleBasedPayout,
  formatCompactNumber,
  formatCurrency,
  getConfidenceTier,
} from '../utils/scoring';

interface AnalysisReportPanelProps {
  analysis: Omit<CampaignAnalysis, 'id' | 'userId' | 'savedCampaignId' | 'createdAt' | 'updatedAt'>;
}

const isSpecifiedVal = (val: string | null | undefined): boolean => {
  if (!val) return false;
  const lower = val.trim().toLowerCase();
  return lower !== '' && lower !== 'not specified' && lower !== 'unknown' && lower !== 'n/a';
};

function deriveFallbackRedFlags(
  analysis: AnalysisReportPanelProps['analysis'],
): CampaignRedFlag[] {
  const flags: CampaignRedFlag[] = [];
  const { financials, restrictions, deadlinesAndApproval, confidenceScore } = analysis;
  const hasRate =
    (financials.payoutPer1k !== null && financials.payoutPer1k > 0) ||
    (financials.flatPayout !== null && financials.flatPayout > 0);

  if (!hasRate) {
    flags.push({
      severity: 'high',
      title: 'Unverified Payout Rate',
      detail: 'No numeric RPM ($/1K views) or flat payout was stated in the provided material.',
    });
  }
  if (!isSpecifiedVal(financials.paymentMethod) && !isSpecifiedVal(financials.paymentTimeline)) {
    flags.push({
      severity: 'high',
      title: 'No Payment Method or Schedule Stated',
      detail: 'Neither how clippers get paid nor when payouts settle is specified.',
    });
  } else if (!isSpecifiedVal(financials.paymentMethod) || !isSpecifiedVal(financials.paymentTimeline)) {
    flags.push({
      severity: 'medium',
      title: 'Incomplete Payment Terms',
      detail: !isSpecifiedVal(financials.paymentMethod)
        ? 'Payment method is missing from campaign terms.'
        : 'Payment settlement timeline is missing.',
    });
  }
  if (financials.remainingBudget !== null && financials.remainingBudget <= 0) {
    flags.push({
      severity: 'high',
      title: 'Remaining Budget Depleted',
      detail: 'Remaining campaign pool is $0.',
    });
  }
  if (!isSpecifiedVal(deadlinesAndApproval.rejectionConditions)) {
    flags.push({
      severity: 'medium',
      title: 'Rejection Criteria Unspecified',
      detail: 'No explicit rules define what disqualifies a clip from payout.',
    });
  }
  if (!isSpecifiedVal(restrictions.copyrightRestrictions)) {
    flags.push({
      severity: 'low',
      title: 'Copyright Policy Not Clarified',
      detail: 'Confirm music and footage clearance before editing.',
    });
  }
  if (confidenceScore < 45) {
    flags.push({
      severity: 'medium',
      title: 'Low Source Completeness',
      detail: 'Important campaign details are absent from the source material.',
    });
  }
  return flags;
}

export function AnalysisReportPanel({ analysis }: AnalysisReportPanelProps) {
  const {
    identity,
    financials,
    contentRequirements,
    restrictions,
    deadlinesAndApproval,
    verdict,
    confidenceScore,
  } = analysis;

  const [projectedViews, setProjectedViews] = useState<number>(50000);

  const safeConfidence = Math.max(0, Math.min(100, Math.round(Number(confidenceScore) || 0)));
  const confidenceTier = verdict.confidenceLabel || getConfidenceTier(safeConfidence);

  const confidenceBarColor =
    confidenceTier === 'High'
      ? 'bg-emerald-500'
      : confidenceTier === 'Medium'
        ? 'bg-amber-400'
        : 'bg-rose-500';

  const confidenceTextColor =
    confidenceTier === 'High'
      ? 'text-emerald-400'
      : confidenceTier === 'Medium'
        ? 'text-amber-300'
        : 'text-rose-400';

  const verdictStyle =
    verdict.finalVerdict === 'WORTH IT'
      ? 'text-emerald-400 border-emerald-500/30 bg-emerald-950/30'
      : verdict.finalVerdict === 'MAYBE'
        ? 'text-amber-400 border-amber-500/30 bg-amber-950/30'
        : verdict.finalVerdict === 'NOT RECOMMENDED'
          ? 'text-rose-400 border-rose-500/30 bg-rose-950/30'
          : 'text-slate-300 border-white/15 bg-white/[0.04]';

  const redFlags = useMemo(() => {
    if (Array.isArray(verdict.redFlags)) {
      return verdict.redFlags;
    }
    return deriveFallbackRedFlags(analysis);
  }, [analysis, verdict.redFlags]);

  const earningScenarios: EarningScenario[] = useMemo(() => {
    if (Array.isArray(verdict.ruleBasedEarningScenarios) && verdict.ruleBasedEarningScenarios.length > 0) {
      return verdict.ruleBasedEarningScenarios;
    }
    return [10000, 50000, 100000, 500000].map((views) => {
      const calc = calculateRuleBasedPayout(views, financials);
      return {
        views,
        estimatedPayout: calc.estimatedPayout,
        note: calc.note,
      };
    });
  }, [financials, verdict.ruleBasedEarningScenarios]);

  const liveCalculation = useMemo(
    () => calculateRuleBasedPayout(projectedViews, financials),
    [projectedViews, financials],
  );

  const highRiskCount = redFlags.filter((f) => f.severity === 'high').length;

  return (
    <div className="space-y-6">
      {/* AI Verdict Summary Banner + Confidence Meter */}
      <div className={`border rounded-xl p-5 space-y-4 ${verdictStyle}`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-medium opacity-80">AI Campaign Verdict</p>
            <h3 className="font-display text-xl font-bold tracking-tight">
              {verdict.finalVerdict}
            </h3>
            <p className="text-xs text-slate-300 opacity-90">
              Difficulty: <span className="font-semibold text-white">{verdict.difficultyLevel}</span>
              {highRiskCount > 0 && (
                <span className="ml-2 text-rose-300 font-medium">
                  · {highRiskCount} high-severity red {highRiskCount === 1 ? 'flag' : 'flags'}
                </span>
              )}
            </p>
          </div>

          <div className="w-full sm:w-64 bg-[#080A0F]/80 border border-white/10 rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400 font-medium">Confidence Indicator</span>
              <span className={`font-mono font-semibold tabular-nums ${confidenceTextColor}`}>
                {safeConfidence}% · {confidenceTier}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${confidenceBarColor}`}
                style={{ width: `${safeConfidence}%` }}
              />
            </div>
            <p className="text-[11px] text-slate-400 leading-snug">
              {verdict.confidenceRationale ||
                `${verdict.verifiedFacts.length} verified facts stated · ${verdict.missingInformation.length} missing details.`}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-slate-200 border-t border-white/10 pt-4">
          <div className="space-y-1">
            <p className="font-semibold text-white">A. Short Summary</p>
            <p className="text-slate-300 leading-relaxed">{verdict.shortSummary}</p>
          </div>
          <div className="space-y-1">
            <p className="font-semibold text-white">B. Earning Potential</p>
            <p className="text-slate-300 leading-relaxed">{verdict.earningPotential}</p>
          </div>
          <div className="space-y-1">
            <p className="font-semibold text-white">C. Difficulty</p>
            <p className="text-slate-300 leading-relaxed">{verdict.difficultyAssessment}</p>
          </div>
          <div className="space-y-1">
            <p className="font-semibold text-white">D. Risks</p>
            <p className="text-slate-300 leading-relaxed">{verdict.riskAssessment}</p>
          </div>
        </div>

        <div className="text-xs border-t border-white/10 pt-3">
          <p className="font-semibold text-white mb-1">E. Reasoning</p>
          <p className="text-slate-200 leading-relaxed">{verdict.reasoning}</p>
        </div>
      </div>

      {/* Rule-Based Earning Calculations & Interactive Estimator */}
      <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.06] pb-3">
          <div className="space-y-0.5">
            <h4 className="font-display text-sm font-semibold text-white flex items-center gap-2">
              <Calculator className="w-4 h-4 text-blue-400" />
              <span>Rule-Based Earning Calculator</span>
            </h4>
            <p className="text-xs text-slate-400">
              Model: <span className="text-slate-200 font-medium">{financials.earningModel || 'Derived from extracted rates'}</span>
              {financials.earningRuleSummary && (
                <span className="text-slate-400"> · {financials.earningRuleSummary}</span>
              )}
            </p>
          </div>
          {financials.minPaidViewsThreshold !== null && financials.minPaidViewsThreshold !== undefined && (
            <div className="text-right font-mono text-xs text-slate-300 tabular-nums">
              Min Threshold: {financials.minPaidViewsThreshold.toLocaleString()} views
            </div>
          )}
        </div>

        {/* Interactive Views Calculator */}
        <div className="bg-[#080A0F] border border-white/[0.08] rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-2 flex-1">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="projected-views-input" className="text-xs font-medium text-slate-300">
                Simulate Views Under Campaign Rules
              </label>
              <input
                id="projected-views-input"
                type="number"
                min={0}
                max={10000000}
                step={1000}
                value={projectedViews}
                onChange={(e) => setProjectedViews(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                className="w-28 px-2.5 py-1 text-xs font-mono bg-[#10131C] border border-white/15 rounded text-white text-right tabular-nums"
              />
            </div>
            <input
              type="range"
              min={1000}
              max={1000000}
              step={1000}
              value={Math.min(1000000, projectedViews)}
              onChange={(e) => setProjectedViews(Number(e.target.value))}
              aria-label="Simulated views slider"
              className="w-full accent-blue-500 cursor-pointer"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              {[10000, 50000, 100000, 250000, 500000, 1000000].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setProjectedViews(preset)}
                  className={`px-2 py-0.5 text-[11px] font-mono rounded border transition-colors ${
                    projectedViews === preset
                      ? 'bg-blue-600/20 border-blue-500/40 text-blue-300'
                      : 'bg-white/[0.03] border-white/10 text-slate-400 hover:text-white'
                  }`}
                >
                  {formatCompactNumber(preset)}
                </button>
              ))}
            </div>
          </div>

          <div className="sm:border-l border-white/[0.08] sm:pl-5 sm:min-w-[190px] space-y-1">
            <p className="text-[11px] text-slate-400">Calculated Payout</p>
            <p className="font-mono text-2xl font-bold text-blue-400 tabular-nums">
              {liveCalculation.estimatedPayout !== null
                ? formatCurrency(liveCalculation.estimatedPayout)
                : 'Unverified'}
            </p>
            <p className="text-[11px] text-slate-400 leading-snug">{liveCalculation.note}</p>
          </div>
        </div>

        {/* Standard View Scenarios */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {earningScenarios.map((scenario) => (
            <div
              key={scenario.views}
              className="bg-[#080A0F] border border-white/[0.06] rounded-lg p-3 space-y-1"
            >
              <p className="font-mono text-[11px] text-slate-400 tabular-nums">
                {formatCompactNumber(scenario.views)} views
              </p>
              <p className="font-mono text-base font-semibold text-white tabular-nums">
                {scenario.estimatedPayout !== null
                  ? formatCurrency(scenario.estimatedPayout)
                  : 'N/A'}
              </p>
              <p className="text-[11px] text-slate-500 leading-snug">{scenario.note}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Red-Flag Detection Panel */}
      <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between border-b border-white/[0.06] pb-2.5">
          <h4 className="font-display text-sm font-semibold text-white flex items-center gap-2">
            {redFlags.length > 0 ? (
              <AlertOctagon className="w-4 h-4 text-rose-400" />
            ) : (
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
            )}
            <span>Red-Flag Detection ({redFlags.length})</span>
          </h4>
          <span className="text-[11px] text-slate-400">
            Audited from stated terms &amp; missing disclosures
          </span>
        </div>

        {redFlags.length === 0 ? (
          <div className="p-3 rounded-lg bg-emerald-950/20 border border-emerald-500/20 text-xs text-emerald-300">
            No major red flags detected in the provided campaign terms. Still verify live budget availability before posting.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {redFlags.map((flag, idx) => {
              const cardClass =
                flag.severity === 'high'
                  ? 'bg-rose-950/25 border-rose-500/30 text-rose-200'
                  : flag.severity === 'medium'
                    ? 'bg-amber-950/25 border-amber-500/30 text-amber-200'
                    : 'bg-[#080A0F] border-white/10 text-slate-200';
              const labelClass =
                flag.severity === 'high'
                  ? 'text-rose-400'
                  : flag.severity === 'medium'
                    ? 'text-amber-400'
                    : 'text-slate-400';

              return (
                <div key={`${flag.title}-${idx}`} className={`border rounded-lg p-3 space-y-1 ${cardClass}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold">{flag.title}</span>
                    <span className={`text-[10px] font-mono uppercase tracking-wider ${labelClass}`}>
                      {flag.severity}
                    </span>
                  </div>
                  <p className="text-xs opacity-85 leading-relaxed">{flag.detail}</p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Epistemic Clarity: Verified Facts vs AI Assessments vs Missing */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-[#080A0F] border border-white/[0.08] rounded-xl p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>Verified Facts Stated</span>
          </div>
          {verdict.verifiedFacts.length === 0 ? (
            <p className="text-xs text-slate-500">None explicitly verified.</p>
          ) : (
            <ul className="space-y-1.5 text-xs text-slate-300 list-disc list-inside">
              {verdict.verifiedFacts.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="bg-[#080A0F] border border-white/[0.08] rounded-xl p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-blue-400">
            <HelpCircle className="w-4 h-4 shrink-0" />
            <span>AI Assessments (Inferred)</span>
          </div>
          {verdict.inferredAssessments.length === 0 ? (
            <p className="text-xs text-slate-500">No inferences added.</p>
          ) : (
            <ul className="space-y-1.5 text-xs text-slate-300 list-disc list-inside">
              {verdict.inferredAssessments.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="bg-[#080A0F] border border-white/[0.08] rounded-xl p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-400">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Missing Information</span>
          </div>
          {verdict.missingInformation.length === 0 ? (
            <p className="text-xs text-slate-500">All major terms specified.</p>
          ) : (
            <ul className="space-y-1.5 text-xs text-slate-300 list-disc list-inside">
              {verdict.missingInformation.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Structured 4-Card Extraction */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-4 space-y-3">
          <h4 className="font-display text-sm font-semibold text-white border-b border-white/[0.06] pb-2">
            Identity &amp; Financials
          </h4>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
            <dt className="text-slate-500">Campaign Name</dt>
            <dd className="text-slate-200 font-medium">{identity.campaignName}</dd>
            <dt className="text-slate-500">Creator / Brand</dt>
            <dd className="text-slate-200">{identity.creator} / {identity.brand}</dd>
            <dt className="text-slate-500">Campaign Type</dt>
            <dd className="text-slate-200">{identity.campaignType}</dd>
            <dt className="text-slate-500">Niches</dt>
            <dd className="text-slate-200">{identity.niches.join(', ') || 'Not specified'}</dd>
            <dt className="text-slate-500">Payout / 1K Views</dt>
            <dd className="font-mono text-blue-300 tabular-nums">{formatCurrency(financials.payoutPer1k)}</dd>
            <dt className="text-slate-500">Flat Payout</dt>
            <dd className="font-mono text-slate-200 tabular-nums">{formatCurrency(financials.flatPayout)}</dd>
            <dt className="text-slate-500">Total / Remaining Budget</dt>
            <dd className="font-mono text-slate-200 tabular-nums">
              {formatCurrency(financials.totalBudget)} / {formatCurrency(financials.remainingBudget)}
            </dd>
            <dt className="text-slate-500">Min / Max Payout</dt>
            <dd className="font-mono text-slate-200 tabular-nums">
              {formatCurrency(financials.minPayout)} / {formatCurrency(financials.maxPayout)}
            </dd>
            <dt className="text-slate-500">View Thresholds</dt>
            <dd className="text-slate-300">{financials.viewThresholds}</dd>
            <dt className="text-slate-500">Payment Method &amp; Timeline</dt>
            <dd className="text-slate-300">{financials.paymentMethod} · {financials.paymentTimeline}</dd>
          </dl>
        </div>

        <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-4 space-y-3">
          <h4 className="font-display text-sm font-semibold text-white border-b border-white/[0.06] pb-2">
            Content Requirements
          </h4>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
            <dt className="text-slate-500">Supported Platforms</dt>
            <dd className="text-slate-200">{contentRequirements.supportedPlatforms.join(', ') || 'Not specified'}</dd>
            <dt className="text-slate-500">Video Duration</dt>
            <dd className="text-slate-200">{contentRequirements.videoDuration}</dd>
            <dt className="text-slate-500">Editing Requirements</dt>
            <dd className="text-slate-300">{contentRequirements.editingRequirements}</dd>
            <dt className="text-slate-500">Required Footage</dt>
            <dd className="text-slate-300">{contentRequirements.requiredFootage}</dd>
            <dt className="text-slate-500">Posting Requirements</dt>
            <dd className="text-slate-300">{contentRequirements.postingRequirements}</dd>
            <dt className="text-slate-500">Captions &amp; Hashtags</dt>
            <dd className="text-slate-300">
              {contentRequirements.captionRequirements} {contentRequirements.hashtags.length > 0 ? `(${contentRequirements.hashtags.join(' ')})` : ''}
            </dd>
            <dt className="text-slate-500">Submission Instructions</dt>
            <dd className="text-slate-300">{contentRequirements.submissionInstructions}</dd>
          </dl>
        </div>

        <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-4 space-y-3">
          <h4 className="font-display text-sm font-semibold text-white border-b border-white/[0.06] pb-2 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-400" />
            <span>Restrictions &amp; Disqualifiers</span>
          </h4>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
            <dt className="text-slate-500">Copyright</dt>
            <dd className="text-slate-300">{restrictions.copyrightRestrictions}</dd>
            <dt className="text-slate-500">Watermarks</dt>
            <dd className="text-slate-300">{restrictions.watermarks}</dd>
            <dt className="text-slate-500">Reposting / Duplicates</dt>
            <dd className="text-slate-300">{restrictions.reposting} / {restrictions.duplicateContent}</dd>
            <dt className="text-slate-500">AI-Generated Content</dt>
            <dd className="text-slate-300">{restrictions.aiContentRestrictions}</dd>
            <dt className="text-slate-500">Geographic Limits</dt>
            <dd className="text-slate-300">{restrictions.geographicLimitations}</dd>
            <dt className="text-slate-500">Restricted Categories</dt>
            <dd className="text-slate-300">{restrictions.restrictedCategories}</dd>
            <dt className="text-slate-500">Other Disqualifying Rules</dt>
            <dd className="text-slate-300">
              {restrictions.disqualifyingRules.length > 0
                ? restrictions.disqualifyingRules.join('; ')
                : 'Not specified'}
            </dd>
          </dl>
        </div>

        <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-4 space-y-3">
          <h4 className="font-display text-sm font-semibold text-white border-b border-white/[0.06] pb-2">
            Deadlines &amp; Approval
          </h4>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
            <dt className="text-slate-500">Start / End Date</dt>
            <dd className="font-mono text-slate-200">
              {deadlinesAndApproval.startDate} → {deadlinesAndApproval.endDate}
            </dd>
            <dt className="text-slate-500">Submission Deadline</dt>
            <dd className="font-mono text-amber-300">{deadlinesAndApproval.submissionDeadline}</dd>
            <dt className="text-slate-500">Approval Process</dt>
            <dd className="text-slate-300">{deadlinesAndApproval.approvalProcess}</dd>
            <dt className="text-slate-500">Rejection Conditions</dt>
            <dd className="text-slate-300">{deadlinesAndApproval.rejectionConditions}</dd>
            <dt className="text-slate-500">Payment Conditions</dt>
            <dd className="text-slate-300">{deadlinesAndApproval.paymentConditions}</dd>
          </dl>
        </div>
      </div>
    </div>
  );
}
