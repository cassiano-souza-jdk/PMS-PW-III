import { http, type HttpHandler } from 'msw';
import type {
  BackupExportEnvelope,
  BackupKind,
  BackupPreviewInput,
  CreateBackupInput,
  ImportOrganizationDataInput,
  RestoreBackupInput,
  RestoreDemoOrganizationInput,
} from '@/modules/backups';
import type { HelpCategory, HelpEntryType } from '@/modules/help';
import type { UpdateOrganizationSettingsServiceInput } from '@/modules/settings';
import type { TrashEntityType } from '@/modules/trash';
import { ValidationError } from '@/shared/errors';
import {
  asBackupId,
  asCorrelationId,
  asOrganizationId,
  asProjectId,
  isUuid,
  type IsoDateTime,
  type UserId,
} from '@/shared/kernel';
import type { AppServicesRegistry } from './container';

export interface Phase12MswHandlerContext {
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
  throw new ValidationError(`Query parameter "${fieldName}" must be "true" or "false".`);
}

function parseTrashEntityTypes(url: URL): readonly TrashEntityType[] | undefined {
  const rawAll = url.searchParams.getAll('entityTypes');
  if (rawAll.length === 0) {
    return undefined;
  }

  const parsed: TrashEntityType[] = [];
  for (const entry of rawAll) {
    for (const part of entry.split(',')) {
      const trimmed = part.trim();
      if (trimmed.length > 0) {
        parsed.push(trimmed as TrashEntityType);
      }
    }
  }
  return parsed.length > 0 ? parsed : undefined;
}

