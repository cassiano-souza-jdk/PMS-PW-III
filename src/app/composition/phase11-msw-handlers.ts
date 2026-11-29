import { http, HttpResponse, type HttpHandler } from 'msw';
import type {
  AuditCategory,
  AuditQueryFilters,
  AuditResult,
  ExportAuditEventsInput,
} from '@/modules/audit';
import type {
  NotificationCategory,
  UpdateNotificationPreferencesInput,
} from '@/modules/notifications';
import type { ResolveSearchResultAccessInput, SearchEntityType } from '@/modules/search';
import { ValidationError } from '@/shared/errors';
import { HTTP_HEADERS } from '@/shared/http';
import {
  SYSTEM_ACTOR_ID,
  asAuditEventId,
  asCorrelationId,
  asIsoDateTime,
  asNotificationId,
  asOrganizationId,
  asProjectId,
  asUserId,
  isUuid,
  type IsoDateTime,
  type Priority,
  type UserId,
} from '@/shared/kernel';
import type { AppServicesRegistry } from './container';

export interface Phase11MswHandlerContext {
  readonly services: AppServicesRegistry;
  readonly withSimulatedEndpoint: (
    handler: (context: {
      readonly request: Request;
      readonly params: Readonly<Record<string, string | readonly string[] | undefined>>;
      readonly correlationId: string;
      readonly now: IsoDateTime;
      readonly nextUuid: () => string;
    }) => Promise<Response>,
  ) => ({
    request,
    params,
  }: {
    readonly request: Request;
    readonly params: Readonly<Record<string, string | readonly string[] | undefined>>;
  }) => Promise<Response>;
  readonly requireActorUserId: (request: Request) => UserId;
  readonly buildSuccessResponse: <TData>(
    data: TData,
    correlationId: string,
    timestamp: IsoDateTime,
    status?: number,
  ) => Response;
}

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function parseOptionalIntParam(raw: string | null, fieldName: string): number | undefined {
  if (raw === null) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed)) {
    throw new ValidationError(`Query parameter "${fieldName}" must be an integer.`);
  }
  return parsed;
}

function parseOptionalBooleanParam(raw: string | null, fieldName: string): boolean | undefined {
  if (raw === null) {
    return undefined;
  }
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length === 0) {
    return undefined;
  }
  if (trimmed === 'true') {
    return true;
  }
  if (trimmed === 'false') {
    return false;
  }
  throw new ValidationError(`Query parameter "${fieldName}" must be "true" or "false".`);
}

function parseAuditFiltersFromUrl(url: URL): AuditQueryFilters | undefined {
  const rawCategory = url.searchParams.get('category')?.trim();
  const rawResult = url.searchParams.get('result')?.trim();
  const rawProjectId = url.searchParams.get('projectId')?.trim();
  const rawActorId = url.searchParams.get('actorId')?.trim();
  const rawResourceType = url.searchParams.get('resourceType')?.trim();
  const rawEventType = url.searchParams.get('eventType')?.trim();
  const rawSearchText = url.searchParams.get('searchText')?.trim();
  const rawStart = url.searchParams.get('start')?.trim();
  const rawEnd = url.searchParams.get('end')?.trim();

  if (
    (rawStart !== undefined &&
      rawStart.length > 0 &&
      (rawEnd === undefined || rawEnd.length === 0)) ||
    (rawEnd !== undefined && rawEnd.length > 0 && (rawStart === undefined || rawStart.length === 0))
  ) {
    throw new ValidationError(
      'Both "start" and "end" query parameters are required for dateRange.',
    );
  }

  const hasAny =
    Boolean(rawCategory) ||
    Boolean(rawResult) ||
    Boolean(rawProjectId) ||
    Boolean(rawActorId) ||
    Boolean(rawResourceType) ||
    Boolean(rawEventType) ||
    Boolean(rawSearchText) ||
    (Boolean(rawStart) && Boolean(rawEnd));

  if (!hasAny) {
    return undefined;
  }

  return {
    ...(rawCategory ? { category: rawCategory as AuditCategory } : {}),
    ...(rawResult ? { result: rawResult as AuditResult } : {}),
    ...(rawProjectId ? { projectId: asProjectId(rawProjectId, 'projectId') } : {}),
    ...(rawActorId
      ? {
          actorId:
            rawActorId === SYSTEM_ACTOR_ID ? SYSTEM_ACTOR_ID : asUserId(rawActorId, 'actorId'),
        }
      : {}),
    ...(rawResourceType ? { resourceType: rawResourceType } : {}),
    ...(rawEventType ? { eventType: rawEventType } : {}),
    ...(rawSearchText ? { searchText: rawSearchText } : {}),
    ...(rawStart && rawEnd
      ? {
          dateRange: {
            start: asIsoDateTime(rawStart, 'start'),
            end: asIsoDateTime(rawEnd, 'end'),
          },
        }
      : {}),
  };
}

