import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, logFirestoreError, OperationType } from './firebase';
import type {
  CampaignAnalysis,
  CampaignSource,
  CampaignStatus,
  CampaignSubmission,
  ClipPerformance,
  DiscoveredCampaign,
  EarningRecord,
  NotificationItem,
  SavedCampaign,
  SearchHistoryEntry,
  UserPreferences,
} from '../types/clipforge';
import { DEFAULT_USER_PREFERENCES } from '../utils/scoring';

const clipStr = (val: unknown, max: number, fallback = ''): string => {
  if (typeof val !== 'string') return fallback;
  return val.trim().slice(0, max);
};

const clipArr = (val: unknown, maxItems: number, maxItemLen = 60): string[] => {
  if (!Array.isArray(val)) return [];
  return val
    .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    .map((x) => x.trim().slice(0, maxItemLen))
    .slice(0, maxItems);
};

export async function ensureUserDocument(user: User): Promise<void> {
  const userRef = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(userRef);
    const basePayload = {
      email: clipStr(user.email || '', 254),
      displayName: clipStr(user.displayName || user.email?.split('@')[0] || 'Creator Editor', 120, 'Creator Editor'),
      photoURL: clipStr(user.photoURL || '', 500),
      updatedAt: serverTimestamp(),
    };
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid: user.uid,
        ...basePayload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, basePayload);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
  }

  const prefRef = doc(db, 'userPreferences', user.uid);
  try {
    const prefSnap = await getDoc(prefRef);
    if (!prefSnap.exists()) {
      await setDoc(prefRef, {
        userId: user.uid,
        ...DEFAULT_USER_PREFERENCES,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `userPreferences/${user.uid}`);
  }
}

export function subscribeUserPreferences(
  uid: string,
  onData: (prefs: UserPreferences) => void,
  onError?: (err: unknown) => void,
) {
  const prefRef = doc(db, 'userPreferences', uid);
  return onSnapshot(
    prefRef,
    (snap) => {
      if (snap.exists()) {
        onData(snap.data() as UserPreferences);
      } else {
        onData({ userId: uid, ...DEFAULT_USER_PREFERENCES });
      }
    },
    (error) => {
      const msg = logFirestoreError(error, OperationType.GET, `userPreferences/${uid}`);
      if (onError) onError(new Error(msg));
    },
  );
}

export async function saveUserPreferences(
  uid: string,
  prefs: Omit<UserPreferences, 'userId' | 'updatedAt'>,
): Promise<void> {
  const prefRef = doc(db, 'userPreferences', uid);
  const payload = {
    preferredNiches: clipArr(prefs.preferredNiches, 20),
    customNiches: clipArr(prefs.customNiches, 20),
    preferredPlatforms: clipArr(prefs.preferredPlatforms, 10),
    minPayout: Math.max(0, Math.min(1000000, Number(prefs.minPayout) || 0)),
    preferredCampaignTypes: clipArr(prefs.preferredCampaignTypes, 10),
    difficultyTolerance: prefs.difficultyTolerance,
    preferredDuration: clipStr(prefs.preferredDuration, 80),
    searchKeywords: clipArr(prefs.searchKeywords, 25),
    preferredSources: clipArr(prefs.preferredSources, 30),
    scoringWeights: {
      profitability: Number(prefs.scoringWeights.profitability) || 0,
      budget: Number(prefs.scoringWeights.budget) || 0,
      difficulty: Number(prefs.scoringWeights.difficulty) || 0,
      risk: Number(prefs.scoringWeights.risk) || 0,
      nicheCompatibility: Number(prefs.scoringWeights.nicheCompatibility) || 0,
      platformCompatibility: Number(prefs.scoringWeights.platformCompatibility) || 0,
    },
    recurringScheduleEnabled: Boolean(prefs.recurringScheduleEnabled),
    recurringIntervalMinutes: Math.max(5, Math.min(10080, Math.round(Number(prefs.recurringIntervalMinutes) || 60))),
    updatedAt: serverTimestamp(),
  };
  try {
    const snap = await getDoc(prefRef);
    if (!snap.exists()) {
      await setDoc(prefRef, { userId: uid, ...payload });
    } else {
      await updateDoc(prefRef, payload);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `userPreferences/${uid}`);
  }
}

const toMillis = (ts: unknown): number => {
  if (!ts || typeof ts !== 'object') return 0;
  const maybe = ts as { toMillis?: () => number; seconds?: number };
  if (typeof maybe.toMillis === 'function') return maybe.toMillis();
  if (typeof maybe.seconds === 'number') return maybe.seconds * 1000;
  return 0;
};

const sortByFieldDesc = <T extends { createdAt?: unknown; updatedAt?: unknown }>(
  items: T[],
  field: 'createdAt' | 'updatedAt' = 'createdAt',
): T[] => [...items].sort((a, b) => toMillis(b[field]) - toMillis(a[field]));

// --- Campaign Sources ---

export function subscribeCampaignSources(
  uid: string,
  onData: (items: CampaignSource[]) => void,
  onError?: (err: unknown) => void,
) {
  const q = query(collection(db, 'campaignSources'), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        sortByFieldDesc(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CampaignSource, 'id'>) })),
        ),
      );
    },
    (err) => {
      const msg = logFirestoreError(err, OperationType.LIST, 'campaignSources');
      if (onError) onError(new Error(msg));
    },
  );
}

