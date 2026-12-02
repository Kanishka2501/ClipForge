import {
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import type { ScoringWeights } from '../types/clipforge';
import type { CampaignMatchReport } from '../utils/scoring';

interface MatchExplanationPanelProps {
  report: CampaignMatchReport;
  weights: ScoringWeights;
  compact?: boolean;
}

export function MatchExplanationPanel({
  report,
  weights,
  compact = false,
}: MatchExplanationPanelProps) {
  const totalWeight =
    weights.profitability +
    weights.budget +
    weights.difficulty +
    weights.risk +
    weights.nicheCompatibility +
    weights.platformCompatibility;
  const safeTotal = totalWeight > 0 ? totalWeight : 100;

  const pct = (w: number) => Math.round((w / safeTotal) * 100);

  const factors = [
    { label: 'Payout (Realizability-Adjusted)', score: report.scores.profitability, weightPct: pct(weights.profitability) },
    { label: 'Remaining Budget & Deadlines', score: report.scores.budgetAndDeadline, weightPct: pct(weights.budget) },
    { label: 'Production Difficulty Fit', score: report.scores.difficulty, weightPct: pct(weights.difficulty) },
    { label: 'Risk & Restrictions Safety', score: report.scores.risk, weightPct: pct(weights.risk) },
    { label: 'Multi-Niche Fit', score: report.scores.nicheCompatibility, weightPct: pct(weights.nicheCompatibility) },
    { label: 'Platform Compatibility', score: report.scores.platformCompatibility, weightPct: pct(weights.platformCompatibility) },
  ];

  const verdictColor =
    report.matchVerdict === 'Strong Match'
      ? 'text-emerald-400'
      : report.matchVerdict === 'Good Fit'
        ? 'text-blue-400'
        : report.matchVerdict === 'Partial Match'
          ? 'text-amber-300'
          : 'text-rose-400';

  const confidenceColor =
    report.confidenceLabel === 'High'
      ? 'text-emerald-400'
      : report.confidenceLabel === 'Medium'
        ? 'text-amber-300'
        : 'text-rose-400';

  return (
    <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.06] pb-3.5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className={`font-semibold ${verdictColor}`}>{report.matchVerdict}</span>
            <span className="text-slate-600">·</span>
            <span className="font-mono text-slate-300 tabular-nums">
              Match {report.scores.overall}/100
            </span>
            <span className="text-slate-600">·</span>
            <span className={`font-mono tabular-nums ${confidenceColor}`}>
              Confidence {report.scores.confidence}% ({report.confidenceLabel})
            </span>
          </div>
          <p className="text-xs text-slate-300">{report.summary}</p>
        </div>

        <div className="w-full sm:w-44 space-y-1">
          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
            <span className="text-slate-400">Data Confidence</span>
            <span className={confidenceColor}>{report.scores.confidence}%</span>
          </div>
          <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
            <div
              className={`h-full rounded-full ${
                report.confidenceLabel === 'High'
                  ? 'bg-emerald-500'
                  : report.confidenceLabel === 'Medium'
                    ? 'bg-amber-400'
                    : 'bg-rose-500'
              }`}
              style={{ width: `${report.scores.confidence}%` }}
            />
          </div>
        </div>
      </div>

      {report.advertisedVsGuaranteedNote && (
        <div className="p-3 rounded-lg bg-amber-950/30 border border-amber-500/30 flex items-start gap-2.5 text-xs text-amber-200">
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-amber-300">Advertised vs. Guaranteed Payout Caution</p>
            <p className="opacity-90 leading-relaxed">{report.advertisedVsGuaranteedNote}</p>
          </div>
        </div>
      )}

      {!compact && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {factors.map((f) => (
            <div
              key={f.label}
              className="bg-[#080A0F] border border-white/[0.06] rounded-lg p-3 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-slate-400 truncate">{f.label}</span>
                <span className="font-mono text-slate-500 tabular-nums shrink-0">
                  Weight {f.weightPct}%
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex-1 h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-blue-500"
                    style={{ width: `${f.score}%` }}
                  />
                </div>
                <span className="font-mono text-xs font-semibold text-white tabular-nums">
                  {f.score}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-[#080A0F] border border-white/[0.06] rounded-lg p-3.5 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>Why It Matches</span>
          </div>
          {report.matchedReasons.length === 0 ? (
            <p className="text-xs text-slate-500">No strong preference matches verified yet.</p>
          ) : (
            <ul className="space-y-1.5 text-xs text-slate-300 list-disc list-inside">
              {report.matchedReasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="bg-[#080A0F] border border-white/[0.06] rounded-lg p-3.5 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-400">
            <XCircle className="w-3.5 h-3.5 shrink-0" />
            <span>Mismatches &amp; Cautions</span>
          </div>
          {report.mismatchReasons.length === 0 ? (
            <p className="text-xs text-slate-500">No preference conflicts detected.</p>
          ) : (
            <ul className="space-y-1.5 text-xs text-slate-300 list-disc list-inside">
              {report.mismatchReasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="bg-[#080A0F] border border-white/[0.06] rounded-lg p-3.5 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-400">
            {report.missingInformation.length > 0 ? (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <HelpCircle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>Missing Information</span>
          </div>
          {report.missingInformation.length === 0 ? (
            <p className="text-xs text-slate-500">All core evaluation terms verified.</p>
          ) : (
            <ul className="space-y-1.5 text-xs text-slate-300 list-disc list-inside">
              {report.missingInformation.map((m, i) => (
                <li key={i}>{m}</li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