export function createPhase12MswHandlers(ctx: Phase12MswHandlerContext): readonly HttpHandler[] {
  const { services, withSimulatedEndpoint, requireActorUserId, buildSuccessResponse } = ctx;

  return [
    // -------------------------------------------------------------------------
    // §15.1 Backups, JSON Export/Import & Demo Maintenance
    // -------------------------------------------------------------------------
    http.get(
      '*/api/v1/organizations/:organizationId/backups/export',
      withSimulatedEndpoint(async ({ request, params, correlationId, now, nextUuid }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );

        const envelope = await services.backups.exportOrganizationBackup(
          actorUserId,
          organizationId,
          {
            correlationId: asCorrelationId(isUuid(correlationId) ? correlationId : nextUuid()),
          },
        );
        return buildSuccessResponse(envelope, correlationId, now, 200);
      }),
    ),

    http.post(
      '*/api/v1/organizations/:organizationId/backups/import/preview',
      withSimulatedEndpoint(async ({ request, params, correlationId, now }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const rawBody = (await request.json().catch(() => null)) as
          BackupPreviewInput | BackupExportEnvelope | null;
        if (!rawBody || typeof rawBody !== 'object') {
          throw new ValidationError('Invalid JSON body for backup import preview.');
        }

        const previewInput: BackupPreviewInput =
          'envelope' in rawBody ? rawBody : { envelope: rawBody as BackupExportEnvelope };

        const preview = await services.backups.previewBackupImport(
          actorUserId,
          organizationId,
          previewInput,
        );
        return buildSuccessResponse(preview, correlationId, now, 200);
      }),
    ),

    http.post(
      '*/api/v1/organizations/:organizationId/backups/import',
      withSimulatedEndpoint(async ({ request, params, correlationId, now, nextUuid }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const rawBody = (await request
          .json()
          .catch(() => null)) as ImportOrganizationDataInput | null;
        if (!rawBody || typeof rawBody !== 'object') {
          throw new ValidationError('Invalid JSON body for backup import.');
        }

        const imported = await services.backups.importOrganizationData(
          actorUserId,
          organizationId,
          {
            ...rawBody,
            correlationId: asCorrelationId(isUuid(correlationId) ? correlationId : nextUuid()),
          },
        );
        return buildSuccessResponse(imported, correlationId, now, 200);
      }),
    ),

    http.get(
      '*/api/v1/organizations/:organizationId/backups',
      withSimulatedEndpoint(async ({ request, params, correlationId, now }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const url = new URL(request.url);
        const rawKind = url.searchParams.get('kind')?.trim();

        const backups = await services.backups.listBackups(
          actorUserId,
          organizationId,
          rawKind ? (rawKind as BackupKind) : undefined,
        );
        return buildSuccessResponse(backups, correlationId, now, 200);
      }),
    ),

    http.post(
      '*/api/v1/organizations/:organizationId/backups',
      withSimulatedEndpoint(async ({ request, params, correlationId, now, nextUuid }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const rawBody = (await request.json().catch(() => ({}))) as CreateBackupInput | null;
        if (rawBody !== null && typeof rawBody !== 'object') {
          throw new ValidationError('Invalid JSON body for backup creation.');
        }

        const backup = await services.backups.createBackup(actorUserId, organizationId, {
          ...(rawBody ?? {}),
          correlationId: asCorrelationId(isUuid(correlationId) ? correlationId : nextUuid()),
        });
        return buildSuccessResponse(backup, correlationId, now, 201);
      }),
    ),

    http.get(
      '*/api/v1/organizations/:organizationId/backups/:backupId/preview',
      withSimulatedEndpoint(async ({ request, params, correlationId, now }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const backupId = asBackupId(String(params.backupId ?? ''), 'backupId');

        const preview = await services.backups.previewBackupRestore(
          actorUserId,
          organizationId,
          backupId,
        );
        return buildSuccessResponse(preview, correlationId, now, 200);
      }),
    ),

    http.post(
      '*/api/v1/organizations/:organizationId/backups/:backupId/restore',
      withSimulatedEndpoint(async ({ request, params, correlationId, now, nextUuid }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const backupId = asBackupId(String(params.backupId ?? ''), 'backupId');
        const rawBody = (await request.json().catch(() => ({}))) as RestoreBackupInput | null;
        if (rawBody !== null && typeof rawBody !== 'object') {
          throw new ValidationError('Invalid JSON body for backup restore.');
        }

        const result = await services.backups.restoreBackup(actorUserId, organizationId, backupId, {
          ...(rawBody ?? {}),
          correlationId: asCorrelationId(isUuid(correlationId) ? correlationId : nextUuid()),
        });
        return buildSuccessResponse(result, correlationId, now, 200);
      }),
    ),

    http.get(
      '*/api/v1/organizations/:organizationId/demo/maintenance-events',
      withSimulatedEndpoint(async ({ request, params, correlationId, now }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );

        const events = await services.backups.listDemoMaintenanceEvents(
          actorUserId,
          organizationId,
        );
        return buildSuccessResponse(events, correlationId, now, 200);
      }),
    ),

    http.post(
      '*/api/v1/organizations/:organizationId/demo/restore',
      withSimulatedEndpoint(async ({ request, params, correlationId, now, nextUuid }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const rawBody = (await request
          .json()
          .catch(() => ({}))) as RestoreDemoOrganizationInput | null;
        if (rawBody !== null && typeof rawBody !== 'object') {
          throw new ValidationError('Invalid JSON body for demo organization restore.');
        }

        const result = await services.backups.restoreDemoOrganization(actorUserId, organizationId, {
          ...(rawBody ?? {}),
          correlationId: asCorrelationId(isUuid(correlationId) ? correlationId : nextUuid()),
        });
        return buildSuccessResponse(result, correlationId, now, 200);
      }),
    ),

    // -------------------------------------------------------------------------
    // §15.2 Organization & Project Trash
    // -------------------------------------------------------------------------
    http.get(
      '*/api/v1/organizations/:organizationId/trash',
      withSimulatedEndpoint(async ({ request, params, correlationId, now }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const url = new URL(request.url);
        const entityTypes = parseTrashEntityTypes(url);
        const rawProjectId = url.searchParams.get('projectId')?.trim();
        const rawSearchText = url.searchParams.get('searchText')?.trim();

        const items = await services.trash.listTrashItems(actorUserId, organizationId, {
          ...(entityTypes !== undefined ? { entityTypes } : {}),
          ...(rawProjectId ? { projectId: asProjectId(rawProjectId, 'projectId') } : {}),
          ...(rawSearchText ? { searchText: rawSearchText } : {}),
        });
        return buildSuccessResponse(items, correlationId, now, 200);
      }),
    ),

    http.post(
      '*/api/v1/organizations/:organizationId/trash/:entityType/:entityId/restore',
      withSimulatedEndpoint(async ({ request, params, correlationId, now, nextUuid }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const entityType = String(params.entityType ?? '').trim() as TrashEntityType;
        const entityId = String(params.entityId ?? '').trim();
        const rawBody = (await request.json().catch(() => ({}))) as {
          readonly reason?: string;
        } | null;

        const restored = await services.trash.restoreTrashItem(actorUserId, organizationId, {
          entityType,
          entityId,
          ...(rawBody?.reason !== undefined ? { reason: rawBody.reason } : {}),
          correlationId: asCorrelationId(isUuid(correlationId) ? correlationId : nextUuid()),
        });
        return buildSuccessResponse(restored, correlationId, now, 200);
      }),
    ),

    http.delete(
      '*/api/v1/organizations/:organizationId/trash/:entityType/:entityId',
      withSimulatedEndpoint(async ({ request, params, correlationId, now, nextUuid }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const entityType = String(params.entityType ?? '').trim() as TrashEntityType;
        const entityId = String(params.entityId ?? '').trim();
        const url = new URL(request.url);
        const rawBody = (await request.json().catch(() => null)) as {
          readonly confirmedExplicitly?: boolean;
          readonly reason?: string;
        } | null;

        const confirmedQuery = parseOptionalBooleanParam(
          url.searchParams.get('confirmedExplicitly'),
          'confirmedExplicitly',
        );
        const confirmedExplicitly =
          rawBody?.confirmedExplicitly !== undefined ? rawBody.confirmedExplicitly : confirmedQuery;
        const reason = rawBody?.reason ?? url.searchParams.get('reason') ?? undefined;

        const purged = await services.trash.purgeTrashItem(actorUserId, organizationId, {
          entityType,
          entityId,
          ...(confirmedExplicitly !== undefined ? { confirmedExplicitly } : {}),
          ...(reason !== undefined ? { reason } : {}),
          correlationId: asCorrelationId(isUuid(correlationId) ? correlationId : nextUuid()),
        });
        return buildSuccessResponse(purged, correlationId, now, 200);
      }),
    ),

    // -------------------------------------------------------------------------
    // §15.3 Unified Organization Settings
    // -------------------------------------------------------------------------
    http.get(
      '*/api/v1/organizations/:organizationId/settings/effective-policy',
      withSimulatedEndpoint(async ({ request, params, correlationId, now }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );

        const policyConfig = await services.settings.getEffectivePolicyConfig(
          actorUserId,
          organizationId,
        );
        return buildSuccessResponse(policyConfig, correlationId, now, 200);
      }),
    ),

    http.get(
      '*/api/v1/organizations/:organizationId/settings',
      withSimulatedEndpoint(async ({ request, params, correlationId, now }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );

        const settings = await services.settings.getOrganizationSettings(
          actorUserId,
          organizationId,
        );
        return buildSuccessResponse(settings, correlationId, now, 200);
      }),
    ),

    http.patch(
      '*/api/v1/organizations/:organizationId/settings',
      withSimulatedEndpoint(async ({ request, params, correlationId, now, nextUuid }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const rawBody = (await request
          .json()
          .catch(() => null)) as UpdateOrganizationSettingsServiceInput | null;
        if (!rawBody || typeof rawBody !== 'object') {
          throw new ValidationError('Invalid JSON body for organization settings update.');
        }

        const updated = await services.settings.updateOrganizationSettings(
          actorUserId,
          organizationId,
          {
            ...rawBody,
            correlationId: asCorrelationId(isUuid(correlationId) ? correlationId : nextUuid()),
          },
        );
        return buildSuccessResponse(updated, correlationId, now, 200);
      }),
    ),

    // -------------------------------------------------------------------------
    // §15.4 Role-Adapted Onboarding
    // -------------------------------------------------------------------------
    http.get(
      '*/api/v1/organizations/:organizationId/onboarding',
      withSimulatedEndpoint(async ({ request, params, correlationId, now }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );

        const state = await services.onboarding.getOnboardingState(actorUserId, organizationId);
        return buildSuccessResponse(state, correlationId, now, 200);
      }),
    ),

    http.post(
      '*/api/v1/organizations/:organizationId/onboarding/steps/:stepId/complete',
      withSimulatedEndpoint(async ({ request, params, correlationId, now, nextUuid }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const stepId = String(params.stepId ?? '').trim();

        const state = await services.onboarding.completeStep(actorUserId, organizationId, {
          stepId,
          correlationId: asCorrelationId(isUuid(correlationId) ? correlationId : nextUuid()),
        });
        return buildSuccessResponse(state, correlationId, now, 200);
      }),
    ),

    http.post(
      '*/api/v1/organizations/:organizationId/onboarding/steps/:stepId/skip',
      withSimulatedEndpoint(async ({ request, params, correlationId, now, nextUuid }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const stepId = String(params.stepId ?? '').trim();

        const state = await services.onboarding.skipStep(actorUserId, organizationId, {
          stepId,
          correlationId: asCorrelationId(isUuid(correlationId) ? correlationId : nextUuid()),
        });
        return buildSuccessResponse(state, correlationId, now, 200);
      }),
    ),

    http.post(
      '*/api/v1/organizations/:organizationId/onboarding/dismiss',
      withSimulatedEndpoint(async ({ request, params, correlationId, now, nextUuid }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );

        const state = await services.onboarding.dismissOnboarding(actorUserId, organizationId, {
          correlationId: asCorrelationId(isUuid(correlationId) ? correlationId : nextUuid()),
        });
        return buildSuccessResponse(state, correlationId, now, 200);
      }),
    ),

    http.post(
      '*/api/v1/organizations/:organizationId/onboarding/reopen',
      withSimulatedEndpoint(async ({ request, params, correlationId, now, nextUuid }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );

        const state = await services.onboarding.reopenOnboarding(actorUserId, organizationId, {
          correlationId: asCorrelationId(isUuid(correlationId) ? correlationId : nextUuid()),
        });
        return buildSuccessResponse(state, correlationId, now, 200);
      }),
    ),

    // -------------------------------------------------------------------------
    // §15.5 Contextual Help Center
    // -------------------------------------------------------------------------
    http.get(
      '*/api/v1/organizations/:organizationId/help/catalog',
      withSimulatedEndpoint(async ({ request, params, correlationId, now }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const url = new URL(request.url);
        const rawType = url.searchParams.get('type')?.trim();
        const rawCategory = url.searchParams.get('category')?.trim();
        const rawModuleKey = url.searchParams.get('moduleKey')?.trim();
        const rawQuery = url.searchParams.get('query')?.trim() ?? url.searchParams.get('q')?.trim();

        const entries = await services.help.searchCatalog(actorUserId, organizationId, {
          ...(rawType ? { type: rawType as HelpEntryType } : {}),
          ...(rawCategory ? { category: rawCategory as HelpCategory } : {}),
          ...(rawModuleKey ? { moduleKey: rawModuleKey } : {}),
          ...(rawQuery ? { query: rawQuery } : {}),
        });
        return buildSuccessResponse(entries, correlationId, now, 200);
      }),
    ),

    http.get(
      '*/api/v1/organizations/:organizationId/help/tips',
      withSimulatedEndpoint(async ({ request, params, correlationId, now }) => {
        const actorUserId = requireActorUserId(request);
        const organizationId = asOrganizationId(
          String(params.organizationId ?? ''),
          'organizationId',
        );
        const url = new URL(request.url);
        const routePath = url.searchParams.get('routePath')?.trim() ?? '/';
        const rawModuleKey = url.searchParams.get('moduleKey')?.trim();

        const tips = await services.help.getContextualTips(actorUserId, organizationId, {
          routePath,
          ...(rawModuleKey ? { moduleKey: rawModuleKey } : {}),
        });
        return buildSuccessResponse(tips, correlationId, now, 200);
      }),
    ),
  ];
}