export async function createCampaignSource(
  uid: string,
  input: Omit<CampaignSource, 'id' | 'userId' | 'createdAt' | 'updatedAt'>,
): Promise<string> {
  try {
    const ref = await addDoc(collection(db, 'campaignSources'), {
      userId: uid,
      name: clipStr(input.name, 140, 'Untitled Source'),
      url: clipStr(input.url, 1000, 'https://'),
      category: input.category,
      description: clipStr(input.description, 600),
      sourceType: input.sourceType,
      isActive: Boolean(input.isActive),
      isSuggested: Boolean(input.isSuggested),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'campaignSources');
  }
}

export async function updateCampaignSource(
  sourceId: string,
  updates: Partial<Pick<CampaignSource, 'name' | 'url' | 'category' | 'description' | 'sourceType' | 'isActive'>>,
): Promise<void> {
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.name !== undefined) clean.name = clipStr(updates.name, 140);
    if (updates.url !== undefined) clean.url = clipStr(updates.url, 1000);
    if (updates.category !== undefined) clean.category = updates.category;
    if (updates.description !== undefined) clean.description = clipStr(updates.description, 600);
    if (updates.sourceType !== undefined) clean.sourceType = updates.sourceType;
    if (updates.isActive !== undefined) clean.isActive = Boolean(updates.isActive);
    await updateDoc(doc(db, 'campaignSources', sourceId), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `campaignSources/${sourceId}`);
  }
}

export async function deleteCampaignSource(sourceId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'campaignSources', sourceId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `campaignSources/${sourceId}`);
  }
}

// --- Discovered Campaigns (Public Discovery Records) ---

export function subscribeDiscoveredCampaigns(
  onData: (items: DiscoveredCampaign[]) => void,
  onError?: (err: unknown) => void,
) {
  const q = query(collection(db, 'discoveredCampaigns'), where('visibility', '==', 'public'));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        sortByFieldDesc(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DiscoveredCampaign, 'id'>) })),
        ),
      );
    },
    (err) => {
      const msg = logFirestoreError(err, OperationType.LIST, 'discoveredCampaigns');
      if (onError) onError(new Error(msg));
    },
  );
}

