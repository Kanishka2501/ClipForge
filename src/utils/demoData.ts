import type { CampaignSource, SavedCampaign, UserPreferences } from '../types/clipforge';
import { buildDedupKey, computeMatchScores } from './scoring';

export const SUGGESTED_SOURCES: Array<
  Omit<CampaignSource, 'id' | 'userId' | 'createdAt' | 'updatedAt'>
> = [
  {
    name: 'Whop Content Rewards',
    url: 'https://whop.com/discover/clipping/',
    category: 'Clipping marketplaces',
    description: 'Optional suggested marketplace where creators publish short-form clipping bounties.',
    sourceType: 'Marketplace',
    isActive: true,
    isSuggested: true,
  },
  {
    name: 'YouTube Creator Music & Shorts Programs',
    url: 'https://www.youtube.com/creators/',
    category: 'Creator reward programs',
    description: 'Optional official creator updates and monetization program announcements.',
    sourceType: 'Public Web',
    isActive: true,
    isSuggested: true,
  },
  {
    name: 'Creator Economy & Podcast Clipping Boards',
    url: 'https://x.com/search?q=paid%20clippers%20campaign',
    category: 'Social media',
    description: 'Optional public social feed search for creators recruiting clippers directly.',
    sourceType: 'Direct Creator',
    isActive: true,
    isSuggested: true,
  },
];

export function buildDemoSampleCampaigns(
  prefs?: Partial<UserPreferences> | null,
): Array<Omit<SavedCampaign, 'id' | 'userId' | 'createdAt' | 'updatedAt'>> {
  const now = new Date().toISOString();
  const futureDate1 = new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10);
  const futureDate2 = new Date(Date.now() + 18 * 86400000).toISOString().slice(0, 10);

  const items: Array<{
    campaignName: string;
    creatorOrBrand: string;
    sourceName: string;
    originalUrl: string;
    campaignType: string;
    status: SavedCampaign['status'];
    verificationStatus: SavedCampaign['verificationStatus'];
    niches: string[];
    platforms: string[];
    payoutPer1k: number | null;
    flatPayout: number | null;
    totalBudget: number | null;
    remainingBudget: number | null;
    deadline: string;
    notes: string;
    difficultyLevel: SavedCampaign['difficultyLevel'];
  }> = [
    {
      campaignName: '[DEMO DATA] FounderCast Weekly Clips',
      creatorOrBrand: 'FounderCast Podcast',
      sourceName: 'DEMO DATA',
      originalUrl: '',
      campaignType: 'RPM / View-Based',
      status: 'Ready to Start',
      verificationStatus: 'Campaign details confirmed',
      niches: ['Podcasts', 'Business', 'Entrepreneurship'],
      platforms: ['TikTok', 'YouTube Shorts', 'Instagram Reels'],
      payoutPer1k: 2.25,
      flatPayout: null,
      totalBudget: 12000,
      remainingBudget: 4200,
      deadline: futureDate1,
      notes: 'DEMO DATA: Sample campaign showing how verified RPM, remaining budget, and match scoring appear in your workspace.',
      difficultyLevel: 'Low',
    },
    {
      campaignName: '[DEMO DATA] Apex Tech Breakdown Shorts',
      creatorOrBrand: 'Apex Tech Media',
      sourceName: 'DEMO DATA',
      originalUrl: '',
      campaignType: 'Flat Fee + Bonus',
      status: 'Saved',
      verificationStatus: 'Campaign details confirmed',
      niches: ['Technology', 'Education'],
      platforms: ['YouTube Shorts', 'TikTok'],
      payoutPer1k: 1.75,
      flatPayout: 40,
      totalBudget: 8000,
      remainingBudget: 950,
      deadline: futureDate2,
      notes: 'DEMO DATA: Sample low-budget campaign demonstrating limited budget alerts and side-by-side comparison.',
      difficultyLevel: 'Medium',
    },
  ];

  return items.map((item) => ({
    discoveredCampaignId: '',
    analysisId: '',
    dedupKey: buildDedupKey('', item.creatorOrBrand, item.campaignName),
    ...item,
    matchScores: computeMatchScores(
      {
        payoutPer1k: item.payoutPer1k,
        flatPayout: item.flatPayout,
        totalBudget: item.totalBudget,
        remainingBudget: item.remainingBudget,
        deadline: item.deadline,
        difficultyLevel: item.difficultyLevel,
        niches: item.niches,
        platforms: item.platforms,
        verificationStatus: item.verificationStatus,
      },
      prefs,
    ),
    isDemoData: true,
    discoveredAt: now,
    lastCheckedAt: now,
  }));
}
