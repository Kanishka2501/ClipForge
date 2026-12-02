import { auth } from './firebase';
import type { CampaignAnalysis, VerificationStatus } from '../types/clipforge';

async function getAuthHeaders(): Promise<HeadersInit> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('You must be signed in to perform this action.');
  }
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export interface DiscoverApiLead {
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
  dedupKey: string;
  verificationStatus: VerificationStatus;
  discoveredAt: string;
  lastCheckedAt: string;
}

export async function discoverPublicCampaigns(payload: {
  keywords: string;
  savedKeywords?: string[];
  niches: string[];
  customNiches?: string[];
  platforms: string[];
  campaignTypes: string[];
  sources: Array<{ name: string; url: string; category: string }>;
  preferredSources?: string[];
  existingDedupKeys: string[];
  existingSlugs?: string[];
}): Promise<{
  leads: DiscoverApiLead[];
  queriesGenerated: string[];
  groundingChunksCount: number;
  duplicatesFilteredCount: number;
  executedAt: string;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/discover', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Discovery search failed.');
  }
  return data;
}

export async function fetchPublicCampaignUrl(url: string): Promise<{
  accessible: boolean;
  url: string;
  finalUrl: string;
  statusCode: number;
  title: string;
  extractedText: string;
  reason: string;
  isPotentiallyExpired: boolean;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/import/fetch-url', {
    method: 'POST',
    headers,
    body: JSON.stringify({ url }),
  });
  const data = await res.json();
  if (!res.ok) {
    if (typeof data?.accessible === 'boolean' && res.status === 400) {
      return data;
    }
    throw new Error(data?.error || data?.reason || 'Failed to fetch campaign URL.');
  }
  return data;
}

export async function verifyCampaignLink(url: string): Promise<{
  accessible: boolean;
  finalUrl?: string;
  verificationStatus: VerificationStatus;
  reason: string;
  lastCheckedAt: string;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/verify-link', {
    method: 'POST',
    headers,
    body: JSON.stringify({ url }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Link verification failed.');
  }
  return data;
}

export async function analyzeCampaignContent(payload: {
  sourceType: 'url' | 'text' | 'screenshot' | 'pdf' | 'document';
  sourceUrl?: string;
  textContent?: string;
  fileBase64?: string;
  fileMimeType?: string;
  fileName?: string;
}): Promise<{
  analysis: Omit<CampaignAnalysis, 'id' | 'userId' | 'savedCampaignId' | 'sourceType' | 'sourceUrl' | 'createdAt' | 'updatedAt'>;
  analyzedAt: string;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/analyze', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Gemini campaign analysis failed.');
  }
  return data;
}

export async function requestComparisonRecommendation(payload: {
  campaigns: Array<{
    campaignName: string;
    creatorOrBrand: string;
    payoutPer1k: number | null;
    flatPayout: number | null;
    totalBudget: number | null;
    remainingBudget: number | null;
    platforms: string[];
    niches: string[];
    difficultyLevel: string;
    deadline: string;
    verificationStatus: string;
    matchScores: {
      overall: number;
      profitability: number;
      difficulty: number;
      risk: number;
      confidence: number;
    };
  }>;
  preferencesSummary: string;
}): Promise<{
  recommendedCampaignName: string;
  rationale: string;
  caveats: string;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/compare/recommend', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Comparison recommendation failed.');
  }
  return data;
}