export async function saveDiscoveredCampaign(
  uid: string,
  lead: Omit<DiscoveredCampaign, 'id' | 'discoveredByUid' | 'visibility' | 'createdAt' | 'updatedAt'>,
): Promise<string> {
  const cleanOriginalUrl = clipStr(lead.originalUrl, 1200);
  if (!cleanOriginalUrl) {
    throw new Error('Cannot save discovered campaign without a source URL.');
  }
  try {
    const ref = await addDoc(collection(db, 'discoveredCampaigns'), {
      discoveredByUid: uid,
      visibility: 'public',
      dedupKey: clipStr(lead.dedupKey, 240),
      campaignName: clipStr(lead.campaignName, 220, 'Untitled Campaign'),
      creatorOrBrand: clipStr(lead.creatorOrBrand, 160, 'Unknown Creator'),
      sourceName: clipStr(lead.sourceName, 140, 'Web Search'),
      originalUrl: cleanOriginalUrl,
      niches: clipArr(lead.niches, 15),
      payoutSummary: clipStr(lead.payoutSummary, 200, 'Not specified'),
      verifiedPayoutPer1k:
        typeof lead.verifiedPayoutPer1k === 'number' && Number.isFinite(lead.verifiedPayoutPer1k)
          ? lead.verifiedPayoutPer1k
          : null,
      supportedPlatforms: clipArr(lead.supportedPlatforms, 10),
      campaignType: clipStr(lead.campaignType, 80, 'Not specified'),
      deadline: clipStr(lead.deadline, 80, 'Not specified'),
      snippet: clipStr(lead.snippet, 1200),
      verificationStatus: lead.verificationStatus,
      discoveredAt: clipStr(lead.discoveredAt, 60, new Date().toISOString()),
      lastCheckedAt: clipStr(lead.lastCheckedAt, 60, new Date().toISOString()),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'discoveredCampaigns');
  }
}

export async function updateDiscoveredVerification(
  campaignId: string,
  verificationStatus: DiscoveredCampaign['verificationStatus'],
  lastCheckedAt: string,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'discoveredCampaigns', campaignId), {
      verificationStatus,
      lastCheckedAt: clipStr(lastCheckedAt, 60),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `discoveredCampaigns/${campaignId}`);
  }
}

export async function deleteDiscoveredCampaign(campaignId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'discoveredCampaigns', campaignId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `discoveredCampaigns/${campaignId}`);
  }
}

// --- Saved Campaigns (Private Workspace) ---

export function subscribeSavedCampaigns(
  uid: string,
  onData: (items: SavedCampaign[]) => void,
  onError?: (err: unknown) => void,
) {
  const q = query(collection(db, 'savedCampaigns'), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        sortByFieldDesc(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SavedCampaign, 'id'>) })),
          'updatedAt',
        ),
      );
    },
    (err) => {
      const msg = logFirestoreError(err, OperationType.LIST, 'savedCampaigns');
      if (onError) onError(new Error(msg));
    },
  );
}

export async function createSavedCampaign(
  uid: string,
  input: Omit<SavedCampaign, 'id' | 'userId' | 'createdAt' | 'updatedAt'>,
): Promise<string> {
  try {
    const ref = await addDoc(collection(db, 'savedCampaigns'), {
      userId: uid,
      discoveredCampaignId: clipStr(input.discoveredCampaignId, 128),
      analysisId: clipStr(input.analysisId, 128),
      dedupKey: clipStr(input.dedupKey, 240, `manual:${Date.now()}`),
      campaignName: clipStr(input.campaignName, 220, 'Untitled Campaign'),
      creatorOrBrand: clipStr(input.creatorOrBrand, 160, 'Not specified'),
      sourceName: clipStr(input.sourceName, 140, 'Direct Import'),
      originalUrl: clipStr(input.originalUrl, 1200),
      campaignType: clipStr(input.campaignType, 80, 'Not specified'),
      status: input.status,
      verificationStatus: input.verificationStatus,
      niches: clipArr(input.niches, 15),
      platforms: clipArr(input.platforms, 10),
      payoutPer1k: input.payoutPer1k ?? null,
      flatPayout: input.flatPayout ?? null,
      totalBudget: input.totalBudget ?? null,
      remainingBudget: input.remainingBudget ?? null,
      deadline: clipStr(input.deadline, 80, 'Not specified'),
      notes: clipStr(input.notes, 5000),
      difficultyLevel: input.difficultyLevel || 'Unknown',
      matchScores: {
        overall: Number(input.matchScores.overall) || 0,
        profitability: Number(input.matchScores.profitability) || 0,
        difficulty: Number(input.matchScores.difficulty) || 0,
        risk: Number(input.matchScores.risk) || 0,
        nicheCompatibility: Number(input.matchScores.nicheCompatibility) || 0,
        confidence: Number(input.matchScores.confidence) || 0,
      },
      isDemoData: Boolean(input.isDemoData),
      discoveredAt: clipStr(input.discoveredAt, 80, new Date().toISOString()),
      lastCheckedAt: clipStr(input.lastCheckedAt, 80, new Date().toISOString()),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'savedCampaigns');
  }
}

export async function updateSavedCampaignStatus(
  savedId: string,
  status: CampaignStatus,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'savedCampaigns', savedId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `savedCampaigns/${savedId}`);
  }
}

export async function updateSavedCampaignNotes(
  savedId: string,
  notes: string,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'savedCampaigns', savedId), {
      notes: clipStr(notes, 5000),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `savedCampaigns/${savedId}`);
  }
}

