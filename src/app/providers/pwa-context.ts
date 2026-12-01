import { createContext, useContext } from 'react';
import type { MonitoringServiceWorkerStatus } from '@/modules/monitoring';

export interface PwaContextValue {
  readonly isSupported: boolean;
  readonly isOffline: boolean;
  readonly reconnectedNoticeVisible: boolean;
  readonly needRefresh: boolean;
  readonly offlineReady: boolean;
  readonly isApplyingUpdate: boolean;
  readonly swStatus: MonitoringServiceWorkerStatus;
  readonly registrationError: boolean;
  readonly applyUpdate: () => Promise<void>;
  readonly dismissUpdate: () => void;
  readonly dismissReconnectedNotice: () => void;
}

export const PwaContext = createContext<PwaContextValue | null>(null);

export function usePwa(): PwaContextValue {
  const context = useContext(PwaContext);
  if (context === null) {
    throw new Error('usePwa deve ser utilizado dentro de um PwaProvider.');
  }
  return context;
}
