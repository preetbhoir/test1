
import { AlertCircle, ArrowRight, FlaskConical, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { useAuth } from '../contexts/AuthContext';

export function LoginPage() {
  const {
    signInWithPassword,
    setupPreviewAdmin,
    authError,
    authMode,
    previewAdminConfigured,
    previewUsernameHint,
  } = useAuth();

  const isPreview = authMode === 'preview';
  const needsPreviewSetup = isPreview && !previewAdminConfigured;

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (needsPreviewSetup && !username && previewUsernameHint) {
      setUsername(previewUsernameHint);
    }
  }, [needsPreviewSetup, previewUsernameHint, username]);

  const handleSignIn = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLocalError(null);
    setSubmitting(true);

    try {
      await signInWithPassword(username.trim(), password);
    } catch {
      // The authentication context displays the error.
    } finally {
      setSubmitting(false);
    }
  };

  const handlePreviewAdminSetup = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    setLocalError(null);

    if (password.length < 12) {
      setLocalError('Password must contain at least 12 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setLocalError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await setupPreviewAdmin(username.trim(), password);
    } catch {
      // The authentication context displays the error.
    } finally {
      setSubmitting(false);
    }
  };

  const displayError = localError || authError;

  return (
    <div className="pt-safe pb-safe flex min-h-dvh flex-col justify-center bg-slate-50 px-4 py-8 sm:py-12">
      <div className="mx-auto w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8">
        <div className="mb-6">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-600 text-sm font-bold text-white">
              AF
            </div>
            {isPreview && (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800">
                <FlaskConical className="h-3.5 w-3.5 shrink-0" />
                Preview Demo Mode
              </span>
            )}
          </div>

          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            {needsPreviewSetup
              ? 'Set up Preview Admin'
              : 'Sign in to AssetFlow'}
          </h1>

          <p className="mt-2 text-sm text-slate-600">
            {needsPreviewSetup
              ? 'Create a temporary demo administrator login for this isolated preview workspace. Your production PostgreSQL database and accounts are not connected or modified.'
              : 'Enterprise fixed asset register, maintenance tracking, depreciation schedules, and audit governance.'}
          </p>
        </div>

        {isPreview && !needsPreviewSetup && (
          <div className="mb-5 rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900">
            Running in isolated <strong>Preview Demo Mode</strong> (in-memory sample workspace). Sign in with your configured preview administrator username{' '}
            <span className="font-mono font-semibold">{previewUsernameHint}</span>.
          </div>
        )}

        {displayError && (
          <div
            role="alert"
            className="mb-6 flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <span>{displayError}</span>
          </div>
        )}

        {needsPreviewSetup ? (
          <form onSubmit={handlePreviewAdminSetup} className="space-y-4">
            <div>
              <label
                htmlFor="preview-username"
                className="mb-1.5 block text-sm font-medium text-slate-700"
              >
                Preview Admin Username
              </label>
              <input
                id="preview-username"
                type="text"
                autoComplete="username"
                required
                minLength={3}
                maxLength={32}
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-3 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                placeholder="demo.admin"
              />
            </div>

            <div>
              <label
                htmlFor="preview-password"
                className="mb-1.5 block text-sm font-medium text-slate-700"
              >
                Preview Admin Password (min. 12 characters)
              </label>
              <input
                id="preview-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={12}
                maxLength={128}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-3 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                placeholder="Choose a strong preview password"
              />
            </div>

            <div>
              <label
                htmlFor="preview-confirm-password"
                className="mb-1.5 block text-sm font-medium text-slate-700"
              >
                Confirm Password
              </label>
              <input
                id="preview-confirm-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={12}
                maxLength={128}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-3 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                placeholder="Re-enter your preview password"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="flex w-full items-center justify-center gap-3 rounded-lg bg-indigo-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 disabled:opacity-60"
            >
              <span>
                {submitting
                  ? 'Creating preview admin...'
                  : 'Create Preview Admin & Sign In'}
              </span>
              <ArrowRight className="h-4 w-4 shrink-0" />
            </button>
          </form>
        ) : (
          <form onSubmit={handleSignIn} className="space-y-4">
            <div>
              <label
                htmlFor="username"
                className="mb-1.5 block text-sm font-medium text-slate-700"
              >
                Username
              </label>
              <input
                id="username"
                type="text"
                autoComplete="username"
                required
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-3 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                placeholder={
                  isPreview ? previewUsernameHint : 'Enter your username'
                }
              />
            </div>

            <div>
              <label
                htmlFor="password"
                className="mb-1.5 block text-sm font-medium text-slate-700"
              >
                Password
              </label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-3 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                placeholder="Enter your password"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="flex w-full items-center justify-center gap-3 rounded-lg bg-indigo-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 disabled:opacity-60"
            >
              <span>{submitting ? 'Signing in...' : 'Sign in'}</span>
              <ArrowRight className="h-4 w-4 shrink-0" />
            </button>
          </form>
        )}

        <div className="mt-6 space-y-3 border-t border-slate-100 pt-5 text-xs text-slate-500">
          <div className="flex items-start gap-2">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <span>
              {isPreview
                ? 'Isolated preview session (bcryptjs hashed credentials, zero connection to production PostgreSQL).'
                : 'Protected by role-based access control (Admin, Manager, Viewer) and PostgreSQL audit logging.'}
            </span>
          </div>
          <div className="flex justify-center pt-1">
            <PWAInstallButton variant="light" />
          </div>
        </div>
      </div>
    </div>
  );
}
