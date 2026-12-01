import { http, type HttpHandler } from 'msw';
import type {
  PurgeMonitoringLogsInput,
  RecordTechnicalLogInput,
  TechnicalLogFilters,
  TechnicalLogLevel,
  TechnicalLogSource,
} from '@/modules/monitoring';
import { ValidationError } from '@/shared/errors';
import { HTTP_HEADERS } from '@/shared/http';
import {
  asCorrelationId,
  asIsoDateTime,
  asOrganizationId,
  assertSameOrganization,
  isIsoDateTime,
  isUuid,
  type IsoDateTime,
  type OrganizationId,
  type UserId,
} from '@/shared/kernel';
import type { AppServicesRegistry } from './container';

export interface Phase13MswHandlerContext {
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
  throw new ValidationError(`Query parameter "${fieldName}" must be "true" or "false".`, {
    details: { field: fieldName },
  });
}

function parsePositiveIntParam(raw: string | null, fallback: number, fieldName: string): number {
  if (raw === null || raw.trim().length === 0) {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new ValidationError(`Query parameter "${fieldName}" must be an integer >= 1.`, {
      details: { field: fieldName },
    });
  }
  return parsed;
}

function parseMonitoringFilters(url: URL): TechnicalLogFilters {
  const rawLevel = url.searchParams.get('level')?.trim();
  const rawSource = url.searchParams.get('source')?.trim();
  const rawSearchText =
    url.searchParams.get('searchText')?.trim() ??
    url.searchParams.get('search')?.trim() ??
    url.searchParams.get('q')?.trim();
  const includeGlobalScope = parseOptionalBooleanParam(
    url.searchParams.get('includeGlobalScope'),
    'includeGlobalScope',
  );
  const rawFrom =
    url.searchParams.get('fromOccurredAt')?.trim() ?? url.searchParams.get('start')?.trim();
  const rawTo = url.searchParams.get('toOccurredAt')?.trim() ?? url.searchParams.get('end')?.trim();

  if (rawFrom !== undefined && rawFrom.length > 0 && !isIsoDateTime(rawFrom)) {
    throw new ValidationError(
      'Query parameter "fromOccurredAt" must be a valid ISO-8601 datetime.',
      {
        details: { field: 'fromOccurredAt' },
      },
    );
  }
  if (rawTo !== undefined && rawTo.length > 0 && !isIsoDateTime(rawTo)) {
    throw new ValidationError('Query parameter "toOccurredAt" must be a valid ISO-8601 datetime.', {
      details: { field: 'toOccurredAt' },
    });
  }

  return {
    ...(rawLevel ? { level: rawLevel as TechnicalLogLevel } : {}),
    ...(rawSource ? { source: rawSource as TechnicalLogSource } : {}),
    ...(rawSearchText ? { searchText: rawSearchText } : {}),
    ...(includeGlobalScope !== undefined ? { includeGlobalScope } : {}),
    ...(rawFrom ? { fromOccurredAt: asIsoDateTime(rawFrom) } : {}),
    ...(rawTo ? { toOccurredAt: asIsoDateTime(rawTo) } : {}),
  };
}

export function createPhase13MswHandlers(ctx: Phase13MswHandlerContext): readonly HttpHandler[] {
  const { services, withSimulatedEndpoint, requireActorUserId, buildSuccessResponse } = ctx;

  return [
    // -------------------------------------------------------------------------
    // §16 Local Monitoring & Diagnostics
    // -------------------------------------------------------------------------
    http.get(
      '*/api/v1/organizations/:organizationId/monitoring/diagnostics',
      withSimulatedEndpoint(async ({ request, params, correlationId, now }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );

        const snapshot = await services.monitoring.getDiagnosticsSnapshot(
          actorUserId,
          organizationId,
        );
        return buildSuccessResponse(snapshot, correlationId, now, 200);
      }),
    ),

    http.get(
      '*/api/v1/organizations/:organizationId/monitoring/logs',
      withSimulatedEndpoint(async ({ request, params, correlationId, now }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const url = new URL(request.url);
        const filters = parseMonitoringFilters(url);
        const page = parsePositiveIntParam(url.searchParams.get('page'), 1, 'page');
        const pageSize = parsePositiveIntParam(url.searchParams.get('pageSize'), 20, 'pageSize');

        const logsPage = await services.monitoring.listTechnicalLogs(
          actorUserId,
          organizationId,
          filters,
          { page, pageSize },
        );
        return buildSuccessResponse(logsPage, correlationId, now, 200);
      }),
    ),

    http.post(
      '*/api/v1/organizations/:organizationId/monitoring/logs/purge-expired',
      withSimulatedEndpoint(async ({ request, params, correlationId, now, nextUuid }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const rawBody = (await request.json().catch(() => ({}))) as PurgeMonitoringLogsInput | null;
        if (rawBody !== null && typeof rawBody !== 'object') {
          throw new ValidationError('Invalid JSON body for monitoring logs purge.');
        }

        const result = await services.monitoring.purgeExpiredLogs(actorUserId, organizationId, {
          ...(rawBody ?? {}),
          correlationId: asCorrelationId(isUuid(correlationId) ? correlationId : nextUuid()),
        });
        return buildSuccessResponse(result, correlationId, now, 200);
      }),
    ),

    http.get(
      '*/api/v1/organizations/:organizationId/monitoring/export',
      withSimulatedEndpoint(async ({ request, params, correlationId, now, nextUuid }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const url = new URL(request.url);
        const filters = parseMonitoringFilters(url);

        const envelope = await services.monitoring.exportDiagnosticsJson(
          actorUserId,
          organizationId,
          {
            ...filters,
            correlationId: asCorrelationId(isUuid(correlationId) ? correlationId : nextUuid()),
          },
        );
        return buildSuccessResponse(envelope, correlationId, now, 200);
      }),
    ),

    http.post(
      '*/api/v1/monitoring/client-logs',
      withSimulatedEndpoint(async ({ request, correlationId, now, nextUuid }) => {
        const rawBody = (await request.json().catch(() => null)) as RecordTechnicalLogInput | null;
        if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
          throw new ValidationError('Invalid JSON body for client technical log.');
        }

        const headerOrgRaw = request.headers.get(HTTP_HEADERS.ORGANIZATION_ID)?.trim();
        let resolvedOrgId: OrganizationId | null | undefined = rawBody.organizationId;

        if (headerOrgRaw && headerOrgRaw.length > 0) {
          const headerOrgId = asOrganizationId(headerOrgRaw, HTTP_HEADERS.ORGANIZATION_ID);
          if (rawBody.organizationId !== undefined && rawBody.organizationId !== null) {
            const bodyOrgId = asOrganizationId(rawBody.organizationId, 'organizationId');
            assertSameOrganization(headerOrgId, bodyOrgId, 'MonitoringClientLog');
          }
          resolvedOrgId = headerOrgId;
        }

        const entry = await services.monitoring.recordTechnicalLog({
          ...rawBody,
          ...(resolvedOrgId !== undefined ? { organizationId: resolvedOrgId } : {}),
          correlationId:
            rawBody.correlationId ??
            asCorrelationId(isUuid(correlationId) ? correlationId : nextUuid()),
        });
        return buildSuccessResponse(entry, correlationId, now, 201);
      }),
    ),
  ];
}