export async function updateSavedCampaignDetails(
  savedId: string,
  updates: Partial<
    Pick<
      SavedCampaign,
      | 'campaignName'
      | 'creatorOrBrand'
      | 'sourceName'
      | 'originalUrl'
      | 'campaignType'
      | 'status'
      | 'verificationStatus'
      | 'niches'
      | 'platforms'
      | 'payoutPer1k'
      | 'flatPayout'
      | 'totalBudget'
      | 'remainingBudget'
      | 'deadline'
      | 'notes'
      | 'difficultyLevel'
      | 'matchScores'
      | 'lastCheckedAt'
    >
  >,
): Promise<void> {
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.campaignName !== undefined) clean.campaignName = clipStr(updates.campaignName, 220);
    if (updates.creatorOrBrand !== undefined) clean.creatorOrBrand = clipStr(updates.creatorOrBrand, 160);
    if (updates.sourceName !== undefined) clean.sourceName = clipStr(updates.sourceName, 140);
    if (updates.originalUrl !== undefined) clean.originalUrl = clipStr(updates.originalUrl, 1200);
    if (updates.campaignType !== undefined) clean.campaignType = clipStr(updates.campaignType, 80);
    if (updates.status !== undefined) clean.status = updates.status;
    if (updates.verificationStatus !== undefined) clean.verificationStatus = updates.verificationStatus;
    if (updates.niches !== undefined) clean.niches = clipArr(updates.niches, 15);
    if (updates.platforms !== undefined) clean.platforms = clipArr(updates.platforms, 10);
    if (updates.payoutPer1k !== undefined) clean.payoutPer1k = updates.payoutPer1k;
    if (updates.flatPayout !== undefined) clean.flatPayout = updates.flatPayout;
    if (updates.totalBudget !== undefined) clean.totalBudget = updates.totalBudget;
    if (updates.remainingBudget !== undefined) clean.remainingBudget = updates.remainingBudget;
    if (updates.deadline !== undefined) clean.deadline = clipStr(updates.deadline, 80);
    if (updates.notes !== undefined) clean.notes = clipStr(updates.notes, 5000);
    if (updates.difficultyLevel !== undefined) clean.difficultyLevel = updates.difficultyLevel;
    if (updates.matchScores !== undefined) {
      clean.matchScores = {
        overall: Number(updates.matchScores.overall) || 0,
        profitability: Number(updates.matchScores.profitability) || 0,
        difficulty: Number(updates.matchScores.difficulty) || 0,
        risk: Number(updates.matchScores.risk) || 0,
        nicheCompatibility: Number(updates.matchScores.nicheCompatibility) || 0,
        confidence: Number(updates.matchScores.confidence) || 0,
      };
    }
    if (updates.lastCheckedAt !== undefined) clean.lastCheckedAt = clipStr(updates.lastCheckedAt, 80);
    await updateDoc(doc(db, 'savedCampaigns', savedId), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `savedCampaigns/${savedId}`);
  }
}

export async function deleteSavedCampaign(savedId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'savedCampaigns', savedId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `savedCampaigns/${savedId}`);
  }
}

export async function deleteCampaignAnalysis(analysisId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'campaignAnalyses', analysisId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `campaignAnalyses/${analysisId}`);
  }
}

export async function deleteSavedCampaignWithCascade(
  savedId: string,
  related: {
    analyses: Pick<CampaignAnalysis, 'id' | 'savedCampaignId'>[];
    submissions: Pick<CampaignSubmission, 'id' | 'savedCampaignId'>[];
    clipPerformance: Pick<ClipPerformance, 'id' | 'savedCampaignId'>[];
    earnings: Pick<EarningRecord, 'id' | 'savedCampaignId'>[];
  },
): Promise<void> {
  const linkedPerfs = related.clipPerformance.filter((p) => p.savedCampaignId === savedId);
  const linkedEarnings = related.earnings.filter((e) => e.savedCampaignId === savedId);
  const linkedSubs = related.submissions.filter((s) => s.savedCampaignId === savedId);
  const linkedAnalyses = related.analyses.filter((a) => a.savedCampaignId === savedId);

  await Promise.all([
    ...linkedPerfs.map((p) => deleteClipPerformance(p.id)),
    ...linkedEarnings.map((e) => deleteEarningRecord(e.id)),
    ...linkedSubs.map((s) => deleteSubmission(s.id)),
    ...linkedAnalyses.map((a) => deleteCampaignAnalysis(a.id)),
  ]);
  await deleteSavedCampaign(savedId);
}

