import type {
  CampaignAnalysis,
  DifficultyLevel,
  MatchScores,
  ScoringWeights,
  UserPreferences,
  VerificationStatus,
} from '../types/clipforge';

export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  profitability: 25,
  budget: 15,
  difficulty: 15,
  risk: 15,
  nicheCompatibility: 15,
  platformCompatibility: 15,
};

export const DEFAULT_USER_PREFERENCES: Omit<UserPreferences, 'userId' | 'updatedAt'> = {
  preferredNiches: ['Podcasts', 'Business', 'Technology'],
  customNiches: [],
  preferredPlatforms: ['TikTok', 'YouTube Shorts', 'Instagram Reels'],
  minPayout: 1.0,
  preferredCampaignTypes: ['RPM / View-Based', 'Flat Fee + Bonus', 'Retainer'],
  difficultyTolerance: 'Medium',
  preferredDuration: '15s - 60s',
  searchKeywords: ['paid clipping campaign', 'creator clipping bounty'],
  preferredSources: [],
  scoringWeights: DEFAULT_SCORING_WEIGHTS,
  recurringScheduleEnabled: false,
  recurringIntervalMinutes: 60,
};

/**
 * Generates a normalized deduplication key from URL + creator + campaign name.
 */
export function buildDedupKey(
  url: string,
  creatorOrBrand: string,
  campaignName: string,
): string {
  const rawTrimmed = (url || '').trim();
  const lowerRaw = rawTrimmed.toLowerCase();
  const nonUrlSentinels = new Set([
    '',
    'not specified',
    'unknown',
    'n/a',
    'na',
    'none',
    'null',
    'undefined',
  ]);

  if (rawTrimmed && !nonUrlSentinels.has(lowerRaw) && !lowerRaw.startsWith('manual')) {
    try {
      const candidate = /^https?:\/\//i.test(rawTrimmed) ? rawTrimmed : `https://${rawTrimmed}`;
      const parsed = new URL(candidate);
      if (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        parsed.hostname.includes('.')
      ) {
        const params = new URLSearchParams(parsed.search);
        for (const key of Array.from(params.keys())) {
          const k = key.toLowerCase();
          if (k.startsWith('utm_') || k === 'ref' || k === 'fbclid' || k === 'gclid') {
            params.delete(key);
          }
        }
        const queryStr = params.toString();
        const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
        const path = parsed.pathname.replace(/\/+$/, '');
        const normalized = `${host}${path}${queryStr ? `?${queryStr}` : ''}`;
        if (normalized.length > 4) {
          return normalized.slice(0, 220);
        }
      }
    } catch {
      // Fall through to creator+campaign slug
    }
  }

  const slug = `${creatorOrBrand}__${campaignName}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `text:${slug}`.slice(0, 220) || 'text:untitled';
}

export interface CampaignScoreInput {
  payoutPer1k: number | null;
  flatPayout: number | null;
  totalBudget: number | null;
  remainingBudget: number | null;
  deadline: string;
  difficultyLevel: DifficultyLevel;
  niches: string[];
  platforms: string[];
  verificationStatus: VerificationStatus;
  campaignType?: string;
  analysis?: CampaignAnalysis | null;
}

export interface CampaignMatchReport {
  scores: MatchScores & {
    budgetAndDeadline: number;
    platformCompatibility: number;
  };
  confidenceLabel: 'High' | 'Medium' | 'Low';
  matchVerdict: 'Strong Match' | 'Good Fit' | 'Partial Match' | 'Weak Match' | 'Low Confidence';
  summary: string;
  matchedReasons: string[];
  mismatchReasons: string[];
  missingInformation: string[];
  advertisedVsGuaranteedNote: string | null;
}

function isSpecifiedField(val: string | null | undefined): boolean {
  if (!val) return false;
  const lower = val.trim().toLowerCase();
  return (
    lower !== '' &&
    lower !== 'not specified' &&
    lower !== 'unknown' &&
    lower !== 'n/a' &&
    lower !== 'none'
  );
}

function parseDeadlineDaysRemaining(deadline: string): {
  status: 'missing' | 'ongoing' | 'expired' | 'urgent' | 'short' | 'comfortable' | 'unparsed';
  daysLeft: number | null;
} {
  if (!isSpecifiedField(deadline)) {
    return { status: 'missing', daysLeft: null };
  }
  const lower = deadline.trim().toLowerCase();
  if (lower.includes('ongoing') || lower.includes('rolling') || lower === 'open') {
    return { status: 'ongoing', daysLeft: null };
  }

  let targetMs: number;
  if (/^\d{4}-\d{2}-\d{2}$/.test(deadline.trim())) {
    targetMs = Date.parse(`${deadline.trim()}T23:59:59Z`);
  } else {
    targetMs = Date.parse(deadline.trim());
  }

  if (Number.isNaN(targetMs)) {
    return { status: 'unparsed', daysLeft: null };
  }

  const daysLeft = Math.ceil((targetMs - Date.now()) / 86_400_000);
  if (daysLeft < 0) return { status: 'expired', daysLeft };
  if (daysLeft <= 2) return { status: 'urgent', daysLeft };
  if (daysLeft <= 7) return { status: 'short', daysLeft };
  return { status: 'comfortable', daysLeft };
}

/**
 * Evaluates personalized campaign fit against user preferences & weights,
 * separating advertised payout from guaranteed earning reliability,
 * checking deadlines, remaining budget, difficulty, platforms, niches, and restrictions.
 */
export function evaluateCampaignMatch(
  campaign: CampaignScoreInput,
  prefs?: Partial<UserPreferences> | null,
): CampaignMatchReport {
  const weights = prefs?.scoringWeights || DEFAULT_SCORING_WEIGHTS;
  const preferredNiches = Array.from(
    new Set([
      ...(prefs?.preferredNiches || DEFAULT_USER_PREFERENCES.preferredNiches),
      ...(prefs?.customNiches || []),
    ]),
  ).filter(Boolean);
  const preferredPlatforms = (
    prefs?.preferredPlatforms || DEFAULT_USER_PREFERENCES.preferredPlatforms
  ).filter(Boolean);
  const preferredCampaignTypes = (
    prefs?.preferredCampaignTypes || DEFAULT_USER_PREFERENCES.preferredCampaignTypes
  ).filter(Boolean);
  const minPayout = prefs?.minPayout ?? DEFAULT_USER_PREFERENCES.minPayout;
  const tolerance = prefs?.difficultyTolerance || 'Medium';

  const matchedReasons: string[] = [];
  const mismatchReasons: string[] = [];
  const missingSet = new Set<string>();
  const addMissing = (item: string) => {
    const clean = item.trim();
    if (!clean) return;
    if (!Array.from(missingSet).some((m) => m.toLowerCase() === clean.toLowerCase())) {
      missingSet.add(clean);
    }
  };

  let dataPointsPresent = 0;
  const totalDataPoints = 9;

  // 1. Verification & Restrictions Risk Audit
  let riskScore = 52;
  const verStatus = campaign.verificationStatus;
  if (verStatus === 'Campaign details confirmed') {
    riskScore = 84;
    dataPointsPresent += 1;
    matchedReasons.push('Campaign terms confirmed through structured analysis');
  } else if (verStatus === 'Source accessible') {
    riskScore = 66;
    dataPointsPresent += 0.5;
    matchedReasons.push('Public campaign page is accessible');
  } else if (verStatus === 'Potentially expired') {
    riskScore = 28;
    mismatchReasons.push('Page shows potential budget exhaustion or expiry signals');
  } else if (verStatus === 'Expired' || verStatus === 'Unavailable') {
    riskScore = 8;
    mismatchReasons.push(`Source status is ${verStatus.toLowerCase()}`);
  } else {
    riskScore = 44;
    mismatchReasons.push('Lead terms are not yet independently verified');
  }

  let hasSevereRestrictionsOrFlags = false;
  let payMethodKnown = false;
  let payTimelineKnown = false;

  if (campaign.analysis) {
    dataPointsPresent += 1;
    const { financials, restrictions, deadlinesAndApproval, verdict } = campaign.analysis;
    payMethodKnown = isSpecifiedField(financials.paymentMethod);
    payTimelineKnown = isSpecifiedField(financials.paymentTimeline);

    if (payMethodKnown && payTimelineKnown) {
      riskScore = Math.min(96, riskScore + 10);
      matchedReasons.push(
        `Clear payout terms (${financials.paymentMethod}, ${financials.paymentTimeline})`,
      );
    } else if (payMethodKnown || payTimelineKnown) {
      riskScore = Math.min(92, riskScore + 4);
      if (!payMethodKnown) addMissing('Payment method');
      if (!payTimelineKnown) addMissing('Payment timeline');
    } else {
      riskScore = Math.max(15, riskScore - 16);
      mismatchReasons.push('No payment method or payout schedule specified');
      addMissing('Payment method & timeline');
    }

    const disqualRules = restrictions.disqualifyingRules || [];
    const strictGeo =
      isSpecifiedField(restrictions.geographicLimitations) &&
      !/global|worldwide|none|all countries|no geo/i.test(restrictions.geographicLimitations);
    const strictAiBan =
      isSpecifiedField(restrictions.aiContentRestrictions) &&
      /no ai|prohibited|banned|not allowed/i.test(restrictions.aiContentRestrictions);
    const strictWatermark =
      isSpecifiedField(restrictions.watermarks) &&
      /required|must include|prohibited|no watermark/i.test(restrictions.watermarks);
    const discretionaryRej =
      isSpecifiedField(deadlinesAndApproval.rejectionConditions) &&
      /sole discretion|any reason|no guarantee/i.test(deadlinesAndApproval.rejectionConditions);

    const restrictionNotes: string[] = [];
    if (disqualRules.length > 0) restrictionNotes.push(`${disqualRules.length} disqualifying rule(s)`);
    if (strictGeo) restrictionNotes.push(`geo limit (${restrictions.geographicLimitations})`);
    if (strictAiBan) restrictionNotes.push('AI content restricted');
    if (strictWatermark) restrictionNotes.push(`watermark rule (${restrictions.watermarks})`);

    if (restrictionNotes.length > 0) {
      riskScore = Math.max(18, riskScore - Math.min(20, restrictionNotes.length * 5));
      mismatchReasons.push(`Restrictions apply: ${restrictionNotes.join('; ')}`);
    } else if (isSpecifiedField(restrictions.copyrightRestrictions)) {
      matchedReasons.push('Copyright and content restrictions are clearly stated');
    }

    if (!isSpecifiedField(restrictions.copyrightRestrictions)) {
      addMissing('Copyright clearance policy');
    }
    if (!isSpecifiedField(deadlinesAndApproval.rejectionConditions)) {
      addMissing('Clip rejection criteria');
    }

    const redFlags = verdict.redFlags || [];
    const highFlags = redFlags.filter((f) => f.severity === 'high');
    if (discretionaryRej || highFlags.length > 0) {
      hasSevereRestrictionsOrFlags = true;
      riskScore = Math.max(12, riskScore - Math.min(25, highFlags.length * 8 + (discretionaryRej ? 10 : 0)));
      if (highFlags.length > 0) {
        mismatchReasons.push(
          `${highFlags.length} high-severity risk flag(s): ${highFlags[0].title}`,
        );
      }
    }

    for (const mi of verdict.missingInformation || []) {
      addMissing(mi);
    }
  } else {
    addMissing('Deep rule & restriction analysis');
    addMissing('Payment method & timeline');
  }

  // 2. Remaining Budget & Deadline Evaluation
  let budgetComponent = 45;
  if (campaign.remainingBudget !== null && campaign.remainingBudget >= 0) {
    dataPointsPresent += 1;
    const poolRatio =
      campaign.totalBudget && campaign.totalBudget > 0
        ? campaign.remainingBudget / campaign.totalBudget
        : null;

    if (campaign.remainingBudget <= 0) {
      budgetComponent = 5;
      mismatchReasons.push('Remaining budget is $0 (campaign pool exhausted)');
    } else if (campaign.remainingBudget < 300 || (poolRatio !== null && poolRatio < 0.1)) {
      budgetComponent = 26;
      mismatchReasons.push(
        `Very limited remaining budget (${formatCurrency(campaign.remainingBudget)} left)`,
      );
    } else if (campaign.remainingBudget < 1500 || (poolRatio !== null && poolRatio < 0.25)) {
      budgetComponent = 58;
      mismatchReasons.push(
        `Tight remaining budget (${formatCurrency(campaign.remainingBudget)} left)`,
      );
    } else if (campaign.remainingBudget >= 5000) {
      budgetComponent = 94;
      matchedReasons.push(`Strong remaining budget (${formatCurrency(campaign.remainingBudget)})`);
    } else {
      budgetComponent = 78;
      matchedReasons.push(`Healthy remaining budget (${formatCurrency(campaign.remainingBudget)})`);
    }
  } else if (campaign.totalBudget !== null && campaign.totalBudget > 0) {
    dataPointsPresent += 0.5;
    budgetComponent = campaign.totalBudget >= 5000 ? 74 : 58;
    addMissing('Remaining campaign budget (only total pool stated)');
  } else {
    addMissing('Total & remaining campaign budget');
  }

  const deadlineEval = parseDeadlineDaysRemaining(campaign.deadline);
  let deadlineComponent = 45;
  if (deadlineEval.status === 'missing') {
    addMissing('Submission deadline');
  } else {
    dataPointsPresent += 1;
    if (deadlineEval.status === 'expired') {
      deadlineComponent = 8;
      mismatchReasons.push(`Deadline passed (${campaign.deadline})`);
    } else if (deadlineEval.status === 'urgent') {
      deadlineComponent = 42;
      mismatchReasons.push(`Urgent deadline: ${deadlineEval.daysLeft} day(s) left (${campaign.deadline})`);
    } else if (deadlineEval.status === 'short') {
      deadlineComponent = 72;
      matchedReasons.push(`Active deadline in ${deadlineEval.daysLeft} days (${campaign.deadline})`);
    } else if (deadlineEval.status === 'comfortable') {
      deadlineComponent = 92;
      matchedReasons.push(`Comfortable deadline (${deadlineEval.daysLeft} days left)`);
    } else if (deadlineEval.status === 'ongoing') {
      deadlineComponent = 80;
      matchedReasons.push('Ongoing campaign window');
    } else {
      deadlineComponent = 65;
    }
  }

  const budgetScore = Math.round(budgetComponent * 0.6 + deadlineComponent * 0.4);

  // 3. Payout Profitability vs. Realizability (never confuse advertised payout with guaranteed earnings)
  let profitability = 32;
  const hasRpm = campaign.payoutPer1k !== null && campaign.payoutPer1k > 0;
  const hasFlat = campaign.flatPayout !== null && campaign.flatPayout > 0;
  const minViewsThreshold = campaign.analysis?.financials.minPaidViewsThreshold ?? null;
  const isHighAdvertised =
    (hasRpm && (campaign.payoutPer1k as number) >= Math.max(2.0, minPayout * 1.5)) ||
    (hasFlat && (campaign.flatPayout as number) >= 100);

  if (hasRpm) {
    dataPointsPresent += 1;
    const rpm = campaign.payoutPer1k as number;
    const ratio = rpm / Math.max(0.5, minPayout);
    profitability = Math.min(96, Math.max(28, Math.round(44 + ratio * 22)));
    if (rpm >= minPayout) {
      matchedReasons.push(`RPM (${formatCurrency(rpm)}/1K) meets your ${formatCurrency(minPayout)}/1K minimum`);
    } else {
      profitability = Math.min(profitability, 48);
      mismatchReasons.push(`RPM (${formatCurrency(rpm)}/1K) is below your ${formatCurrency(minPayout)}/1K target`);
    }
  } else if (hasFlat) {
    dataPointsPresent += 1;
    const flat = campaign.flatPayout as number;
    profitability = Math.min(92, Math.max(40, Math.round(45 + Math.log10(flat + 1) * 19)));
    matchedReasons.push(`Flat payout offered (${formatCurrency(flat)})`);
  } else {
    addMissing('Verified payout rate ($/1K views or flat fee)');
    mismatchReasons.push('Payout rate is not specified or verified');
  }

  const realizabilityBlockers: string[] = [];
  if (campaign.remainingBudget !== null && campaign.remainingBudget <= 0) {
    realizabilityBlockers.push('remaining budget is $0');
  } else if (campaign.remainingBudget === null && campaign.totalBudget === null) {
    realizabilityBlockers.push('remaining budget is undisclosed');
  } else if (campaign.remainingBudget !== null && campaign.remainingBudget < 300) {
    realizabilityBlockers.push(`only ${formatCurrency(campaign.remainingBudget)} remains in pool`);
  }
  if (minViewsThreshold !== null && minViewsThreshold >= 25000) {
    realizabilityBlockers.push(`${minViewsThreshold.toLocaleString()} minimum views required before payout`);
  }
  if (campaign.analysis && !payMethodKnown) {
    realizabilityBlockers.push('payment method is unverified');
  }
  if (verStatus === 'Unverified lead' || verStatus === 'Potentially expired') {
    realizabilityBlockers.push('campaign terms are unverified');
  } else if (verStatus === 'Expired' || verStatus === 'Unavailable') {
    realizabilityBlockers.push(`status is ${verStatus.toLowerCase()}`);
  }
  if (deadlineEval.status === 'expired') {
    realizabilityBlockers.push('submission deadline has passed');
  }
  if (hasSevereRestrictionsOrFlags) {
    realizabilityBlockers.push('high-risk approval or restriction clauses apply');
  }

  let advertisedVsGuaranteedNote: string | null = null;
  if (hasRpm || hasFlat) {
    if (campaign.remainingBudget === 0 || verStatus === 'Expired' || verStatus === 'Unavailable' || deadlineEval.status === 'expired') {
      profitability = Math.min(profitability, 22);
      const rateDesc = hasRpm ? `${formatCurrency(campaign.payoutPer1k)}/1K` : formatCurrency(campaign.flatPayout);
      advertisedVsGuaranteedNote = `Advertised ${rateDesc} payout is not actionable right now: ${realizabilityBlockers.join('; ')}.`;
      mismatchReasons.push(advertisedVsGuaranteedNote);
    } else if (isHighAdvertised && realizabilityBlockers.length > 0) {
      profitability = Math.min(profitability, 72);
      const rateDesc = hasRpm ? `${formatCurrency(campaign.payoutPer1k)}/1K` : formatCurrency(campaign.flatPayout);
      advertisedVsGuaranteedNote = `High advertised payout (${rateDesc}) is not guaranteed: ${realizabilityBlockers.join('; ')}.`;
      mismatchReasons.push(advertisedVsGuaranteedNote);
    }
  }

  // 4. Production Difficulty Fit
  let difficultyScore = 50;
  if (campaign.difficultyLevel !== 'Unknown') {
    dataPointsPresent += 1;
    const mapDiff = { Low: 1, Medium: 2, High: 3 };
    const campDiff = mapDiff[campaign.difficultyLevel];
    const userTol = mapDiff[tolerance];
    if (campDiff <= userTol) {
      difficultyScore = campDiff === 1 ? 92 : 84;
      matchedReasons.push(`${campaign.difficultyLevel} production difficulty fits your ${tolerance} tolerance`);
    } else {
      difficultyScore = Math.max(25, 78 - (campDiff - userTol) * 26);
      mismatchReasons.push(
        `${campaign.difficultyLevel} production difficulty exceeds your ${tolerance} tolerance`,
      );
    }
  } else {
    addMissing('Production difficulty & editing complexity');
  }

  // 5. Multi-Niche Compatibility
  let nicheCompatibility = 45;
  if (campaign.niches.length > 0) {
    dataPointsPresent += 1;
    const matchedNiches = campaign.niches.filter((n) =>
      preferredNiches.some(
        (pn) => n.toLowerCase().includes(pn.toLowerCase()) || pn.toLowerCase().includes(n.toLowerCase()),
      ),
    );
    if (matchedNiches.length > 0) {
      nicheCompatibility = Math.min(98, 72 + matchedNiches.length * 12);
      matchedReasons.push(`Matches ${matchedNiches.length} preferred niche${matchedNiches.length === 1 ? '' : 's'} (${matchedNiches.slice(0, 3).join(', ')})`);
    } else {
      nicheCompatibility = 36;
      mismatchReasons.push(
        `Niche mismatch: targets ${campaign.niches.slice(0, 3).join(', ')} (outside your selected niches)`,
      );
    }
  } else {
    addMissing('Target content niches');
  }

  // 6. Platform Compatibility
  let platformCompatibility = 45;
  if (campaign.platforms.length > 0) {
    dataPointsPresent += 1;
    const matchedPlats = campaign.platforms.filter((p) =>
      preferredPlatforms.some(
        (pp) => p.toLowerCase().includes(pp.toLowerCase()) || pp.toLowerCase().includes(p.toLowerCase()),
      ),
    );
    if (matchedPlats.length > 0) {
      platformCompatibility = Math.min(98, 74 + matchedPlats.length * 10);
      matchedReasons.push(`Supports ${matchedPlats.slice(0, 3).join(', ')}`);
    } else {
      platformCompatibility = 34;
      mismatchReasons.push(
        `Platform mismatch: requires ${campaign.platforms.slice(0, 3).join(', ')} (not in your preferred platforms)`,
      );
    }
  } else {
    addMissing('Supported posting platforms');
  }

  // Bonus check for preferred campaign types if provided
  if (isSpecifiedField(campaign.campaignType) && preferredCampaignTypes.length > 0) {
    const typeLower = (campaign.campaignType || '').toLowerCase();
    const typeMatch = preferredCampaignTypes.some(
      (ct) => typeLower.includes(ct.toLowerCase().split('/')[0].trim()) || ct.toLowerCase().includes(typeLower),
    );
    if (typeMatch) {
      matchedReasons.push(`Campaign format (${campaign.campaignType}) matches your preferred types`);
    }
  }

  const confidence = Math.min(
    100,
    Math.max(15, Math.round((dataPointsPresent / totalDataPoints) * 100)),
  );
  const confidenceLabel: 'High' | 'Medium' | 'Low' =
    confidence >= 75 ? 'High' : confidence >= 45 ? 'Medium' : 'Low';

  const totalWeight =
    weights.profitability +
    weights.budget +
    weights.difficulty +
    weights.risk +
    weights.nicheCompatibility +
    weights.platformCompatibility;

  const safeTotal = totalWeight > 0 ? totalWeight : 100;

  const rawOverall =
    (profitability * weights.profitability +
      budgetScore * weights.budget +
      difficultyScore * weights.difficulty +
      riskScore * weights.risk +
      nicheCompatibility * weights.nicheCompatibility +
      platformCompatibility * weights.platformCompatibility) /
    safeTotal;

  // Penalize missing evidence / low confidence so unverified listings don't outrank verified opportunities
  const confidenceMultiplier = 0.68 + (confidence / 100) * 0.32;
  let overall = Math.min(99, Math.max(8, Math.round(rawOverall * confidenceMultiplier)));
  if (verStatus === 'Expired' || verStatus === 'Unavailable' || deadlineEval.status === 'expired' || campaign.remainingBudget === 0) {
    overall = Math.min(overall, 28);
  }

  const matchVerdict: CampaignMatchReport['matchVerdict'] =
    confidence < 40
      ? 'Low Confidence'
      : overall >= 76
        ? 'Strong Match'
        : overall >= 58
          ? 'Good Fit'
          : overall >= 40
            ? 'Partial Match'
            : 'Weak Match';

  const topReason =
    matchedReasons[0] ||
    (mismatchReasons[0] ? mismatchReasons[0] : 'Insufficient campaign facts to verify fit');
  const summary =
    confidence < 40
      ? `Low confidence (${confidence}%) — ${missingSet.size} key details missing. ${topReason}.`
      : mismatchReasons.length > 0 && overall < 65
        ? `${matchVerdict}: ${mismatchReasons[0]}.`
        : `${matchVerdict}: ${topReason}.`;

  return {
    scores: {
      overall,
      profitability: Math.round(profitability),
      budgetAndDeadline: Math.round(budgetScore),
      difficulty: Math.round(difficultyScore),
      risk: Math.round(riskScore),
      nicheCompatibility: Math.round(nicheCompatibility),
      platformCompatibility: Math.round(platformCompatibility),
      confidence,
    },
    confidenceLabel,
    matchVerdict,
    summary,
    matchedReasons: matchedReasons.slice(0, 8),
    mismatchReasons: mismatchReasons.slice(0, 8),
    missingInformation: Array.from(missingSet).slice(0, 8),
    advertisedVsGuaranteedNote,
  };
}

/**
 * Computes transparent, non-fabricated match scores out of 100.
 * Missing data lowers confidence rather than inventing certainty.
 */
export function computeMatchScores(
  campaign: CampaignScoreInput,
  prefs?: Partial<UserPreferences> | null,
): MatchScores {
  const { scores } = evaluateCampaignMatch(campaign, prefs);
  return {
    overall: scores.overall,
    profitability: scores.profitability,
    difficulty: scores.difficulty,
    risk: scores.risk,
    nicheCompatibility: scores.nicheCompatibility,
    confidence: scores.confidence,
  };
}

export function formatCurrency(amount: number | null | undefined, currency = 'USD'): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) {
    return 'Not specified';
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: amount < 10 ? 2 : 0,
  }).format(amount);
}

export function formatCompactNumber(num: number): string {
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(num);
}

/**
 * Validates that a URL uses http: or https: before binding to an <a href> attribute.
 * Returns null if missing or unsafe (e.g. javascript:, data:).
 */
export function sanitizeHref(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export interface RuleBasedCalculationResult {
  estimatedPayout: number | null;
  note: string;
  hasRateData: boolean;
}

/**
 * Computes expected payout for a given view count strictly from verified campaign financials.
 * Returns null payout if neither payoutPer1k nor flatPayout is stated.
 */
export function calculateRuleBasedPayout(
  views: number,
  financials: CampaignAnalysis['financials'],
): RuleBasedCalculationResult {
  const safeViews = Math.max(0, Math.round(Number(views) || 0));
  const rpm =
    typeof financials.payoutPer1k === 'number' && Number.isFinite(financials.payoutPer1k) && financials.payoutPer1k > 0
      ? financials.payoutPer1k
      : null;
  const flat =
    typeof financials.flatPayout === 'number' && Number.isFinite(financials.flatPayout) && financials.flatPayout > 0
      ? financials.flatPayout
      : null;

  if (rpm === null && flat === null) {
    return {
      estimatedPayout: null,
      note: 'Payout rate not specified in campaign rules',
      hasRateData: false,
    };
  }

  const minViews =
    typeof financials.minPaidViewsThreshold === 'number' &&
    Number.isFinite(financials.minPaidViewsThreshold) &&
    financials.minPaidViewsThreshold > 0
      ? financials.minPaidViewsThreshold
      : null;

  if (minViews !== null && safeViews < minViews) {
    return {
      estimatedPayout: 0,
      note: `Below minimum ${minViews.toLocaleString()} view threshold`,
      hasRateData: true,
    };
  }

  let payout = (flat || 0) + (rpm ? rpm * (safeViews / 1000) : 0);
  const notes: string[] = [];

  const minPayout =
    typeof financials.minPayout === 'number' && Number.isFinite(financials.minPayout) && financials.minPayout > 0
      ? financials.minPayout
      : null;
  const maxPayout =
    typeof financials.maxPayout === 'number' && Number.isFinite(financials.maxPayout) && financials.maxPayout > 0
      ? financials.maxPayout
      : null;
  const remainingBudget =
    typeof financials.remainingBudget === 'number' &&
    Number.isFinite(financials.remainingBudget) &&
    financials.remainingBudget >= 0
      ? financials.remainingBudget
      : null;

  if (minPayout !== null && payout > 0 && payout < minPayout) {
    return {
      estimatedPayout: 0,
      note: `Accrued ${formatCurrency(payout)}, below ${formatCurrency(minPayout)} minimum payout`,
      hasRateData: true,
    };
  }

  if (maxPayout !== null && payout > maxPayout) {
    payout = maxPayout;
    notes.push(`Capped at ${formatCurrency(maxPayout)} max payout`);
  }

  if (remainingBudget !== null && payout > remainingBudget) {
    payout = remainingBudget;
    notes.push(`Capped at ${formatCurrency(remainingBudget)} remaining budget`);
  }

  if (notes.length === 0) {
    if (rpm !== null && flat !== null) {
      notes.push(`${formatCurrency(flat)} flat + ${formatCurrency(rpm)}/1K`);
    } else if (rpm !== null) {
      notes.push(`At ${formatCurrency(rpm)} per 1K views`);
    } else if (flat !== null) {
      notes.push(`Fixed ${formatCurrency(flat)} flat rate`);
    }
  }

  return {
    estimatedPayout: Math.round(payout * 100) / 100,
    note: notes.join(' · '),
    hasRateData: true,
  };
}

export function getConfidenceTier(score: number): 'High' | 'Medium' | 'Low' {
  if (score >= 75) return 'High';
  if (score >= 45) return 'Medium';
  return 'Low';
}

/**
 * Computes deduplicated total views across clipPerformance and earnings records.
 * Records sharing the same submissionId take the higher tracked view count so
 * linked submissions are never double-counted while unlinked records are preserved.
 */
export function computeUniqueTotalViews(
  clipPerformance: Array<{ submissionId?: string; views?: number }>,
  earnings: Array<{ submissionId?: string; views?: number }>,
): number {
  const bySubmission = new Map<string, number>();
  let unlinkedTotal = 0;

  for (const p of clipPerformance) {
    const v = Math.max(0, Math.round(Number(p.views) || 0));
    const subId = (p.submissionId || '').trim();
    if (subId) {
      bySubmission.set(subId, Math.max(bySubmission.get(subId) ?? 0, v));
    } else {
      unlinkedTotal += v;
    }
  }

  for (const e of earnings) {
    const v = Math.max(0, Math.round(Number(e.views) || 0));
    const subId = (e.submissionId || '').trim();
    if (subId) {
      bySubmission.set(subId, Math.max(bySubmission.get(subId) ?? 0, v));
    } else {
      unlinkedTotal += v;
    }
  }

  let total = unlinkedTotal;
  for (const v of bySubmission.values()) {
    total += v;
  }
  return total;
}

/**
 * Parses a campaign deadline string into UTC epoch milliseconds, or returns null
 * for missing, unparseable, or ongoing/rolling windows.
 */
export function parseDeadlineTimestamp(deadline: string | null | undefined): number | null {
  if (!isSpecifiedField(deadline)) return null;
  const trimmed = (deadline || '').trim();
  const lower = trimmed.toLowerCase();
  if (lower.includes('ongoing') || lower.includes('rolling') || lower === 'open') {
    return null;
  }
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? Date.parse(`${trimmed}T23:59:59Z`)
    : Date.parse(trimmed);
  return Number.isNaN(ms) ? null : ms;
}
