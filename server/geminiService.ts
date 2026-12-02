import { GoogleGenAI, Type } from '@google/genai';
import type { GenerateContentResponse } from '@google/genai';
import { resolvePublicRedirectUrl } from './urlFetcher.ts';

let cachedAi: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets.',
    );
  }
  if (!cachedAi) {
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAi;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, operation: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`DEADLINE_EXCEEDED: ${operation} timed out after ${Math.round(timeoutMs / 1000)}s.`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes('429') ||
        msg.includes('503') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('DEADLINE_EXCEEDED');
      if (!isTransient || attempt === maxRetries) {
        throw err;
      }
      const delayMs = 800 * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

function extractJsonBlock(text: string): string {
  const trimmed = text.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fencedMatch && fencedMatch[1]) {
    return fencedMatch[1].trim();
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

export interface DiscoveryQueryInput {
  keywords: string;
  savedKeywords?: string[];
  niches: string[];
  customNiches?: string[];
  platforms: string[];
  campaignTypes: string[];
  sources: Array<{ name: string; url: string; category: string }>;
  preferredSources?: string[];
}

export interface DiscoveredLeadRaw {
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
}

export function buildDiscoveryQueries(input: DiscoveryQueryInput): string[] {
  const queries: string[] = [];
  const primaryKw = input.keywords.trim();
  const allSavedKeywords = (input.savedKeywords || [])
    .map((k) => k.trim())
    .filter((k) => k.length > 0 && k.toLowerCase() !== primaryKw.toLowerCase());

  const combinedNiches = Array.from(
    new Set([...(input.niches || []), ...(input.customNiches || [])].map((n) => n.trim()).filter(Boolean)),
  ).slice(0, 6);

  const platformHint =
    input.platforms.length > 0 ? input.platforms.slice(0, 2).join(' ') : 'TikTok Shorts';
  const typeHint =
    input.campaignTypes.length > 0 ? input.campaignTypes[0].split('/')[0].trim() : 'paid';
  const currentYear = new Date().getUTCFullYear();

  if (primaryKw) {
    queries.push(`${primaryKw} clipping campaign ${typeHint} ${platformHint}`);
  }

  for (const extraKw of allSavedKeywords.slice(0, 2)) {
    queries.push(`${extraKw} ${combinedNiches[0] || ''} creator clipping bounty`.trim());
  }

  for (const niche of combinedNiches.slice(0, 4)) {
    queries.push(`${niche} creator clipping campaign paid ${platformHint} ${currentYear}`);
  }

  if (input.sources.length > 0) {
    const preferredSet = new Set((input.preferredSources || []).map((s) => s.toLowerCase()));
    const sortedSources = [...input.sources].sort((a, b) => {
      const aPref = preferredSet.has(a.name.toLowerCase()) ? 0 : 1;
      const bPref = preferredSet.has(b.name.toLowerCase()) ? 0 : 1;
      return aPref - bPref;
    });

    for (const src of sortedSources.slice(0, 3)) {
      try {
        const parsed = new URL(src.url);
        const host = parsed.hostname.replace(/^www\./, '');
        if (host) {
          queries.push(`site:${host} ${primaryKw || combinedNiches[0] || 'clipping'} campaign`);
        }
      } catch {
        queries.push(`${src.name} ${primaryKw || 'clipping campaign'} paid`);
      }
    }
  }

  if (queries.length === 0) {
    queries.push(`paid creator clipping campaign TikTok YouTube Shorts ${currentYear}`);
    queries.push('podcast livestream clipping bounty program video editors');
  }

  return Array.from(new Set(queries)).slice(0, 6);
}

function isGroundingProxyUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    return (
      host === 'vertexaisearch.cloud.google.com' ||
      (host === 'google.com' && parsed.pathname === '/url')
    );
  } catch {
    return false;
  }
}

function extractDomainFromTitle(title: string | undefined): string | null {
  if (!title) return null;
  const trimmed = title.trim().toLowerCase().replace(/^www\./, '');
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(trimmed) && trimmed !== 'vertexaisearch.cloud.google.com') {
    return trimmed;
  }
  return null;
}

function sanitizeDiscoveryLabel(value: string, fallback: string): string {
  const clean = value.trim();
  if (!clean) return fallback;
  if (clean.toLowerCase().includes('vertexaisearch.cloud.google.com')) {
    return fallback;
  }
  return clean;
}

