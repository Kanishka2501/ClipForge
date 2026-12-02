import { useEffect, useState } from 'react';
import {
  ExternalLink,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  CAMPAIGN_STATUSES,
  SUPPORTED_PLATFORMS,
  type CampaignAnalysis,
  type CampaignStatus,
  type CampaignSubmission,
  type ClipPerformance,
  type DifficultyLevel,
  type EarningRecord,
  type SavedCampaign,
  type UserPreferences,
} from '../types/clipforge';
import {
  createNotification,
  createSubmission,
  deleteClipPerformance,
  deleteSavedCampaignWithCascade,
  deleteSubmission,
  recordClipViews,
  updateClipPerformanceViews,
  updateEarningViews,
  updateSavedCampaignDetails,
  updateSavedCampaignStatus,
  updateSubmissionStatus,
} from '../lib/firestoreService';
import { extractReadableFirestoreError } from '../lib/firebase';
import { verifyCampaignLink } from '../lib/apiClient';
import {
  computeMatchScores,
  evaluateCampaignMatch,
  formatCurrency,
  sanitizeHref,
} from '../utils/scoring';
import { AnalysisReportPanel } from './AnalysisReportPanel';
import { MatchExplanationPanel } from './MatchExplanationPanel';

interface CampaignDetailModalProps {
  uid: string;
  campaign: SavedCampaign;
  analysis?: CampaignAnalysis | null;
  analyses: CampaignAnalysis[];
  submissions: CampaignSubmission[];
  clipPerformance: ClipPerformance[];
  earnings: EarningRecord[];
  preferences: UserPreferences;
  onClose: () => void;
  onAnalyzeInImporter: (url: string, name: string, creator: string) => void;
}

const parseOptionalNonNegativeStrict = (
  raw: string,
  fieldLabel: string,
): { value: number | null; error?: string } => {
  const trimmed = raw.trim();
  if (!trimmed) return { value: null };
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) {
    return { value: null, error: `${fieldLabel} must be a non-negative number.` };
  }
  return { value: num };
};

const safeParseOptionalNonNegative = (raw: string): number | null => {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
};

