import React, { useEffect, useState } from 'react';
import {
  ArchiveX,
  ArrowLeftRight,
  Boxes,
  Calculator,
  DatabaseBackup,
  FileSpreadsheet,
  FileText,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  QrCode,
  ScanLine,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { PWAInstallButton } from './PWAInstallButton';

export type AppRoute =
  | 'dashboard'
  | 'assets'
  | 'transfers'
  | 'maintenance'
  | 'disposals'
  | 'depreciation'
  | 'excel'
  | 'barcodes'
  | 'verify'
  | 'reports'
  | 'users'
  | 'backup'
  | 'audit';

interface NavItem {
  id: AppRoute;
  label: string;
  shortLabel?: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', shortLabel: 'Home', icon: LayoutDashboard },
  { id: 'assets', label: 'Asset Register', shortLabel: 'Assets', icon: Boxes },
  { id: 'transfers', label: 'Allocations & Transfers', icon: ArrowLeftRight },
  { id: 'maintenance', label: 'Maintenance', icon: Wrench },
  { id: 'disposals', label: 'Disposals & Retirement', icon: ArchiveX },
  { id: 'depreciation', label: 'Depreciation', icon: Calculator },
  { id: 'excel', label: 'Excel Import & Export', icon: FileSpreadsheet },
  { id: 'barcodes', label: 'Barcode Labels', icon: QrCode },
  { id: 'verify', label: 'Scan & Verify', shortLabel: 'Scan', icon: ScanLine },
  { id: 'reports', label: 'PDF Reports', icon: FileText },
  { id: 'users', label: 'User Management', icon: Users, adminOnly: true },
  { id: 'backup', label: 'Backup & Restore', icon: DatabaseBackup, adminOnly: true },
  { id: 'audit', label: 'Audit History', icon: History },
];

const MOBILE_QUICK_TABS: Array<{
  id: AppRoute;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
  { id: 'assets', label: 'Assets', icon: Boxes },
  { id: 'verify', label: 'Scan', icon: ScanLine },
];

interface LayoutProps {
  activeRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  children: React.ReactNode;
}

export function Layout({ activeRoute, onNavigate, children }: LayoutProps) {
  const { profile, role, isAdmin, signOut } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const currentNav = NAV_ITEMS.find((n) => n.id === activeRoute);

  useEffect(() => {
    if (!mobileOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [mobileOpen]);

  const handleNavClick = (id: AppRoute) => {
    onNavigate(id);
    setMobileOpen(false);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const renderSidebar = () => (
    <div className="flex h-full flex-col bg-slate-900 text-slate-100">
      <div className="flex h-14 shrink-0 items-center gap-3 border-b border-slate-800 px-5 sm:h-16">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-indigo-600 text-sm font-bold text-white">
          AF
        </div>
        <span className="text-base font-semibold tracking-tight text-white whitespace-nowrap">
          AssetFlow
        </span>
      </div>

      <nav
        className="flex-1 space-y-1 overflow-y-auto px-3 py-3"
        aria-label="Primary Navigation"
      >
        {NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin).map((item) => {
          const Icon = item.icon;
          const isActive = activeRoute === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavClick(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                isActive
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="shrink-0 space-y-2.5 border-t border-slate-800 p-4 pb-safe">
        <div className="text-xs text-slate-400">
          <div className="truncate font-medium text-slate-200">
            {profile?.fullName ?? 'Authenticated User'}
          </div>
          <div className="truncate text-slate-400">{profile?.email}</div>
        </div>
        <PWAInstallButton variant="sidebar" />
        <button
          type="button"
          onClick={() => void signOut()}
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm font-medium text-slate-200 transition-colors hover:bg-slate-700 hover:text-white whitespace-nowrap"
        >
          <LogOut className="h-4 w-4 shrink-0" />
          Sign Out
        </button>
      </div>
    </div>
  );

  const roleLabel =
    role === 'admin' ? 'Admin' : role === 'manager' ? 'Manager' : 'Viewer';

  const ActiveNavIcon = currentNav?.icon ?? LayoutDashboard;
  const userInitials = (profile?.fullName ?? profile?.email ?? 'AF')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  const isDrawerRouteActive = !MOBILE_QUICK_TABS.some(
    (tab) => tab.id === activeRoute
  );

  return (
    <div className="flex min-h-dvh bg-slate-950">
      <aside className="hidden w-64 shrink-0 border-r border-slate-800/80 lg:block">
        <div className="fixed inset-y-0 left-0 w-64">{renderSidebar()}</div>
      </aside>

      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 flex h-dvh w-72 max-w-[85vw] flex-col shadow-2xl">
            <button
              type="button"
              aria-label="Close navigation menu"
              onClick={() => setMobileOpen(false)}
              className="absolute right-2.5 top-2 z-20 flex h-11 w-11 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
            {renderSidebar()}
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950">
        <header className="pt-safe sticky top-0 z-30 border-b border-slate-800/90 bg-gradient-to-r from-slate-950/95 via-slate-900/95 to-indigo-950/95 text-white shadow-[0_6px_24px_-12px_rgba(2,6,23,0.85)] backdrop-blur-md">
          <div className="flex h-14 items-center justify-between gap-3 px-3 sm:h-16 sm:gap-6 sm:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
              <button
                type="button"
                aria-label="Open navigation menu"
                onClick={() => setMobileOpen(true)}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-700/90 bg-slate-900 text-slate-100 transition-colors hover:border-sky-400/50 hover:bg-slate-800 lg:hidden"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-400/30 bg-sky-400/15 text-sky-300 sm:flex">
                <ActiveNavIcon className="h-4 w-4" />
              </div>
              <div className="flex min-w-0 items-center gap-2 text-sm">
                <span className="hidden font-medium text-slate-400 sm:inline whitespace-nowrap">
                  AssetFlow
                </span>
                <span
                  className="hidden text-slate-600 sm:inline"
                  aria-hidden="true"
                >
                  /
                </span>
                <h1 className="truncate text-sm font-semibold tracking-tight text-white sm:text-[17px]">
                  {currentNav?.label ?? 'Dashboard'}
                </h1>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2 sm:gap-3">
              <div className="hidden sm:block">
                <PWAInstallButton variant="header" />
              </div>
              <div className="hidden text-right md:block">
                <div className="text-xs font-semibold leading-tight text-white whitespace-nowrap">
                  {profile?.fullName ?? 'Authenticated User'}
                </div>
                <div className="mt-0.5 text-[11px] font-medium leading-tight text-sky-300 whitespace-nowrap">
                  {roleLabel} access
                </div>
              </div>
              <div
                aria-hidden="true"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-sky-300/40 bg-gradient-to-br from-sky-400 to-indigo-500 text-xs font-bold tracking-wide text-slate-950 shadow-sm"
              >
                {userInitials || 'AF'}
              </div>
            </div>
          </div>
        </header>

        <main className="relative mx-auto w-full max-w-[1440px] flex-1 px-2.5 pt-2.5 pb-20 sm:p-5 md:pb-5 lg:p-6">
          <div className="min-h-[calc(100dvh-9rem)] rounded-xl border border-white/15 bg-gradient-to-b from-[#ffffff] via-[#f8faff] to-[#eef3fb] p-3.5 text-slate-900 shadow-[0_24px_60px_-20px_rgba(2,6,23,0.7)] sm:min-h-[calc(100dvh-7rem)] sm:rounded-2xl sm:p-6 lg:p-7">
            {children}
          </div>
        </main>
      </div>

      {/* Thumb-zone Mobile Quick Navigation Bar (smartphones only, hidden on tablet/desktop) */}
      <nav
        aria-label="Mobile quick navigation"
        className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-slate-800/90 bg-slate-950/95 backdrop-blur-md md:hidden"
      >
        <div className="grid h-14 grid-cols-4 items-center">
          {MOBILE_QUICK_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeRoute === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleNavClick(tab.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 transition-colors ${
                  isActive
                    ? 'text-sky-400'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-5 w-5 shrink-0" />
                <span className="text-[11px] font-medium leading-none">
                  {tab.label}
                </span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-expanded={mobileOpen}
            className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 transition-colors ${
              mobileOpen || isDrawerRouteActive
                ? 'text-sky-400'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Menu className="h-5 w-5 shrink-0" />
            <span className="text-[11px] font-medium leading-none">More</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