function isUrlGroundedByChunks(
  candidateUrl: string,
  groundedUrls: Set<string>,
  groundedHosts: Set<string>,
): boolean {
  try {
    const parsed = new URL(candidateUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (groundedUrls.has(candidateUrl) || groundedUrls.has(parsed.toString())) {
      return true;
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (!host || host === 'vertexaisearch.cloud.google.com') {
      return false;
    }
    return groundedHosts.has(host);
  } catch {
    return false;
  }
}

async function executeGroundedBatch(
  ai: GoogleGenAI,
  queriesBatch: string[],
  input: DiscoveryQueryInput,
  sourceListText: string,
): Promise<{
  leads: DiscoveredLeadRaw[];
  groundedUrls: Set<string>;
  chunksCount: number;
}> {
  const prompt = `You are a clipping campaign research assistant helping a video editor find REAL, publicly accessible paid clipping campaigns, creator clipping programs, and short-form video bounties.

Search queries to investigate via Google Search:
${queriesBatch.map((q, i) => `${i + 1}. ${q}`).join('\n')}

Target niches: ${input.niches.join(', ') || 'Any'}
Custom niches: ${(input.customNiches || []).join(', ') || 'None'}
Preferred platforms: ${input.platforms.join(', ') || 'Any'}
Preferred campaign types: ${input.campaignTypes.join(', ') || 'Any'}
Primary keywords: ${input.keywords || 'None'}
Saved user keywords: ${(input.savedKeywords || []).join(', ') || 'None'}
Active directory sources for context:
${sourceListText}

CRITICAL INTEGRITY RULES:
1. NEVER fabricate campaigns, URLs, creator names, payouts, or deadlines.
2. ONLY include leads that actually appear in your Google Search grounding results with a real, valid URL returned by Google Search.
3. NEVER claim access to private Discord channels, Telegram groups, or login-gated creator portals. If a result only mentions a gated portal, note that in the snippet.
4. If payout or deadline is not explicitly stated in the search result, set payoutSummary to "Not specified in search snippet", verifiedPayoutPer1k to null, and deadline to "Not specified".
5. Prefer direct campaign pages, creator reward announcements, or clipping marketplace listings over generic advice blogs.

Return ONLY valid JSON matching this structure:
{
  "leads": [
    {
      "campaignName": "string",
      "creatorOrBrand": "string",
      "sourceName": "string (domain or platform name)",
      "originalUrl": "https://...",
      "niches": ["string"],
      "payoutSummary": "string (exact stated payout or 'Not specified in search snippet')",
      "verifiedPayoutPer1k": null,
      "supportedPlatforms": ["string"],
      "campaignType": "string (e.g. 'RPM / View-Based', 'Flat Fee', 'Bounty', 'Creator Program', or 'Not specified')",
      "deadline": "string (exact date or 'Not specified')",
      "snippet": "string (factual summary of what the search result actually says)"
    }
  ]
}`;

  const response: GenerateContentResponse = await withRetry(() =>
    withTimeout(
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
        },
      }),
      45_000,
      'Campaign discovery search',
    ),
  );

  const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  const groundedUrls = new Set<string>();
  const groundedHosts = new Set<string>();
  const chunkRedirectMap = new Map<
    string,
    { resolvedUrl: string; resolvedHost: string | null; title: string }
  >();

  const webChunks = chunks
    .filter((chunk): chunk is { web: { uri: string; title?: string } } => Boolean(chunk.web?.uri))
    .slice(0, 15);

  await Promise.all(
    webChunks.map(async (chunk) => {
      const rawUri = chunk.web.uri;
      const title = (chunk.web.title || '').trim();
      groundedUrls.add(rawUri);

      const titleDomain = extractDomainFromTitle(title);
      if (titleDomain) {
        groundedHosts.add(titleDomain);
      }

      let resolvedUrl = rawUri;
      if (isGroundingProxyUrl(rawUri)) {
        const dest = await resolvePublicRedirectUrl(rawUri);
        if (dest) {
          resolvedUrl = dest;
          groundedUrls.add(dest);
        }
      }

      let resolvedHost: string | null = null;
      try {
        const host = new URL(resolvedUrl).hostname.toLowerCase().replace(/^www\./, '');
        if (host && host !== 'vertexaisearch.cloud.google.com') {
          resolvedHost = host;
          groundedHosts.add(host);
        }
      } catch {
        // ignore malformed chunk uri
      }

      chunkRedirectMap.set(rawUri, {
        resolvedUrl,
        resolvedHost: resolvedHost || titleDomain,
        title,
      });
    }),
  );

  // Never allow ungrounded listings when Google Search returned zero web grounding chunks
  if (groundedUrls.size === 0) {
    return {
      leads: [],
      groundedUrls,
      chunksCount: 0,
    };
  }

  let parsedLeads: DiscoveredLeadRaw[] = [];
  const rawText = response.text || '';
  try {
    const jsonStr = extractJsonBlock(rawText);
    const parsed = JSON.parse(jsonStr) as { leads?: unknown[] };
    if (Array.isArray(parsed.leads)) {
      parsedLeads = parsed.leads
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => {
          const rawUrl = typeof item.originalUrl === 'string' ? item.originalUrl.trim() : '';
          const mappedChunk = chunkRedirectMap.get(rawUrl);
          const url = mappedChunk?.resolvedUrl || rawUrl;

          let hostFallback = 'Web Search';
          try {
            const parsedHost = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
            if (parsedHost && parsedHost !== 'vertexaisearch.cloud.google.com') {
              hostFallback = parsedHost;
            }
          } catch {
            // keep fallback
          }

          const cleanSource = sanitizeDiscoveryLabel(
            typeof item.sourceName === 'string' ? item.sourceName : '',
            mappedChunk?.resolvedHost || hostFallback,
          ).slice(0, 120);

          const cleanCreator = sanitizeDiscoveryLabel(
            typeof item.creatorOrBrand === 'string' ? item.creatorOrBrand : '',
            mappedChunk?.resolvedHost || 'Unknown Creator',
          ).slice(0, 150);

          return {
            campaignName:
              typeof item.campaignName === 'string' && item.campaignName.trim()
                ? item.campaignName.trim().slice(0, 200)
                : mappedChunk?.title || 'Untitled Lead',
            creatorOrBrand: cleanCreator,
            sourceName: cleanSource,
            originalUrl: url,
            niches: Array.isArray(item.niches)
              ? item.niches.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 10)
              : [],
            payoutSummary:
              typeof item.payoutSummary === 'string' && item.payoutSummary.trim()
                ? item.payoutSummary.trim().slice(0, 180)
                : 'Not specified in search snippet',
            verifiedPayoutPer1k:
              typeof item.verifiedPayoutPer1k === 'number' &&
              Number.isFinite(item.verifiedPayoutPer1k) &&
              item.verifiedPayoutPer1k >= 0
                ? item.verifiedPayoutPer1k
                : null,
            supportedPlatforms: Array.isArray(item.supportedPlatforms)
              ? item.supportedPlatforms
                  .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
                  .slice(0, 8)
              : [],
            campaignType:
              typeof item.campaignType === 'string' && item.campaignType.trim()
                ? item.campaignType.trim().slice(0, 70)
                : 'Not specified',
            deadline:
              typeof item.deadline === 'string' && item.deadline.trim()
                ? item.deadline.trim().slice(0, 70)
                : 'Not specified',
            snippet:
              typeof item.snippet === 'string' && item.snippet.trim()
                ? item.snippet.trim().slice(0, 1000)
                : 'Discovered via Google Search grounding.',
          };
        })
        .filter((lead) => isUrlGroundedByChunks(lead.originalUrl, groundedUrls, groundedHosts));
    }
  } catch {
    parsedLeads = [];
  }

  // Fallback to grounded web chunks directly as strictly labeled unverified leads if JSON parsing yielded none
  if (parsedLeads.length === 0 && webChunks.length > 0) {
    const seenFallbackUrls = new Set<string>();
    for (const chunk of webChunks) {
      const info = chunkRedirectMap.get(chunk.web.uri);
      const targetUrl = info?.resolvedUrl || chunk.web.uri;
      if (seenFallbackUrls.has(targetUrl)) continue;
      seenFallbackUrls.add(targetUrl);

      const cleanTitle = (chunk.web.title || '').trim();
      const sourceLabel =
        info?.resolvedHost ||
        extractDomainFromTitle(cleanTitle) ||
        (cleanTitle && !cleanTitle.toLowerCase().includes('vertexaisearch') ? cleanTitle : 'Public Web Source');

      parsedLeads.push({
        campaignName: (cleanTitle && !cleanTitle.toLowerCase().includes('vertexaisearch')
          ? cleanTitle
          : `${sourceLabel} Clipping Opportunity`
        ).slice(0, 200),
        creatorOrBrand: sourceLabel.slice(0, 150),
        sourceName: sourceLabel.slice(0, 120),
        originalUrl: targetUrl,
        niches: input.niches.slice(0, 3),
        payoutSummary: 'Not specified in search snippet',
        verifiedPayoutPer1k: null,
        supportedPlatforms: input.platforms.slice(0, 3),
        campaignType: 'Not specified',
        deadline: 'Not specified',
        snippet:
          'Returned from Google Search grounding. Open or import the source page to verify full campaign terms.',
      });
      if (parsedLeads.length >= 8) break;
    }
  }

  return {
    leads: parsedLeads,
    groundedUrls,
    chunksCount: chunks.length,
  };
}

