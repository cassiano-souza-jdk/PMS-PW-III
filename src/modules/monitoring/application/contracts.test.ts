import { afterEach, describe, expect, it, vi } from 'vitest';
import { asIsoDateTime, asOrganizationId } from '@/shared/kernel';
import {
  asTechnicalLogId,
  createMonitoringExportBlobResult,
  TECHNICAL_LOG_LEVELS,
  TECHNICAL_LOG_SOURCES,
  toTechnicalLogFilters,
  triggerMonitoringExportDownload,
  type TechnicalLogExportEnvelope,
} from '../index';

describe('monitoring application contracts', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('projeta filtros de formulário com dateRange e searchText normalizado', () => {
    const filters = toTechnicalLogFilters({
      level: TECHNICAL_LOG_LEVELS.ERROR,
      source: TECHNICAL_LOG_SOURCES.WINDOW_ERROR,
      searchText: '  timeout  ',
      includeGlobalScope: true,
      dateRange: {
        start: asIsoDateTime('2026-12-01T00:00:00.000Z'),
        end: asIsoDateTime('2026-12-01T23:59:59.999Z'),
      },
    });

    expect(filters).toEqual({
      level: TECHNICAL_LOG_LEVELS.ERROR,
      source: TECHNICAL_LOG_SOURCES.WINDOW_ERROR,
      searchText: 'timeout',
      includeGlobalScope: true,
      fromOccurredAt: '2026-12-01T00:00:00.000Z',
      toOccurredAt: '2026-12-01T23:59:59.999Z',
    });
  });

  it('gera Blob JSON de diagnóstico e revoga ObjectURL ao acionar download', async () => {
    const orgId = asOrganizationId('11111111-1111-4111-8111-111111111111');
    const envelope: TechnicalLogExportEnvelope = {
      formatVersion: '1.0.0',
      exportedAt: asIsoDateTime('2026-12-01T12:00:00.000Z'),
      organizationId: orgId,
      includeGlobalScope: true,
      retentionDays: 30,
      totalLogs: 1,
      diagnostics: {
        appVersion: '0.1.0',
        environment: 'test',
        databaseName: 'pms_monitoring_db',
        schemaVersion: 2,
        isOnline: true,
        pwaSupported: true,
        serviceWorkerStatus: 'REGISTERED',
        mswActive: false,
        persistenceMode: 'INDEXEDDB',
        storageEstimate: { usageBytes: 1024, quotaBytes: 4096 },
        totalLogsInScope: 1,
        globalLogsCount: 0,
        retentionDays: 30,
        maxRecords: 2000,
        capturedAt: asIsoDateTime('2026-12-01T12:00:00.000Z'),
      },
      logs: [
        {
          id: asTechnicalLogId('22222222-2222-4222-8222-222222222222'),
          organizationScopeKey: orgId,
          organizationId: orgId,
          level: TECHNICAL_LOG_LEVELS.ERROR,
          source: TECHNICAL_LOG_SOURCES.PWA,
          message: 'Falha simulada',
          occurredAt: asIsoDateTime('2026-12-01T11:59:00.000Z'),
          expiresAt: asIsoDateTime('2026-12-31T11:59:00.000Z'),
        },
      ],
    };

    const blobResult = createMonitoringExportBlobResult(envelope, 'acme corp');
    expect(blobResult.metadata.fileName).toBe(
      'pms-monitoring-diagnostics-acme-corp-2026-12-01.json',
    );
    expect(blobResult.metadata.totalLogs).toBe(1);
    expect(blobResult.blob.type).toBe('application/json;charset=utf-8');
    expect(await blobResult.blob.text()).toContain('Falha simulada');

    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    const createSpy = vi.fn(() => 'blob:pms-monitoring-test');
    const revokeSpy = vi.fn();
    URL.createObjectURL = createSpy;
    URL.revokeObjectURL = revokeSpy;
    try {
      triggerMonitoringExportDownload(blobResult);
      expect(createSpy).toHaveBeenCalledWith(blobResult.blob);
      expect(revokeSpy).toHaveBeenCalledWith('blob:pms-monitoring-test');
    } finally {
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
    }
  });
});
