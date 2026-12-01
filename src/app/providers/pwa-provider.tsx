import { useCallback, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { useComposition } from '@/app/composition';
import { createPwaController, type PwaController } from '@/app/pwa/pwa-controller';
import { TECHNICAL_LOG_LEVELS, TECHNICAL_LOG_SOURCES } from '@/modules/monitoring';
import { PwaContext, type PwaContextValue } from './pwa-context';

export interface PwaProviderProps {
  readonly children: ReactNode;
  readonly controller?: PwaController;
}

export function PwaProvider({ children, controller }: PwaProviderProps) {
  const { services } = useComposition();

  const resolvedController = useMemo<PwaController>(() => {
    if (controller !== undefined) {
      return controller;
    }

    return createPwaController({
      onEvent: (event) => {
        if (event.level === 'INFO') {
          return;
        }
        const errorName = event.error instanceof Error ? event.error.name : undefined;
        void services.monitoring
          .recordTechnicalLog({
            organizationId: null,
            level: event.level === 'WARN' ? TECHNICAL_LOG_LEVELS.WARN : TECHNICAL_LOG_LEVELS.ERROR,
            source: TECHNICAL_LOG_SOURCES.PWA,
            message: event.message,
            ...(errorName !== undefined ? { errorName } : {}),
            ...(typeof window !== 'undefined' ? { routePath: window.location.pathname } : {}),
            ...(event.context !== undefined ? { context: event.context } : {}),
          })
          .catch(() => {
            // Non-blocking PWA telemetry guard
          });
      },
    });
  }, [controller, services.monitoring]);

  const state = useSyncExternalStore(
    resolvedController.subscribe,
    resolvedController.getState,
    resolvedController.getState,
  );

  useEffect(() => {
    void resolvedController.start();

    return () => {
      if (controller === undefined) {
        resolvedController.dispose();
      }
    };
  }, [controller, resolvedController]);

  const applyUpdate = useCallback(async () => {
    await resolvedController.applyUpdate();
  }, [resolvedController]);

  const dismissUpdate = useCallback(() => {
    resolvedController.dismissUpdate();
  }, [resolvedController]);

  const dismissReconnectedNotice = useCallback(() => {
    resolvedController.dismissReconnectedNotice();
  }, [resolvedController]);

  const value = useMemo<PwaContextValue>(
    () => ({
      isSupported: state.isSupported,
      isOffline: state.isOffline,
      reconnectedNoticeVisible: state.reconnectedNoticeVisible,
      needRefresh: state.needRefresh,
      offlineReady: state.offlineReady,
      isApplyingUpdate: state.isApplyingUpdate,
      swStatus: state.swStatus,
      registrationError: state.registrationError,
      applyUpdate,
      dismissUpdate,
      dismissReconnectedNotice,
    }),
    [applyUpdate, dismissReconnectedNotice, dismissUpdate, state],
  );

  return <PwaContext.Provider value={value}>{children}</PwaContext.Provider>;
}
