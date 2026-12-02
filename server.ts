import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { safeFetchPublicUrl } from './server/urlFetcher.ts';
import {
  analyzeCampaignWithGemini,
  generateComparisonRecommendation,
  runGroundedCampaignDiscovery,
} from './server/geminiService.ts';

interface AuthenticatedRequest extends Request {
  uid?: string;
}

function initFirebaseAdmin(): void {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    return;
  }
  const raw = fs.readFileSync(configPath, 'utf-8');
  const config = JSON.parse(raw) as { projectId?: string };
  if (!config.projectId || config.projectId === 'remixed-project-id') {
    return;
  }
  if (!getApps().length) {
    initializeApp({ projectId: config.projectId });
  }
}

initFirebaseAdmin();

async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ error: 'Invalid authorization token.' });
      return;
    }
    const app = getApps().length ? getApp() : null;
    if (!app) {
      res.status(503).json({ error: 'Authentication service not initialized.' });
      return;
    }
    const decoded = await getAuth(app).verifyIdToken(token);
    if (decoded.email_verified !== true) {
      res.status(403).json({ error: 'Verified email address required.' });
      return;
    }
    req.uid = decoded.uid;
    next();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Token verification failed';
    res.status(401).json({ error: `Session verification failed: ${message}` });
  }
}