export function CampaignDetailModal({
  uid,
  campaign,
  analysis,
  analyses,
  submissions,
  clipPerformance,
  earnings,
  preferences,
  onClose,
  onAnalyzeInImporter,
}: CampaignDetailModalProps) {
  const [campaignName, setCampaignName] = useState(campaign.campaignName);
  const [creatorOrBrand, setCreatorOrBrand] = useState(campaign.creatorOrBrand);
  const [originalUrl, setOriginalUrl] = useState(campaign.originalUrl || '');
  const [notes, setNotes] = useState(campaign.notes || '');
  const [deadline, setDeadline] = useState(campaign.deadline || 'Not specified');
  const [difficultyLevel, setDifficultyLevel] = useState<DifficultyLevel>(
    campaign.difficultyLevel || 'Unknown',
  );
  const [payoutPer1k, setPayoutPer1k] = useState(
    campaign.payoutPer1k !== null ? String(campaign.payoutPer1k) : '',
  );
  const [flatPayout, setFlatPayout] = useState(
    campaign.flatPayout !== null ? String(campaign.flatPayout) : '',
  );
  const [totalBudget, setTotalBudget] = useState(
    campaign.totalBudget !== null ? String(campaign.totalBudget) : '',
  );
  const [remainingBudget, setRemainingBudget] = useState(
    campaign.remainingBudget !== null ? String(campaign.remainingBudget) : '',
  );
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  // Quick submission form
  const [clipTitle, setClipTitle] = useState('');
  const [clipUrl, setClipUrl] = useState('');
  const [clipPlatform, setClipPlatform] = useState(campaign.platforms[0] || 'TikTok');
  const [clipSubmissionDate, setClipSubmissionDate] = useState(new Date().toISOString().slice(0, 10));
  const [submittingClip, setSubmittingClip] = useState(false);
  const [viewDrafts, setViewDrafts] = useState<Record<string, string>>({});
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setCampaignName(campaign.campaignName);
    setCreatorOrBrand(campaign.creatorOrBrand);
    setOriginalUrl(campaign.originalUrl || '');
    setNotes(campaign.notes || '');
    setDeadline(campaign.deadline || 'Not specified');
    setDifficultyLevel(campaign.difficultyLevel || 'Unknown');
    setPayoutPer1k(campaign.payoutPer1k !== null ? String(campaign.payoutPer1k) : '');
    setFlatPayout(campaign.flatPayout !== null ? String(campaign.flatPayout) : '');
    setTotalBudget(campaign.totalBudget !== null ? String(campaign.totalBudget) : '');
    setRemainingBudget(campaign.remainingBudget !== null ? String(campaign.remainingBudget) : '');
    setClipTitle('');
    setClipUrl('');
    setClipPlatform(campaign.platforms[0] || 'TikTok');
    setClipSubmissionDate(new Date().toISOString().slice(0, 10));
    setSubmittingClip(false);
    setViewDrafts({});
    setConfirmDelete(false);
    setSaveError(null);
    setSaveSuccess(null);
  }, [campaign.id]);

  const campaignSubs = submissions.filter((s) => s.savedCampaignId === campaign.id);
  const safeOriginalHref = sanitizeHref(originalUrl || campaign.originalUrl);

  const liveMatchReport = evaluateCampaignMatch(
    {
      payoutPer1k: safeParseOptionalNonNegative(payoutPer1k),
      flatPayout: safeParseOptionalNonNegative(flatPayout),
      totalBudget: safeParseOptionalNonNegative(totalBudget),
      remainingBudget: safeParseOptionalNonNegative(remainingBudget),
      deadline,
      difficultyLevel,
      niches: campaign.niches,
      platforms: campaign.platforms,
      verificationStatus: campaign.verificationStatus,
      campaignType: campaign.campaignType,
      analysis: analysis || null,
    },
    preferences,
  );

  const handleSaveChanges = async () => {
    const cleanName = campaignName.trim();
    const cleanCreator = creatorOrBrand.trim();
    if (!cleanName || !cleanCreator) {
      setSaveError('Campaign name and creator/brand cannot be empty.');
      return;
    }

    const cleanUrl = originalUrl.trim();
    if (cleanUrl && !sanitizeHref(cleanUrl)) {
      setSaveError('Source URL must begin with http:// or https://.');
      return;
    }

    const rPayout = parseOptionalNonNegativeStrict(payoutPer1k, 'Payout / 1K');
    const rFlat = parseOptionalNonNegativeStrict(flatPayout, 'Flat Bonus');
    const rTotal = parseOptionalNonNegativeStrict(totalBudget, 'Total Budget');
    const rRem = parseOptionalNonNegativeStrict(remainingBudget, 'Remaining Budget');
    const validationErr = rPayout.error || rFlat.error || rTotal.error || rRem.error;
    if (validationErr) {
      setSaveError(validationErr);
      return;
    }

    setSaveError(null);
    setSaveSuccess(null);
    setSaving(true);
    try {
      const nextPayoutPer1k = rPayout.value;
      const nextFlatPayout = rFlat.value;
      const nextTotalBudget = rTotal.value;
      const nextRemainingBudget = rRem.value;
      const nextDeadline = deadline.trim() || 'Not specified';

      const recomputedScores = computeMatchScores(
        {
          payoutPer1k: nextPayoutPer1k,
          flatPayout: nextFlatPayout,
          totalBudget: nextTotalBudget,
          remainingBudget: nextRemainingBudget,
          deadline: nextDeadline,
          difficultyLevel,
          niches: campaign.niches,
          platforms: campaign.platforms,
          verificationStatus: campaign.verificationStatus,
          campaignType: campaign.campaignType,
          analysis: analysis || null,
        },
        preferences,
      );

      await updateSavedCampaignDetails(campaign.id, {
        campaignName: cleanName,
        creatorOrBrand: cleanCreator,
        originalUrl: cleanUrl,
        notes,
        deadline: nextDeadline,
        difficultyLevel,
        payoutPer1k: nextPayoutPer1k,
        flatPayout: nextFlatPayout,
        totalBudget: nextTotalBudget,
        remainingBudget: nextRemainingBudget,
        matchScores: recomputedScores,
      });
      setSaveSuccess(`Saved changes · Match score ${recomputedScores.overall}/100`);
    } catch (err) {
      setSaveError(extractReadableFirestoreError(err, 'Failed to save changes.'));
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyLink = async () => {
    const target = sanitizeHref(originalUrl || campaign.originalUrl);
    if (!target) return;
    setVerifying(true);
    setSaveError(null);
    setSaveSuccess(null);
    try {
      const res = await verifyCampaignLink(target);
      const resolvedUrl = res.finalUrl ? sanitizeHref(res.finalUrl) : null;
      await updateSavedCampaignDetails(campaign.id, {
        verificationStatus: res.verificationStatus,
        lastCheckedAt: res.lastCheckedAt,
        ...(resolvedUrl && resolvedUrl !== campaign.originalUrl ? { originalUrl: resolvedUrl } : {}),
      });
      if (resolvedUrl && resolvedUrl !== originalUrl) {
        setOriginalUrl(resolvedUrl);
      }
      setSaveSuccess(
        res.reason
          ? `Link checked: ${res.verificationStatus} (${res.reason})`
          : `Link checked: ${res.verificationStatus}`,
      );
    } catch (err) {
      setSaveError(extractReadableFirestoreError(err, 'Could not verify campaign link.'));
    } finally {
      setVerifying(false);
    }
  };

  const handleAddClip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clipTitle.trim()) return;
    const trimmedClipUrl = clipUrl.trim();
    if (trimmedClipUrl && !sanitizeHref(trimmedClipUrl)) {
      setSaveError('Clip link must start with http:// or https://.');
      return;
    }
    setSaveError(null);
    setSaveSuccess(null);
    setSubmittingClip(true);
    try {
      await createSubmission(uid, {
        savedCampaignId: campaign.id,
        campaignTitle: campaign.campaignName,
        clipTitle: clipTitle.trim(),
        clipUrl: trimmedClipUrl,
        platform: clipPlatform,
        submissionDate: clipSubmissionDate || new Date().toISOString().slice(0, 10),
        approvalStatus: 'Submitted',
        notes: '',
      });
      if (campaign.status === 'Ready to Start' || campaign.status === 'In Progress' || campaign.status === 'Saved') {
        await updateSavedCampaignStatus(campaign.id, 'Submitted');
      }
      await createNotification(uid, {
        title: `Clip submitted: ${clipTitle.trim()}`,
        message: `Logged on ${clipPlatform} for ${campaign.campaignName}.`,
        type: 'discovery',
        relatedCampaignId: campaign.id,
      });
      setClipTitle('');
      setClipUrl('');
      setSaveSuccess('Clip submission logged.');
    } catch (err) {
      setSaveError(extractReadableFirestoreError(err, 'Failed to log clip submission.'));
    } finally {
      setSubmittingClip(false);
    }
  };

  const handleUpdateClipViews = async (sub: CampaignSubmission) => {
    setSaveError(null);
    setSaveSuccess(null);
    const existingPerf = clipPerformance.find((p) => p.submissionId === sub.id);
    const raw =
      viewDrafts[sub.id] !== undefined
        ? viewDrafts[sub.id]
        : existingPerf
          ? String(existingPerf.views)
          : '0';
    const rawNum = Number(raw);
    if (!Number.isFinite(rawNum) || rawNum < 0) {
      setSaveError('Clip views must be a non-negative number.');
      return;
    }
    try {
      const parsedViews = Math.max(0, Math.round(rawNum));
      const today = new Date().toISOString().slice(0, 10);
      if (existingPerf) {
        await updateClipPerformanceViews(existingPerf.id, parsedViews, today);
      } else {
        await recordClipViews(uid, {
          submissionId: sub.id,
          savedCampaignId: campaign.id,
          campaignTitle: campaign.campaignName,
          clipTitle: sub.clipTitle,
          platform: sub.platform,
          views: parsedViews,
          recordedDate: today,
        });
      }
      const linkedEarnings = earnings.filter((er) => er.submissionId === sub.id);
      await Promise.all(linkedEarnings.map((er) => updateEarningViews(er.id, parsedViews)));
      setViewDrafts((prev) => {
        const next = { ...prev };
        delete next[sub.id];
        return next;
      });
      setSaveSuccess(`Updated views for "${sub.clipTitle}" (${parsedViews.toLocaleString()}).`);
    } catch (err) {
      setSaveError(extractReadableFirestoreError(err, 'Failed to update clip views.'));
    }
  };

  const handleDeleteSubmission = async (sub: CampaignSubmission) => {
    setSaveError(null);
    try {
      const linkedPerfs = clipPerformance.filter((p) => p.submissionId === sub.id);
      await deleteSubmission(sub.id);
      await Promise.all(linkedPerfs.map((p) => deleteClipPerformance(p.id)));
    } catch (err) {
      setSaveError(extractReadableFirestoreError(err, 'Failed to delete clip submission.'));
    }
  };

  const handleDelete = async () => {
    setSaveError(null);
    try {
      await deleteSavedCampaignWithCascade(campaign.id, {
        analyses,
        submissions,
        clipPerformance,
        earnings,
      });
      onClose();
    } catch (err) {
      setSaveError(extractReadableFirestoreError(err, 'Failed to delete campaign.'));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 overflow-y-auto">
      <div className="bg-[#0C0F17] border border-white/15 rounded-2xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-white/[0.08]">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span>{campaign.creatorOrBrand}</span>
              <span>·</span>
              <span>{campaign.sourceName}</span>
              <span>·</span>
              <span>{campaign.verificationStatus}</span>
              {campaign.isDemoData && (
                <>
                  <span>·</span>
                  <span className="text-amber-400 font-semibold">DEMO DATA</span>
                </>
              )}
            </div>
            <h2 className="font-display text-xl font-bold text-white truncate">
              {campaign.campaignName}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white rounded-lg hover:bg-white/[0.06]"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Score + Quick Actions Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
            <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-3">
              <p className="text-[11px] text-slate-400">Overall Match</p>
              <p className="font-mono text-lg font-bold text-blue-400 tabular-nums">
                {liveMatchReport.scores.overall}/100
              </p>
            </div>
            <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-3">
              <p className="text-[11px] text-slate-400">Profitability</p>
              <p className="font-mono text-lg font-semibold text-white tabular-nums">
                {liveMatchReport.scores.profitability}
              </p>
            </div>
            <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-3">
              <p className="text-[11px] text-slate-400">Budget &amp; Deadline</p>
              <p className="font-mono text-lg font-semibold text-white tabular-nums">
                {liveMatchReport.scores.budgetAndDeadline}
              </p>
            </div>
            <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-3">
              <p className="text-[11px] text-slate-400">Risk &amp; Rules</p>
              <p className="font-mono text-lg font-semibold text-white tabular-nums">
                {liveMatchReport.scores.risk}
              </p>
            </div>
            <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-3">
              <p className="text-[11px] text-slate-400">Niche Fit</p>
              <p className="font-mono text-lg font-semibold text-white tabular-nums">
                {liveMatchReport.scores.nicheCompatibility}
              </p>
            </div>
            <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-3">
              <p className="text-[11px] text-slate-400">Confidence</p>
              <p className="font-mono text-lg font-semibold text-violet-400 tabular-nums">
                {liveMatchReport.scores.confidence}%
              </p>
            </div>
          </div>

          <MatchExplanationPanel
            report={liveMatchReport}
            weights={preferences.scoringWeights}
          />

          {/* Workspace Controls */}
          <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-4">
            {saveError && (
              <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-500/30 text-xs text-rose-300">
                {saveError}
              </div>
            )}
            {saveSuccess && (
              <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-500/30 text-xs text-emerald-300">
                {saveSuccess}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1">
                <label className="block text-xs text-slate-400">Campaign Name</label>
                <input
                  type="text"
                  value={campaignName}
                  onChange={(e) => setCampaignName(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs text-slate-400">Creator / Brand</label>
                <input
                  type="text"
                  value={creatorOrBrand}
                  onChange={(e) => setCreatorOrBrand(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs text-slate-400">Source URL</label>
                <input
                  type="url"
                  value={originalUrl}
                  onChange={(e) => setOriginalUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div className="space-y-1">
                <label className="block text-xs text-slate-400">Workflow Status</label>
                <select
                  value={campaign.status}
                  onChange={async (e) => {
                    setSaveError(null);
                    try {
                      await updateSavedCampaignStatus(campaign.id, e.target.value as CampaignStatus);
                    } catch (err) {
                      setSaveError(extractReadableFirestoreError(err, 'Failed to update campaign status.'));
                    }
                  }}
                  className="w-full px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
                >
                  {CAMPAIGN_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-xs text-slate-400">Difficulty</label>
                <select
                  value={difficultyLevel}
                  onChange={(e) => setDifficultyLevel(e.target.value as DifficultyLevel)}
                  className="w-full px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
                >
                  <option value="Low">Low</option>
                  <option value="Medium">Medium</option>
                  <option value="High">High</option>
                  <option value="Unknown">Unknown</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-xs text-slate-400">Deadline</label>
                <input
                  type="text"
                  value={deadline}
                  onChange={(e) => setDeadline(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-[#080A0F] border border-white/10 rounded-lg text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs text-slate-400">Payout / 1K ($)</label>
                <input
                  type="number"
                  min="0"
                  step="0.05"
                  value={payoutPer1k}
                  onChange={(e) => setPayoutPer1k(e.target.value)}
                  placeholder="Not set"
                  className="w-full px-3 py-2 text-xs font-mono bg-[#080A0F] border border-white/10 rounded-lg text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs text-slate-400">Flat Bonus ($)</label>
                <input
                  type="number"
                  min="0"
                  step="5"
                  value={flatPayout}
                  onChange={(e) => setFlatPayout(e.target.value)}
                  placeholder="Not set"
                  className="w-full px-3 py-2 text-xs font-mono bg-[#080A0F] border border-white/10 rounded-lg text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs text-slate-400">Remaining Budget ($)</label>
                <input
                  type="number"
                  min="0"
                  step="10"
                  value={remainingBudget}
                  onChange={(e) => setRemainingBudget(e.target.value)}
                  placeholder="Not set"
                  className="w-full px-3 py-2 text-xs font-mono bg-[#080A0F] border border-white/10 rounded-lg text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 items-start">
              <div className="space-y-1">
                <label className="block text-xs text-slate-400">Total Budget ($)</label>
                <input
                  type="number"
                  min="0"
                  step="10"
                  value={totalBudget}
                  onChange={(e) => setTotalBudget(e.target.value)}
                  placeholder="Not specified"
                  className="w-full px-3 py-2 text-xs font-mono bg-[#080A0F] border border-white/10 rounded-lg text-white"
                />
              </div>
              <div className="sm:col-span-3 space-y-1">
                <label className="block text-xs text-slate-400">Editor Notes</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Add footage links, hook ideas, client instructions..."
                  className="w-full px-3 py-2 text-sm bg-[#080A0F] border border-white/10 rounded-lg text-white"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {safeOriginalHref && (
                  <>
                    <a
                      href={safeOriginalHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-slate-200"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open Source URL</span>
                    </a>
                    <button
                      type="button"
                      onClick={handleVerifyLink}
                      disabled={verifying}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-slate-200"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${verifying ? 'animate-spin' : ''}`} />
                      <span>Check Link</span>
                    </button>
                  </>
                )}
                {safeOriginalHref && (
                  <button
                    type="button"
                    onClick={() => {
                      onAnalyzeInImporter(
                        safeOriginalHref,
                        campaign.campaignName,
                        campaign.creatorOrBrand,
                      );
                      onClose();
                    }}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg bg-violet-600/20 hover:bg-violet-600/30 border border-violet-500/30 text-violet-200"
                  >
                    {analysis ? 'Re-run Gemini Analysis' : 'Run Deep Gemini Analysis'}
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {confirmDelete ? (
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleDelete()}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-rose-600 hover:bg-rose-500 text-white"
                    >
                      Confirm Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="px-2.5 py-1.5 text-xs rounded-lg bg-white/[0.06] text-slate-300 hover:text-white"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-rose-500/30 text-rose-300 hover:bg-rose-950/40"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleSaveChanges}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 text-white"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{saving ? 'Saving...' : 'Save & Recalculate'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Quick Clip Submission Logger */}
          <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-4">
            <h3 className="font-display text-sm font-semibold text-white">
              Clip Submissions ({campaignSubs.length})
            </h3>
            <form onSubmit={handleAddClip} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <input
                type="text"
                value={clipTitle}
                onChange={(e) => setClipTitle(e.target.value)}
                placeholder="Clip title / hook..."
                className="sm:col-span-3 px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
              />
              <input
                type="url"
                value={clipUrl}
                onChange={(e) => setClipUrl(e.target.value)}
                placeholder="Published clip link (optional)..."
                className="sm:col-span-3 px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
              />
              <select
                value={clipPlatform}
                onChange={(e) => setClipPlatform(e.target.value)}
                className="sm:col-span-2 px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
              >
                {SUPPORTED_PLATFORMS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={clipSubmissionDate}
                onChange={(e) => setClipSubmissionDate(e.target.value)}
                aria-label="Clip submission date"
                className="sm:col-span-2 px-2.5 py-2 text-xs font-mono bg-[#080A0F] border border-white/10 rounded-lg text-white"
              />
              <button
                type="submit"
                disabled={submittingClip || !clipTitle.trim()}
                className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Log Clip</span>
              </button>
            </form>

            {campaignSubs.length > 0 && (
              <div className="divide-y divide-white/[0.06]">
                {campaignSubs.map((sub) => {
                  const safeClipHref = sanitizeHref(sub.clipUrl);
                  const existingPerf = clipPerformance.find((p) => p.submissionId === sub.id);
                  const draftValue =
                    viewDrafts[sub.id] !== undefined
                      ? viewDrafts[sub.id]
                      : existingPerf
                        ? String(existingPerf.views)
                        : '';
                  return (
                    <div
                      key={sub.id}
                      className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="text-slate-200 font-medium truncate">{sub.clipTitle}</p>
                        <p className="text-[11px] text-slate-400">
                          {sub.platform} · {sub.submissionDate}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={sub.approvalStatus}
                          onChange={async (e) => {
                            setSaveError(null);
                            try {
                              await updateSubmissionStatus(
                                sub.id,
                                e.target.value as CampaignSubmission['approvalStatus'],
                              );
                            } catch (err) {
                              setSaveError(extractReadableFirestoreError(err, 'Failed to update submission status.'));
                            }
                          }}
                          aria-label={`Approval status for ${sub.clipTitle}`}
                          className="px-2 py-1 text-[11px] bg-[#080A0F] border border-white/10 rounded text-slate-200"
                        >
                          <option value="Submitted">Submitted</option>
                          <option value="Under Review">Under Review</option>
                          <option value="Approved">Approved</option>
                          <option value="Rejected">Rejected</option>
                        </select>
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min="0"
                            value={draftValue}
                            onChange={(e) =>
                              setViewDrafts((prev) => ({ ...prev, [sub.id]: e.target.value }))
                            }
                            placeholder="Views"
                            aria-label={`Views for ${sub.clipTitle}`}
                            className="w-20 px-2 py-1 text-[11px] font-mono bg-[#080A0F] border border-white/10 rounded text-white"
                          />
                          <button
                            type="button"
                            onClick={() => void handleUpdateClipViews(sub)}
                            className="px-2 py-1 text-[11px] font-medium rounded bg-white/[0.06] hover:bg-white/[0.12] text-slate-200"
                          >
                            Save Views
                          </button>
                        </div>
                        {safeClipHref && (
                          <a
                            href={safeClipHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-blue-400 hover:text-blue-300 shrink-0"
                          >
                            Open
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDeleteSubmission(sub)}
                          className="p-1 text-slate-500 hover:text-rose-400"
                          aria-label={`Delete ${sub.clipTitle}`}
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

          {/* Full Gemini Analysis Report if available */}
          {analysis ? (
            <AnalysisReportPanel analysis={analysis} />
          ) : (
            <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-6 text-center space-y-2">
              <p className="text-sm font-medium text-slate-200">
                No deep Gemini extraction attached yet.
              </p>
              <p className="text-xs text-slate-500">
                Current payout estimate: {formatCurrency(campaign.payoutPer1k)}/1K · Use the Universal Importer to analyze the full rules page, text brief, or screenshot.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
