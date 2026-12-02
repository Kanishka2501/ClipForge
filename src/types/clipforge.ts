export const DEFAULT_NICHES = [
  'Podcasts',
  'Interviews',
  'Gaming',
  'Livestreams',
  'Motivation',
  'Self-improvement',
  'Business',
  'Entrepreneurship',
  'Finance',
  'Technology',
  'Education',
  'Fitness',
  'Sports',
  'Entertainment',
  'Comedy',
  'Commentary',
  'Lifestyle',
  'Other',
] as const;

export const SUPPORTED_PLATFORMS = [
  'TikTok',
  'YouTube Shorts',
  'Instagram Reels',
  'X / Twitter',
  'Facebook Reels',
  'Snapchat Spotlight',
] as const;

export const SOURCE_CATEGORIES = [
  'Clipping marketplaces',
  'Creator reward programs',
  'Influencer platforms',
  'Discord communities',
  'Telegram communities',
  'Social media',
  'Creator websites',
  'Other',
] as const;

export type SourceCategory = (typeof SOURCE_CATEGORIES)[number];

export const SOURCE_TYPES = [
  'Public Web',
  'Marketplace',
  'Community',
  'Direct Creator',
  'Aggregator',
  'Other',
] as const;

export type SourceType = (typeof SOURCE_TYPES)[number];

export const VERIFICATION_STATUSES = [
  'Unverified lead',
  'Source accessible',
  'Campaign details confirmed',
  'Potentially expired',
  'Expired',
  'Unavailable',
] as const;

export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const CAMPAIGN_STATUSES = [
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
] as const;

export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export type DifficultyLevel = 'Low' | 'Medium' | 'High' | 'Unknown';

export type VerdictRating =
  | 'WORTH IT'
  | 'MAYBE'
  | 'NOT RECOMMENDED'
  | 'INSUFFICIENT INFORMATION';

export interface ScoringWeights {
  profitability: number;
  budget: number;
  difficulty: number;
  risk: number;
  nicheCompatibility: number;
  platformCompatibility: number;
}

