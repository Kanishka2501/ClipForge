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

async function apiPostJson<T>(
  endpoint: string,
  payload: unknown,
  options?: { timeoutMs?: number; fallbackError?: string; returnStatuses?: number[] },
): Promise<{ status: number; ok: boolean; data: T }> {
  const timeoutMs = options?.timeoutMs ?? 60_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const headers = await getAuthHeaders();
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const rawText = await res.text();
    let parsed: Record<string, unknown> = {};
    if (rawText) {
      try {
        parsed = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        if (!res.ok) {
          throw new Error(
            res.status === 404
              ? `API endpoint ${endpoint} is unavailable on this deployment (HTTP 404).`
              : `Server returned an unexpected response (HTTP ${res.status}). Please try again.`,
          );
        }
        throw new Error('Server returned a non-JSON response. Please retry.');
      }
    }

    if (!res.ok) {
      if (options?.returnStatuses?.includes(res.status)) {
        return { status: res.status, ok: false, data: parsed as T };
      }
      const message =
        (typeof parsed.error === 'string' && parsed.error) ||
        (typeof parsed.reason === 'string' && parsed.reason) ||
        options?.fallbackError ||
        `Request failed (HTTP ${res.status}).`;
      throw new Error(message);
    }

    return { status: res.status, ok: true, data: parsed as T };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Request timed out while waiting for the server. Please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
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
  const { data } = await apiPostJson<{
    leads: DiscoverApiLead[];
    queriesGenerated: string[];
    groundingChunksCount: number;
    duplicatesFilteredCount: number;
    executedAt: string;
  }>('/api/discover', payload, {
    timeoutMs: 95_000,
    fallbackError: 'Discovery search failed.',
  });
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
  const { ok, data } = await apiPostJson<{
    accessible: boolean;
    url: string;
    finalUrl: string;
    statusCode: number;
    title: string;
    extractedText: string;
    reason: string;
    isPotentiallyExpired: boolean;
  }>('/api/import/fetch-url', { url }, {
    timeoutMs: 25_000,
    fallbackError: 'Failed to fetch campaign URL.',
    returnStatuses: [400],
  });
  if (!ok && typeof data?.accessible !== 'boolean') {
    throw new Error(data?.reason || 'Failed to fetch campaign URL.');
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
  const { data } = await apiPostJson<{
    accessible: boolean;
    finalUrl?: string;
    verificationStatus: VerificationStatus;
    reason: string;
    lastCheckedAt: string;
  }>('/api/verify-link', { url }, {
    timeoutMs: 25_000,
    fallbackError: 'Link verification failed.',
  });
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
  const { data } = await apiPostJson<{
    analysis: Omit<CampaignAnalysis, 'id' | 'userId' | 'savedCampaignId' | 'sourceType' | 'sourceUrl' | 'createdAt' | 'updatedAt'>;
    analyzedAt: string;
  }>('/api/analyze', payload, {
    timeoutMs: 95_000,
    fallbackError: 'Gemini campaign analysis failed.',
  });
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
  const { data } = await apiPostJson<{
    recommendedCampaignName: string;
    rationale: string;
    caveats: string;
  }>('/api/compare/recommend', payload, {
    timeoutMs: 60_000,
    fallbackError: 'Comparison recommendation failed.',
  });
  return data;
}