// --- Campaign Analyses ---

export function subscribeCampaignAnalyses(
  uid: string,
  onData: (items: CampaignAnalysis[]) => void,
  onError?: (err: unknown) => void,
) {
  const q = query(collection(db, 'campaignAnalyses'), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        sortByFieldDesc(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CampaignAnalysis, 'id'>) })),
        ),
      );
    },
    (err) => {
      const msg = logFirestoreError(err, OperationType.LIST, 'campaignAnalyses');
      if (onError) onError(new Error(msg));
    },
  );
}

export async function createCampaignAnalysis(
  uid: string,
  input: Omit<CampaignAnalysis, 'id' | 'userId' | 'createdAt' | 'updatedAt'>,
): Promise<string> {
  try {
    const ref = await addDoc(collection(db, 'campaignAnalyses'), {
      userId: uid,
      savedCampaignId: clipStr(input.savedCampaignId, 128),
      sourceType: input.sourceType,
      sourceUrl: clipStr(input.sourceUrl, 1200),
      identity: input.identity,
      financials: input.financials,
      contentRequirements: input.contentRequirements,
      restrictions: input.restrictions,
      deadlinesAndApproval: input.deadlinesAndApproval,
      verdict: input.verdict,
      confidenceScore: Math.max(0, Math.min(100, Number(input.confidenceScore) || 0)),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'campaignAnalyses');
  }
}

export async function linkAnalysisToSavedCampaign(
  savedId: string,
  analysisId: string,
  analysis: Omit<CampaignAnalysis, 'id' | 'userId' | 'createdAt' | 'updatedAt'>,
  matchScores: SavedCampaign['matchScores'],
  existingStatus?: CampaignStatus,
): Promise<void> {
  const activeStatuses = new Set<CampaignStatus>([
    'In Progress',
    'Submitted',
    'Under Review',
    'Approved',
    'Paid',
  ]);
  const nextStatus: CampaignStatus =
    existingStatus && activeStatuses.has(existingStatus) ? existingStatus : 'Ready to Start';

  try {
    await updateDoc(doc(db, 'savedCampaigns', savedId), {
      analysisId,
      campaignName: clipStr(analysis.identity.campaignName, 220, 'Analyzed Campaign'),
      creatorOrBrand: clipStr(analysis.identity.creator || analysis.identity.brand, 160, 'Not specified'),
      campaignType: clipStr(analysis.identity.campaignType, 80, 'Not specified'),
      niches: clipArr(analysis.identity.niches, 15),
      platforms: clipArr(analysis.contentRequirements.supportedPlatforms, 10),
      payoutPer1k: analysis.financials.payoutPer1k ?? null,
      flatPayout: analysis.financials.flatPayout ?? null,
      totalBudget: analysis.financials.totalBudget ?? null,
      remainingBudget: analysis.financials.remainingBudget ?? null,
      deadline: clipStr(analysis.deadlinesAndApproval.submissionDeadline || analysis.deadlinesAndApproval.endDate, 80, 'Not specified'),
      difficultyLevel: analysis.verdict.difficultyLevel || 'Unknown',
      matchScores: {
        overall: Number(matchScores.overall) || 0,
        profitability: Number(matchScores.profitability) || 0,
        difficulty: Number(matchScores.difficulty) || 0,
        risk: Number(matchScores.risk) || 0,
        nicheCompatibility: Number(matchScores.nicheCompatibility) || 0,
        confidence: Number(matchScores.confidence) || 0,
      },
      verificationStatus: 'Campaign details confirmed',
      lastCheckedAt: new Date().toISOString(),
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `savedCampaigns/${savedId}`);
  }
}

// --- Submissions, Performance, Earnings ---

export function subscribeSubmissions(
  uid: string,
  onData: (items: CampaignSubmission[]) => void,
  onError?: (err: unknown) => void,
) {
  const q = query(collection(db, 'campaignSubmissions'), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        sortByFieldDesc(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CampaignSubmission, 'id'>) })),
        ),
      );
    },
    (err) => {
      const msg = logFirestoreError(err, OperationType.LIST, 'campaignSubmissions');
      if (onError) onError(new Error(msg));
    },
  );
}

