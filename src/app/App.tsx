import type { AppCompositionContainer } from '@/app/composition';
import { AppProviders } from '@/app/providers';
import type { PwaController } from '@/app/pwa/pwa-controller';
import { AppRouter } from '@/app/router/app-router';
import type { AppRouterInstance } from '@/app/router/routes';

export interface AppProps {
  readonly container?: AppCompositionContainer;
  readonly router?: AppRouterInstance;
  readonly pwaController?: PwaController;
}

export function App({ container, router, pwaController }: AppProps) {
  return (
    <AppProviders container={container} pwaController={pwaController}>
      <AppRouter router={router} />
    </AppProviders>
  );
}
