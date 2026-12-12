import {
  Bell,
  Calendar,
  CalendarDays,
  CalendarRange,
  Check,
  CheckCircle2,
  Columns3,
  Hash,
  HelpCircle,
  Inbox,
  Layers,
  LogOut,
  PanelLeftClose,
  Plus,
  Search,
  Settings,
  X,
} from 'lucide-react';
import type { AuthUser } from '../types/auth';
import type { Category, PlannerView } from '../types/task';

interface SidebarProps {
  user: AuthUser;
  activeView: PlannerView;
  selectedProject: 'All' | Category;
  searchOpen: boolean;
  collapsed: boolean;
  mobileOpen: boolean;
  inboxCount: number;
  todayCount: number;
  upcomingCount: number;
  projectCounts?: Partial<Record<Category, number>>;
  showUpcomingCount: boolean;
  hasActiveNotice: boolean;
  onSelectView: (view: PlannerView, projectFilter?: 'All' | Category) => void;
  onOpenSearch: () => void;
  onQuickAdd: () => void;
  onOpenSettings: () => void;
  onOpenHelp: () => void;
  onToggleNotice: () => void;
  onToggleCollapse: () => void;
  onCloseMobile: () => void;
  onSignOut: () => void;
}

const SIDEBAR_PROJECTS: Array<{ name: Category; color: string }> = [
  { name: 'Getting Started', color: '#EA5332' },
  { name: 'Work', color: '#D97706' },
  { name: 'School', color: '#7C3AED' },
  { name: 'Personal', color: '#16A34A' },
  { name: 'Errand', color: '#0D9488' },
];

