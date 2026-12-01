import { render, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEMO_ADMIN_USER_ID,
  DEMO_ORG_ID,
  createAppContainer,
  type AppCompositionContainer,
} from '@/app/composition';
import { AppProviders } from '@/app/providers';
import { InMemoryEphemeralSessionPointer } from '@/modules/authentication/infrastructure/session/ephemeral-session-pointer';
import { TECHNICAL_LOG_SOURCES } from '@/modules/monitoring';
import { createLogger, createMemoryLogSink } from '@/shared/logging';
import { PMS_DATABASE_NAME, ensureDatabaseOpen } from '@/shared/persistence';

describe('RuntimeErrorListener e ErrorBoundary integrados ao MonitoringService', () => {
  let activeContainer: AppCompositionContainer | null = null;

  afterEach(async () => {
    vi.restoreAllMocks();
    if (activeContainer !== null) {
      if (activeContainer.db.isOpen()) {
        activeContainer.db.close();
      }
      if (activeContainer.monitoringDb.isOpen()) {
        activeContainer.monitoringDb.close();
      }
      await activeContainer.db.delete();
      await activeContainer.monitoringDb.delete();
      activeContainer = null;
    }
  });

  async function createIsolatedContainer(): Promise<AppCompositionContainer> {
    const sink = createMemoryLogSink();
    const logger = createLogger({ minLevel: 'warn', sink });
    const container = createAppContainer({
      logger,
      ephemeralSessionPointer: new InMemoryEphemeralSessionPointer(),
      dbOptions: {
        databaseName: `${PMS_DATABASE_NAME}_runtime_errors_${crypto.randomUUID()}`,
        indexedDB: new IDBFactory(),
        IDBKeyRange,
      },
    });
    await ensureDatabaseOpen(container.db);
    activeContainer = container;
    return container;
  }

  it('captura window.error e unhandledrejection com redação de segredos e remove listeners no unmount', async () => {
    const appContainer = await createIsolatedContainer();
    await appContainer.seedDemoOrganization();
    await appContainer.services.auth.enterDemoProfile({ role: 'ADMIN' });

    const view = render(
      <AppProviders container={appContainer}>
        <div>Conteúdo ativo</div>
      </AppProviders>,
    );

    const errorEvent = new ErrorEvent('error', {
      message: 'Falha de runtime Bearer tok-super-secret-123',
      error: new Error('Falha de runtime Bearer tok-super-secret-123 password=minha-senha'),
      lineno: 42,
      colno: 7,
    });
    window.dispatchEvent(errorEvent);

    const rejectionEvent = new Event('unhandledrejection') as PromiseRejectionEvent & {
      reason: unknown;
    };
    Object.defineProperty(rejectionEvent, 'reason', {
      configurable: true,
      value: new Error('Promise falhou token=abc-999-secret'),
    });
    window.dispatchEvent(rejectionEvent);

    await waitFor(async () => {
      const result = await appContainer.services.monitoring.listTechnicalLogs(
        DEMO_ADMIN_USER_ID,
        DEMO_ORG_ID,
        { includeGlobalScope: true },
        { page: 1, pageSize: 20 },
      );
      expect(
        result.items.some((entry) => entry.source === TECHNICAL_LOG_SOURCES.WINDOW_ERROR),
      ).toBe(true);
      expect(
        result.items.some((entry) => entry.source === TECHNICAL_LOG_SOURCES.UNHANDLED_REJECTION),
      ).toBe(true);

      const serialized = JSON.stringify(result.items);
      expect(serialized).not.toContain('tok-super-secret-123');
      expect(serialized).not.toContain('minha-senha');
      expect(serialized).not.toContain('abc-999-secret');
    });

    const recordSpy = vi.spyOn(appContainer.services.monitoring, 'recordTechnicalLog');
    view.unmount();

    window.dispatchEvent(new ErrorEvent('error', { message: 'Erro após unmount' }));
    expect(recordSpy).not.toHaveBeenCalled();
  });

  it('encaminha erros capturados pelo ErrorBoundary para MonitoringService com source ERROR_BOUNDARY', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const appContainer = await createIsolatedContainer();
    await appContainer.seedDemoOrganization();
    await appContainer.services.auth.enterDemoProfile({ role: 'ADMIN' });

    function CrashingComponent(): null {
      throw new Error('Falha simulada de renderização secret=nao-expor');
    }

    render(
      <AppProviders container={appContainer}>
        <CrashingComponent />
      </AppProviders>,
    );

    await waitFor(async () => {
      const result = await appContainer.services.monitoring.listTechnicalLogs(
        DEMO_ADMIN_USER_ID,
        DEMO_ORG_ID,
        {
          source: TECHNICAL_LOG_SOURCES.ERROR_BOUNDARY,
          includeGlobalScope: true,
        },
        { page: 1, pageSize: 20 },
      );
      expect(result.items.length).toBeGreaterThanOrEqual(1);
      expect(result.items[0]?.source).toBe(TECHNICAL_LOG_SOURCES.ERROR_BOUNDARY);
      expect(JSON.stringify(result.items)).not.toContain('nao-expor');
    });
  });
});
