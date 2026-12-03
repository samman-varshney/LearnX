import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import {
  BarChart3,
  BookOpen,
  CalendarClock,
  Cpu,
  Activity,
  Link2Off,
  LogOut,
  Menu,
  Moon,
  Sun,
  Users,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useTheme } from '@/context/ThemeContext';
import { cachedApiRequest } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { FolioIcon } from '@/components/brand/FolioIcon';
import { LearnXLogo } from '@/components/brand/LearnXLogo';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';

const studentNavItems = [
  { to: '/subjects', label: 'Subjects', icon: BookOpen },
  { to: '/revision', label: 'Daily Revision', icon: CalendarClock },
  { to: '/tutor', label: 'Folio', icon: FolioIcon },
  { to: '/analytics', label: 'Analytics', icon: BarChart3 },
];

const adminNavItems = [
  { to: '/admin?section=ai-config', label: 'AI Configuration', icon: Cpu },
  { to: '/admin?section=ai-usage', label: 'AI Activity', icon: Activity },
  { to: '/admin?section=users', label: 'User Accounts', icon: Users },
  { to: '/admin?section=shares', label: 'Shared Links', icon: Link2Off },
];

export function Layout() {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { pathname, search } = useLocation();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [dueTopicCount, setDueTopicCount] = useState(0);

  const navItems = user?.role === 'admin' ? adminNavItems : studentNavItems;

  useEffect(() => {
    if (user?.role !== 'student') {
      setDueTopicCount(0);
      return;
    }

    let cancelled = false;
    cachedApiRequest<{ summary: { dueCount: number } }>('/api/revision')
      .then((result) => {
        if (!cancelled) setDueTopicCount(result.summary.dueCount);
      })
      .catch((err) => {
        console.error('[navigation] Failed to load revision count:', err);
      });

    return () => {
      cancelled = true;
    };
  }, [user?.id, user?.role]);

  const renderSidebarBody = (onNavigate?: () => void) => (
    <>
      <div>
        <header className="h-14 px-5 flex items-center gap-2 border-b border-border shrink-0">
          <LearnXLogo showWordmark className="h-6 w-6" wordmarkClassName="text-base" />
        </header>

        <nav aria-label="Main navigation" className="p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active =
              user?.role === 'admin'
                ? pathname === '/admin' &&
                  (search === item.to.slice('/admin'.length) ||
                    (!search && item.to.includes('section=ai-config')))
                : pathname === item.to || pathname.startsWith(`${item.to}/`);
            return (
              <Link
                key={item.to}
                to={item.to}
                onClick={onNavigate}
                className={cn(
                  'flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors',
                  active
                    ? 'bg-secondary text-foreground'
                    : 'text-muted-foreground hover:bg-secondary/60 hover:text-foreground'
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
                {item.to === '/revision' && dueTopicCount > 0 && (
                  <span
                    aria-label={`${dueTopicCount} topics due`}
                    className="ml-auto min-w-5 rounded-full bg-primary px-1.5 py-0.5 text-center text-[10px] font-semibold leading-none text-primary-foreground tabular-nums"
                  >
                    {dueTopicCount > 99 ? '99+' : dueTopicCount}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="p-4 border-t border-border flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <p className="text-sm font-medium truncate">{user?.name}</p>
          <p className="text-xs text-muted-foreground truncate">{user?.email}</p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <Button
            variant="ghost"
            size="icon"
            onClick={toggleTheme}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4 text-muted-foreground" />
            ) : (
              <Moon className="h-4 w-4 text-muted-foreground" />
            )}
          </Button>
          <Button variant="ghost" size="icon" onClick={logout} title="Sign out">
            <LogOut className="h-4 w-4 text-muted-foreground" />
          </Button>
        </div>
      </div>
    </>
  );

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-background text-foreground">
      {/* Fixed-height sticky desktop sidebar */}
      <aside aria-label="Workspace sidebar" className="hidden md:flex md:w-60 md:shrink-0 md:sticky md:top-0 md:h-screen border-r border-border bg-card flex-col justify-between overflow-y-auto">
        {renderSidebarBody()}
      </aside>

      {/* Compact mobile top header */}
      <header className="md:hidden sticky top-0 z-30 h-14 px-4 border-b border-border bg-card/95 backdrop-blur flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Open navigation"
          >
            <Menu className="h-5 w-5" />
          </Button>
          <LearnXLogo showWordmark className="h-5 w-5" wordmarkClassName="text-sm" />
        </div>

        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4 text-muted-foreground" />
            ) : (
              <Moon className="h-4 w-4 text-muted-foreground" />
            )}
          </Button>
          <Button variant="ghost" size="icon" onClick={logout} title="Sign out">
            <LogOut className="h-4 w-4 text-muted-foreground" />
          </Button>
        </div>
      </header>

      {/* Mobile navigation drawer */}
      <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <SheetContent className="left-0 right-auto border-l-0 border-r max-w-64 p-0 flex flex-col justify-between">
          <SheetHeader className="sr-only">
            <SheetTitle>Navigation</SheetTitle>
          </SheetHeader>
          {renderSidebarBody(() => setMobileNavOpen(false))}
        </SheetContent>
      </Sheet>

      <main className="flex-1 min-w-0">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