export async function runGroundedCampaignDiscovery(
  input: DiscoveryQueryInput,
): Promise<{
  leads: DiscoveredLeadRaw[];
  queriesGenerated: string[];
  groundingChunksCount: number;
}> {
  const ai = getAiClient();
  const queries = buildDiscoveryQueries(input);

  const sourceListText =
    input.sources.length > 0
      ? input.sources.map((s) => `- ${s.name} (${s.url}, ${s.category})`).join('\n')
      : 'None specified (search the broad public web).';

  const batches: string[][] =
    queries.length >= 4 ? [queries.slice(0, 3), queries.slice(3)] : [queries];

  const settled = await Promise.allSettled(
    batches.map((batch) => executeGroundedBatch(ai, batch, input, sourceListText)),
  );

  const successful = settled
    .filter(
      (r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof executeGroundedBatch>>> =>
        r.status === 'fulfilled',
    )
    .map((r) => r.value);

  if (successful.length === 0) {
    const firstErr = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    throw firstErr?.reason || new Error('Discovery search failed.');
  }

  const allLeads: DiscoveredLeadRaw[] = [];
  const seenUrls = new Set<string>();
  const allGroundedUrls = new Set<string>();
  let fallbackChunkSum = 0;

  for (const res of successful) {
    for (const lead of res.leads) {
      const normalizedUrl = lead.originalUrl.trim().replace(/\/+$/, '').toLowerCase();
      if (normalizedUrl && seenUrls.has(normalizedUrl)) {
        continue;
      }
      if (normalizedUrl) seenUrls.add(normalizedUrl);
      allLeads.push(lead);
    }
    res.groundedUrls.forEach((u) => allGroundedUrls.add(u));
    fallbackChunkSum += res.chunksCount;
  }

  return {
    leads: allLeads,
    queriesGenerated: queries,
    groundingChunksCount: allGroundedUrls.size || fallbackChunkSum,
  };
}

export interface AnalyzeCampaignInput {
  sourceType: 'url' | 'text' | 'screenshot' | 'pdf' | 'document';
  sourceUrl?: string;
  textContent?: string;
  fileBase64?: string;
  fileMimeType?: string;
  fileName?: string;
}

export interface NormalizedRedFlag {
  severity: 'high' | 'medium' | 'low';
  title: string;
  detail: string;
}

export interface NormalizedEarningScenario {
  views: number;
  estimatedPayout: number | null;
  note: string;
}

export interface NormalizedCampaignAnalysis {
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
    earningModel: string;
    minPaidViewsThreshold: number | null;
    earningRuleSummary: string;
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
    difficultyLevel: 'Low' | 'Medium' | 'High' | 'Unknown';
    difficultyAssessment: string;
    riskAssessment: string;
    finalVerdict: 'WORTH IT' | 'MAYBE' | 'NOT RECOMMENDED' | 'INSUFFICIENT INFORMATION';
    reasoning: string;
    verifiedFacts: string[];
    inferredAssessments: string[];
    missingInformation: string[];
    confidenceLabel: 'High' | 'Medium' | 'Low';
    confidenceRationale: string;
    redFlags: NormalizedRedFlag[];
    ruleBasedEarningScenarios: NormalizedEarningScenario[];
  };
  confidenceScore: number;
}

const cleanStr = (val: unknown, max = 600, fallback = 'Not specified'): string => {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, max);
};

const cleanNullableNumber = (val: unknown): number | null => {
  if (val === null || val === undefined || val === '') return null;
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100) / 100;
};

const cleanStrList = (val: unknown, maxItems = 15, maxItemLen = 240): string[] => {
  if (!Array.isArray(val)) return [];
  const dedup = new Set<string>();
  const out: string[] = [];
  for (const entry of val) {
    if (typeof entry !== 'string') continue;
    const trimmed = entry.trim().slice(0, maxItemLen);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!dedup.has(key)) {
      dedup.add(key);
      out.push(trimmed);
      if (out.length >= maxItems) break;
    }
  }
  return out;
};

const isSpecified = (val: string | null | undefined): boolean => {
  if (!val) return false;
  const lower = val.trim().toLowerCase();
  return lower !== '' && lower !== 'not specified' && lower !== 'unknown' && lower !== 'n/a' && lower !== 'none';
};

