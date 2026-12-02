import {
  AlertCircle,
  ArrowUpRight,
  CalendarClock,
  Compass,
  FileUp,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type {
  AppSection,
  CampaignAnalysis,
  CampaignSubmission,
  ClipPerformance,
  DiscoveredCampaign,
  EarningRecord,
  NotificationItem,
  SavedCampaign,
  SearchHistoryEntry,
  UserPreferences,
} from '../types/clipforge';
import {
  buildDedupKey,
  computeUniqueTotalViews,
  evaluateCampaignMatch,
  formatCompactNumber,
  formatCurrency,
  parseDeadlineTimestamp,
  sanitizeHref,
} from '../utils/scoring';

interface DashboardViewProps {
  discoveredCampaigns: DiscoveredCampaign[];
  savedCampaigns: SavedCampaign[];
  analyses: CampaignAnalysis[];
  preferences: UserPreferences;
  submissions: CampaignSubmission[];
  clipPerformance: ClipPerformance[];
  earnings: EarningRecord[];
  searchHistory: SearchHistoryEntry[];
  notifications: NotificationItem[];
  universalSearch: string;
  onNavigate: (section: AppSection) => void;
  onInspectCampaign: (campaign: SavedCampaign) => void;
  onLoadDemoSamples: () => Promise<void>;
  loadingDemo: boolean;
}

export function DashboardView({
  discoveredCampaigns,
  savedCampaigns,
  analyses,
  preferences,
  submissions,
  clipPerformance,
  earnings,
  searchHistory,
  notifications,
  universalSearch,
  onNavigate,
  onInspectCampaign,
  onLoadDemoSamples,
  loadingDemo,
}: DashboardViewProps) {
  const q = universalSearch.trim().toLowerCase();

  const matchesQuery = (text: string) => (!q ? true : text.toLowerCase().includes(q));

  const activeStatuses = new Set(['Ready to Start', 'In Progress', 'Submitted', 'Under Review']);
  const activeCampaigns = savedCampaigns.filter((c) => activeStatuses.has(c.status));

  const savedKeySet = new Set(
    savedCampaigns.flatMap((s) => [
      s.dedupKey,
      buildDedupKey(s.originalUrl, s.creatorOrBrand, s.campaignName),
    ]),
  );
  const newOpportunities = discoveredCampaigns.filter((d) => !savedKeySet.has(d.dedupKey));

  const totalViews = computeUniqueTotalViews(clipPerformance, earnings);

  const totalEarnings = earnings
    .filter((e) => e.paymentStatus === 'Paid' || e.paymentStatus === 'Approved')
    .reduce((sum, e) => sum + (e.amount || 0), 0);

  const pendingPayments = earnings
    .filter((e) => e.paymentStatus === 'Pending')
    .reduce((sum, e) => sum + (e.amount || 0), 0);

  const filteredSaved = savedCampaigns.filter(
    (c) =>
      c.status !== 'Archived' &&
      c.status !== 'Rejected' &&
      matchesQuery(`${c.campaignName} ${c.creatorOrBrand} ${c.niches.join(' ')} ${c.platforms.join(' ')}`),
  );

  const evaluatedSaved = filteredSaved.map((camp) => {
    const linkedAnalysis =
      analyses.find((a) => a.id === camp.analysisId || a.savedCampaignId === camp.id) || null;
    const matchReport = evaluateCampaignMatch(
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
      preferences,
    );
    return { camp, matchReport };
  });

  const recommended = [...evaluatedSaved]
    .sort((a, b) => b.matchReport.scores.overall - a.matchReport.scores.overall)
    .slice(0, 4);

  const highestScoring = [...evaluatedSaved]
    .sort((a, b) => b.matchReport.scores.profitability - a.matchReport.scores.profitability)
    .slice(0, 4);

  const recentlyDiscovered = discoveredCampaigns
    .filter((d) => matchesQuery(`${d.campaignName} ${d.creatorOrBrand} ${d.niches.join(' ')}`))
    .slice(0, 5);

  const todayStartMs = Date.now() - 86_400_000;
  const upcomingDeadlines = filteredSaved
    .filter((c) => {
      if (c.status === 'Paid' || !c.deadline || c.deadline === 'Not specified') return false;
      const ts = parseDeadlineTimestamp(c.deadline);
      return ts !== null && ts >= todayStartMs;
    })
    .sort((a, b) => (parseDeadlineTimestamp(a.deadline) || 0) - (parseDeadlineTimestamp(b.deadline) || 0))
    .slice(0, 4);

  const limitedBudgets = filteredSaved
    .filter(
      (c) =>
        c.remainingBudget !== null &&
        (c.remainingBudget <= 1500 ||
          (c.totalBudget !== null &&
            c.totalBudget > 0 &&
            c.remainingBudget / c.totalBudget <= 0.35)),
    )
    .slice(0, 4);

  const activityItems: Array<{ id: string; title: string; detail: string; time: string }> = [
    ...notifications.slice(0, 4).map((n) => ({
      id: `notif-${n.id}`,
      title: n.title,
      detail: n.message,
      time: 'Alert',
    })),
    ...searchHistory.slice(0, 3).map((s) => ({
      id: `search-${s.id}`,
      title: `Search: ${s.keywords || s.niches.join(', ') || 'Public web'}`,
      detail: `${s.resultCount} leads returned · ${s.newDiscoveriesCount} new`,
      time: s.triggerType === 'scheduled' ? 'Scheduled' : 'Manual',
    })),
    ...submissions.slice(0, 3).map((sub) => ({
      id: `sub-${sub.id}`,
      title: `Clip submitted: ${sub.clipTitle}`,
      detail: `${sub.campaignTitle} · ${sub.platform} · ${sub.approvalStatus}`,
      time: sub.submissionDate,
    })),
  ].slice(0, 6);

  const kpis = [
    { label: 'Total Discovered', value: String(discoveredCampaigns.length), note: 'Public leads indexed' },
    { label: 'New Opportunities', value: String(newOpportunities.length), note: 'Not yet in workspace' },
    { label: 'Saved Campaigns', value: String(savedCampaigns.length), note: 'Tracked in workspace' },
    { label: 'Active Campaigns', value: String(activeCampaigns.length), note: 'In progress or review' },
    { label: 'Submitted Clips', value: String(submissions.length), note: 'Logged deliveries' },
    { label: 'Total Views', value: formatCompactNumber(totalViews), note: 'Recorded clip views' },
    { label: 'Total Earnings', value: formatCurrency(totalEarnings), note: 'Approved & paid' },
    { label: 'Pending Payments', value: formatCurrency(pendingPayments), note: 'Awaiting payout' },
  ];

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/[0.08] pb-6">
        <div className="space-y-1">
          <p className="text-xs font-medium text-blue-400">
            Command Centre
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
            Campaign Intelligence Overview
          </h1>
          <p className="text-sm text-slate-400">
            FIND BETTER CAMPAIGNS. SPEND LESS TIME SEARCHING. EARN SMARTER.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {savedCampaigns.length === 0 && (
            <button
              type="button"
              onClick={onLoadDemoSamples}
              disabled={loadingDemo}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-slate-200 transition-colors whitespace-nowrap"
            >
              {loadingDemo ? 'Loading...' : 'Load DEMO DATA Samples'}
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('importer')}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 text-slate-100 transition-colors whitespace-nowrap"
          >
            <FileUp className="w-3.5 h-3.5" />
            <span>Import Campaign</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('discovery')}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap"
          >
            <Compass className="w-3.5 h-3.5" />
            <span>Discover Campaigns</span>
          </button>
        </div>
      </div>

      {/* 8-Metric KPI Grid */}
      <section aria-label="Workspace key metrics" className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {kpis.map((kpi) => (
          <div
            key={kpi.label}
            className="bg-[#10131C] border border-white/[0.08] rounded-xl p-4 space-y-1.5"
          >
            <p className="text-xs text-slate-400">{kpi.label}</p>
            <p className="font-mono text-2xl font-semibold text-white tabular-nums">
              {kpi.value}
            </p>
            <p className="text-[11px] text-slate-500">{kpi.note}</p>
          </div>
        ))}
      </section>

      {/* Recommended & Highest-Scoring */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-4 border-b border-white/[0.06] pb-3">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-blue-400" />
              <h2 className="font-display text-base font-semibold text-white">
                Recommended Opportunities
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('workspace')}
              className="text-xs text-blue-400 hover:text-blue-300 font-medium whitespace-nowrap"
            >
              View Workspace
            </button>
          </div>

          {recommended.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <p className="text-sm text-slate-400">No saved or analyzed campaigns yet.</p>
              <p className="text-xs text-slate-500">
                Run public discovery or import a campaign brief to generate match rankings.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {recommended.map(({ camp: item, matchReport }) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onInspectCampaign(item)}
                  className="w-full text-left py-3 first:pt-1 last:pb-1 hover:bg-white/[0.02] transition-colors flex items-start justify-between gap-4"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-medium text-slate-100 truncate">
                      {item.campaignName}
                    </p>
                    <p className="text-xs text-slate-400 truncate">
                      {item.creatorOrBrand} · {item.niches.slice(0, 2).join(', ') || 'General'} · Confidence {matchReport.scores.confidence}%
                    </p>
                    <p className="text-[11px] text-slate-400 line-clamp-1">
                      {matchReport.summary}
                      {matchReport.missingInformation.length > 0
                        ? ` · Missing ${matchReport.missingInformation.length} term(s)`
                        : ''}
                    </p>
                  </div>
                  <div className="text-right shrink-0 space-y-0.5">
                    <p className="font-mono text-sm font-semibold text-blue-400 tabular-nums">
                      {matchReport.scores.overall}/100
                    </p>
                    <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {item.payoutPer1k !== null
                        ? `${formatCurrency(item.payoutPer1k)}/1K`
                        : item.flatPayout !== null
                          ? `${formatCurrency(item.flatPayout)} flat`
                          : 'Payout unverified'}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-4 border-b border-white/[0.06] pb-3">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-violet-400" />
              <h2 className="font-display text-base font-semibold text-white">
                Highest-Scoring Payout &amp; Fit
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('compare')}
              className="text-xs text-blue-400 hover:text-blue-300 font-medium whitespace-nowrap"
            >
              Compare Side-by-Side
            </button>
          </div>

          {highestScoring.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <p className="text-sm text-slate-400">No scored campaigns available.</p>
              <p className="text-xs text-slate-500">
                Analyze a campaign to score profitability, difficulty, and risk.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {highestScoring.map(({ camp: item, matchReport }) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onInspectCampaign(item)}
                  className="w-full text-left py-3 first:pt-1 last:pb-1 hover:bg-white/[0.02] transition-colors flex items-start justify-between gap-4"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-medium text-slate-100 truncate">
                      {item.campaignName}
                    </p>
                    <p className="text-xs text-slate-400 truncate">
                      {item.platforms.join(', ') || 'Multi-platform'} · Difficulty: {item.difficultyLevel} · Confidence {matchReport.scores.confidence}%
                    </p>
                    {matchReport.advertisedVsGuaranteedNote && (
                      <p className="text-[11px] text-amber-300/90 line-clamp-1">
                        {matchReport.advertisedVsGuaranteedNote}
                      </p>
                    )}
                  </div>
                  <div className="text-right shrink-0 space-y-0.5">
                    <p className="font-mono text-sm font-semibold text-violet-400 tabular-nums">
                      Realizable {matchReport.scores.profitability}
                    </p>
                    <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                      Risk {matchReport.scores.risk}/100
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Recently Discovered, Upcoming Deadlines, Limited Budgets, Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
            <h2 className="font-display text-sm font-semibold text-white">
              Recently Discovered
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('discovery')}
              className="text-xs text-blue-400 hover:text-blue-300"
            >
              Open Discovery
            </button>
          </div>
          {recentlyDiscovered.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">
              No public leads discovered yet. Run a grounded web search in Campaign Discovery.
            </p>
          ) : (
            <div className="space-y-3">
              {recentlyDiscovered.map((lead) => {
                const safeUrl = sanitizeHref(lead.originalUrl);
                return (
                  <div key={lead.id} className="space-y-1 border-b border-white/[0.05] pb-2.5 last:border-0 last:pb-0">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs font-medium text-slate-100 line-clamp-1">
                        {lead.campaignName}
                      </p>
                      {safeUrl && (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-slate-400 hover:text-blue-400 shrink-0"
                          aria-label={`Open ${lead.campaignName}`}
                        >
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400">
                      {lead.creatorOrBrand} · {lead.sourceName} · {lead.verificationStatus}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-white/[0.06] pb-3">
            <CalendarClock className="w-4 h-4 text-amber-400" />
            <h2 className="font-display text-sm font-semibold text-white">
              Deadlines &amp; Limited Budgets
            </h2>
          </div>

          <div className="space-y-4">
            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-400">Upcoming Deadlines</p>
              {upcomingDeadlines.length === 0 ? (
                <p className="text-xs text-slate-500">No upcoming deadlines logged.</p>
              ) : (
                upcomingDeadlines.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onInspectCampaign(c)}
                    className="w-full text-left flex items-center justify-between gap-2 text-xs py-1 hover:text-blue-300"
                  >
                    <span className="truncate text-slate-200">{c.campaignName}</span>
                    <span className="font-mono text-amber-400 tabular-nums shrink-0">{c.deadline}</span>
                  </button>
                ))
              )}
            </div>

            <div className="space-y-2 border-t border-white/[0.06] pt-3">
              <p className="text-xs font-medium text-slate-400">Limited Remaining Budgets</p>
              {limitedBudgets.length === 0 ? (
                <p className="text-xs text-slate-500">No low-budget alerts right now.</p>
              ) : (
                limitedBudgets.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onInspectCampaign(c)}
                    className="w-full text-left flex items-center justify-between gap-2 text-xs py-1 hover:text-blue-300"
                  >
                    <span className="truncate text-slate-200 flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                      <span className="truncate">{c.campaignName}</span>
                    </span>
                    <span className="font-mono text-rose-400 tabular-nums shrink-0">
                      {formatCurrency(c.remainingBudget)} left
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </section>

        <section className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
            <h2 className="font-display text-sm font-semibold text-white">
              Recent Activity
            </h2>
          </div>
          {activityItems.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">
              Your searches, analyses, submissions, and alerts will appear here.
            </p>
          ) : (
            <div className="space-y-3">
              {activityItems.map((act) => (
                <div key={act.id} className="space-y-0.5 border-b border-white/[0.05] pb-2.5 last:border-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-medium text-slate-200 truncate">{act.title}</p>
                    <span className="text-[11px] font-mono text-slate-500 shrink-0">{act.time}</span>
                  </div>
                  <p className="text-[11px] text-slate-400 line-clamp-1">{act.detail}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
