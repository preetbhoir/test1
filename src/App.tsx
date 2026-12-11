import { lazy, Suspense, useState } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { type AppRoute, Layout } from './components/Layout';
import { OfflineIndicator } from './components/OfflineIndicator';
import { LoginPage } from './pages/LoginPage';

const AssetRegisterPage = lazy(() =>
  import('./pages/AssetRegisterPage').then((m) => ({
    default: m.AssetRegisterPage,
  }))
);
const AuditPage = lazy(() =>
  import('./pages/AuditPage').then((m) => ({ default: m.AuditPage }))
);
const BackupPage = lazy(() =>
  import('./pages/BackupPage').then((m) => ({ default: m.BackupPage }))
);
const BarcodePrintPage = lazy(() =>
  import('./pages/BarcodePrintPage').then((m) => ({
    default: m.BarcodePrintPage,
  }))
);
const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const DepreciationPage = lazy(() =>
  import('./pages/DepreciationPage').then((m) => ({
    default: m.DepreciationPage,
  }))
);
const DisposalsPage = lazy(() =>
  import('./pages/DisposalsPage').then((m) => ({ default: m.DisposalsPage }))
);
const ExcelPage = lazy(() =>
  import('./pages/ExcelPage').then((m) => ({ default: m.ExcelPage }))
);
const MaintenancePage = lazy(() =>
  import('./pages/MaintenancePage').then((m) => ({
    default: m.MaintenancePage,
  }))
);
const ReportsPage = lazy(() =>
  import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage }))
);
const ScanVerifyPage = lazy(() =>
  import('./pages/ScanVerifyPage').then((m) => ({ default: m.ScanVerifyPage }))
);
const TransfersPage = lazy(() =>
  import('./pages/TransfersPage').then((m) => ({ default: m.TransfersPage }))
);
const UsersPage = lazy(() =>
  import('./pages/UsersPage').then((m) => ({ default: m.UsersPage }))
);

function PageLoadingFallback() {
  return (
    <div className="flex min-h-[40vh] items-center justify-center">
      <div className="h-7 w-7 animate-spin rounded-full border-3 border-indigo-600 border-t-transparent" />
    </div>
  );
}

function AuthenticatedApp() {
  const { profile, loading, isAdmin } = useAuth();
  const [route, setRoute] = useState<AppRoute>('dashboard');

  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-50 px-4">
        <div className="flex flex-col items-center gap-3">
          <div className="h-9 w-9 animate-spin rounded-full border-4 border-indigo-600 border-t-transparent" />
          <p className="text-sm font-medium text-slate-600">
            Loading AssetFlow workspace...
          </p>
        </div>
      </div>
    );
  }

  if (!profile) {
    return <LoginPage />;
  }

  const effectiveRoute: AppRoute =
    (route === 'users' || route === 'backup') && !isAdmin ? 'dashboard' : route;

  return (
    <Layout activeRoute={effectiveRoute} onNavigate={setRoute}>
      <Suspense fallback={<PageLoadingFallback />}>
        {effectiveRoute === 'dashboard' && (
          <DashboardPage onNavigate={setRoute} />
        )}
        {effectiveRoute === 'assets' && <AssetRegisterPage />}
        {effectiveRoute === 'transfers' && <TransfersPage />}
        {effectiveRoute === 'maintenance' && <MaintenancePage />}
        {effectiveRoute === 'disposals' && <DisposalsPage />}
        {effectiveRoute === 'depreciation' && <DepreciationPage />}
        {effectiveRoute === 'excel' && <ExcelPage />}
        {effectiveRoute === 'barcodes' && <BarcodePrintPage />}
        {effectiveRoute === 'verify' && <ScanVerifyPage />}
        {effectiveRoute === 'reports' && <ReportsPage />}
        {effectiveRoute === 'users' && isAdmin && <UsersPage />}
        {effectiveRoute === 'backup' && isAdmin && <BackupPage />}
        {effectiveRoute === 'audit' && <AuditPage />}
      </Suspense>
    </Layout>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AuthenticatedApp />
      <OfflineIndicator />
    </AuthProvider>
  );
}
