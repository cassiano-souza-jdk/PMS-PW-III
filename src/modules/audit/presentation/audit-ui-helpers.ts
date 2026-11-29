import type { MessageId } from '@/shared/i18n';
import type { DateRange, IsoDateTime } from '@/shared/kernel';
import {
  AUDIT_CATEGORIES,
  AUDIT_EXPORT_FORMATS,
  AUDIT_RESULTS,
  AUDIT_VIEW_SCOPES,
  type AuditCategory,
  type AuditExportBlobResult,
  type AuditExportFormat,
  type AuditResult,
  type AuditViewScope,
} from '../application/contracts';

export const AUDIT_CONTROL_SELECT_CLASS_NAME =
  'flex min-h-[44px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';

export const AUDIT_VIEW_SCOPE_LABEL_IDS: Readonly<Record<AuditViewScope, MessageId>> = {
  [AUDIT_VIEW_SCOPES.ORGANIZATION]: 'audit.scope.ORGANIZATION',
  [AUDIT_VIEW_SCOPES.PROJECTS]: 'audit.scope.PROJECTS',
  [AUDIT_VIEW_SCOPES.RESTRICTED]: 'audit.scope.RESTRICTED',
};

export const AUDIT_CATEGORY_LABEL_IDS: Readonly<Record<AuditCategory, MessageId>> = {
  [AUDIT_CATEGORIES.AUTH]: 'audit.categories.AUTH',
  [AUDIT_CATEGORIES.ORGANIZATION]: 'audit.categories.ORGANIZATION',
  [AUDIT_CATEGORIES.PERMISSIONS]: 'audit.categories.PERMISSIONS',
  [AUDIT_CATEGORIES.PROJECT]: 'audit.categories.PROJECT',
  [AUDIT_CATEGORIES.KANBAN]: 'audit.categories.KANBAN',
  [AUDIT_CATEGORIES.TASK]: 'audit.categories.TASK',
  [AUDIT_CATEGORIES.FEEDBACK]: 'audit.categories.FEEDBACK',
  [AUDIT_CATEGORIES.BACKUP]: 'audit.categories.BACKUP',
  [AUDIT_CATEGORIES.EXPORT]: 'audit.categories.EXPORT',
  [AUDIT_CATEGORIES.DEMO_MAINTENANCE]: 'audit.categories.DEMO_MAINTENANCE',
  [AUDIT_CATEGORIES.SYSTEM]: 'audit.categories.SYSTEM',
};

export const AUDIT_RESULT_LABEL_IDS: Readonly<Record<AuditResult, MessageId>> = {
  [AUDIT_RESULTS.SUCCESS]: 'audit.results.SUCCESS',
  [AUDIT_RESULTS.DENIED]: 'audit.results.DENIED',
  [AUDIT_RESULTS.FAILURE]: 'audit.results.FAILURE',
};

export const AUDIT_EXPORT_BUTTON_IDS: Readonly<Record<AuditExportFormat, MessageId>> = {
  [AUDIT_EXPORT_FORMATS.CSV]: 'audit.export.format.CSV',
  [AUDIT_EXPORT_FORMATS.PDF]: 'audit.export.format.PDF',
  [AUDIT_EXPORT_FORMATS.JSON]: 'audit.export.format.JSON',
};

export function parseAuditDateFilterRange(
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

export function formatAuditJsonSnapshot(
  snapshot: Readonly<Record<string, unknown>> | undefined,
): string | null {
  if (snapshot === undefined || Object.keys(snapshot).length === 0) {
    return null;
  }
  return JSON.stringify(snapshot, null, 2);
}

export function triggerAuditBlobDownload(blobResult: AuditExportBlobResult): void {
  const objectUrl = URL.createObjectURL(blobResult.blob);
  try {
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = blobResult.metadata.fileName;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