export async function createSubmission(
  uid: string,
  input: Omit<CampaignSubmission, 'id' | 'userId' | 'createdAt' | 'updatedAt'>,
): Promise<string> {
  try {
    const ref = await addDoc(collection(db, 'campaignSubmissions'), {
      userId: uid,
      savedCampaignId: input.savedCampaignId,
      campaignTitle: clipStr(input.campaignTitle, 220, 'Campaign'),
      clipTitle: clipStr(input.clipTitle, 200, 'Submitted Clip'),
      clipUrl: clipStr(input.clipUrl, 1200),
      platform: clipStr(input.platform, 50, 'TikTok'),
      submissionDate: clipStr(input.submissionDate, 40, new Date().toISOString().slice(0, 10)),
      approvalStatus: input.approvalStatus,
      notes: clipStr(input.notes, 1000),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'campaignSubmissions');
  }
}

export async function updateSubmissionStatus(
  submissionId: string,
  approvalStatus: CampaignSubmission['approvalStatus'],
): Promise<void> {
  try {
    await updateDoc(doc(db, 'campaignSubmissions', submissionId), {
      approvalStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `campaignSubmissions/${submissionId}`);
  }
}

export async function deleteSubmission(submissionId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'campaignSubmissions', submissionId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `campaignSubmissions/${submissionId}`);
  }
}

export function subscribeClipPerformance(
  uid: string,
  onData: (items: ClipPerformance[]) => void,
  onError?: (err: unknown) => void,
) {
  const q = query(collection(db, 'clipPerformance'), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        sortByFieldDesc(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ClipPerformance, 'id'>) })),
        ),
      );
    },
    (err) => {
      const msg = logFirestoreError(err, OperationType.LIST, 'clipPerformance');
      if (onError) onError(new Error(msg));
    },
  );
}

export async function recordClipViews(
  uid: string,
  input: Omit<ClipPerformance, 'id' | 'userId' | 'createdAt' | 'updatedAt'>,
): Promise<string> {
  try {
    const ref = await addDoc(collection(db, 'clipPerformance'), {
      userId: uid,
      submissionId: input.submissionId,
      savedCampaignId: input.savedCampaignId,
      campaignTitle: clipStr(input.campaignTitle, 220),
      clipTitle: clipStr(input.clipTitle, 200),
      platform: clipStr(input.platform, 50),
      views: Math.max(0, Math.round(Number(input.views) || 0)),
      recordedDate: clipStr(input.recordedDate, 40, new Date().toISOString().slice(0, 10)),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'clipPerformance');
  }
}

export async function updateClipPerformanceViews(
  perfId: string,
  views: number,
  recordedDate: string,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'clipPerformance', perfId), {
      views: Math.max(0, Math.round(Number(views) || 0)),
      recordedDate: clipStr(recordedDate, 40, new Date().toISOString().slice(0, 10)),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `clipPerformance/${perfId}`);
  }
}

export async function deleteClipPerformance(perfId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'clipPerformance', perfId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `clipPerformance/${perfId}`);
  }
}

export function subscribeEarnings(
  uid: string,
  onData: (items: EarningRecord[]) => void,
  onError?: (err: unknown) => void,
) {
  const q = query(collection(db, 'earnings'), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        sortByFieldDesc(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EarningRecord, 'id'>) })),
        ),
      );
    },
    (err) => {
      const msg = logFirestoreError(err, OperationType.LIST, 'earnings');
      if (onError) onError(new Error(msg));
    },
  );
}

export async function createEarningRecord(
  uid: string,
  input: Omit<EarningRecord, 'id' | 'userId' | 'createdAt' | 'updatedAt'>,
): Promise<string> {
  try {
    const ref = await addDoc(collection(db, 'earnings'), {
      userId: uid,
      savedCampaignId: input.savedCampaignId,
      submissionId: clipStr(input.submissionId, 128),
      campaignTitle: clipStr(input.campaignTitle, 220),
      clipTitle: clipStr(input.clipTitle, 200),
      platform: clipStr(input.platform, 50),
      views: Math.max(0, Math.round(Number(input.views) || 0)),
      amount: Math.max(0, Number(input.amount) || 0),
      currency: clipStr(input.currency, 10, 'USD'),
      paymentStatus: input.paymentStatus,
      submissionDate: clipStr(input.submissionDate, 40),
      paymentDate: clipStr(input.paymentDate, 40),
      notes: clipStr(input.notes, 1000),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'earnings');
  }
}

export async function updateEarningPaymentStatus(
  earningId: string,
  paymentStatus: EarningRecord['paymentStatus'],
  paymentDate: string,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'earnings', earningId), {
      paymentStatus,
      paymentDate: clipStr(paymentDate, 40),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `earnings/${earningId}`);
  }
}