function buildServerDedupKey(url: string, creatorOrBrand: string, campaignName: string): string {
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
      // Fall through to text slug
    }
  }
  const slug = `${creatorOrBrand}__${campaignName}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `text:${slug}`.slice(0, 220) || 'text:untitled';
}

function buildCreatorCampaignSlug(creatorOrBrand: string, campaignName: string): string {
  const slug = `${creatorOrBrand}__${campaignName}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `text:${slug}`.slice(0, 220);
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('403')) {
    return {
      status: 403,
      message: 'Gemini API key permission issue. Please check GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return {
      status: 429,
      message: 'Gemini API rate limit or quota reached. Please wait a moment and try again.',
    };
  }
  if (msg.includes('GEMINI_API_KEY is not configured')) {
    return { status: 500, message: msg };
  }
  return { status: 500, message: msg || 'Internal server error' };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use(express.json({ limit: '20mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'clipforge-api', timestamp: new Date().toISOString() });
  });

  // Fetch public URL content safely
  app.post('/api/import/fetch-url', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      if (!url) {
        res.status(400).json({ error: 'A valid campaign URL is required.' });
        return;
      }
      const result = await safeFetchPublicUrl(url);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not fetch URL.';
      res.status(400).json({ accessible: false, reason: message });
    }
  });

  // Verify link accessibility & potential expiry
  app.post('/api/verify-link', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      if (!url) {
        res.status(400).json({ error: 'URL is required.' });
        return;
      }
      const result = await safeFetchPublicUrl(url);
      let verificationStatus = 'Unavailable';
      if (result.accessible) {
        verificationStatus =
          result.expirySignal === 'expired'
            ? 'Expired'
            : result.isPotentiallyExpired
              ? 'Potentially expired'
              : 'Source accessible';
      } else if (result.statusCode === 401 || result.statusCode === 403 || result.statusCode === 429) {
        verificationStatus = 'Unverified lead';
      }
      res.json({
        accessible: result.accessible,
        finalUrl: result.finalUrl,
        verificationStatus,
        reason: result.reason,
        lastCheckedAt: new Date().toISOString(),
      });
    } catch (err) {
      res.json({
        accessible: false,
        verificationStatus: 'Unavailable',
        reason: err instanceof Error ? err.message : 'Verification failed',
        lastCheckedAt: new Date().toISOString(),
      });
    }
  });

  // Google Search-grounded discovery
  app.post('/api/discover', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const keywords = typeof req.body?.keywords === 'string' ? req.body.keywords.slice(0, 300) : '';
      const savedKeywords = Array.isArray(req.body?.savedKeywords)
        ? req.body.savedKeywords.filter((k: unknown): k is string => typeof k === 'string').slice(0, 15)
        : [];
      const niches = Array.isArray(req.body?.niches)
        ? req.body.niches.filter((n: unknown): n is string => typeof n === 'string').slice(0, 15)
        : [];
      const customNiches = Array.isArray(req.body?.customNiches)
        ? req.body.customNiches.filter((n: unknown): n is string => typeof n === 'string').slice(0, 15)
        : [];
      const platforms = Array.isArray(req.body?.platforms)
        ? req.body.platforms.filter((p: unknown): p is string => typeof p === 'string').slice(0, 10)
        : [];
      const campaignTypes = Array.isArray(req.body?.campaignTypes)
        ? req.body.campaignTypes.filter((c: unknown): c is string => typeof c === 'string').slice(0, 10)
        : [];
      const sources = Array.isArray(req.body?.sources)
        ? req.body.sources
            .filter(
              (s: unknown): s is { name: string; url: string; category: string } =>
                Boolean(s && typeof s === 'object'),
            )
            .slice(0, 20)
        : [];
      const preferredSources = Array.isArray(req.body?.preferredSources)
        ? req.body.preferredSources.filter((s: unknown): s is string => typeof s === 'string').slice(0, 20)
        : [];
      const existingDedupKeys = new Set<string>(
        Array.isArray(req.body?.existingDedupKeys)
          ? req.body.existingDedupKeys
              .filter((k: unknown): k is string => typeof k === 'string')
              .map((k: string) => k.slice(0, 240))
              .slice(0, 500)
          : [],
      );
      const existingSlugs = new Set<string>(
        Array.isArray(req.body?.existingSlugs)
          ? req.body.existingSlugs
              .filter((k: unknown): k is string => typeof k === 'string')
              .map((k: string) => k.slice(0, 240))
              .slice(0, 500)
          : [],
      );

      const discovery = await runGroundedCampaignDiscovery({
        keywords,
        savedKeywords,
        niches,
        customNiches,
        platforms,
        campaignTypes,
        sources,
        preferredSources,
      });

      const nowIso = new Date().toISOString();
      const candidateLeads: Array<Record<string, unknown>> = [];
      let duplicatesFilteredCount = 0;

      // First-pass deduplication by normalized URL key + creator/campaign slug
      const seenBatchKeys = new Set<string>();
      const seenBatchSlugs = new Set<string>();

      for (const lead of discovery.leads) {
        const dedupKey = buildServerDedupKey(
          lead.originalUrl,
          lead.creatorOrBrand,
          lead.campaignName,
        );
        const slugKey = buildCreatorCampaignSlug(lead.creatorOrBrand, lead.campaignName);

        if (
          existingDedupKeys.has(dedupKey) ||
          seenBatchKeys.has(dedupKey) ||
          (slugKey.length > 8 && (existingSlugs.has(slugKey) || seenBatchSlugs.has(slugKey)))
        ) {
          duplicatesFilteredCount += 1;
          continue;
        }

        seenBatchKeys.add(dedupKey);
        if (slugKey.length > 8) seenBatchSlugs.add(slugKey);

        candidateLeads.push({
          ...lead,
          dedupKey,
          verificationStatus: 'Unverified lead',
          discoveredAt: nowIso,
          lastCheckedAt: nowIso,
        });
      }

      // Lightweight reachability verification for up to 6 top leads & resolve grounding redirects
      await Promise.all(
        candidateLeads.slice(0, 6).map(async (lead) => {
          try {
            const check = await safeFetchPublicUrl(String(lead.originalUrl));
            if (check.finalUrl && check.finalUrl !== lead.originalUrl) {
              lead.originalUrl = check.finalUrl;
              lead.dedupKey = buildServerDedupKey(
                check.finalUrl,
                String(lead.creatorOrBrand),
                String(lead.campaignName),
              );
            }
            if (check.accessible) {
              lead.verificationStatus =
                check.expirySignal === 'expired'
                  ? 'Expired'
                  : check.isPotentiallyExpired
                    ? 'Potentially expired'
                    : 'Source accessible';
            } else if (check.statusCode === 404 || check.statusCode === 410) {
              lead.verificationStatus = 'Unavailable';
            } else if (check.statusCode === 401 || check.statusCode === 403 || check.reason) {
              lead.verificationStatus = 'Unverified lead';
              if (check.reason && !String(lead.snippet).includes('manual')) {
                lead.snippet = `${String(lead.snippet)} (${check.reason})`.slice(0, 1000);
              }
            }
            lead.lastCheckedAt = new Date().toISOString();
          } catch {
            // Keep as Unverified lead if fetch fails
          }
        }),
      );

      // Re-deduplicate after redirect resolution
      const finalLeads: Array<Record<string, unknown>> = [];
      const finalSeenKeys = new Set<string>();
      for (const lead of candidateLeads) {
        const key = String(lead.dedupKey);
        if (existingDedupKeys.has(key) || finalSeenKeys.has(key)) {
          duplicatesFilteredCount += 1;
          continue;
        }
        finalSeenKeys.add(key);
        finalLeads.push(lead);
      }

      res.json({
        leads: finalLeads,
        queriesGenerated: discovery.queriesGenerated,
        groundingChunksCount: discovery.groundingChunksCount,
        duplicatesFilteredCount,
        executedAt: nowIso,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Gemini Campaign Analyzer
  app.post('/api/analyze', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const sourceType = req.body?.sourceType;
      if (!['url', 'text', 'screenshot', 'pdf', 'document'].includes(sourceType)) {
        res.status(400).json({ error: 'Invalid sourceType.' });
        return;
      }

      const sourceUrl = typeof req.body?.sourceUrl === 'string' ? req.body.sourceUrl.trim() : '';
      let textContent =
        typeof req.body?.textContent === 'string' ? req.body.textContent.trim() : '';
      const fileBase64 =
        typeof req.body?.fileBase64 === 'string' ? req.body.fileBase64.trim() : '';
      const rawFileMimeType =
        typeof req.body?.fileMimeType === 'string' ? req.body.fileMimeType.trim().toLowerCase() : '';
      const fileMimeType = rawFileMimeType === 'image/jpg' ? 'image/jpeg' : rawFileMimeType;
      const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : '';

      const ALLOWED_UPLOAD_MIMES = new Set([
        'image/png',
        'image/jpeg',
        'image/webp',
        'image/gif',
        'application/pdf',
      ]);

      if (fileBase64) {
        if (!ALLOWED_UPLOAD_MIMES.has(fileMimeType)) {
          res.status(400).json({ error: 'Unsupported uploaded file MIME type.' });
          return;
        }
        if (fileBase64.length > 16_500_000) {
          res.status(400).json({ error: 'Uploaded file exceeds size limit.' });
          return;
        }
      }

      if (sourceType === 'url' && !textContent) {
        if (!sourceUrl) {
          res.status(400).json({ error: 'sourceUrl is required for URL analysis.' });
          return;
        }
        const fetchRes = await safeFetchPublicUrl(sourceUrl);
        if (!fetchRes.accessible) {
          res.status(422).json({
            accessible: false,
            error: fetchRes.reason || 'Could not retrieve public content from this URL.',
          });
          return;
        }
        textContent = fetchRes.extractedText;
      }

      if (!textContent && !fileBase64) {
        res.status(400).json({
          error: 'Please provide campaign text, an accessible URL, a screenshot, or a document.',
        });
        return;
      }

      const analysis = await analyzeCampaignWithGemini({
        sourceType,
        sourceUrl,
        textContent,
        fileBase64: fileBase64 || undefined,
        fileMimeType: fileMimeType || undefined,
        fileName: fileName || undefined,
      });

      res.json({
        analysis,
        analyzedAt: new Date().toISOString(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('could not parse structured JSON') || msg.includes('non-object analysis')) {
        res.status(422).json({ error: msg });
        return;
      }
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // AI Comparison Recommendation
  app.post('/api/compare/recommend', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const rawCampaigns = Array.isArray(req.body?.campaigns) ? req.body.campaigns : [];
      const campaigns = rawCampaigns
        .filter((c: unknown): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .slice(0, 4);
      const preferencesSummary =
        typeof req.body?.preferencesSummary === 'string'
          ? req.body.preferencesSummary.slice(0, 1500)
          : 'Balanced payouts and manageable editing complexity.';
      if (campaigns.length < 2) {
        res.status(400).json({ error: 'Select at least 2 campaigns to compare.' });
        return;
      }
      const recommendation = await generateComparisonRecommendation(campaigns as never, preferencesSummary);
      res.json(recommendation);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('could not parse structured JSON')) {
        res.status(422).json({ error: msg });
        return;
      }
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CLIPFORGE server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start CLIPFORGE server:', err);
  process.exit(1);
});