export interface MatchScores {
  overall: number;
  profitability: number;
  difficulty: number;
  risk: number;
  nicheCompatibility: number;
  confidence: number;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserPreferences {
  userId: string;
  preferredNiches: string[];
  customNiches: string[];
  preferredPlatforms: string[];
  minPayout: number;
  preferredCampaignTypes: string[];
  difficultyTolerance: 'Low' | 'Medium' | 'High';
  preferredDuration: string;
  searchKeywords: string[];
  preferredSources: string[];
  scoringWeights: ScoringWeights;
  recurringScheduleEnabled: boolean;
  recurringIntervalMinutes: number;
  updatedAt?: unknown;
}

export interface CampaignSource {
  id: string;
  userId: string;
  name: string;
  url: string;
  category: SourceCategory;
  description: string;
  sourceType: SourceType;
  isActive: boolean;
  isSuggested: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DiscoveredCampaign {
  id: string;
  discoveredByUid: string;
  visibility: 'public';
  dedupKey: string;
  campaignName: string;
  creatorOrBrand: string;
  sourceName: string;
  originalUrl: string;
  niches: string[];
  payoutSummary: string;
  verifiedPayoutPer1k: number | null;
  supportedPlatforms: string[];
  campaignType: string;
  deadline: string;
  snippet: string;
  verificationStatus: VerificationStatus;
  discoveredAt: string;
  lastCheckedAt: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SavedCampaign {
  id: string;
  userId: string;
  discoveredCampaignId: string;
  analysisId: string;
  dedupKey: string;
  campaignName: string;
  creatorOrBrand: string;
  sourceName: string;
  originalUrl: string;
  campaignType: string;
  status: CampaignStatus;
  verificationStatus: VerificationStatus;
  niches: string[];
  platforms: string[];
  payoutPer1k: number | null;
  flatPayout: number | null;
  totalBudget: number | null;
  remainingBudget: number | null;
  deadline: string;
  notes: string;
  difficultyLevel: DifficultyLevel;
  matchScores: MatchScores;
  isDemoData: boolean;
  discoveredAt: string;
  lastCheckedAt: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type RedFlagSeverity = 'high' | 'medium' | 'low';

export type ConfidenceLevel = 'High' | 'Medium' | 'Low';

export interface CampaignRedFlag {
  severity: RedFlagSeverity;
  title: string;
  detail: string;
}

export interface EarningScenario {
  views: number;
  estimatedPayout: number | null;
  note: string;
}

export interface CampaignAnalysis {
  id: string;
  userId: string;
  savedCampaignId: string;
  sourceType: 'url' | 'text' | 'screenshot' | 'pdf' | 'document';
  sourceUrl: string;
  identity: {
    campaignName: string;
    creator: string;
    brand: string;
    campaignUrl: string;
    niches: string[];
    campaignType: string;
  };
  financials: {
    payoutPer1k: number | null;
    flatPayout: number | null;
    totalBudget: number | null;
    remainingBudget: number | null;
    maxPayout: number | null;
    minPayout: number | null;
    viewThresholds: string;
    paymentMethod: string;
    paymentTimeline: string;
    earningModel?: string;
    minPaidViewsThreshold?: number | null;
    earningRuleSummary?: string;
  };
  contentRequirements: {
    supportedPlatforms: string[];
    videoDuration: string;
    editingRequirements: string;
    requiredFootage: string;
    postingRequirements: string;
    captionRequirements: string;
    hashtags: string[];
    submissionInstructions: string;
  };
  restrictions: {
    copyrightRestrictions: string;
    watermarks: string;
    reposting: string;
    duplicateContent: string;
    aiContentRestrictions: string;
    geographicLimitations: string;
    restrictedCategories: string;
    disqualifyingRules: string[];
  };
  deadlinesAndApproval: {
    startDate: string;
    endDate: string;
    submissionDeadline: string;
    approvalProcess: string;
    rejectionConditions: string;
    paymentConditions: string;
  };
  verdict: {
    shortSummary: string;
    earningPotential: string;
    difficultyLevel: DifficultyLevel;
    difficultyAssessment: string;
    riskAssessment: string;
    finalVerdict: VerdictRating;
    reasoning: string;
    verifiedFacts: string[];
    inferredAssessments: string[];
    missingInformation: string[];
    confidenceLabel?: ConfidenceLevel;
    confidenceRationale?: string;
    redFlags?: CampaignRedFlag[];
    ruleBasedEarningScenarios?: EarningScenario[];
  };
  confidenceScore: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CampaignSubmission {
  id: string;
  userId: string;
  savedCampaignId: string;
  campaignTitle: string;
  clipTitle: string;
  clipUrl: string;
  platform: string;
  submissionDate: string;
  approvalStatus: 'Submitted' | 'Under Review' | 'Approved' | 'Rejected';
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ClipPerformance {
  id: string;
  userId: string;
  submissionId: string;
  savedCampaignId: string;
  campaignTitle: string;
  clipTitle: string;
  platform: string;
  views: number;
  recordedDate: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface EarningRecord {
  id: string;
  userId: string;
  savedCampaignId: string;
  submissionId: string;
  campaignTitle: string;
  clipTitle: string;
  platform: string;
  views: number;
  amount: number;
  currency: string;
  paymentStatus: 'Pending' | 'Approved' | 'Paid';
  submissionDate: string;
  paymentDate: string;
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SearchHistoryEntry {
  id: string;
  userId: string;
  keywords: string;
  niches: string[];
  queriesGenerated: string[];
  resultCount: number;
  newDiscoveriesCount: number;
  triggerType: 'manual' | 'scheduled';
  createdAt?: unknown;
}

export interface NotificationItem {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: 'discovery' | 'deadline' | 'budget' | 'analysis' | 'payment';
  relatedCampaignId: string;
  isRead: boolean;
  createdAt?: unknown;
}

export type AppSection =
  | 'dashboard'
  | 'discovery'
  | 'sources'
  | 'importer'
  | 'workspace'
  | 'compare'
  | 'earnings'
  | 'preferences';