export async function updateEarningViews(earningId: string, views: number): Promise<void> {
  try {
    await updateDoc(doc(db, 'earnings', earningId), {
      views: Math.max(0, Math.round(Number(views) || 0)),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `earnings/${earningId}`);
  }
}

export async function updateEarningRecord(
  earningId: string,
  updates: Partial<
    Pick<
      EarningRecord,
      'clipTitle' | 'platform' | 'views' | 'amount' | 'paymentStatus' | 'submissionDate' | 'paymentDate' | 'notes'
    >
  >,
): Promise<void> {
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.clipTitle !== undefined) clean.clipTitle = clipStr(updates.clipTitle, 200, 'Submitted Clip');
    if (updates.platform !== undefined) clean.platform = clipStr(updates.platform, 50, 'TikTok');
    if (updates.views !== undefined) clean.views = Math.max(0, Math.round(Number(updates.views) || 0));
    if (updates.amount !== undefined) clean.amount = Math.max(0, Number(updates.amount) || 0);
    if (updates.paymentStatus !== undefined) clean.paymentStatus = updates.paymentStatus;
    if (updates.submissionDate !== undefined) clean.submissionDate = clipStr(updates.submissionDate, 40);
    if (updates.paymentDate !== undefined) clean.paymentDate = clipStr(updates.paymentDate, 40);
    if (updates.notes !== undefined) clean.notes = clipStr(updates.notes, 1000);
    await updateDoc(doc(db, 'earnings', earningId), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `earnings/${earningId}`);
  }
}

export async function deleteEarningRecord(earningId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'earnings', earningId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `earnings/${earningId}`);
  }
}

// --- Search History & Notifications ---

export function subscribeSearchHistory(
  uid: string,
  onData: (items: SearchHistoryEntry[]) => void,
  onError?: (err: unknown) => void,
) {
  const q = query(collection(db, 'searchHistory'), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        sortByFieldDesc(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SearchHistoryEntry, 'id'>) })),
        ),
      );
    },
    (err) => {
      const msg = logFirestoreError(err, OperationType.LIST, 'searchHistory');
      if (onError) onError(new Error(msg));
    },
  );
}

export async function createSearchHistoryEntry(
  uid: string,
  input: Omit<SearchHistoryEntry, 'id' | 'userId' | 'createdAt'>,
): Promise<void> {
  try {
    await addDoc(collection(db, 'searchHistory'), {
      userId: uid,
      keywords: clipStr(input.keywords, 300),
      niches: clipArr(input.niches, 20),
      queriesGenerated: clipArr(input.queriesGenerated, 15, 160),
      resultCount: Math.max(0, Math.round(input.resultCount)),
      newDiscoveriesCount: Math.max(0, Math.round(input.newDiscoveriesCount)),
      triggerType: input.triggerType,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'searchHistory');
  }
}

export function subscribeNotifications(
  uid: string,
  onData: (items: NotificationItem[]) => void,
  onError?: (err: unknown) => void,
) {
  const q = query(collection(db, 'notifications'), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        sortByFieldDesc(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NotificationItem, 'id'>) })),
        ),
      );
    },
    (err) => {
      const msg = logFirestoreError(err, OperationType.LIST, 'notifications');
      if (onError) onError(new Error(msg));
    },
  );
}

export async function createNotification(
  uid: string,
  input: Omit<NotificationItem, 'id' | 'userId' | 'isRead' | 'createdAt'>,
): Promise<void> {
  try {
    await addDoc(collection(db, 'notifications'), {
      userId: uid,
      title: clipStr(input.title, 160),
      message: clipStr(input.message, 500),
      type: input.type,
      relatedCampaignId: clipStr(input.relatedCampaignId, 128),
      isRead: false,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'notifications');
  }
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', notificationId), {
      isRead: true,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}
