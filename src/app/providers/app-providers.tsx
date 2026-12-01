import { useCallback, useRef, type ReactNode } from 'react';
import {
  CompositionProvider,
  useComposition,
  type AppCompositionContainer,
} from '@/app/composition';
import type { PwaController } from '@/app/pwa/pwa-controller';
import { TECHNICAL_LOG_LEVELS, TECHNICAL_LOG_SOURCES } from '@/modules/monitoring';
import type { OrganizationId } from '@/shared/kernel';
import { ErrorBoundary, type ErrorBoundaryCapturedError } from '@/shared/ui';
import { AuthProvider } from './auth-provider';
import { AppIntlProvider } from './intl-provider';
import { NotificationProvider } from './notification-provider';
import { OrganizationProvider } from './organization-provider';
import { PermissionProvider } from './permission-provider';
import { PwaProvider } from './pwa-provider';
import { RuntimeErrorListener } from './runtime-error-listener';
import { ThemeProvider } from './theme-provider';

export interface AppProvidersProps {
  readonly children: ReactNode;
  readonly container?: AppCompositionContainer;
  readonly pwaController?: PwaController;
}

function ProvidersWithComposition({
  children,
  pwaController,
}: {
  readonly children: ReactNode;
  readonly pwaController?: PwaController;
}) {
  const { logger, services } = useComposition();
  const activeOrganizationIdRef = useRef<OrganizationId | null>(null);

  const handleActiveOrganizationChange = useCallback((organizationId: OrganizationId | null) => {
    activeOrganizationIdRef.current = organizationId;
  }, []);

  const handleCapturedBoundaryError = useCallback(
    (captured: ErrorBoundaryCapturedError) => {
      const routePath =
        typeof window !== 'undefined' && window.location?.pathname
          ? window.location.pathname.slice(0, 300)
          : undefined;
      void services.monitoring
        .recordTechnicalLog({
          organizationId: activeOrganizationIdRef.current ?? null,
          level: TECHNICAL_LOG_LEVELS.ERROR,
          source: TECHNICAL_LOG_SOURCES.ERROR_BOUNDARY,
          message: 'Unhandled UI error captured by ErrorBoundary',
          errorName: captured.errorName,
          ...(routePath !== undefined ? { routePath } : {}),
          context: {
            code: captured.code,
            hasComponentStack: captured.hasComponentStack,
          },
        })
        .catch(() => {
          // Non-blocking guard for ErrorBoundary monitoring capture
        });
    },
    [services.monitoring],
  );

  return (
    <ThemeProvider>
      <AppIntlProvider>
        <PwaProvider controller={pwaController}>
          <ErrorBoundary logger={logger} onCapturedError={handleCapturedBoundaryError}>
            <AuthProvider>
              <OrganizationProvider>
                <RuntimeErrorListener onActiveOrganizationChange={handleActiveOrganizationChange} />
                <PermissionProvider>
                  <NotificationProvider>{children}</NotificationProvider>
                </PermissionProvider>
              </OrganizationProvider>
            </AuthProvider>
          </ErrorBoundary>
        </PwaProvider>
      </AppIntlProvider>
    </ThemeProvider>
  );
}

export function AppProviders({ children, container, pwaController }: AppProvidersProps) {
  return (
    <CompositionProvider container={container}>
      <ProvidersWithComposition pwaController={pwaController}>{children}</ProvidersWithComposition>
    </CompositionProvider>
  );
}
