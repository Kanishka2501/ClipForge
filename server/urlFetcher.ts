import * as cheerio from 'cheerio';
import dns from 'node:dns/promises';
import net from 'node:net';

export interface FetchPublicUrlResult {
  accessible: boolean;
  url: string;
  finalUrl: string;
  statusCode: number;
  title: string;
  extractedText: string;
  reason: string;
  isPotentiallyExpired: boolean;
  expirySignal: 'expired' | 'potentially_expired' | null;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  '0.0.0.0',
  'metadata.google.internal',
  '169.254.169.254',
]);

function isPrivateOrBlockedIp(ip: string): boolean {
  const cleanIp = ip.split('%')[0].toLowerCase();

  if (net.isIPv4(cleanIp)) {
    const parts = cleanIp.split('.').map(Number);
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    // 0.0.0.0/8, 10.0.0.0/8, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16, 100.64.0.0/10
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true; // Multicast / reserved
    return false;
  }

  if (net.isIPv6(cleanIp)) {
    if (cleanIp === '::1' || cleanIp === '::') return true;
    if (cleanIp.startsWith('fc') || cleanIp.startsWith('fd')) return true; // Unique local
    if (cleanIp.startsWith('fe80')) return true; // Link-local
    if (cleanIp.startsWith('::ffff:')) {
      return isPrivateOrBlockedIp(cleanIp.replace('::ffff:', ''));
    }
    return false;
  }

  return true;
}

async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid URL format.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http and https URLs are supported.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not supported.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('Access to local or internal network hosts is not allowed.');
  }

  if (net.isIP(hostname)) {
    if (isPrivateOrBlockedIp(hostname)) {
      throw new Error('Access to private or loopback IP addresses is not allowed.');
    }
    return parsed;
  }

  const records = await dns.lookup(hostname, { all: true });
  if (!records || records.length === 0) {
    throw new Error('Could not resolve target hostname.');
  }

  for (const record of records) {
    if (isPrivateOrBlockedIp(record.address)) {
      throw new Error('Target hostname resolves to a restricted network address.');
    }
  }

  return parsed;
}

function detectLoginOrGate(html: string, text: string, statusCode: number): string | null {
  if (statusCode === 401 || statusCode === 403) {
    return 'This page requires authentication or restricts automated access (HTTP ' + statusCode + '). Please paste the campaign description or upload a screenshot.';
  }
  if (statusCode === 429) {
    return 'The source rate-limited our request (HTTP 429). Please paste the campaign text or upload a screenshot instead.';
  }
  if (statusCode >= 400) {
    return `The page returned HTTP ${statusCode} and could not be read.`;
  }

  const lowerText = text.toLowerCase();
  const lowerHtml = html.toLowerCase();

  const hasPasswordInput = lowerHtml.includes('type="password"') || lowerHtml.includes("type='password'");
  const hasCaptcha =
    lowerHtml.includes('cf-turnstile') ||
    lowerHtml.includes('g-recaptcha') ||
    lowerText.includes('verify you are human') ||
    lowerText.includes('enable javascript and cookies to continue') ||
    lowerText.includes('just a moment...');

  if (hasCaptcha && text.length < 1500) {
    return 'The page is protected by a human verification challenge. Please paste the campaign description or upload a screenshot.';
  }

  if (hasPasswordInput && text.length < 1200) {
    return 'The page appears to be behind a login wall. CLIPFORGE does not bypass logins. Please paste the campaign details or upload a screenshot.';
  }

  if (text.trim().length < 60) {
    return 'The page rendered almost no readable public text (likely a client-rendered app or gated portal). Please paste the campaign details or upload a screenshot.';
  }

  return null;
}

function detectExpirySignal(text: string): 'expired' | 'potentially_expired' | null {
  const lower = text.toLowerCase();
  if (
    lower.includes('campaign ended') ||
    lower.includes('campaign has ended') ||
    lower.includes('submissions closed') ||
    lower.includes('expired campaign') ||
    lower.includes('this bounty has ended')
  ) {
    return 'expired';
  }
  if (
    lower.includes('budget exhausted') ||
    lower.includes('budget depleted') ||
    lower.includes('no longer accepting') ||
    lower.includes('paused submissions') ||
    lower.includes('filled all spots')
  ) {
    return 'potentially_expired';
  }
  return null;
}

