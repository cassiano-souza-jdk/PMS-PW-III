import { APP_ERROR_CODES, isAppError, type AppErrorCode } from '@/shared/errors';
import { getErrorMessageId, type MessageId } from '@/shared/i18n';
import type { DateRange, IsoDateTime } from '@/shared/kernel';
import {
  TECHNICAL_LOG_LEVELS,
  TECHNICAL_LOG_SOURCES,
  type MonitoringPersistenceMode,
  type MonitoringServiceWorkerStatus,
  type TechnicalLogLevel,
  type TechnicalLogSource,
} from '../application/contracts';

export const MONITORING_SELECT_CLASS_NAME =
  'flex min-h-[44px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';

export const MONITORING_LEVEL_LABEL_IDS: Readonly<Record<TechnicalLogLevel, MessageId>> = {
  [TECHNICAL_LOG_LEVELS.INFO]: 'monitoring.levels.INFO',
  [TECHNICAL_LOG_LEVELS.WARN]: 'monitoring.levels.WARN',
  [TECHNICAL_LOG_LEVELS.ERROR]: 'monitoring.levels.ERROR',
  [TECHNICAL_LOG_LEVELS.FATAL]: 'monitoring.levels.FATAL',
};

export const MONITORING_SOURCE_LABEL_IDS: Readonly<Record<TechnicalLogSource, MessageId>> = {
  [TECHNICAL_LOG_SOURCES.LOGGER]: 'monitoring.sources.LOGGER',
  [TECHNICAL_LOG_SOURCES.ERROR_BOUNDARY]: 'monitoring.sources.ERROR_BOUNDARY',
  [TECHNICAL_LOG_SOURCES.WINDOW_ERROR]: 'monitoring.sources.WINDOW_ERROR',
  [TECHNICAL_LOG_SOURCES.UNHANDLED_REJECTION]: 'monitoring.sources.UNHANDLED_REJECTION',
  [TECHNICAL_LOG_SOURCES.PERSISTENCE]: 'monitoring.sources.PERSISTENCE',
  [TECHNICAL_LOG_SOURCES.NETWORK]: 'monitoring.sources.NETWORK',
  [TECHNICAL_LOG_SOURCES.PWA]: 'monitoring.sources.PWA',
};

export const MONITORING_PERSISTENCE_MODE_LABEL_IDS: Readonly<
  Record<MonitoringPersistenceMode, MessageId>
> = {
  INDEXEDDB: 'monitoring.diagnostics.persistenceModes.INDEXEDDB',
  MEMORY_FALLBACK: 'monitoring.diagnostics.persistenceModes.MEMORY_FALLBACK',
};

export const MONITORING_SW_STATUS_LABEL_IDS: Readonly<
  Record<MonitoringServiceWorkerStatus, MessageId>
> = {
  UNSUPPORTED: 'monitoring.diagnostics.swStatuses.UNSUPPORTED',
  IDLE: 'monitoring.diagnostics.swStatuses.IDLE',
  REGISTERED: 'monitoring.diagnostics.swStatuses.REGISTERED',
  UPDATE_READY: 'monitoring.diagnostics.swStatuses.UPDATE_READY',
  BYPASSED_MSW: 'monitoring.diagnostics.swStatuses.BYPASSED_MSW',
};

export function formatMonitoringBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }
  const mb = kb / 1024;
  if (mb < 1024) {
    return `${mb.toFixed(2)} MB`;
  }
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export function parseMonitoringDateFilterRange(
  startDate: string,
  endDate: string,
): { readonly valid: true; readonly dateRange?: DateRange } | { readonly valid: false } {
  const trimmedStart = startDate.trim();
  const trimmedEnd = endDate.trim();

  if (trimmedStart.length === 0 && trimmedEnd.length === 0) {
    return { valid: true };
  }

  const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (
    (trimmedStart.length > 0 && !dateRegex.test(trimmedStart)) ||
    (trimmedEnd.length > 0 && !dateRegex.test(trimmedEnd))
  ) {
    return { valid: false };
  }

  const startIso = (
    trimmedStart.length > 0 ? `${trimmedStart}T00:00:00.000Z` : '1970-01-01T00:00:00.000Z'
  ) as IsoDateTime;
  const endIso = (
    trimmedEnd.length > 0 ? `${trimmedEnd}T23:59:59.999Z` : '9999-12-31T23:59:59.999Z'
  ) as IsoDateTime;

  if (Date.parse(startIso) > Date.parse(endIso)) {
    return { valid: false };
  }

  return {
    valid: true,
    dateRange: {
      start: startIso,
      end: endIso,
    },
  };
}

export function resolveMonitoringErrorMessageId(error: unknown): {
  readonly messageId: MessageId;
  readonly errorCode?: AppErrorCode;
} {
  if (isAppError(error)) {
    return {
      messageId: getErrorMessageId(error.code),
      errorCode: error.code,
    };
  }
  return {
    messageId: 'errors.UNEXPECTED_ERROR',
    errorCode: APP_ERROR_CODES.UNEXPECTED_ERROR,
  };
}