function parseSearchEntityTypes(url: URL): readonly SearchEntityType[] | undefined {
  const rawAll = url.searchParams.getAll('entityTypes');
  if (rawAll.length === 0) {
    return undefined;
  }

  const parsed: SearchEntityType[] = [];
  for (const entry of rawAll) {
    for (const part of entry.split(',')) {
      const trimmed = part.trim();
      if (trimmed.length > 0) {
        parsed.push(trimmed as SearchEntityType);
      }
    }
  }
  return parsed.length > 0 ? parsed : undefined;
}

export function createPhase11MswHandlers(ctx: Phase11MswHandlerContext): readonly HttpHandler[] {
  const { services, withSimulatedEndpoint, requireActorUserId, buildSuccessResponse } = ctx;

  const updatePreferencesHandler = withSimulatedEndpoint(
    async ({ request, params, correlationId, now }) => {
      const actorUserId = requireActorUserId(request);
      const organizationId = asOrganizationId(
        String(params.organizationId ?? ''),
        'organizationId',
      );
      const rawBody = (await request
        .json()
        .catch(() => null)) as UpdateNotificationPreferencesInput | null;
      if (!rawBody || typeof rawBody !== 'object') {
        throw new ValidationError('Invalid JSON body for notification preferences update.');
      }

      const updated = await services.notifications.updatePreferences(
        actorUserId,
        organizationId,
        rawBody,
      );
      return buildSuccessResponse(updated, correlationId, now, 200);
    },
  );

  return [
    // -------------------------------------------------------------------------
    // Phase 11 — Notifications, Audit Trail & Global Search (api-endpoints.md §14)
    // -------------------------------------------------------------------------
    http.get(
      '*/api/v1/organizations/:organizationId/notifications/unread-count',
      withSimulatedEndpoint(async ({ request, params, correlationId, now }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );

        const result = await services.notifications.getUnreadCount(actorUserId, organizationId);
        return buildSuccessResponse(result, correlationId, now, 200);
      }),
    ),

    http.get(
      '*/api/v1/organizations/:organizationId/notifications/preferences',
      withSimulatedEndpoint(async ({ request, params, correlationId, now }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );

        const preferences = await services.notifications.getPreferences(
          actorUserId,
          organizationId,
        );
        return buildSuccessResponse(preferences, correlationId, now, 200);
      }),
    ),

    http.put(
      '*/api/v1/organizations/:organizationId/notifications/preferences',
      updatePreferencesHandler,
    ),

    http.patch(
      '*/api/v1/organizations/:organizationId/notifications/preferences',
      updatePreferencesHandler,
    ),

    http.post(
      '*/api/v1/organizations/:organizationId/notifications/read-all',
      withSimulatedEndpoint(async ({ request, params, correlationId, now }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );

        const result = await services.notifications.markAllAsRead(actorUserId, organizationId);
        return buildSuccessResponse(result, correlationId, now, 200);
      }),
    ),

    http.get(
      '*/api/v1/organizations/:organizationId/notifications',
      withSimulatedEndpoint(async ({ request, params, correlationId, now }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const url = new URL(request.url);
        const page = parseOptionalIntParam(url.searchParams.get('page'), 'page');
        const pageSize = parseOptionalIntParam(url.searchParams.get('pageSize'), 'pageSize');
        const unreadOnly = parseOptionalBooleanParam(
          url.searchParams.get('unreadOnly'),
          'unreadOnly',
        );
        const rawCategory = url.searchParams.get('category')?.trim();
        const rawPriority = url.searchParams.get('priority')?.trim();

        const result = await services.notifications.listNotifications(actorUserId, organizationId, {
          ...(page !== undefined ? { page } : {}),
          ...(pageSize !== undefined ? { pageSize } : {}),
          ...(unreadOnly !== undefined ? { unreadOnly } : {}),
          ...(rawCategory ? { category: rawCategory as NotificationCategory } : {}),
          ...(rawPriority ? { priority: rawPriority as Priority } : {}),
        });
        return buildSuccessResponse(result, correlationId, now, 200);
      }),
    ),

    http.post(
      '*/api/v1/organizations/:organizationId/notifications/:notificationId/read',
      withSimulatedEndpoint(async ({ request, params, correlationId, now }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const notificationId = asNotificationId(
          String(params.notificationId ?? ''),
          'notificationId',
        );

        const updated = await services.notifications.markAsRead(
          actorUserId,
          organizationId,
          notificationId,
        );
        return buildSuccessResponse(updated, correlationId, now, 200);
      }),
    ),

    http.post(
      '*/api/v1/organizations/:organizationId/notifications/:notificationId/open',
      withSimulatedEndpoint(async ({ request, params, correlationId, now }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const notificationId = asNotificationId(
          String(params.notificationId ?? ''),
          'notificationId',
        );

        const result = await services.notifications.openNotification(
          actorUserId,
          organizationId,
          notificationId,
        );
        return buildSuccessResponse(result, correlationId, now, 200);
      }),
    ),

    // Audit Trail (migrated from legacy handler + detail + export)
    http.get(
      '*/api/v1/organizations/:organizationId/audit-events',
      withSimulatedEndpoint(async ({ request, params, correlationId, now, nextUuid }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const url = new URL(request.url);
        const page = parseOptionalIntParam(url.searchParams.get('page'), 'page');
        const pageSize = parseOptionalIntParam(url.searchParams.get('pageSize'), 'pageSize');
        const filters = parseAuditFiltersFromUrl(url);

        const result = await services.audit.listAuditEvents(actorUserId, organizationId, {
          ...(page !== undefined ? { page } : {}),
          ...(pageSize !== undefined ? { pageSize } : {}),
          ...(filters !== undefined ? { filters } : {}),
          correlationId: asCorrelationId(isUuid(correlationId) ? correlationId : nextUuid()),
        });
        return buildSuccessResponse(result, correlationId, now, 200);
      }),
    ),

    http.get(
      '*/api/v1/organizations/:organizationId/audit-events/:auditEventId',
      withSimulatedEndpoint(async ({ request, params, correlationId, now }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const auditEventId = asAuditEventId(String(params.auditEventId ?? ''), 'auditEventId');

        const detail = await services.audit.getAuditEventDetail(
          actorUserId,
          organizationId,
          auditEventId,
        );
        return buildSuccessResponse(detail, correlationId, now, 200);
      }),
    ),

    http.post(
      '*/api/v1/organizations/:organizationId/audit-events/export',
      withSimulatedEndpoint(async ({ request, params, correlationId, nextUuid }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const rawBody = (await request.json().catch(() => null)) as ExportAuditEventsInput | null;
        if (!rawBody || typeof rawBody !== 'object') {
          throw new ValidationError('Invalid JSON body for audit export.');
        }

        const exported = await services.audit.exportAuditEvents(actorUserId, organizationId, {
          ...rawBody,
          correlationId: asCorrelationId(isUuid(correlationId) ? correlationId : nextUuid()),
        });

        return HttpResponse.arrayBuffer(toExactArrayBuffer(exported.bytes), {
          status: 200,
          headers: {
            'content-type': exported.mimeType,
            'content-disposition': `attachment; filename="${exported.fileName}"`,
            [HTTP_HEADERS.CORRELATION_ID]: correlationId,
          },
        });
      }),
    ),

    // Global Cross-Entity Search
    http.get(
      '*/api/v1/organizations/:organizationId/search',
      withSimulatedEndpoint(async ({ request, params, correlationId, now }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const url = new URL(request.url);
        const term = url.searchParams.get('term') ?? url.searchParams.get('q') ?? '';
        const entityTypes = parseSearchEntityTypes(url);
        const rawProjectId = url.searchParams.get('projectId')?.trim();
        const includeArchived = parseOptionalBooleanParam(
          url.searchParams.get('includeArchived'),
          'includeArchived',
        );
        const limitPerType = parseOptionalIntParam(
          url.searchParams.get('limitPerType'),
          'limitPerType',
        );

        const result = await services.search.search(actorUserId, organizationId, {
          term,
          ...(entityTypes !== undefined ? { entityTypes } : {}),
          ...(rawProjectId ? { projectId: asProjectId(rawProjectId, 'projectId') } : {}),
          ...(includeArchived !== undefined ? { includeArchived } : {}),
          ...(limitPerType !== undefined ? { limitPerType } : {}),
        });
        return buildSuccessResponse(result, correlationId, now, 200);
      }),
    ),

    http.post(
      '*/api/v1/organizations/:organizationId/search/resolve',
      withSimulatedEndpoint(async ({ request, params, correlationId, now }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const rawBody = (await request
          .json()
          .catch(() => null)) as ResolveSearchResultAccessInput | null;
        if (!rawBody || typeof rawBody !== 'object') {
          throw new ValidationError('Invalid JSON body for search result resolution.');
        }

        const resolution = await services.search.resolveSearchResultAccess(
          actorUserId,
          organizationId,
          rawBody,
        );
        return buildSuccessResponse(resolution, correlationId, now, 200);
      }),
    ),
  ];
}