export async function resolvePublicRedirectUrl(rawUrl: string): Promise<string | null> {
  let currentUrl: URL;
  try {
    currentUrl = await assertSafePublicUrl(rawUrl);
  } catch {
    return null;
  }

  for (let hop = 0; hop < 5; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    let response: Response | null = null;
    try {
      response = await fetch(currentUrl.toString(), {
        method: 'HEAD',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; ClipforgeResearchBot/1.0)',
        },
      });
      if (response.status === 405 || response.status === 501) {
        response.body?.cancel().catch(() => {});
        response = await fetch(currentUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; ClipforgeResearchBot/1.0)',
            'Accept': 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
          },
        });
      }
    } catch {
      return hop > 0 ? currentUrl.toString() : null;
    } finally {
      clearTimeout(timer);
    }

    response.body?.cancel().catch(() => {});

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) break;
      try {
        const nextUrl = new URL(location, currentUrl).toString();
        currentUrl = await assertSafePublicUrl(nextUrl);
        continue;
      } catch {
        break;
      }
    }
    break;
  }

  return currentUrl.toString();
}

export async function safeFetchPublicUrl(rawUrl: string): Promise<FetchPublicUrlResult> {
  let currentUrl = await assertSafePublicUrl(rawUrl);
  let redirects = 0;
  let response: Response | null = null;

  while (redirects <= 5) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      response = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; ClipforgeResearchBot/1.0)',
          'Accept': 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      response.body?.cancel().catch(() => {});
      const location = response.headers.get('location');
      if (!location) break;
      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = await assertSafePublicUrl(nextUrl);
      redirects += 1;
      continue;
    }
    break;
  }

  if (!response) {
    return {
      accessible: false,
      url: rawUrl,
      finalUrl: currentUrl.toString(),
      statusCode: 0,
      title: '',
      extractedText: '',
      reason: 'No response received from target URL.',
      isPotentiallyExpired: false,
      expirySignal: null,
    };
  }

  const contentType = response.headers.get('content-type') || '';
  if (
    !contentType.includes('text/') &&
    !contentType.includes('application/xhtml') &&
    !contentType.includes('application/json')
  ) {
    return {
      accessible: false,
      url: rawUrl,
      finalUrl: currentUrl.toString(),
      statusCode: response.status,
      title: '',
      extractedText: '',
      reason: `Unsupported content type (${contentType || 'unknown'}). Upload the file directly in the importer instead.`,
      isPotentiallyExpired: false,
      expirySignal: null,
    };
  }

  const MAX_BODY_BYTES = 1_500_000;
  const contentLengthHeader = Number(response.headers.get('content-length') || 0);
  if (Number.isFinite(contentLengthHeader) && contentLengthHeader > 5_000_000) {
    return {
      accessible: false,
      url: rawUrl,
      finalUrl: currentUrl.toString(),
      statusCode: response.status,
      title: '',
      extractedText: '',
      reason: 'Target page exceeds the 5 MB public text fetch limit. Please paste the relevant rules or upload a PDF/screenshot.',
      isPotentiallyExpired: false,
      expirySignal: null,
    };
  }

  let cappedBody = '';
  if (response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: false });
    let totalBytes = 0;
    const chunks: string[] = [];
    try {
      while (totalBytes < MAX_BODY_BYTES) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          const remaining = MAX_BODY_BYTES - totalBytes;
          const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
          chunks.push(decoder.decode(slice, { stream: true }));
          totalBytes += slice.byteLength;
          if (value.byteLength > remaining) break;
        }
      }
      chunks.push(decoder.decode());
      cappedBody = chunks.join('');
    } finally {
      reader.cancel().catch(() => {});
    }
  } else {
    cappedBody = (await response.text()).slice(0, MAX_BODY_BYTES);
  }

  let title = '';
  let cleanText = '';

  if (contentType.includes('application/json')) {
    cleanText = cappedBody.slice(0, 16000);
  } else {
    const $ = cheerio.load(cappedBody);
    $('script, style, noscript, svg, iframe').remove();
    title = $('title').first().text().trim() || '';
    const metaDesc = $('meta[name="description"]').attr('content')?.trim() || '';
    const bodyText = $('body').text().replace(/\s+/g, ' ').trim();
    cleanText = [title ? `Title: ${title}` : '', metaDesc ? `Summary: ${metaDesc}` : '', bodyText]
      .filter(Boolean)
      .join('\n\n')
      .slice(0, 16000);
  }

  const expirySignal = detectExpirySignal(cleanText);
  const gateReason = detectLoginOrGate(cappedBody, cleanText, response.status);
  if (gateReason) {
    return {
      accessible: false,
      url: rawUrl,
      finalUrl: currentUrl.toString(),
      statusCode: response.status,
      title,
      extractedText: cleanText,
      reason: gateReason,
      isPotentiallyExpired: expirySignal !== null,
      expirySignal,
    };
  }

  return {
    accessible: true,
    url: rawUrl,
    finalUrl: currentUrl.toString(),
    statusCode: response.status,
    title,
    extractedText: cleanText,
    reason: '',
    isPotentiallyExpired: expirySignal !== null,
    expirySignal,
  };
}
