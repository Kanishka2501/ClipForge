import { useEffect, useState } from 'react';
import {
  AlertCircle,
  BookmarkCheck,
  FileText,
  FileUp,
  Image as ImageIcon,
  Link2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { CampaignAnalysis, SavedCampaign, UserPreferences } from '../types/clipforge';
import { analyzeCampaignContent, fetchPublicCampaignUrl } from '../lib/apiClient';
import {
  createCampaignAnalysis,
  createNotification,
  createSavedCampaign,
  linkAnalysisToSavedCampaign,
} from '../lib/firestoreService';
import { buildDedupKey, computeMatchScores, sanitizeHref } from '../utils/scoring';
import { extractReadableFirestoreError } from '../lib/firebase';
import { AnalysisReportPanel } from './AnalysisReportPanel';

interface ImportDraftItem {
  id: string;
  label: string;
  sourceType: 'url' | 'text' | 'screenshot' | 'pdf' | 'document';
  sourceUrl: string;
  textContent: string;
  fileBase64?: string;
  fileMimeType?: string;
  fileName?: string;
  status: 'pending' | 'analyzing' | 'done' | 'error';
  error?: string;
  savedCampaignId?: string;
  analysis?: Omit<CampaignAnalysis, 'id' | 'userId' | 'savedCampaignId' | 'createdAt' | 'updatedAt'>;
}

interface ImporterViewProps {
  uid: string;
  preferences: UserPreferences;
  savedCampaigns: SavedCampaign[];
  prefillUrl?: { url: string; title: string; creator: string; tab?: 'url' | 'text' | 'file' } | null;
  onClearPrefill: () => void;
}

export function ImporterView({
  uid,
  preferences,
  savedCampaigns,
  prefillUrl,
  onClearPrefill,
}: ImporterViewProps) {
  const [activeTab, setActiveTab] = useState<'url' | 'text' | 'file'>('url');
  const [urlInput, setUrlInput] = useState('');
  const [textInput, setTextInput] = useState('');
  const [optionalUrlForPaste, setOptionalUrlForPaste] = useState('');
  const [fetchingUrl, setFetchingUrl] = useState(false);
  const [urlWarning, setUrlWarning] = useState<string | null>(null);
  const [queue, setQueue] = useState<ImportDraftItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [textWarning, setTextWarning] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  useEffect(() => {
    if (prefillUrl) {
      setActiveTab(prefillUrl.tab || 'url');
      if (prefillUrl.url) {
        setUrlInput(prefillUrl.url);
        setOptionalUrlForPaste(prefillUrl.url);
      }
      setUrlWarning(null);
      onClearPrefill();
    }
  }, [prefillUrl, onClearPrefill]);

  const runAnalysisForItem = async (item: ImportDraftItem) => {
    setQueue((prev) =>
      prev.map((q) => (q.id === item.id ? { ...q, status: 'analyzing', error: undefined } : q)),
    );

    try {
      const res = await analyzeCampaignContent({
        sourceType: item.sourceType,
        sourceUrl: item.sourceUrl,
        textContent: item.textContent,
        fileBase64: item.fileBase64,
        fileMimeType: item.fileMimeType,
        fileName: item.fileName,
      });

      const resolvedUrl =
        item.sourceUrl || sanitizeHref(res.analysis.identity.campaignUrl) || '';

      const fullAnalysis: Omit<
        CampaignAnalysis,
        'id' | 'userId' | 'savedCampaignId' | 'createdAt' | 'updatedAt'
      > = {
        sourceType: item.sourceType,
        sourceUrl: resolvedUrl,
        ...res.analysis,
      };

      // Deduplicate or create SavedCampaign in Firestore
      const dedupKey = buildDedupKey(
        fullAnalysis.sourceUrl || fullAnalysis.identity.campaignUrl,
        fullAnalysis.identity.creator || fullAnalysis.identity.brand,
        fullAnalysis.identity.campaignName,
      );

      const existingSaved = savedCampaigns.find((s) => s.dedupKey === dedupKey);
      const scores = computeMatchScores(
        {
          payoutPer1k: fullAnalysis.financials.payoutPer1k,
          flatPayout: fullAnalysis.financials.flatPayout,
          totalBudget: fullAnalysis.financials.totalBudget,
          remainingBudget: fullAnalysis.financials.remainingBudget,
          deadline:
            fullAnalysis.deadlinesAndApproval.submissionDeadline ||
            fullAnalysis.deadlinesAndApproval.endDate,
          difficultyLevel: fullAnalysis.verdict.difficultyLevel,
          niches: fullAnalysis.identity.niches,
          platforms: fullAnalysis.contentRequirements.supportedPlatforms,
          verificationStatus: 'Campaign details confirmed',
          analysis: {
            ...fullAnalysis,
            id: '',
            userId: uid,
            savedCampaignId: '',
          },
        },
        preferences,
      );

      let savedId = existingSaved?.id || '';
      if (!savedId) {
        savedId = await createSavedCampaign(uid, {
          discoveredCampaignId: '',
          analysisId: '',
          dedupKey,
          campaignName: fullAnalysis.identity.campaignName || item.label,
          creatorOrBrand:
            fullAnalysis.identity.creator || fullAnalysis.identity.brand || 'Not specified',
          sourceName: item.sourceType === 'url' ? 'Direct URL Import' : `Imported (${item.sourceType})`,
          originalUrl: fullAnalysis.sourceUrl,
          campaignType: fullAnalysis.identity.campaignType || 'Not specified',
          status: 'Analyzing',
          verificationStatus: 'Campaign details confirmed',
          niches: fullAnalysis.identity.niches,
          platforms: fullAnalysis.contentRequirements.supportedPlatforms,
          payoutPer1k: fullAnalysis.financials.payoutPer1k,
          flatPayout: fullAnalysis.financials.flatPayout,
          totalBudget: fullAnalysis.financials.totalBudget,
          remainingBudget: fullAnalysis.financials.remainingBudget,
          deadline:
            fullAnalysis.deadlinesAndApproval.submissionDeadline ||
            fullAnalysis.deadlinesAndApproval.endDate ||
            'Not specified',
          notes: fullAnalysis.verdict.shortSummary,
          difficultyLevel: fullAnalysis.verdict.difficultyLevel,
          matchScores: scores,
          isDemoData: false,
          discoveredAt: new Date().toISOString(),
          lastCheckedAt: new Date().toISOString(),
        });
      }

      const analysisId = await createCampaignAnalysis(uid, {
        ...fullAnalysis,
        savedCampaignId: savedId,
      });

      await linkAnalysisToSavedCampaign(
        savedId,
        analysisId,
        { ...fullAnalysis, savedCampaignId: savedId },
        scores,
        existingSaved?.status,
      );

      await createNotification(uid, {
        title: `Analysis complete: ${fullAnalysis.identity.campaignName}`,
        message: `Verdict: ${fullAnalysis.verdict.finalVerdict} · Match Score ${scores.overall}/100 (Confidence ${fullAnalysis.confidenceScore}%)`,
        type: 'analysis',
        relatedCampaignId: savedId,
      });

      setQueue((prev) =>
        prev.map((q) =>
          q.id === item.id
            ? { ...q, status: 'done', savedCampaignId: savedId, analysis: fullAnalysis }
            : q,
        ),
      );
      setSelectedId(item.id);
    } catch (err) {
      const msg = extractReadableFirestoreError(err, 'Analysis failed.');
      setQueue((prev) =>
        prev.map((q) => (q.id === item.id ? { ...q, status: 'error', error: msg } : q)),
      );
    }
  };

  const handleImportUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setUrlWarning(null);
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    if (!sanitizeHref(trimmed)) {
      setUrlWarning('Please enter a valid public URL starting with http:// or https://.');
      return;
    }

    setFetchingUrl(true);
    try {
      const fetched = await fetchPublicCampaignUrl(trimmed);
      if (!fetched.accessible) {
        setUrlWarning(
          fetched.reason ||
            'This URL is inaccessible or behind a login/paywall. Please paste the campaign description or upload a screenshot/PDF instead.',
        );
        setOptionalUrlForPaste(trimmed);
        return;
      }

      const newItem: ImportDraftItem = {
        id: `imp-${Date.now()}`,
        label: fetched.title || trimmed,
        sourceType: 'url',
        sourceUrl: fetched.finalUrl || trimmed,
        textContent: fetched.extractedText,
        status: 'pending',
      };
      setQueue((prev) => [newItem, ...prev]);
      setSelectedId(newItem.id);
      setUrlInput('');
      void runAnalysisForItem(newItem);
    } catch (err) {
      setUrlWarning(
        err instanceof Error
          ? err.message
          : 'Could not retrieve page. Paste the campaign text or upload a screenshot.',
      );
    } finally {
      setFetchingUrl(false);
    }
  };

  const handleImportPastedText = (e: React.FormEvent) => {
    e.preventDefault();
    setTextWarning(null);
    if (!textInput.trim()) return;
    const rawRefUrl = optionalUrlForPaste.trim();
    if (rawRefUrl && !sanitizeHref(rawRefUrl)) {
      setTextWarning('Optional reference URL must start with http:// or https://.');
      return;
    }

    const firstLine = textInput.trim().split('\n')[0].slice(0, 70);
    const newItem: ImportDraftItem = {
      id: `imp-${Date.now()}`,
      label: firstLine || 'Pasted Campaign Brief',
      sourceType: 'text',
      sourceUrl: rawRefUrl,
      textContent: textInput.trim(),
      status: 'pending',
    };
    setQueue((prev) => [newItem, ...prev]);
    setSelectedId(newItem.id);
    setTextInput('');
    setOptionalUrlForPaste('');
    void runAnalysisForItem(newItem);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setFileError(null);
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    for (const file of files) {
      if (file.size > 12 * 1024 * 1024) {
        setFileError(`${file.name} exceeds the 12MB upload limit.`);
        continue;
      }

      const isImage = file.type.startsWith('image/');
      const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
      const isHtml =
        file.type === 'text/html' || /\.(html|htm)$/i.test(file.name);
      const isText =
        isHtml ||
        file.type.startsWith('text/') ||
        /\.(txt|md|csv|tsv|json|rtf)$/i.test(file.name);

      if (!isImage && !isPdf && !isText) {
        setFileError(`${file.name}: Unsupported file type. Upload PNG/JPG/WebP screenshots, PDFs, or TXT/MD/CSV/HTML documents.`);
        continue;
      }

      try {
        if (isText) {
          let text = await file.text();
          if (isHtml) {
            const doc = new DOMParser().parseFromString(text, 'text/html');
            doc.querySelectorAll('script, style, noscript, svg').forEach((el) => el.remove());
            text = (doc.body?.textContent || text).replace(/\s+/g, ' ').trim();
          }
          if (!text.trim()) {
            setFileError(`${file.name}: No readable text found in document.`);
            continue;
          }
          const item: ImportDraftItem = {
            id: `imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            label: file.name,
            sourceType: 'document',
            sourceUrl: '',
            textContent: text,
            fileName: file.name,
            status: 'pending',
          };
          setQueue((prev) => [item, ...prev]);
          setSelectedId(item.id);
          void runAnalysisForItem(item);
        } else {
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
              const result = String(reader.result || '');
              const commaIdx = result.indexOf(',');
              resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
            };
            reader.onerror = () => reject(new Error(`Failed to read ${file.name}.`));
            reader.readAsDataURL(file);
          });

          const item: ImportDraftItem = {
            id: `imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            label: file.name,
            sourceType: isPdf ? 'pdf' : 'screenshot',
            sourceUrl: '',
            textContent: '',
            fileBase64: base64,
            fileMimeType: file.type || (isPdf ? 'application/pdf' : 'image/png'),
            fileName: file.name,
            status: 'pending',
          };
          setQueue((prev) => [item, ...prev]);
          setSelectedId(item.id);
          void runAnalysisForItem(item);
        }
      } catch (readErr) {
        setFileError(readErr instanceof Error ? readErr.message : `Could not read ${file.name}.`);
      }
    }
    e.target.value = '';
  };

  const selectedItem = queue.find((q) => q.id === selectedId) || queue[0] || null;

  return (
    <div className="space-y-6">
      <div className="border-b border-white/[0.08] pb-6 space-y-1">
        <p className="text-xs font-medium text-blue-400">Gemini Campaign Analyzer</p>
        <h1 className="font-display text-2xl font-bold text-white tracking-tight">
          Universal Campaign Importer
        </h1>
        <p className="text-sm text-slate-400 max-w-2xl">
          Import public URLs, pasted campaign rules, screenshots, PDFs, or text briefs—individually or one after another. Missing fields are never invented.
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Import Controls & Queue */}
        <div className="xl:col-span-5 space-y-5">
          <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-1 p-1 bg-[#080A0F] border border-white/[0.08] rounded-lg">
              <button
                type="button"
                onClick={() => setActiveTab('url')}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  activeTab === 'url' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>Campaign URL</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('text')}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  activeTab === 'text' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Paste Rules / Text</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('file')}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  activeTab === 'file' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>Screenshot / PDF</span>
              </button>
            </div>

            {activeTab === 'url' && (
              <form onSubmit={handleImportUrl} className="space-y-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-300">
                    Public Campaign URL
                  </label>
                  <input
                    type="url"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="https://creator.com/clipping-campaign"
                    className="w-full px-3 py-2 text-sm bg-[#080A0F] border border-white/10 rounded-lg text-white placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                  />
                </div>
                {urlWarning && (
                  <div className="p-3 rounded-lg bg-amber-950/40 border border-amber-500/30 text-xs text-amber-200 space-y-2">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <p>{urlWarning}</p>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveTab('text')}
                        className="px-2.5 py-1 text-xs font-medium rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-200"
                      >
                        Switch to Paste Text
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('file')}
                        className="px-2.5 py-1 text-xs font-medium rounded bg-white/10 hover:bg-white/15 text-white"
                      >
                        Upload Screenshot / PDF
                      </button>
                    </div>
                  </div>
                )}
                <button
                  type="submit"
                  disabled={fetchingUrl || !urlInput.trim()}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white transition-colors"
                >
                  {fetchingUrl ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>{fetchingUrl ? 'Fetching Public Content...' : 'Fetch & Analyze with Gemini'}</span>
                </button>
              </form>
            )}

            {activeTab === 'text' && (
              <form onSubmit={handleImportPastedText} className="space-y-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-300">
                    Campaign URL (Optional Reference)
                  </label>
                  <input
                    type="url"
                    value={optionalUrlForPaste}
                    onChange={(e) => setOptionalUrlForPaste(e.target.value)}
                    placeholder="https://..."
                    className="w-full px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-300">
                    Paste Campaign Description, Payouts &amp; Rules
                  </label>
                  <textarea
                    rows={7}
                    value={textInput}
                    onChange={(e) => setTextInput(e.target.value)}
                    placeholder="Paste Discord announcement, marketplace brief, payout per 1K views, budget, editing requirements, banned content..."
                    className="w-full px-3 py-2 text-sm bg-[#080A0F] border border-white/10 rounded-lg text-white placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                  />
                </div>
                {textWarning && (
                  <div className="p-2.5 rounded-lg bg-rose-950/40 border border-rose-500/30 text-xs text-rose-300">
                    {textWarning}
                  </div>
                )}
                <button
                  type="submit"
                  disabled={!textInput.trim()}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Analyze &amp; Save to Workspace</span>
                </button>
              </form>
            )}

            {activeTab === 'file' && (
              <div className="space-y-3">
                <label className="block border border-dashed border-white/20 hover:border-blue-500/60 rounded-xl p-6 text-center cursor-pointer bg-[#080A0F] transition-colors">
                  <FileUp className="w-6 h-6 text-blue-400 mx-auto mb-2" />
                  <p className="text-xs font-medium text-slate-200">
                    Click to select screenshots, PDFs, or text documents
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Supports PNG, JPG, WebP, PDF, TXT, MD, CSV, TSV, HTML (max 12MB per file). Select multiple files to import each individually.
                  </p>
                  <input
                    type="file"
                    multiple
                    accept="image/*,.pdf,.txt,.md,.csv,.tsv,.json,.rtf,.html,.htm"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>
                {fileError && (
                  <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-500/30 text-xs text-rose-300">
                    {fileError}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Import Queue */}
          <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-3">
            <h2 className="font-display text-sm font-semibold text-white">
              Imported Campaign Queue ({queue.length})
            </h2>
            {queue.length === 0 ? (
              <p className="text-xs text-slate-500">
                Imported campaigns appear here and automatically save to your Firestore workspace once analyzed.
              </p>
            ) : (
              <div className="space-y-2">
                {queue.map((item) => {
                  const active = selectedItem?.id === item.id;
                  return (
                    <div
                      key={item.id}
                      onClick={() => setSelectedId(item.id)}
                      className={`p-3 rounded-lg border cursor-pointer transition-colors flex items-center justify-between gap-3 ${
                        active
                          ? 'bg-blue-600/15 border-blue-500/40'
                          : 'bg-[#080A0F] border-white/[0.06] hover:border-white/15'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-slate-100 truncate">
                          {item.analysis?.identity.campaignName || item.label}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {item.sourceType.toUpperCase()} ·{' '}
                          {item.status === 'analyzing'
                            ? 'Analyzing with Gemini...'
                            : item.status === 'done'
                              ? `Saved · ${item.analysis?.verdict.finalVerdict}`
                              : item.status === 'error'
                                ? 'Failed'
                                : 'Queued'}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {item.status === 'done' && (
                          <BookmarkCheck className="w-4 h-4 text-emerald-400" />
                        )}
                        {item.status === 'analyzing' && (
                          <RefreshCw className="w-4 h-4 text-blue-400 animate-spin" />
                        )}
                        {item.status === 'error' && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void runAnalysisForItem(item);
                            }}
                            className="px-2 py-1 text-[11px] rounded bg-white/10 text-white"
                          >
                            Retry
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setQueue((prev) => prev.filter((q) => q.id !== item.id));
                          }}
                          className="p-1 text-slate-500 hover:text-rose-400"
                          aria-label="Remove from queue"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right: Structured Gemini Analysis Output */}
        <div className="xl:col-span-7">
          {!selectedItem ? (
            <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-12 text-center space-y-2">
              <Sparkles className="w-7 h-7 text-blue-400 mx-auto" />
              <h3 className="font-display text-base font-semibold text-white">
                Ready for Campaign Intelligence Extraction
              </h3>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Import a public campaign URL, paste a Discord or creator brief, or upload a screenshot or PDF. Gemini extracts payouts, rules, restrictions, deadlines, and a transparent verdict.
              </p>
            </div>
          ) : selectedItem.status === 'analyzing' ? (
            <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-12 text-center space-y-3">
              <RefreshCw className="w-7 h-7 text-blue-400 mx-auto animate-spin" />
              <p className="text-sm font-medium text-white">
                Extracting campaign rules, payouts, and risk verdict...
              </p>
              <p className="text-xs text-slate-400">
                Verifying stated facts and flagging missing terms.
              </p>
            </div>
          ) : selectedItem.status === 'error' ? (
            <div className="bg-[#10131C] border border-rose-500/30 rounded-xl p-6 space-y-3">
              <p className="text-sm font-semibold text-rose-300">Analysis Error</p>
              <p className="text-xs text-slate-300">{selectedItem.error}</p>
            </div>
          ) : selectedItem.analysis ? (
            <AnalysisReportPanel analysis={selectedItem.analysis} />
          ) : null}
        </div>
      </div>
    </div>
  );
}
