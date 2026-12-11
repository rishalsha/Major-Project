import { useEffect } from 'react';
import {
  Briefcase,
  FileCheck2,
  GitFork,
  LayoutDashboard,
  Users,
  X,
} from 'lucide-react';
import { JobPosting, NavSection } from '../types/hireiq';

interface SidebarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  jobs: JobPosting[];
  activeJobId: string;
  onSelectJob: (jobId: string) => void;
  pendingDecisionsCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'jobs', label: 'Jobs', icon: Briefcase },
  { id: 'workflow', label: 'Workflow Graph', icon: GitFork },
  { id: 'candidates', label: 'Candidates', icon: Users },
  { id: 'audit', label: 'Audit & Emails', icon: FileCheck2 },
];

export function Sidebar({
  activeSection,
  onSelectSection,
  jobs,
  activeJobId,
  onSelectJob,
  pendingDecisionsCount,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseMobile();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen, onCloseMobile]);

  const handleNav = (section: NavSection) => {
    onSelectSection(section);
    onCloseMobile();
  };

  const sidebarContent = (
    <div className="flex h-full flex-col bg-white border-r border-slate-200">
      {/* Brand Wordmark */}
      <div className="flex h-16 items-center justify-between px-6 border-b border-slate-200">
        <button
          type="button"
          onClick={() => handleNav('dashboard')}
          className="font-display text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 rounded"
        >
          HireIQ
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden p-2 text-slate-500 hover:text-slate-900 rounded-lg focus-visible:outline-2 focus-visible:outline-blue-600"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Primary Navigation */}
      <nav aria-label="Main navigation" className="px-3 py-5 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNav(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-center justify-between px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-600 ${
                isActive
                  ? 'bg-blue-50 text-blue-700'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive ? 'text-blue-700' : 'text-slate-400'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </span>
              {item.id === 'candidates' && pendingDecisionsCount > 0 && (
                <span className="font-mono text-xs tabular-nums text-blue-700 font-semibold">
                  {pendingDecisionsCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Active Job Context Switcher */}
      <div className="px-4 py-5 mt-2 border-t border-slate-200 flex-1 overflow-y-auto">
        <p className="px-2 mb-2.5 text-xs font-semibold text-slate-500">
          Active Pipeline
        </p>
        <div className="space-y-1">
          {jobs.map((job) => {
            const selected = job.id === activeJobId;
            return (
              <button
                key={job.id}
                type="button"
                onClick={() => {
                  onSelectJob(job.id);
                  onCloseMobile();
                }}
                className={`w-full text-left px-2.5 py-2.5 rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                  selected
                    ? 'bg-slate-100 text-slate-900'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <div className="text-sm font-medium truncate">{job.title}</div>
                <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500 tabular-nums">
                  <span>{job.validResumesCount} resumes</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {job.status === 'awaiting_review'
                      ? 'Needs review'
                      : job.status === 'screening'
                        ? 'Screening'
                        : 'Completed'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Subtle Recruiter Footer */}
      <div className="px-6 py-4 border-t border-slate-200 text-xs text-slate-500">
        <div className="font-medium text-slate-700">Recruiter Workspace</div>
        <div className="mt-0.5">LangGraph Frontend Studio</div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 h-screen sticky top-0">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation drawer"
          className="fixed inset-0 z-50 lg:hidden flex"
        >
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-72 max-w-[85vw] h-full">
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
}