export function Sidebar({
  user,
  activeView,
  selectedProject,
  searchOpen,
  collapsed,
  mobileOpen,
  inboxCount,
  todayCount,
  upcomingCount,
  projectCounts,
  showUpcomingCount,
  hasActiveNotice,
  onSelectView,
  onOpenSearch,
  onQuickAdd,
  onOpenSettings,
  onOpenHelp,
  onToggleNotice,
  onToggleCollapse,
  onCloseMobile,
  onSignOut,
}: SidebarProps) {
  const initials = (user.displayName || user.email || 'U').slice(0, 1).toUpperCase();

  const itemClass = (active: boolean) =>
    `flex min-h-[36px] w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-sm transition-colors ${
      active
        ? 'bg-[var(--dwp-accent-wash)] font-semibold text-[var(--dwp-accent)]'
        : 'font-medium text-[#1F1F1F] hover:bg-[#EFE9E0]/70 dark:text-[#E5E5E5] dark:hover:bg-[#262626]'
    }`;

  const renderContent = (isMobileDrawer: boolean) => (
    <div className="flex h-full flex-col bg-[var(--dwp-sidebar-bg)] text-[#1F1F1F] dark:text-white">
      {/* Top User Row */}
      <div className="flex items-center justify-between gap-2 px-3 pt-3 pb-1.5">
        <button
          type="button"
          onClick={() => {
            onOpenSettings();
            if (isMobileDrawer) onCloseMobile();
          }}
          title="Open Settings"
          className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 py-1 text-left hover:bg-[#EFE9E0]/70 dark:hover:bg-[#262626]"
        >
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--dwp-accent)] text-xs font-bold text-white">
            {initials}
          </span>
          <span className="truncate text-sm font-semibold text-[#1F1F1F] dark:text-white">
            {user.displayName || user.email}
          </span>
        </button>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => {
              onToggleNotice();
              if (isMobileDrawer) onCloseMobile();
            }}
            aria-label="Reminder notices"
            className="relative flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#EFE9E0]/70 hover:text-[#1F1F1F] dark:text-[#999999] dark:hover:bg-[#262626] dark:hover:text-white"
          >
            <Bell className="h-4 w-4" />
            {hasActiveNotice && (
              <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#EA5332]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              onOpenSettings();
              if (isMobileDrawer) onCloseMobile();
            }}
            aria-label="Settings"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#EFE9E0]/70 hover:text-[#1F1F1F] dark:text-[#999999] dark:hover:bg-[#262626] dark:hover:text-white"
          >
            <Settings className="h-4 w-4" />
          </button>

          {isMobileDrawer ? (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close sidebar"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#EFE9E0]/70 dark:text-[#999999]"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Collapse sidebar"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#EFE9E0]/70 hover:text-[#1F1F1F] dark:text-[#999999] dark:hover:bg-[#262626] dark:hover:text-white"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Primary Quick Add CTA */}
      <div className="px-3 py-1">
        <button
          type="button"
          onClick={() => {
            onQuickAdd();
            if (isMobileDrawer) onCloseMobile();
          }}
          data-testid="sidebar-add-task"
          className="flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm font-semibold text-[var(--dwp-accent)] hover:bg-[#EFE9E0]/70 dark:hover:bg-[#262626]"
        >
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--dwp-accent)] text-white">
            <Plus className="h-3.5 w-3.5 stroke-[2.5]" />
          </span>
          <span>Add task</span>
        </button>
      </div>

      {/* Main Navigation */}
      <nav
        aria-label="Primary navigation"
        className="thin-scrollbar flex-1 space-y-0.5 overflow-y-auto px-3 py-1"
      >
        <button
          type="button"
          onClick={() => {
            onOpenSearch();
            if (isMobileDrawer) onCloseMobile();
          }}
          className={itemClass(searchOpen)}
        >
          <span className="flex items-center gap-2.5">
            <Search className="h-4 w-4 text-[#6B7280] dark:text-[#999999]" />
            <span>Search</span>
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            onSelectView('inbox', 'All');
            if (isMobileDrawer) onCloseMobile();
          }}
          className={itemClass(activeView === 'inbox' && !searchOpen)}
        >
          <span className="flex items-center gap-2.5">
            <Inbox
              className={`h-4 w-4 ${
                activeView === 'inbox' && !searchOpen
                  ? 'text-[var(--dwp-accent)]'
                  : 'text-[#2563EB]'
              }`}
            />
            <span>Inbox</span>
          </span>
          {inboxCount > 0 && (
            <span
              data-testid="sidebar-inbox-count"
              className="text-xs font-medium text-[#6B7280] tabular-nums dark:text-[#999999]"
            >
              {inboxCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            onSelectView('today', 'All');
            if (isMobileDrawer) onCloseMobile();
          }}
          className={itemClass(activeView === 'today' && !searchOpen)}
        >
          <span className="flex items-center gap-2.5">
            <Calendar
              className={`h-4 w-4 ${
                activeView === 'today' && !searchOpen ? 'text-[var(--dwp-accent)]' : 'text-[#16A34A]'
              }`}
            />
            <span>Today</span>
          </span>
          {todayCount > 0 && (
            <span
              data-testid="sidebar-today-count"
              className="text-xs font-medium text-[#6B7280] tabular-nums dark:text-[#999999]"
            >
              {todayCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            onSelectView('upcoming', 'All');
            if (isMobileDrawer) onCloseMobile();
          }}
          className={itemClass(activeView === 'upcoming' && !searchOpen)}
        >
          <span className="flex items-center gap-2.5">
            <CalendarRange
              className={`h-4 w-4 ${
                activeView === 'upcoming' && !searchOpen
                  ? 'text-[var(--dwp-accent)]'
                  : 'text-[#7C3AED]'
              }`}
            />
            <span>Upcoming</span>
          </span>
          {showUpcomingCount && upcomingCount > 0 && (
            <span
              data-testid="sidebar-upcoming-count"
              className="text-xs font-medium text-[#6B7280] tabular-nums dark:text-[#999999]"
            >
              {upcomingCount}
            </span>
          )}
        </button>

        {/* More: All Tasks, Board & Calendar */}
        <div className="pt-3">
          <p className="px-2.5 pb-1 text-xs font-semibold text-[#6B7280] dark:text-[#888888]">
            More
          </p>
          <button
            type="button"
            onClick={() => {
              onSelectView('all', 'All');
              if (isMobileDrawer) onCloseMobile();
            }}
            className={itemClass(
              activeView === 'all' && selectedProject === 'All' && !searchOpen
            )}
          >
            <span className="flex items-center gap-2.5">
              <Layers className="h-4 w-4 text-[#6B7280] dark:text-[#999999]" />
              <span>All Tasks</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectView('board', 'All');
              if (isMobileDrawer) onCloseMobile();
            }}
            className={itemClass(activeView === 'board' && !searchOpen)}
          >
            <span className="flex items-center gap-2.5">
              <Columns3 className="h-4 w-4 text-[#6B7280] dark:text-[#999999]" />
              <span>Board</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectView('calendar', 'All');
              if (isMobileDrawer) onCloseMobile();
            }}
            className={itemClass(activeView === 'calendar' && !searchOpen)}
          >
            <span className="flex items-center gap-2.5">
              <CalendarDays className="h-4 w-4 text-[#6B7280] dark:text-[#999999]" />
              <span>Calendar</span>
            </span>
          </button>

          <button
            type="button"
            data-testid="sidebar-nav-completed"
            onClick={() => {
              onSelectView('completed', 'All');
              if (isMobileDrawer) onCloseMobile();
            }}
            className={itemClass(activeView === 'completed' && !searchOpen)}
          >
            <span className="flex items-center gap-2.5">
              <CheckCircle2
                className={`h-4 w-4 ${
                  activeView === 'completed' && !searchOpen
                    ? 'text-[var(--dwp-accent)]'
                    : 'text-[#16A34A]'
                }`}
              />
              <span>Completed</span>
            </span>
          </button>
        </div>

        {/* My Projects */}
        <div className="pt-3 pb-2">
          <p className="px-2.5 pb-1 text-xs font-semibold text-[#6B7280] dark:text-[#888888]">
            My Projects
          </p>
          {SIDEBAR_PROJECTS.map((proj) => {
            const isActive =
              activeView === 'all' && selectedProject === proj.name && !searchOpen;
            const projCount = projectCounts?.[proj.name] ?? 0;
            return (
              <button
                key={proj.name}
                type="button"
                onClick={() => {
                  onSelectView('all', proj.name);
                  if (isMobileDrawer) onCloseMobile();
                }}
                className={itemClass(isActive)}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Hash className="h-4 w-4 shrink-0" style={{ color: proj.color }} />
                  <span className="truncate">{proj.name}</span>
                </span>
                <span className="flex items-center gap-1.5">
                  {projCount > 0 && (
                    <span
                      data-testid={`sidebar-project-count-${proj.name}`}
                      className="text-xs font-medium text-[#6B7280] tabular-nums dark:text-[#999999]"
                    >
                      {projCount}
                    </span>
                  )}
                  {isActive && <Check className="h-3.5 w-3.5 text-[var(--dwp-accent)]" />}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Footer Help & Sign out */}
      <div className="border-t border-[#EFE9E0] px-3 py-2 space-y-0.5 dark:border-[#2A2A2A]">
        <button
          type="button"
          onClick={() => {
            onOpenHelp();
            if (isMobileDrawer) onCloseMobile();
          }}
          className={itemClass(false)}
        >
          <span className="flex items-center gap-2.5">
            <HelpCircle className="h-4 w-4 text-[#6B7280] dark:text-[#999999]" />
            <span>Help &amp; resources</span>
          </span>
        </button>

        <button type="button" onClick={onSignOut} className={itemClass(false)}>
          <span className="flex items-center gap-2.5 text-[#6B7280] dark:text-[#999999]">
            <LogOut className="h-4 w-4" />
            <span>Sign out</span>
          </span>
        </button>
      </div>
    </div>
  );

  return (
    <>
      {!collapsed && (
        <aside
          aria-label="Workspace sidebar"
          className="hidden h-screen w-[272px] shrink-0 border-r border-[#EFE9E0] dark:border-[#2A2A2A] lg:sticky lg:top-0 lg:block"
        >
          {renderContent(false)}
        </aside>
      )}

      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/45"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full w-[280px] max-w-[85vw] shadow-2xl">
            {renderContent(true)}
          </aside>
        </div>
      )}
    </>
  );
}
