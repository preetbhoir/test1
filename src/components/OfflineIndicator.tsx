import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/usePWAInstall';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 left-4 right-4 z-50 mx-auto flex max-w-md items-center justify-center gap-2 rounded-xl border border-amber-400/50 bg-amber-950/95 px-4 py-2.5 text-xs font-medium text-amber-100 shadow-lg backdrop-blur-sm md:bottom-4 md:left-auto md:right-4 md:mx-0 md:max-w-none"
    >
      <WifiOff className="h-4 w-4 shrink-0 text-amber-300" />
      <span>You are offline. Reconnect to sync changes with AssetFlow.</span>
    </div>
  );
}
