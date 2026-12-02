import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Check, ExternalLink, Pencil, Plus, Trash2, X } from 'lucide-react';
import {
  SUPPORTED_PLATFORMS,
  type CampaignAnalysis,
  type CampaignSubmission,
  type ClipPerformance,
  type EarningRecord,
  type SavedCampaign,
} from '../types/clipforge';
import {
  createEarningRecord,
  createNotification,
  createSubmission,
  deleteClipPerformance,
  deleteEarningRecord,
  deleteSubmission,
  recordClipViews,
  updateClipPerformanceViews,
  updateEarningPaymentStatus,
  updateEarningRecord,
  updateEarningViews,
  updateSubmissionStatus,
} from '../lib/firestoreService';
import { extractReadableFirestoreError } from '../lib/firebase';
import {
  calculateRuleBasedPayout,
  computeUniqueTotalViews,
  formatCompactNumber,
  formatCurrency,
  sanitizeHref,
} from '../utils/scoring';

interface EarningsViewProps {
  uid: string;
  savedCampaigns: SavedCampaign[];
  analyses: CampaignAnalysis[];
  submissions: CampaignSubmission[];
  clipPerformance: ClipPerformance[];
  earnings: EarningRecord[];
}

export function EarningsView({
  uid,
  savedCampaigns,
  analyses,
  submissions,
  clipPerformance,
  earnings,
}: EarningsViewProps) {
  const [selectedCampaignId, setSelectedCampaignId] = useState(savedCampaigns[0]?.id || '');
  const [clipTitle, setClipTitle] = useState('');
  const [clipUrl, setClipUrl] = useState('');
  const [platform, setPlatform] = useState<string>(SUPPORTED_PLATFORMS[0]);
  const [views, setViews] = useState('');
  const [amount, setAmount] = useState('');
  const [paymentStatus, setPaymentStatus] = useState<EarningRecord['paymentStatus']>('Pending');
  const [submissionDate, setSubmissionDate] = useState(new Date().toISOString().slice(0, 10));
  const [paymentDate, setPaymentDate] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const [viewDrafts, setViewDrafts] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    clipTitle: string;
    platform: string;
    views: string;
    amount: string;
    paymentStatus: EarningRecord['paymentStatus'];
    submissionDate: string;
    paymentDate: string;
    notes: string;
  } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [confirmDeleteEarningId, setConfirmDeleteEarningId] = useState<string | null>(null);
  const [confirmDeleteSubId, setConfirmDeleteSubId] = useState<string | null>(null);

  const [estimateNote, setEstimateNote] = useState<string | null>(null);

  const activeCampaignOptions = useMemo(
    () => savedCampaigns.filter((c) => c.status !== 'Archived'),
    [savedCampaigns],
  );

  useEffect(() => {
    if (
      activeCampaignOptions.length > 0 &&
      !activeCampaignOptions.some((c) => c.id === selectedCampaignId)
    ) {
      setSelectedCampaignId(activeCampaignOptions[0].id);
    }
  }, [activeCampaignOptions, selectedCampaignId]);

  const chosenCampaign =
    activeCampaignOptions.find((c) => c.id === selectedCampaignId) || activeCampaignOptions[0];

  const chosenAnalysis = chosenCampaign
    ? analyses.find((a) => a.id === chosenCampaign.analysisId || a.savedCampaignId === chosenCampaign.id) || null
    : null;

  const computeAutoEstimate = (viewsStr: string, targetCampaign: SavedCampaign | undefined) => {
    const v = Number(viewsStr);
    if (!targetCampaign || Number.isNaN(v) || v < 0 || viewsStr.trim() === '') {
      setEstimateNote(null);
      return;
    }
    const targetAnalysis = analyses.find(
      (a) => a.id === targetCampaign.analysisId || a.savedCampaignId === targetCampaign.id,
    );
    const financials: CampaignAnalysis['financials'] = targetAnalysis?.financials || {
      payoutPer1k: targetCampaign.payoutPer1k,
      flatPayout: targetCampaign.flatPayout,
      totalBudget: targetCampaign.totalBudget,
      remainingBudget: targetCampaign.remainingBudget,
      maxPayout: null,
      minPayout: null,
      viewThresholds: 'Not specified',
      paymentMethod: 'Not specified',
      paymentTimeline: 'Not specified',
      minPaidViewsThreshold: null,
    };
    const calc = calculateRuleBasedPayout(v, financials);
    if (calc.hasRateData && calc.estimatedPayout !== null) {
      setAmount(calc.estimatedPayout.toFixed(2));
      setEstimateNote(calc.note);
    } else {
      setEstimateNote(null);
    }
  };

  const handleAutoEstimateFromViews = (viewsStr: string) => {
    setViews(viewsStr);
    computeAutoEstimate(viewsStr, chosenCampaign);
  };

  const handleLogResult = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessNotice(null);
    if (!chosenCampaign) {
      setError('Save or import a campaign first before logging clip earnings.');
      return;
    }
    if (!clipTitle.trim()) {
      setError('Enter the clip title.');
      return;
    }
    const cleanClipUrl = clipUrl.trim();
    if (cleanClipUrl && !sanitizeHref(cleanClipUrl)) {
      setError('Clip URL must start with http:// or https://.');
      return;
    }
    if (views.trim() !== '') {
      const parsedViews = Number(views);
      if (!Number.isFinite(parsedViews) || parsedViews < 0) {
        setError('Recorded views cannot be negative.');
        return;
      }
    }
    if (amount.trim() !== '') {
      const parsedAmount = Number(amount);
      if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
        setError('Confirmed/claimed amount cannot be negative.');
        return;
      }
    }

    const viewsNum = Math.max(0, Math.round(Number(views) || 0));
    const amountNum = Math.max(0, Number(amount) || 0);
    const effectiveSubDate = submissionDate || new Date().toISOString().slice(0, 10);
    const effectivePayDate =
      paymentStatus === 'Paid'
        ? paymentDate || new Date().toISOString().slice(0, 10)
        : paymentDate;

    setSaving(true);
    try {
      const subId = await createSubmission(uid, {
        savedCampaignId: chosenCampaign.id,
        campaignTitle: chosenCampaign.campaignName,
        clipTitle: clipTitle.trim(),
        clipUrl: cleanClipUrl,
        platform,
        submissionDate: effectiveSubDate,
        approvalStatus: paymentStatus === 'Pending' ? 'Submitted' : 'Approved',
        notes: notes.trim(),
      });

      await recordClipViews(uid, {
        submissionId: subId,
        savedCampaignId: chosenCampaign.id,
        campaignTitle: chosenCampaign.campaignName,
        clipTitle: clipTitle.trim(),
        platform,
        views: viewsNum,
        recordedDate: effectiveSubDate,
      });

      await createEarningRecord(uid, {
        savedCampaignId: chosenCampaign.id,
        submissionId: subId,
        campaignTitle: chosenCampaign.campaignName,
        clipTitle: clipTitle.trim(),
        platform,
        views: viewsNum,
        amount: amountNum,
        currency: 'USD',
        paymentStatus,
        submissionDate: effectiveSubDate,
        paymentDate: effectivePayDate,
        notes: notes.trim(),
      });

      if (paymentStatus === 'Paid') {
        await createNotification(uid, {
          title: `Payment recorded: ${formatCurrency(amountNum)}`,
          message: `${clipTitle.trim()} (${chosenCampaign.campaignName})`,
          type: 'payment',
          relatedCampaignId: chosenCampaign.id,
        });
      }

      setSuccessNotice(
        `Recorded "${clipTitle.trim()}" (${viewsNum.toLocaleString()} views · ${formatCurrency(amountNum)}).`,
      );
      setClipTitle('');
      setClipUrl('');
      setViews('');
      setAmount('');
      setEstimateNote(null);
      setPaymentDate('');
      setNotes('');
    } catch (err) {
      setError(extractReadableFirestoreError(err, 'Failed to log clip earnings.'));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEditEarning = async (row: EarningRecord) => {
    if (!editDraft) return;
    setError(null);
    setSuccessNotice(null);
    const cleanTitle = editDraft.clipTitle.trim();
    if (!cleanTitle) {
      setError('Clip title cannot be empty.');
      return;
    }
    const parsedViews = Number(editDraft.views);
    if (!Number.isFinite(parsedViews) || parsedViews < 0) {
      setError('Views must be a non-negative number.');
      return;
    }
    const parsedAmount = Number(editDraft.amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
      setError('Amount must be a non-negative number.');
      return;
    }

    const nextViews = Math.max(0, Math.round(parsedViews));
    const nextAmount = Math.round(parsedAmount * 100) / 100;
    const nextPayDate =
      editDraft.paymentStatus === 'Paid'
        ? editDraft.paymentDate || new Date().toISOString().slice(0, 10)
        : editDraft.paymentDate;

    setSavingEdit(true);
    try {
      await updateEarningRecord(row.id, {
        clipTitle: cleanTitle,
        platform: editDraft.platform,
        views: nextViews,
        amount: nextAmount,
        paymentStatus: editDraft.paymentStatus,
        submissionDate: editDraft.submissionDate,
        paymentDate: nextPayDate,
        notes: editDraft.notes.trim(),
      });

      if (row.submissionId) {
        const linkedPerf = clipPerformance.find((p) => p.submissionId === row.submissionId);
        const today = new Date().toISOString().slice(0, 10);
        if (linkedPerf) {
          await updateClipPerformanceViews(linkedPerf.id, nextViews, today);
        } else {
          await recordClipViews(uid, {
            submissionId: row.submissionId,
            savedCampaignId: row.savedCampaignId,
            campaignTitle: row.campaignTitle,
            clipTitle: cleanTitle,
            platform: editDraft.platform,
            views: nextViews,
            recordedDate: today,
          });
        }
        if (editDraft.paymentStatus !== 'Pending') {
          await updateSubmissionStatus(row.submissionId, 'Approved').catch(() => {});
        }
      }

      setEditingId(null);
      setEditDraft(null);
      setSuccessNotice(`Updated earning record for "${cleanTitle}".`);
    } catch (err) {
      setError(extractReadableFirestoreError(err, 'Failed to update earning record.'));
    } finally {
      setSavingEdit(false);
    }
  };

  // Strict Financial Calculations
  const metrics = useMemo(() => {
    const now = Date.now();
    const weekAgo = now - 7 * 86400000;
    const monthAgo = now - 30 * 86400000;

    const realizedRecords = earnings.filter(
      (e) => e.paymentStatus === 'Paid' || e.paymentStatus === 'Approved',
    );
    const pendingRecords = earnings.filter((e) => e.paymentStatus === 'Pending');

    const totalEarnings = realizedRecords.reduce((sum, e) => sum + e.amount, 0);
    const pendingPayments = pendingRecords.reduce((sum, e) => sum + e.amount, 0);

    const parseDateMs = (d: string) => {
      const t = Date.parse(d);
      return Number.isNaN(t) ? 0 : t;
    };

    const weeklyEarnings = realizedRecords
      .filter((e) => parseDateMs(e.paymentDate || e.submissionDate) >= weekAgo)
      .reduce((sum, e) => sum + e.amount, 0);

    const monthlyEarnings = realizedRecords
      .filter((e) => parseDateMs(e.paymentDate || e.submissionDate) >= monthAgo)
      .reduce((sum, e) => sum + e.amount, 0);

    const totalViews = computeUniqueTotalViews(clipPerformance, earnings);

    const realizedViews = realizedRecords.reduce((sum, e) => sum + e.views, 0);
    const avgRealizedRpm = realizedViews > 0 ? (totalEarnings / realizedViews) * 1000 : 0;

    const byPlatformMap = new Map<string, { platform: string; realized: number; pending: number; views: number }>();
    for (const e of earnings) {
      const cur = byPlatformMap.get(e.platform) || {
        platform: e.platform,
        realized: 0,
        pending: 0,
        views: 0,
      };
      if (e.paymentStatus === 'Pending') cur.pending += e.amount;
      else cur.realized += e.amount;
      cur.views += e.views;
      byPlatformMap.set(e.platform, cur);
    }

    const byCampaignMap = new Map<string, { campaign: string; realized: number; pending: number }>();
    for (const e of earnings) {
      const key = e.savedCampaignId || e.campaignTitle;
      const cur = byCampaignMap.get(key) || {
        campaign:
          e.campaignTitle.length > 24
            ? `${e.campaignTitle.slice(0, 22)}…`
            : e.campaignTitle,
        realized: 0,
        pending: 0,
      };
      if (e.paymentStatus === 'Pending') cur.pending += e.amount;
      else cur.realized += e.amount;
      byCampaignMap.set(key, cur);
    }

    return {
      totalEarnings,
      weeklyEarnings,
      monthlyEarnings,
      pendingPayments,
      totalViews,
      avgRealizedRpm,
      byPlatform: Array.from(byPlatformMap.values()),
      byCampaign: Array.from(byCampaignMap.values()),
    };
  }, [earnings, clipPerformance]);

  return (
    <div className="space-y-8">
      <div className="border-b border-white/[0.08] pb-6 space-y-1">
        <p className="text-xs font-medium text-blue-400">Realized Financial Analytics</p>
        <h1 className="font-display text-2xl font-bold text-white tracking-tight">
          Earnings &amp; Performance Dashboard
        </h1>
        <p className="text-sm text-slate-400">
          Realized earnings include only Approved and Paid records. Pending submissions are tracked separately from realized income.
        </p>
      </div>

      {/* 6 Financial KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-4 space-y-1">
          <p className="text-xs text-slate-400">Realized Earnings</p>
          <p className="font-mono text-xl font-bold text-emerald-400 tabular-nums">
            {formatCurrency(metrics.totalEarnings)}
          </p>
          <p className="text-[11px] text-slate-500">Approved &amp; paid</p>
        </div>
        <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-4 space-y-1">
          <p className="text-xs text-slate-400">Pending / Potential</p>
          <p className="font-mono text-xl font-bold text-amber-400 tabular-nums">
            {formatCurrency(metrics.pendingPayments)}
          </p>
          <p className="text-[11px] text-slate-500">Awaiting approval/payout</p>
        </div>
        <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-4 space-y-1">
          <p className="text-xs text-slate-400">Weekly Realized</p>
          <p className="font-mono text-xl font-semibold text-white tabular-nums">
            {formatCurrency(metrics.weeklyEarnings)}
          </p>
          <p className="text-[11px] text-slate-500">Last 7 days</p>
        </div>
        <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-4 space-y-1">
          <p className="text-xs text-slate-400">Monthly Realized</p>
          <p className="font-mono text-xl font-semibold text-white tabular-nums">
            {formatCurrency(metrics.monthlyEarnings)}
          </p>
          <p className="text-[11px] text-slate-500">Last 30 days</p>
        </div>
        <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-4 space-y-1">
          <p className="text-xs text-slate-400">Total Clip Views</p>
          <p className="font-mono text-xl font-semibold text-blue-400 tabular-nums">
            {formatCompactNumber(metrics.totalViews)}
          </p>
          <p className="text-[11px] text-slate-500">{submissions.length} submissions</p>
        </div>
        <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-4 space-y-1">
          <p className="text-xs text-slate-400">Avg Realized / 1K</p>
          <p className="font-mono text-xl font-semibold text-violet-400 tabular-nums">
            {formatCurrency(metrics.avgRealizedRpm)}
          </p>
          <p className="text-[11px] text-slate-500">Realized RPM</p>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-4">
          <h2 className="font-display text-sm font-semibold text-white">
            Earnings by Platform (Realized vs Pending)
          </h2>
          {metrics.byPlatform.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-xs text-slate-500">
              Log clip performance and payouts below to populate platform charts.
            </div>
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={metrics.byPlatform}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                  <XAxis dataKey="platform" stroke="#94A3B8" fontSize={11} />
                  <YAxis stroke="#94A3B8" fontSize={11} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0C0F17',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="realized" name="Realized ($)" fill="#2563EB" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="pending" name="Pending ($)" fill="#F59E0B" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-4">
          <h2 className="font-display text-sm font-semibold text-white">
            Earnings by Campaign
          </h2>
          {metrics.byCampaign.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-xs text-slate-500">
              No campaign earnings recorded yet.
            </div>
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={metrics.byCampaign}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                  <XAxis dataKey="campaign" stroke="#94A3B8" fontSize={11} />
                  <YAxis stroke="#94A3B8" fontSize={11} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0C0F17',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="realized" name="Realized ($)" fill="#10B981" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="pending" name="Pending ($)" fill="#7C3AED" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Log Clip Performance & Earnings Form */}
      <form
        onSubmit={handleLogResult}
        className="bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
          <h2 className="font-display text-base font-semibold text-white">
            Log Clip Submission, Views &amp; Payout
          </h2>
          <div className="text-right">
            {chosenCampaign && (chosenCampaign.payoutPer1k || chosenCampaign.flatPayout) && (
              <span className="font-mono text-xs text-blue-400 block">
                {chosenCampaign.payoutPer1k ? `${formatCurrency(chosenCampaign.payoutPer1k)} / 1K` : ''}
                {chosenCampaign.payoutPer1k && chosenCampaign.flatPayout ? ' + ' : ''}
                {chosenCampaign.flatPayout ? `${formatCurrency(chosenCampaign.flatPayout)} flat` : ''}
                {chosenAnalysis?.financials.minPaidViewsThreshold
                  ? ` · Min ${chosenAnalysis.financials.minPaidViewsThreshold.toLocaleString()} views`
                  : ''}
              </span>
            )}
            {estimateNote && (
              <span className="text-[11px] text-slate-400">{estimateNote}</span>
            )}
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-500/30 text-xs text-rose-300">
            {error}
          </div>
        )}
        {successNotice && (
          <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-500/30 text-xs text-emerald-300">
            {successNotice}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="space-y-1">
            <label className="block text-xs text-slate-400">Campaign</label>
            <select
              value={chosenCampaign?.id || ''}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedCampaignId(nextId);
                const nextCamp = activeCampaignOptions.find((c) => c.id === nextId);
                if (views) computeAutoEstimate(views, nextCamp);
              }}
              className="w-full px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
            >
              {activeCampaignOptions.length === 0 ? (
                <option value="">No saved campaigns</option>
              ) : (
                activeCampaignOptions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.campaignName}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="space-y-1">
            <label className="block text-xs text-slate-400">Clip Title</label>
            <input
              type="text"
              value={clipTitle}
              onChange={(e) => setClipTitle(e.target.value)}
              placeholder="e.g. Founder pricing hook #3"
              className="w-full px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs text-slate-400">Platform</label>
            <select
              value={platform}
              onChange={(e) => setPlatform(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
            >
              {SUPPORTED_PLATFORMS.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="block text-xs text-slate-400">Clip URL (optional)</label>
            <input
              type="url"
              value={clipUrl}
              onChange={(e) => setClipUrl(e.target.value)}
              placeholder="https://tiktok.com/@..."
              className="w-full px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs text-slate-400">Recorded Views</label>
            <input
              type="number"
              min="0"
              value={views}
              onChange={(e) => handleAutoEstimateFromViews(e.target.value)}
              placeholder="e.g. 85000"
              className="w-full px-3 py-2 text-xs font-mono bg-[#080A0F] border border-white/10 rounded-lg text-white"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs text-slate-400">Confirmed / Claimed Amount ($)</label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
              className="w-full px-3 py-2 text-xs font-mono bg-[#080A0F] border border-white/10 rounded-lg text-white"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs text-slate-400">Payment Status</label>
            <select
              value={paymentStatus}
              onChange={(e) => setPaymentStatus(e.target.value as EarningRecord['paymentStatus'])}
              className="w-full px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
            >
              <option value="Pending">Pending</option>
              <option value="Approved">Approved</option>
              <option value="Paid">Paid</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="block text-xs text-slate-400">Submission Date</label>
            <input
              type="date"
              value={submissionDate}
              onChange={(e) => setSubmissionDate(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono bg-[#080A0F] border border-white/10 rounded-lg text-white"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs text-slate-400">
              Payment Date {paymentStatus === 'Paid' ? '(defaults today)' : '(optional)'}
            </label>
            <input
              type="date"
              value={paymentDate}
              onChange={(e) => setPaymentDate(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono bg-[#080A0F] border border-white/10 rounded-lg text-white"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional notes (e.g. PayPal invoice #, bonus tier)..."
            className="flex-1 min-w-[240px] px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
          />
          <button
            type="submit"
            disabled={saving || !chosenCampaign}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{saving ? 'Recording...' : 'Record Clip & Earnings'}</span>
          </button>
        </div>
      </form>

      {/* Financial Ledger Table */}
      <div className="bg-[#10131C] border border-white/[0.08] rounded-xl overflow-x-auto">
        <div className="px-5 py-4 border-b border-white/[0.08]">
          <h2 className="font-display text-sm font-semibold text-white">
            Earnings &amp; Submissions Ledger ({earnings.length})
          </h2>
        </div>

        {earnings.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No earnings logged yet. Record your first submitted clip above to calculate realized RPM and track payouts.
          </div>
        ) : (
          <table className="w-full text-left border-collapse min-w-[820px]">
            <thead>
              <tr className="border-b border-white/[0.08] text-[11px] font-medium text-slate-400">
                <th className="py-3 px-4">Campaign / Clip</th>
                <th className="py-3 px-3">Platform</th>
                <th className="py-3 px-3 text-right">Views</th>
                <th className="py-3 px-3">Submission Date</th>
                <th className="py-3 px-3">Payment Status</th>
                <th className="py-3 px-3">Payment Date</th>
                <th className="py-3 px-3 text-right">Amount</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-xs">
              {earnings.map((row) => {
                const isEditing = editingId === row.id && editDraft !== null;
                if (isEditing && editDraft) {
                  return (
                    <tr key={row.id} className="bg-blue-950/15">
                      <td className="py-3 px-4 space-y-1.5">
                        <input
                          type="text"
                          value={editDraft.clipTitle}
                          onChange={(e) =>
                            setEditDraft((d) => (d ? { ...d, clipTitle: e.target.value } : d))
                          }
                          aria-label="Edit clip title"
                          className="w-full px-2 py-1 text-xs bg-[#080A0F] border border-white/15 rounded text-white"
                        />
                        <input
                          type="text"
                          value={editDraft.notes}
                          onChange={(e) =>
                            setEditDraft((d) => (d ? { ...d, notes: e.target.value } : d))
                          }
                          placeholder="Notes..."
                          aria-label="Edit notes"
                          className="w-full px-2 py-1 text-[11px] bg-[#080A0F] border border-white/10 rounded text-slate-300"
                        />
                      </td>
                      <td className="py-3 px-3">
                        <select
                          value={editDraft.platform}
                          onChange={(e) =>
                            setEditDraft((d) => (d ? { ...d, platform: e.target.value } : d))
                          }
                          className="px-2 py-1 text-xs bg-[#080A0F] border border-white/15 rounded text-white"
                        >
                          {SUPPORTED_PLATFORMS.map((p) => (
                            <option key={p} value={p}>{p}</option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3 px-3 text-right">
                        <input
                          type="number"
                          min="0"
                          value={editDraft.views}
                          onChange={(e) =>
                            setEditDraft((d) => (d ? { ...d, views: e.target.value } : d))
                          }
                          className="w-24 px-2 py-1 text-xs font-mono text-right bg-[#080A0F] border border-white/15 rounded text-white"
                        />
                      </td>
                      <td className="py-3 px-3">
                        <input
                          type="date"
                          value={editDraft.submissionDate}
                          onChange={(e) =>
                            setEditDraft((d) => (d ? { ...d, submissionDate: e.target.value } : d))
                          }
                          className="px-2 py-1 text-xs font-mono bg-[#080A0F] border border-white/15 rounded text-white"
                        />
                      </td>
                      <td className="py-3 px-3">
                        <select
                          value={editDraft.paymentStatus}
                          onChange={(e) =>
                            setEditDraft((d) =>
                              d
                                ? {
                                    ...d,
                                    paymentStatus: e.target.value as EarningRecord['paymentStatus'],
                                  }
                                : d,
                            )
                          }
                          className="px-2 py-1 text-xs bg-[#080A0F] border border-white/15 rounded text-white"
                        >
                          <option value="Pending">Pending</option>
                          <option value="Approved">Approved</option>
                          <option value="Paid">Paid</option>
                        </select>
                      </td>
                      <td className="py-3 px-3">
                        <input
                          type="date"
                          value={editDraft.paymentDate}
                          onChange={(e) =>
                            setEditDraft((d) => (d ? { ...d, paymentDate: e.target.value } : d))
                          }
                          className="px-2 py-1 text-xs font-mono bg-[#080A0F] border border-white/15 rounded text-white"
                        />
                      </td>
                      <td className="py-3 px-3 text-right">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={editDraft.amount}
                          onChange={(e) =>
                            setEditDraft((d) => (d ? { ...d, amount: e.target.value } : d))
                          }
                          className="w-24 px-2 py-1 text-xs font-mono text-right bg-[#080A0F] border border-white/15 rounded text-white"
                        />
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={savingEdit}
                            onClick={() => void handleSaveEditEarning(row)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded bg-blue-600 hover:bg-blue-500 text-white"
                          >
                            <Check className="w-3 h-3" />
                            <span>{savingEdit ? 'Saving...' : 'Save'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(null);
                              setEditDraft(null);
                            }}
                            className="p-1 text-slate-400 hover:text-white"
                            aria-label="Cancel edit"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                }

                return (
                  <tr key={row.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-4">
                      <p className="font-medium text-white">{row.clipTitle}</p>
                      <p className="text-[11px] text-slate-400">{row.campaignTitle}</p>
                      {row.notes && (
                        <p className="text-[10px] text-slate-500 mt-0.5 truncate max-w-[240px]">
                          {row.notes}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-3 text-slate-300">{row.platform}</td>
                    <td className="py-3 px-3 text-right font-mono text-slate-200 tabular-nums">
                      {row.views.toLocaleString()}
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-400 tabular-nums">
                      {row.submissionDate || '—'}
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`font-medium ${
                          row.paymentStatus === 'Paid'
                            ? 'text-emerald-400'
                            : row.paymentStatus === 'Approved'
                              ? 'text-blue-400'
                              : 'text-amber-400'
                        }`}
                      >
                        {row.paymentStatus}
                      </span>
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-400 tabular-nums">
                      {row.paymentDate || '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-semibold text-white tabular-nums">
                      {formatCurrency(row.amount, row.currency)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {row.paymentStatus !== 'Paid' && (
                          <button
                            type="button"
                            onClick={async () => {
                              setError(null);
                              setSuccessNotice(null);
                              try {
                                const today = new Date().toISOString().slice(0, 10);
                                await updateEarningPaymentStatus(row.id, 'Paid', today);
                                if (row.submissionId) {
                                  await updateSubmissionStatus(row.submissionId, 'Approved').catch(() => {});
                                }
                                setSuccessNotice(`Marked "${row.clipTitle}" as Paid.`);
                              } catch (err) {
                                setError(extractReadableFirestoreError(err, 'Failed to mark payout as paid.'));
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300"
                          >
                            <Check className="w-3 h-3" />
                            <span>Mark Paid</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(row.id);
                            setEditDraft({
                              clipTitle: row.clipTitle,
                              platform: row.platform,
                              views: String(row.views),
                              amount: String(row.amount),
                              paymentStatus: row.paymentStatus,
                              submissionDate: row.submissionDate || '',
                              paymentDate: row.paymentDate || '',
                              notes: row.notes || '',
                            });
                          }}
                          className="p-1.5 text-slate-400 hover:text-blue-400"
                          aria-label="Edit earning record"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {confirmDeleteEarningId === row.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={async () => {
                                setError(null);
                                setSuccessNotice(null);
                                try {
                                  await deleteEarningRecord(row.id);
                                  setConfirmDeleteEarningId(null);
                                  setSuccessNotice(`Deleted earning record "${row.clipTitle}".`);
                                } catch (err) {
                                  setError(extractReadableFirestoreError(err, 'Failed to delete earning record.'));
                                }
                              }}
                              className="px-2 py-0.5 text-[10px] font-semibold rounded bg-rose-600 hover:bg-rose-500 text-white"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteEarningId(null)}
                              className="p-1 text-slate-400 hover:text-white"
                              aria-label="Cancel delete"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteEarningId(row.id)}
                            className="p-1.5 text-slate-400 hover:text-rose-400"
                            aria-label="Delete earning record"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Submissions & View Tracking Ledger */}
      <div className="bg-[#10131C] border border-white/[0.08] rounded-xl overflow-x-auto">
        <div className="px-5 py-4 border-b border-white/[0.08]">
          <h2 className="font-display text-sm font-semibold text-white">
            Clip Submissions &amp; View Tracking ({submissions.length})
          </h2>
        </div>

        {submissions.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No clips submitted yet. Log a clip from any campaign modal or using the form above.
          </div>
        ) : (
          <table className="w-full text-left border-collapse min-w-[780px]">
            <thead>
              <tr className="border-b border-white/[0.08] text-[11px] font-medium text-slate-400">
                <th className="py-3 px-4">Clip &amp; Campaign</th>
                <th className="py-3 px-3">Platform</th>
                <th className="py-3 px-3">Submitted</th>
                <th className="py-3 px-3">Approval Status</th>
                <th className="py-3 px-3">Tracked Views</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-xs">
              {submissions.map((sub) => {
                const safeClipHref = sanitizeHref(sub.clipUrl);
                const perf = clipPerformance.find((p) => p.submissionId === sub.id);
                const draftVal =
                  viewDrafts[sub.id] !== undefined
                    ? viewDrafts[sub.id]
                    : perf
                      ? String(perf.views)
                      : '0';
                return (
                  <tr key={sub.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-4">
                      <p className="font-medium text-white">{sub.clipTitle}</p>
                      <p className="text-[11px] text-slate-400">{sub.campaignTitle}</p>
                    </td>
                    <td className="py-3 px-3 text-slate-300">{sub.platform}</td>
                    <td className="py-3 px-3 font-mono text-slate-400 tabular-nums">
                      {sub.submissionDate}
                    </td>
                    <td className="py-3 px-3">
                      <select
                        value={sub.approvalStatus}
                        onChange={async (e) => {
                          setError(null);
                          try {
                            await updateSubmissionStatus(
                              sub.id,
                              e.target.value as CampaignSubmission['approvalStatus'],
                            );
                          } catch (err) {
                            setError(extractReadableFirestoreError(err, 'Failed to update submission status.'));
                          }
                        }}
                        aria-label={`Approval status for ${sub.clipTitle}`}
                        className="px-2.5 py-1 text-xs bg-[#080A0F] border border-white/10 rounded text-slate-200"
                      >
                        <option value="Submitted">Submitted</option>
                        <option value="Under Review">Under Review</option>
                        <option value="Approved">Approved</option>
                        <option value="Rejected">Rejected</option>
                      </select>
                    </td>
                    <td className="py-3 px-3">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min="0"
                          value={draftVal}
                          onChange={(e) =>
                            setViewDrafts((prev) => ({ ...prev, [sub.id]: e.target.value }))
                          }
                          aria-label={`Views for ${sub.clipTitle}`}
                          className="w-24 px-2 py-1 text-xs font-mono bg-[#080A0F] border border-white/10 rounded text-white"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            setError(null);
                            setSuccessNotice(null);
                            const parsed = Number(draftVal);
                            if (!Number.isFinite(parsed) || parsed < 0) {
                              setError('Views must be a non-negative number.');
                              return;
                            }
                            try {
                              const nextViews = Math.max(0, Math.round(parsed));
                              const today = new Date().toISOString().slice(0, 10);
                              if (perf) {
                                await updateClipPerformanceViews(perf.id, nextViews, today);
                              } else {
                                await recordClipViews(uid, {
                                  submissionId: sub.id,
                                  savedCampaignId: sub.savedCampaignId,
                                  campaignTitle: sub.campaignTitle,
                                  clipTitle: sub.clipTitle,
                                  platform: sub.platform,
                                  views: nextViews,
                                  recordedDate: today,
                                });
                              }
                              const linkedEarnings = earnings.filter((er) => er.submissionId === sub.id);
                              await Promise.all(
                                linkedEarnings.map((er) => updateEarningViews(er.id, nextViews)),
                              );
                              setViewDrafts((prev) => {
                                const next = { ...prev };
                                delete next[sub.id];
                                return next;
                              });
                              setSuccessNotice(`Updated views for "${sub.clipTitle}" (${nextViews.toLocaleString()}).`);
                            } catch (err) {
                              setError(extractReadableFirestoreError(err, 'Failed to update tracked views.'));
                            }
                          }}
                          className="px-2 py-1 text-[11px] font-medium rounded bg-white/[0.06] hover:bg-white/[0.12] text-slate-200"
                        >
                          Update
                        </button>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        {safeClipHref && (
                          <a
                            href={safeClipHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-blue-400 hover:text-blue-300"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Clip</span>
                          </a>
                        )}
                        {confirmDeleteSubId === sub.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={async () => {
                                setError(null);
                                setSuccessNotice(null);
                                try {
                                  const linkedPerfs = clipPerformance.filter((p) => p.submissionId === sub.id);
                                  await deleteSubmission(sub.id);
                                  await Promise.all(linkedPerfs.map((p) => deleteClipPerformance(p.id)));
                                  setConfirmDeleteSubId(null);
                                  setSuccessNotice(`Deleted clip submission "${sub.clipTitle}".`);
                                } catch (err) {
                                  setError(extractReadableFirestoreError(err, 'Failed to delete submission.'));
                                }
                              }}
                              className="px-2 py-0.5 text-[10px] font-semibold rounded bg-rose-600 hover:bg-rose-500 text-white"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteSubId(null)}
                              className="p-1 text-slate-400 hover:text-white"
                              aria-label="Cancel delete submission"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteSubId(sub.id)}
                            className="p-1.5 text-slate-400 hover:text-rose-400"
                            aria-label="Delete submission"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
