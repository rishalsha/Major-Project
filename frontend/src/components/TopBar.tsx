import { Loader2, LogIn, LogOut, Menu, Plus } from 'lucide-react';
import { BackendUser } from '../api/hireiqApi';
import { JobPosting, NavSection } from '../types/hireiq';

interface TopBarProps {
  activeSection: NavSection;
  activeJob: JobPosting | null;
  backendHealthy: boolean;
  currentUser: BackendUser | null;
  liveStreamingJobTitle?: string | null;
  onOpenLiveWorkflow?: () => void;
  onOpenAuth: () => void;
  onLogout: () => void;
  onOpenNewRun: () => void;
  onOpenMobileMenu: () => void;
}

const SECTION_LABELS: Record<NavSection, string> = {
  dashboard: 'Dashboard',
  jobs: 'Jobs Directory',
  workflow: 'Workflow Graph',
  candidates: 'Ranked Candidates',
  audit: 'Audit & Emails',
};

export function TopBar({
  activeSection,
  activeJob,
  backendHealthy,
  currentUser,
  liveStreamingJobTitle,
  onOpenLiveWorkflow,
  onOpenAuth,
  onLogout,
  onOpenNewRun,
  onOpenMobileMenu,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur border-b border-slate-200 px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-2 sm:gap-4">
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden p-2 -ml-1 text-slate-600 hover:text-slate-900 rounded-lg shrink-0 focus-visible:outline-2 focus-visible:outline-blue-600"
        >
          <Menu className="h-5 w-5" />
        </button>

        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 sm:gap-2 text-xs sm:text-sm min-w-0 flex-1">
          <span className="font-medium text-slate-500 truncate">
            {SECTION_LABELS[activeSection]}
          </span>
          {(activeSection === 'workflow' || activeSection === 'candidates') && activeJob && (
            <>
              <span className="hidden sm:inline text-slate-300" aria-hidden="true">
                /
              </span>
              <span className="hidden sm:inline font-semibold text-slate-900 truncate">
                {activeJob.title}
              </span>
            </>
          )}
        </nav>
      </div>

      <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
        {liveStreamingJobTitle && activeSection !== 'workflow' && onOpenLiveWorkflow && (
          <button
            type="button"
            onClick={onOpenLiveWorkflow}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-800 border border-blue-200 hover:bg-blue-100 transition-colors whitespace-nowrap"
          >
            <Loader2 className="h-3 w-3 animate-spin text-blue-700" />
            <span className="max-w-[160px] truncate">Running: {liveStreamingJobTitle}</span>
          </button>
        )}
        <span
          className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${
            backendHealthy && currentUser
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : backendHealthy
                ? 'bg-amber-50 text-amber-800 border-amber-200'
                : 'bg-slate-100 text-slate-600 border-slate-200'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              backendHealthy && currentUser
                ? 'bg-emerald-600'
                : backendHealthy
                  ? 'bg-amber-500'
                  : 'bg-slate-400'
            }`}
          />
          {backendHealthy && currentUser
            ? `Live API · ${currentUser.username}`
            : backendHealthy
              ? 'API Ready · Sign In'
              : 'Backend Offline'}
        </span>

        {currentUser ? (
          <button
            type="button"
            onClick={onLogout}
            aria-label="Sign out"
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Sign Out</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            aria-label="Sign in"
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
          >
            <LogIn className="h-3.5 w-3.5" />
            <span>Sign In</span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenNewRun}
          className="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          <Plus className="h-4 w-4 shrink-0" />
          <span className="hidden sm:inline">New Hiring Run</span>
          <span className="sm:hidden">New Run</span>
        </button>
      </div>
    </header>
  );
}
