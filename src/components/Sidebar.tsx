import {
  BarChart3,
  Columns3,
  Compass,
  FileUp,
  FolderKanban,
  Globe,
  LayoutDashboard,
  LogOut,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { AppSection } from '../types/clipforge';

interface SidebarProps {
  activeSection: AppSection;
  onSelectSection: (section: AppSection) => void;
  userDisplayName: string;
  userEmail: string;
  userPhotoUrl: string;
  onSignOut: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  counts: {
    discovered: number;
    saved: number;
    active: number;
  };
}

const NAV_ITEMS: Array<{
  id: AppSection;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'dashboard', label: 'Command Centre', icon: LayoutDashboard },
  { id: 'discovery', label: 'Campaign Discovery', icon: Compass },
  { id: 'sources', label: 'Source Directory', icon: Globe },
  { id: 'importer', label: 'Universal Importer', icon: FileUp },
  { id: 'workspace', label: 'Campaign Workspace', icon: FolderKanban },
  { id: 'compare', label: 'Compare Campaigns', icon: Columns3 },
  { id: 'earnings', label: 'Earnings Analytics', icon: BarChart3 },
  { id: 'preferences', label: 'Profile & Scoring', icon: SlidersHorizontal },
];

export function Sidebar({
  activeSection,
  onSelectSection,
  userDisplayName,
  userEmail,
  userPhotoUrl,
  onSignOut,
  mobileOpen,
  onCloseMobile,
  counts,
}: SidebarProps) {
  const navContent = (
    <div className="flex flex-col h-full bg-[#0C0F17] border-r border-white/[0.08] w-64">
      <div className="flex items-center justify-between px-5 h-16 border-b border-white/[0.08]">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <div className="w-7 h-7 rounded-md bg-blue-600 flex items-center justify-center text-white font-display font-bold text-xs">
            CF
          </div>
          <span className="font-display text-base font-bold tracking-tight text-white">
            CLIPFORGE
          </span>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          className="lg:hidden p-1.5 text-slate-400 hover:text-white rounded-md"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          let countHint: number | null = null;
          if (item.id === 'discovery' && counts.discovered > 0) countHint = counts.discovered;
          if (item.id === 'workspace' && counts.saved > 0) countHint = counts.saved;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectSection(item.id);
                onCloseMobile();
              }}
              className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                active
                  ? 'bg-blue-600/15 text-blue-400 border border-blue-500/25'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04] border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </span>
              {countHint !== null && (
                <span className="font-mono text-xs tabular-nums text-slate-500">
                  {countHint}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-white/[0.08] space-y-3">
        <div className="flex items-center gap-3 min-w-0">
          {userPhotoUrl ? (
            <img
              src={userPhotoUrl}
              alt={userDisplayName}
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-lg object-cover shrink-0 border border-white/10"
            />
          ) : (
            <div className="w-8 h-8 rounded-lg bg-slate-800 border border-white/10 flex items-center justify-center text-xs font-semibold text-slate-200 shrink-0">
              {userDisplayName.slice(0, 2).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-slate-100 truncate">{userDisplayName}</p>
            <p className="text-[11px] text-slate-500 truncate">{userEmail}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onSignOut}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-400 hover:text-slate-100 bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.06] rounded-lg transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0 h-screen sticky top-0">
        {navContent}
      </aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{navContent}</div>
        </div>
      )}
    </>
  );
}