function fmtUsd(amount: number): string {
  return `$${amount.toLocaleString('en-US', {
    minimumFractionDigits: amount < 10 && amount % 1 !== 0 ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

export function computeRuleBasedEarningScenarios(
  financials: NormalizedCampaignAnalysis['financials'],
): NormalizedEarningScenario[] {
  const milestones = [10_000, 50_000, 100_000, 500_000];
  const rpm = financials.payoutPer1k !== null && financials.payoutPer1k > 0 ? financials.payoutPer1k : null;
  const flat = financials.flatPayout !== null && financials.flatPayout > 0 ? financials.flatPayout : null;
  const minViews =
    financials.minPaidViewsThreshold !== null && financials.minPaidViewsThreshold > 0
      ? financials.minPaidViewsThreshold
      : null;

  return milestones.map((views) => {
    if (rpm === null && flat === null) {
      return {
        views,
        estimatedPayout: null,
        note: 'Payout rate not specified in campaign rules',
      };
    }

    if (minViews !== null && views < minViews) {
      return {
        views,
        estimatedPayout: 0,
        note: `Below ${minViews.toLocaleString()} minimum views`,
      };
    }

    let payout = (flat || 0) + (rpm ? rpm * (views / 1000) : 0);
    const notes: string[] = [];

    if (financials.minPayout !== null && financials.minPayout > 0 && payout > 0 && payout < financials.minPayout) {
      return {
        views,
        estimatedPayout: 0,
        note: `Accrued ${fmtUsd(payout)} is below ${fmtUsd(financials.minPayout)} min payout`,
      };
    }

    if (financials.maxPayout !== null && financials.maxPayout > 0 && payout > financials.maxPayout) {
      payout = financials.maxPayout;
      notes.push(`Capped at ${fmtUsd(financials.maxPayout)} max payout`);
    }

    if (financials.remainingBudget !== null && financials.remainingBudget >= 0 && payout > financials.remainingBudget) {
      payout = financials.remainingBudget;
      notes.push(`Capped at ${fmtUsd(financials.remainingBudget)} remaining budget`);
    }

    if (notes.length === 0) {
      if (rpm !== null && flat !== null) {
        notes.push(`${fmtUsd(flat)} flat + ${fmtUsd(rpm)}/1K`);
      } else if (rpm !== null) {
        notes.push(`At ${fmtUsd(rpm)} per 1K views`);
      } else if (flat !== null) {
        notes.push(`Fixed ${fmtUsd(flat)} flat payout`);
      }
    }

    return {
      views,
      estimatedPayout: Math.round(payout * 100) / 100,
      note: notes.join(' · '),
    };
  });
}

export function detectCampaignRedFlags(
  analysis: Omit<NormalizedCampaignAnalysis, 'verdict'> & {
    verdict: Omit<NormalizedCampaignAnalysis['verdict'], 'redFlags' | 'ruleBasedEarningScenarios'> & {
      redFlags?: NormalizedRedFlag[];
    };
  },
): NormalizedRedFlag[] {
  const merged: NormalizedRedFlag[] = [];
  const seenKeys = new Set<string>();

  const pushFlag = (flag: NormalizedRedFlag) => {
    const key = flag.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!key || seenKeys.has(key)) return;
    seenKeys.add(key);
    merged.push({
      severity: flag.severity,
      title: flag.title.slice(0, 120),
      detail: flag.detail.slice(0, 320),
    });
  };

  // Preserve valid AI-detected flags first
  for (const aiFlag of analysis.verdict.redFlags || []) {
    if (aiFlag.title && aiFlag.detail) {
      pushFlag(aiFlag);
    }
  }

  const { financials, restrictions, deadlinesAndApproval, confidenceScore } = analysis;
  const hasRate =
    (financials.payoutPer1k !== null && financials.payoutPer1k > 0) ||
    (financials.flatPayout !== null && financials.flatPayout > 0);

  if (!hasRate) {
    pushFlag({
      severity: 'high',
      title: 'Unverified Payout Rate',
      detail: 'No numeric RPM ($/1K views) or flat payout was stated in the provided material.',
    });
  }

  if (!isSpecified(financials.paymentMethod) && !isSpecified(financials.paymentTimeline)) {
    pushFlag({
      severity: 'high',
      title: 'No Payment Method or Schedule Stated',
      detail: 'Neither how clippers get paid nor when payouts settle is specified.',
    });
  } else if (!isSpecified(financials.paymentMethod) || !isSpecified(financials.paymentTimeline)) {
    pushFlag({
      severity: 'medium',
      title: 'Incomplete Payment Terms',
      detail: !isSpecified(financials.paymentMethod)
        ? 'Payment method (e.g., PayPal, Stripe, crypto, marketplace wallet) is missing.'
        : 'Payout timeline / settlement schedule is missing.',
    });
  }

  if (financials.remainingBudget !== null && financials.remainingBudget <= 0) {
    pushFlag({
      severity: 'high',
      title: 'Remaining Budget Depleted',
      detail: 'Stated remaining campaign budget is $0, meaning payouts may no longer be funded.',
    });
  } else if (
    financials.remainingBudget !== null &&
    financials.maxPayout !== null &&
    financials.remainingBudget > 0 &&
    financials.remainingBudget < financials.maxPayout * 2
  ) {
    pushFlag({
      severity: 'medium',
      title: 'Tight Remaining Budget Cushion',
      detail: `Remaining budget (${fmtUsd(financials.remainingBudget)}) covers less than two max-payout clips.`,
    });
  }

  if (financials.minPaidViewsThreshold !== null && financials.minPaidViewsThreshold >= 50_000) {
    pushFlag({
      severity: 'medium',
      title: 'High Minimum View Threshold',
      detail: `Clips require at least ${financials.minPaidViewsThreshold.toLocaleString()} views before qualifying for payout.`,
    });
  }

  const rejLower = deadlinesAndApproval.rejectionConditions.toLowerCase();
  if (!isSpecified(deadlinesAndApproval.rejectionConditions)) {
    pushFlag({
      severity: 'medium',
      title: 'Rejection Criteria Unspecified',
      detail: 'The campaign does not clarify what causes a clip submission to be rejected or unpaid.',
    });
  } else if (
    rejLower.includes('sole discretion') ||
    rejLower.includes('any reason') ||
    rejLower.includes('no guarantee')
  ) {
    pushFlag({
      severity: 'high',
      title: 'Discretionary Rejection Clause',
      detail: 'Terms indicate submissions can be rejected at the creator/organizer’s sole discretion.',
    });
  }

  const combinedRulesText = [
    ...restrictions.disqualifyingRules,
    deadlinesAndApproval.paymentConditions,
    deadlinesAndApproval.approvalProcess,
  ]
    .join(' ')
    .toLowerCase();

  if (
    combinedRulesText.includes('free trial') ||
    combinedRulesText.includes('unpaid test') ||
    combinedRulesText.includes('sample edit')
  ) {
    pushFlag({
      severity: 'high',
      title: 'Unpaid Test Clip Requirement',
      detail: 'Rules reference unpaid sample/test edits before paid eligibility.',
    });
  }

  if (!isSpecified(restrictions.copyrightRestrictions)) {
    pushFlag({
      severity: 'low',
      title: 'Copyright Policy Not Clarified',
      detail: 'Confirm music, B-roll, and third-party footage clearance rules before editing.',
    });
  }

  if (confidenceScore < 45) {
    pushFlag({
      severity: 'medium',
      title: 'Low Source Completeness',
      detail: 'Critical campaign details are missing from the source; verify full terms before committing editing time.',
    });
  }

  const order: Record<'high' | 'medium' | 'low', number> = { high: 0, medium: 1, low: 2 };
  return merged.sort((a, b) => order[a.severity] - order[b.severity]).slice(0, 8);
}

export function validateAndNormalizeAnalysis(
  raw: unknown,
  input: AnalyzeCampaignInput,
): NormalizedCampaignAnalysis {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Gemini returned an invalid non-object analysis response.');
  }
  const obj = raw as Record<string, unknown>;
  const rawIdentity = (obj.identity && typeof obj.identity === 'object' ? obj.identity : {}) as Record<string, unknown>;
  const rawFinancials = (obj.financials && typeof obj.financials === 'object' ? obj.financials : {}) as Record<string, unknown>;
  const rawContent = (obj.contentRequirements && typeof obj.contentRequirements === 'object'
    ? obj.contentRequirements
    : {}) as Record<string, unknown>;
  const rawRestrictions = (obj.restrictions && typeof obj.restrictions === 'object'
    ? obj.restrictions
    : {}) as Record<string, unknown>;
  const rawDeadlines = (obj.deadlinesAndApproval && typeof obj.deadlinesAndApproval === 'object'
    ? obj.deadlinesAndApproval
    : {}) as Record<string, unknown>;
  const rawVerdict = (obj.verdict && typeof obj.verdict === 'object' ? obj.verdict : {}) as Record<string, unknown>;

  const extractedCampaignUrl = cleanStr(rawIdentity.campaignUrl, 1000, 'Not specified');
  const fallbackSourceUrl = input.sourceUrl?.trim() || 'Not specified';

  const identity: NormalizedCampaignAnalysis['identity'] = {
    campaignName: cleanStr(rawIdentity.campaignName, 200, 'Untitled Campaign'),
    creator: cleanStr(rawIdentity.creator, 150, 'Not specified'),
    brand: cleanStr(rawIdentity.brand, 150, 'Not specified'),
    campaignUrl: isSpecified(extractedCampaignUrl) ? extractedCampaignUrl : fallbackSourceUrl,
    niches: cleanStrList(rawIdentity.niches, 12, 60),
    campaignType: cleanStr(rawIdentity.campaignType, 80, 'Not specified'),
  };

  const payoutPer1k = cleanNullableNumber(rawFinancials.payoutPer1k);
  const flatPayout = cleanNullableNumber(rawFinancials.flatPayout);
  const totalBudget = cleanNullableNumber(rawFinancials.totalBudget);
  const remainingBudget = cleanNullableNumber(rawFinancials.remainingBudget);
  const maxPayout = cleanNullableNumber(rawFinancials.maxPayout);
  const minPayout = cleanNullableNumber(rawFinancials.minPayout);
  const minPaidViewsThresholdRaw = cleanNullableNumber(rawFinancials.minPaidViewsThreshold);
  const minPaidViewsThreshold =
    minPaidViewsThresholdRaw !== null ? Math.round(minPaidViewsThresholdRaw) : null;

  const inferredModel =
    payoutPer1k && flatPayout
      ? 'Flat Fee + RPM'
      : payoutPer1k
        ? 'RPM / Per 1K Views'
        : flatPayout
          ? 'Flat Fee / Bounty'
          : 'Not specified';

  const earningModel = cleanStr(rawFinancials.earningModel, 80, inferredModel);

  const summaryParts: string[] = [];
  if (payoutPer1k !== null) summaryParts.push(`${fmtUsd(payoutPer1k)} / 1K views`);
  if (flatPayout !== null) summaryParts.push(`${fmtUsd(flatPayout)} flat`);
  if (minPaidViewsThreshold !== null && minPaidViewsThreshold > 0) {
    summaryParts.push(`min ${minPaidViewsThreshold.toLocaleString()} views`);
  }
  if (maxPayout !== null) summaryParts.push(`max ${fmtUsd(maxPayout)}/clip`);
  if (remainingBudget !== null) summaryParts.push(`${fmtUsd(remainingBudget)} remaining pool`);

  const financials: NormalizedCampaignAnalysis['financials'] = {
    payoutPer1k,
    flatPayout,
    totalBudget,
    remainingBudget,
    maxPayout,
    minPayout,
    viewThresholds: cleanStr(rawFinancials.viewThresholds, 240, 'Not specified'),
    paymentMethod: cleanStr(rawFinancials.paymentMethod, 160, 'Not specified'),
    paymentTimeline: cleanStr(rawFinancials.paymentTimeline, 160, 'Not specified'),
    earningModel: isSpecified(earningModel) ? earningModel : inferredModel,
    minPaidViewsThreshold,
    earningRuleSummary: cleanStr(
      rawFinancials.earningRuleSummary,
      260,
      summaryParts.length > 0 ? summaryParts.join(' · ') : 'Payout formula not specified in source material',
    ),
  };

  const contentRequirements: NormalizedCampaignAnalysis['contentRequirements'] = {
    supportedPlatforms: cleanStrList(rawContent.supportedPlatforms, 10, 50),
    videoDuration: cleanStr(rawContent.videoDuration, 160, 'Not specified'),
    editingRequirements: cleanStr(rawContent.editingRequirements, 600, 'Not specified'),
    requiredFootage: cleanStr(rawContent.requiredFootage, 400, 'Not specified'),
    postingRequirements: cleanStr(rawContent.postingRequirements, 400, 'Not specified'),
    captionRequirements: cleanStr(rawContent.captionRequirements, 300, 'Not specified'),
    hashtags: cleanStrList(rawContent.hashtags, 20, 60),
    submissionInstructions: cleanStr(rawContent.submissionInstructions, 500, 'Not specified'),
  };

  const restrictions: NormalizedCampaignAnalysis['restrictions'] = {
    copyrightRestrictions: cleanStr(rawRestrictions.copyrightRestrictions, 400, 'Not specified'),
    watermarks: cleanStr(rawRestrictions.watermarks, 300, 'Not specified'),
    reposting: cleanStr(rawRestrictions.reposting, 300, 'Not specified'),
    duplicateContent: cleanStr(rawRestrictions.duplicateContent, 300, 'Not specified'),
    aiContentRestrictions: cleanStr(rawRestrictions.aiContentRestrictions, 300, 'Not specified'),
    geographicLimitations: cleanStr(rawRestrictions.geographicLimitations, 300, 'Not specified'),
    restrictedCategories: cleanStr(rawRestrictions.restrictedCategories, 300, 'Not specified'),
    disqualifyingRules: cleanStrList(rawRestrictions.disqualifyingRules, 15, 220),
  };

  const deadlinesAndApproval: NormalizedCampaignAnalysis['deadlinesAndApproval'] = {
    startDate: cleanStr(rawDeadlines.startDate, 80, 'Not specified'),
    endDate: cleanStr(rawDeadlines.endDate, 80, 'Not specified'),
    submissionDeadline: cleanStr(rawDeadlines.submissionDeadline, 80, 'Not specified'),
    approvalProcess: cleanStr(rawDeadlines.approvalProcess, 400, 'Not specified'),
    rejectionConditions: cleanStr(rawDeadlines.rejectionConditions, 400, 'Not specified'),
    paymentConditions: cleanStr(rawDeadlines.paymentConditions, 400, 'Not specified'),
  };

  // Validate enums
  const allowedDifficulty = new Set(['Low', 'Medium', 'High', 'Unknown']);
  const difficultyLevel = (
    typeof rawVerdict.difficultyLevel === 'string' && allowedDifficulty.has(rawVerdict.difficultyLevel)
      ? rawVerdict.difficultyLevel
      : 'Unknown'
  ) as NormalizedCampaignAnalysis['verdict']['difficultyLevel'];

  const allowedVerdict = new Set(['WORTH IT', 'MAYBE', 'NOT RECOMMENDED', 'INSUFFICIENT INFORMATION']);
  let finalVerdict = (
    typeof rawVerdict.finalVerdict === 'string' && allowedVerdict.has(rawVerdict.finalVerdict)
      ? rawVerdict.finalVerdict
      : 'INSUFFICIENT INFORMATION'
  ) as NormalizedCampaignAnalysis['verdict']['finalVerdict'];

  // Recalibrate confidence objectively against verified field completeness
  const checkpoints: Array<{ label: string; present: boolean; weight: number }> = [
    { label: 'creator/brand', present: isSpecified(identity.creator) || isSpecified(identity.brand), weight: 10 },
    { label: 'payout rate', present: payoutPer1k !== null || flatPayout !== null, weight: 20 },
    { label: 'budget', present: totalBudget !== null || remainingBudget !== null, weight: 10 },
    { label: 'payment method/timeline', present: isSpecified(financials.paymentMethod) || isSpecified(financials.paymentTimeline), weight: 12 },
    { label: 'platforms', present: contentRequirements.supportedPlatforms.length > 0, weight: 10 },
    { label: 'editing/duration rules', present: isSpecified(contentRequirements.editingRequirements) || isSpecified(contentRequirements.videoDuration), weight: 10 },
    { label: 'submission instructions', present: isSpecified(contentRequirements.submissionInstructions), weight: 8 },
    { label: 'restrictions', present: isSpecified(restrictions.copyrightRestrictions) || restrictions.disqualifyingRules.length > 0, weight: 10 },
    { label: 'approval/deadline', present: isSpecified(deadlinesAndApproval.approvalProcess) || isSpecified(deadlinesAndApproval.submissionDeadline) || isSpecified(deadlinesAndApproval.endDate), weight: 10 },
  ];

  const completenessScore = checkpoints.reduce((acc, cp) => acc + (cp.present ? cp.weight : 0), 0);
  const modelConfidence =
    typeof obj.confidenceScore === 'number' && Number.isFinite(obj.confidenceScore)
      ? Math.max(0, Math.min(100, Math.round(obj.confidenceScore)))
      : completenessScore;

  // Never let confidence exceed objective completeness + 15 points
  const calibratedConfidence = Math.max(
    10,
    Math.min(100, Math.round(Math.min(modelConfidence, completenessScore + 15) * 0.65 + completenessScore * 0.35)),
  );

  const confidenceLabel: 'High' | 'Medium' | 'Low' =
    calibratedConfidence >= 75 ? 'High' : calibratedConfidence >= 45 ? 'Medium' : 'Low';

  const verifiedCount = checkpoints.filter((c) => c.present).length;
  const missingLabels = checkpoints.filter((c) => !c.present).map((c) => c.label);
  const fallbackRationale =
    missingLabels.length === 0
      ? `All ${verifiedCount}/${checkpoints.length} core campaign dimensions are explicitly documented.`
      : `${verifiedCount}/${checkpoints.length} core dimensions confirmed; missing ${missingLabels.slice(0, 4).join(', ')}.`;

  // Downgrade overly optimistic verdict if core financial terms and confidence are severely missing
  if (calibratedConfidence < 35 && finalVerdict === 'WORTH IT') {
    finalVerdict = 'INSUFFICIENT INFORMATION';
  }

  const rawRedFlags = Array.isArray(rawVerdict.redFlags) ? rawVerdict.redFlags : [];
  const parsedAiRedFlags: NormalizedRedFlag[] = rawRedFlags
    .filter((rf): rf is Record<string, unknown> => Boolean(rf && typeof rf === 'object'))
    .map((rf): NormalizedRedFlag => {
      const sev: NormalizedRedFlag['severity'] =
        rf.severity === 'high' || rf.severity === 'medium' || rf.severity === 'low'
          ? rf.severity
          : 'medium';
      return {
        severity: sev,
        title: cleanStr(rf.title, 120, ''),
        detail: cleanStr(rf.detail, 320, ''),
      };
    })
    .filter((rf) => rf.title.length > 0 && rf.detail.length > 0);

  const ruleBasedEarningScenarios = computeRuleBasedEarningScenarios(financials);

  const missingInfoList = cleanStrList(rawVerdict.missingInformation, 15, 240);
  if (payoutPer1k === null && flatPayout === null && !missingInfoList.some((m) => m.toLowerCase().includes('payout'))) {
    missingInfoList.unshift('Exact payout rate ($/1K views or flat fee)');
  }
  if (!isSpecified(financials.paymentMethod) && !missingInfoList.some((m) => m.toLowerCase().includes('payment method'))) {
    missingInfoList.push('Payment method');
  }

  const baseVerdict = {
    shortSummary: cleanStr(rawVerdict.shortSummary, 600, 'Summary not provided.'),
    earningPotential: cleanStr(rawVerdict.earningPotential, 450, 'Not specified'),
    difficultyLevel,
    difficultyAssessment: cleanStr(rawVerdict.difficultyAssessment, 450, 'Not specified'),
    riskAssessment: cleanStr(rawVerdict.riskAssessment, 450, 'Not specified'),
    finalVerdict,
    reasoning: cleanStr(rawVerdict.reasoning, 800, 'Review verified facts and missing details above.'),
    verifiedFacts: cleanStrList(rawVerdict.verifiedFacts, 15, 260),
    inferredAssessments: cleanStrList(rawVerdict.inferredAssessments, 15, 260),
    missingInformation: missingInfoList,
    confidenceLabel,
    confidenceRationale: cleanStr(rawVerdict.confidenceRationale, 280, fallbackRationale),
    redFlags: parsedAiRedFlags,
  };

  const redFlags = detectCampaignRedFlags({
    identity,
    financials,
    contentRequirements,
    restrictions,
    deadlinesAndApproval,
    verdict: baseVerdict,
    confidenceScore: calibratedConfidence,
  });

  return {
    identity,
    financials,
    contentRequirements,
    restrictions,
    deadlinesAndApproval,
    verdict: {
      ...baseVerdict,
      redFlags,
      ruleBasedEarningScenarios,
    },
    confidenceScore: calibratedConfidence,
  };
}

export async function analyzeCampaignWithGemini(
  input: AnalyzeCampaignInput,
): Promise<NormalizedCampaignAnalysis> {
  const ai = getAiClient();

  const systemInstruction = `You are CLIPFORGE's Campaign Intelligence Analyzer for professional short-form video editors.
Your job is to extract structured facts from campaign pages, pasted briefs, screenshots, PDFs, or text documents and return an objective evaluation.

STRICT INTEGRITY & EPISTEMIC RULES:
1. NEVER invent, extrapolate, or guess missing payout rates, budgets, deadlines, payment methods, view thresholds, or approval rules.
2. For any missing string field, output exactly "Not specified".
3. For any missing numeric field (payoutPer1k, flatPayout, totalBudget, remainingBudget, maxPayout, minPayout, minPaidViewsThreshold), output null.
4. Strictly separate facts from judgments:
   - verifiedFacts: ONLY concrete facts explicitly stated in the provided content (numbers, platforms, dates, stated rules). Never put opinions or assumptions here.
   - inferredAssessments: reasonable operational/editorial inferences derived from the material (clearly framed as assessments).
   - missingInformation: critical campaign terms absent from the source material (e.g., payout cap, payment method, timeline, copyright clearance, rejection criteria).
5. Red-flag detection (verdict.redFlags): identify genuine risks present or conspicuously omitted in the campaign terms (e.g., unpaid test edits, vague/discretionary rejection clauses, extreme view thresholds, missing payment method/timeline, low remaining budget, watermark traps, copyright risk). Assign severity: "high", "medium", or "low".
6. Earning rules: extract exact numeric minPaidViewsThreshold (e.g., 1000, 5000, 10000) if stated, earningModel (e.g., "RPM / Per 1K Views", "Flat Fee", "Flat Fee + RPM", "Bounty"), and earningRuleSummary describing the exact formula stated.
7. Confidence calibration: set confidenceScore (0-100) strictly according to source completeness and clarity, and provide a concise confidenceRationale.`;

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

  if (input.fileBase64 && input.fileMimeType) {
    parts.push({
      inlineData: {
        mimeType: input.fileMimeType,
        data: input.fileBase64,
      },
    });
  }

  const contextLines = [
    `Source Type: ${input.sourceType}`,
    input.sourceUrl ? `Source URL: ${input.sourceUrl}` : '',
    input.fileName ? `Document Name: ${input.fileName}` : '',
    input.textContent ? `\n--- CAMPAIGN MATERIAL ---\n${input.textContent.slice(0, 28000)}` : '',
    '\nAnalyze this clipping campaign thoroughly and return the structured JSON extraction, red flags, confidence assessment, and verdict.',
  ]
    .filter(Boolean)
    .join('\n');

  parts.push({ text: contextLines });

  const response: GenerateContentResponse = await withRetry(() =>
    withTimeout(
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            identity: {
              type: Type.OBJECT,
              properties: {
                campaignName: { type: Type.STRING },
                creator: { type: Type.STRING },
                brand: { type: Type.STRING },
                campaignUrl: { type: Type.STRING },
                niches: { type: Type.ARRAY, items: { type: Type.STRING } },
                campaignType: { type: Type.STRING },
              },
              required: ['campaignName', 'creator', 'brand', 'campaignUrl', 'niches', 'campaignType'],
            },
            financials: {
              type: Type.OBJECT,
              properties: {
                payoutPer1k: { type: Type.NUMBER, nullable: true },
                flatPayout: { type: Type.NUMBER, nullable: true },
                totalBudget: { type: Type.NUMBER, nullable: true },
                remainingBudget: { type: Type.NUMBER, nullable: true },
                maxPayout: { type: Type.NUMBER, nullable: true },
                minPayout: { type: Type.NUMBER, nullable: true },
                viewThresholds: { type: Type.STRING },
                paymentMethod: { type: Type.STRING },
                paymentTimeline: { type: Type.STRING },
                earningModel: { type: Type.STRING },
                minPaidViewsThreshold: { type: Type.NUMBER, nullable: true },
                earningRuleSummary: { type: Type.STRING },
              },
              required: [
                'payoutPer1k',
                'flatPayout',
                'totalBudget',
                'remainingBudget',
                'maxPayout',
                'minPayout',
                'viewThresholds',
                'paymentMethod',
                'paymentTimeline',
                'earningModel',
                'minPaidViewsThreshold',
                'earningRuleSummary',
              ],
            },
            contentRequirements: {
              type: Type.OBJECT,
              properties: {
                supportedPlatforms: { type: Type.ARRAY, items: { type: Type.STRING } },
                videoDuration: { type: Type.STRING },
                editingRequirements: { type: Type.STRING },
                requiredFootage: { type: Type.STRING },
                postingRequirements: { type: Type.STRING },
                captionRequirements: { type: Type.STRING },
                hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
                submissionInstructions: { type: Type.STRING },
              },
              required: [
                'supportedPlatforms',
                'videoDuration',
                'editingRequirements',
                'requiredFootage',
                'postingRequirements',
                'captionRequirements',
                'hashtags',
                'submissionInstructions',
              ],
            },
            restrictions: {
              type: Type.OBJECT,
              properties: {
                copyrightRestrictions: { type: Type.STRING },
                watermarks: { type: Type.STRING },
                reposting: { type: Type.STRING },
                duplicateContent: { type: Type.STRING },
                aiContentRestrictions: { type: Type.STRING },
                geographicLimitations: { type: Type.STRING },
                restrictedCategories: { type: Type.STRING },
                disqualifyingRules: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: [
                'copyrightRestrictions',
                'watermarks',
                'reposting',
                'duplicateContent',
                'aiContentRestrictions',
                'geographicLimitations',
                'restrictedCategories',
                'disqualifyingRules',
              ],
            },
            deadlinesAndApproval: {
              type: Type.OBJECT,
              properties: {
                startDate: { type: Type.STRING },
                endDate: { type: Type.STRING },
                submissionDeadline: { type: Type.STRING },
                approvalProcess: { type: Type.STRING },
                rejectionConditions: { type: Type.STRING },
                paymentConditions: { type: Type.STRING },
              },
              required: [
                'startDate',
                'endDate',
                'submissionDeadline',
                'approvalProcess',
                'rejectionConditions',
                'paymentConditions',
              ],
            },
            verdict: {
              type: Type.OBJECT,
              properties: {
                shortSummary: { type: Type.STRING },
                earningPotential: { type: Type.STRING },
                difficultyLevel: { type: Type.STRING, enum: ['Low', 'Medium', 'High', 'Unknown'] },
                difficultyAssessment: { type: Type.STRING },
                riskAssessment: { type: Type.STRING },
                finalVerdict: {
                  type: Type.STRING,
                  enum: ['WORTH IT', 'MAYBE', 'NOT RECOMMENDED', 'INSUFFICIENT INFORMATION'],
                },
                reasoning: { type: Type.STRING },
                verifiedFacts: { type: Type.ARRAY, items: { type: Type.STRING } },
                inferredAssessments: { type: Type.ARRAY, items: { type: Type.STRING } },
                missingInformation: { type: Type.ARRAY, items: { type: Type.STRING } },
                confidenceRationale: { type: Type.STRING },
                redFlags: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      severity: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
                      title: { type: Type.STRING },
                      detail: { type: Type.STRING },
                    },
                    required: ['severity', 'title', 'detail'],
                  },
                },
              },
              required: [
                'shortSummary',
                'earningPotential',
                'difficultyLevel',
                'difficultyAssessment',
                'riskAssessment',
                'finalVerdict',
                'reasoning',
                'verifiedFacts',
                'inferredAssessments',
                'missingInformation',
                'confidenceRationale',
                'redFlags',
              ],
            },
            confidenceScore: { type: Type.NUMBER },
          },
          required: [
            'identity',
            'financials',
            'contentRequirements',
            'restrictions',
            'deadlinesAndApproval',
            'verdict',
            'confidenceScore',
          ],
        },
      },
    }),
    55_000,
    'Campaign rule analysis',
  ),
  );

  const jsonText = extractJsonBlock(response.text || '{}');
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Campaign analyzer could not parse structured JSON from the model response. Please retry.');
  }

  return validateAndNormalizeAnalysis(parsed, input);
}

export async function generateComparisonRecommendation(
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
  }>,
  preferencesSummary: string,
): Promise<{ recommendedCampaignName: string; rationale: string; caveats: string }> {
  const ai = getAiClient();

  const prompt = `Compare these clipping campaigns objectively for a video editor with the following preferences:
${preferencesSummary}

Campaigns to compare:
${JSON.stringify(campaigns, null, 2)}

Rules:
- Base your recommendation strictly on the verified numbers, budgets, match scores, confidence levels, and deadlines provided.
- Never invent missing payouts or claim unverified payment reliability.
- Explain clearly which opportunity appears most worthwhile right now and why, plus key caveats or missing info to verify first.`;

  const response = await withRetry(() =>
    withTimeout(
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              recommendedCampaignName: { type: Type.STRING },
              rationale: { type: Type.STRING },
              caveats: { type: Type.STRING },
            },
            required: ['recommendedCampaignName', 'rationale', 'caveats'],
          },
        },
      }),
      35_000,
      'Comparison recommendation',
    ),
  );

  const jsonText = extractJsonBlock(response.text || '{}');
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Comparison analyzer could not parse structured JSON from the model response. Please retry.');
  }

  const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  return {
    recommendedCampaignName:
      typeof obj.recommendedCampaignName === 'string' && obj.recommendedCampaignName.trim()
        ? obj.recommendedCampaignName.trim()
        : campaigns[0]?.campaignName || 'Top Ranked Campaign',
    rationale:
      typeof obj.rationale === 'string' && obj.rationale.trim()
        ? obj.rationale.trim()
        : 'Selected based on the compared match scores, budgets, and payout terms.',
    caveats:
      typeof obj.caveats === 'string' && obj.caveats.trim()
        ? obj.caveats.trim()
        : 'Verify remaining budget, payment method, and submission deadlines before starting.',
  };
}
