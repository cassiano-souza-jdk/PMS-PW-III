import { z } from 'zod';
import {
  PERMISSION_CODES,
  assertAuthorized,
  evaluateAuthorization,
  type AuthorizationActor,
  type AuthorizationPolicyConfig,
} from '@/modules/authorization';
import { NotFoundError, ValidationError } from '@/shared/errors';
import {
  MEMBERSHIP_STATUSES,
  TRANSACTION_RESOURCES,
  asCorrelationId,
  asEntityId,
  asEventId,
  asIsoDate,
  asIsoDateTime,
  asOrganizationId,
  asUserId,
  createDomainEvent,
  isIsoDate,
  isUuid,
  type CorrelationId,
  type DomainEventPublisherPort,
  type IsoDateTime,
  type OrganizationId,
  type TransactionPort,
  type UserId,
} from '@/shared/kernel';
import { createLogger, type Logger } from '@/shared/logging';
import {
  applyValidatedOrganizationSettingsUpdate,
  createDefaultOrganizationSettings,
  type OrganizationSettings,
  type OrganizationSettingsUpdateInput,
} from '../../domain/organization-settings';
import type {
  SettingsActorProfileSnapshot,
  SettingsContextPort,
} from '../ports/settings-context.port';
import type { OrganizationSettingsRepositoryPort } from '../ports/settings-repository.port';
import { toAuthorizationPolicyConfig } from '../to-authorization-policy-config';

export interface UpdateOrganizationSettingsServiceInput extends OrganizationSettingsUpdateInput {
  readonly justification?: string;
  readonly correlationId?: CorrelationId;
}

export interface EffectiveAttachmentLimits {
  readonly maxAttachmentSizeBytes: number;
  readonly maxContextAttachmentsSizeBytes: number;
  readonly maxAttachmentsPerContext: number;
}

export interface SettingsServiceDependencies {
  readonly organizationSettings: OrganizationSettingsRepositoryPort;
  readonly context: SettingsContextPort;
  readonly transactionPort: TransactionPort;
  readonly eventBus: DomainEventPublisherPort;
  readonly logger?: Logger;
  readonly now?: () => IsoDateTime;
  readonly generateUuid?: () => string;
}

const calendarBreakIntervalSchema = z
  .object({
    startHour: z.number().int().min(0).max(23),
    endHour: z.number().int().min(1).max(24),
  })
  .strict();

const calendarPatchSchema = z
  .object({
    mode: z.enum(['CONTINUOUS', 'BUSINESS_HOURS']).optional(),
    workDaysOfWeekUtc: z.array(z.number().int().min(0).max(6)).optional(),
    workStartHourUtc: z.number().int().min(0).max(23).optional(),
    workEndHourUtc: z.number().int().min(1).max(24).optional(),
    breakIntervalsUtc: z.array(calendarBreakIntervalSchema).optional(),
    holidayDates: z
      .array(z.string().refine(isIsoDate, { message: 'Holiday date must be YYYY-MM-DD.' }))
      .optional(),
  })
  .strict();

const pendingPermissionDefaultsPatchSchema = z
  .object({
    commentEditWindowMinutes: z.number().int().min(0).optional(),
    maxAttachmentSizeBytes: z.number().int().min(1).optional(),
    maxContextAttachmentsSizeBytes: z.number().int().min(1).optional(),
    maxAttachmentsPerContext: z.number().int().min(1).max(50).optional(),
    allowMemberCreateTaskWithoutGrant: z.boolean().optional(),
    allowMemberChangePriorityOrDueDateWithoutGrant: z.boolean().optional(),
    allowFieldLevelTemporaryGrants: z.boolean().optional(),
    allowManagerViewIndividualProductivity: z.boolean().optional(),
    allowMemberManageSubtasksInAccessibleTask: z.boolean().optional(),
    allowMemberResolveOthersImpediment: z.boolean().optional(),
    trashRetentionDays: z.number().int().min(1).max(3650).nullable().optional(),
    requireReinforcedConfirmationForIrreversibleActions: z.boolean().optional(),
    allowMemberTrashAccess: z.boolean().optional(),
  })
  .strict();

const updateOrganizationSettingsSchema = z
  .object({
    calendar: calendarPatchSchema.optional(),
    feedbackManifestationWindowMs: z.number().int().min(1).optional(),
    feedbackContestWindowMs: z.number().int().min(1).optional(),
    invitationExpiryDays: z.number().int().min(1).max(365).optional(),
    pendingPermissionDefaults: pendingPermissionDefaultsPatchSchema.optional(),
    justification: z.string().trim().min(1).max(500).optional(),
    correlationId: z.string().uuid().optional(),
  })
  .strict();

function defaultNow(): IsoDateTime {
  return asIsoDateTime(new Date().toISOString());
}

function defaultGenerateUuid(): string {
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.randomUUID === 'function'
  ) {
    return globalThis.crypto.randomUUID();
  }
  return '00000000-0000-4000-8000-000000000001';
}

function parseWithZod<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  input: unknown,
  message: string,
): z.infer<TSchema> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ValidationError(message, {
      details: {
        issues: result.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    });
  }
  return result.data;
}

function toAuthorizationActor(
  actorUserId: UserId,
  profile: SettingsActorProfileSnapshot | null,
): AuthorizationActor {
  if (!profile) {
    return {
      isAuthenticated: true,
      userId: actorUserId,
    };
  }

  return {
    isAuthenticated: true,
    userId: actorUserId,
    organizationMembership: {
      organizationId: profile.organizationId,
      role: profile.role,
      status: profile.membershipStatus ?? MEMBERSHIP_STATUSES.ACTIVE,
    },
    managedProjectIds: profile.managedProjectIds,
    participatedProjectIds: profile.participatedProjectIds,
    managedTeamIds: profile.managedTeamIds,
    memberTeamIds: profile.memberTeamIds,
    grants: profile.grants,
    explicitDenies: profile.explicitDenies,
  };
}

export class SettingsService {
  private readonly deps: SettingsServiceDependencies;
  private readonly logger: Logger;
  private readonly now: () => IsoDateTime;
  private readonly nextUuid: () => string;

  constructor(deps: SettingsServiceDependencies) {
    this.deps = deps;
    this.logger = deps.logger ?? createLogger();
    this.now = deps.now ?? defaultNow;
    this.nextUuid = deps.generateUuid ?? defaultGenerateUuid;
  }

  private resolveCorrelationId(candidate?: string): CorrelationId {
    if (candidate !== undefined && isUuid(candidate)) {
      return asCorrelationId(candidate);
    }
    return asCorrelationId(this.nextUuid());
  }

  private async loadMemberEffectiveSettings(
    actorUserId: UserId,
    organizationId: OrganizationId,
  ): Promise<OrganizationSettings> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const now = this.now();

    const [profile, orgMetadata, persistedSettings] = await Promise.all([
      this.deps.context.getActorProfile(validatedOrgId, validatedActorId),
      this.deps.context.getOrganizationMetadata(validatedOrgId),
      this.deps.organizationSettings.findByOrganization(validatedOrgId),
    ]);

    if (!orgMetadata) {
      throw new NotFoundError(`Organization "${validatedOrgId}" was not found.`);
    }

    assertAuthorized({
      actor: toAuthorizationActor(validatedActorId, profile),
      action: PERMISSION_CODES.SEARCH_EXECUTE,
      resource: {
        kind: 'ORGANIZATION',
        id: asEntityId(validatedOrgId),
        exists: true,
        organizationId: validatedOrgId,
      },
      context: { now },
    });

    return persistedSettings ?? createDefaultOrganizationSettings(validatedOrgId, now);
  }

  async getEffectivePolicyConfig(
    actorUserId: UserId,
    organizationId: OrganizationId,
  ): Promise<AuthorizationPolicyConfig> {
    const settings = await this.loadMemberEffectiveSettings(actorUserId, organizationId);
    return Object.freeze(toAuthorizationPolicyConfig(settings));
  }

  async getEffectiveAttachmentLimits(
    actorUserId: UserId,
    organizationId: OrganizationId,
  ): Promise<EffectiveAttachmentLimits> {
    const settings = await this.loadMemberEffectiveSettings(actorUserId, organizationId);
    const defaults = settings.pendingPermissionDefaults;
    return Object.freeze({
      maxAttachmentSizeBytes: defaults.maxAttachmentSizeBytes,
      maxContextAttachmentsSizeBytes: defaults.maxContextAttachmentsSizeBytes,
      maxAttachmentsPerContext: defaults.maxAttachmentsPerContext,
    });
  }

  async getOrganizationSettings(
    actorUserId: UserId,
    organizationId: OrganizationId,
  ): Promise<OrganizationSettings> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const now = this.now();

    const [profile, orgMetadata, persistedSettings] = await Promise.all([
      this.deps.context.getActorProfile(validatedOrgId, validatedActorId),
      this.deps.context.getOrganizationMetadata(validatedOrgId),
      this.deps.organizationSettings.findByOrganization(validatedOrgId),
    ]);

    const actor = toAuthorizationActor(validatedActorId, profile);
    const resource = {
      kind: 'ORGANIZATION' as const,
      id: asEntityId(validatedOrgId),
      exists: orgMetadata !== null,
      organizationId: validatedOrgId,
    };

    const viewDecision = evaluateAuthorization({
      actor,
      action: PERMISSION_CODES.ORGANIZATION_VIEW,
      resource,
      context: { now },
    });

    if (!viewDecision.allowed) {
      assertAuthorized({
        actor,
        action: PERMISSION_CODES.ORGANIZATION_SETTINGS_MANAGE,
        resource,
        context: { now },
      });
    }

    return persistedSettings ?? createDefaultOrganizationSettings(validatedOrgId, now);
  }

  async updateOrganizationSettings(
    actorUserId: UserId,
    organizationId: OrganizationId,
    input: UpdateOrganizationSettingsServiceInput,
  ): Promise<OrganizationSettings> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const parsed = parseWithZod(
      updateOrganizationSettingsSchema,
      input,
      'Invalid organization settings update payload.',
    );
    const now = this.now();
    const correlationId = this.resolveCorrelationId(parsed.correlationId);

    const [profile, orgMetadata, persistedSettings] = await Promise.all([
      this.deps.context.getActorProfile(validatedOrgId, validatedActorId),
      this.deps.context.getOrganizationMetadata(validatedOrgId),
      this.deps.organizationSettings.findByOrganization(validatedOrgId),
    ]);

    const actor = toAuthorizationActor(validatedActorId, profile);
    assertAuthorized({
      actor,
      action: PERMISSION_CODES.ORGANIZATION_SETTINGS_MANAGE,
      resource: {
        kind: 'ORGANIZATION',
        id: asEntityId(validatedOrgId),
        exists: orgMetadata !== null,
        organizationId: validatedOrgId,
      },
      context: { now },
    });

    const current = persistedSettings ?? createDefaultOrganizationSettings(validatedOrgId, now);
    const normalizedPatch: OrganizationSettingsUpdateInput = {
      ...(parsed.calendar !== undefined
        ? {
            calendar: {
              ...(parsed.calendar.mode !== undefined ? { mode: parsed.calendar.mode } : {}),
              ...(parsed.calendar.workDaysOfWeekUtc !== undefined
                ? { workDaysOfWeekUtc: parsed.calendar.workDaysOfWeekUtc }
                : {}),
              ...(parsed.calendar.workStartHourUtc !== undefined
                ? { workStartHourUtc: parsed.calendar.workStartHourUtc }
                : {}),
              ...(parsed.calendar.workEndHourUtc !== undefined
                ? { workEndHourUtc: parsed.calendar.workEndHourUtc }
                : {}),
              ...(parsed.calendar.breakIntervalsUtc !== undefined
                ? { breakIntervalsUtc: parsed.calendar.breakIntervalsUtc }
                : {}),
              ...(parsed.calendar.holidayDates !== undefined
                ? { holidayDates: parsed.calendar.holidayDates.map((d) => asIsoDate(d)) }
                : {}),
            },
          }
        : {}),
      ...(parsed.feedbackManifestationWindowMs !== undefined
        ? { feedbackManifestationWindowMs: parsed.feedbackManifestationWindowMs }
        : {}),
      ...(parsed.feedbackContestWindowMs !== undefined
        ? { feedbackContestWindowMs: parsed.feedbackContestWindowMs }
        : {}),
      ...(parsed.invitationExpiryDays !== undefined
        ? { invitationExpiryDays: parsed.invitationExpiryDays }
        : {}),
      ...(parsed.pendingPermissionDefaults !== undefined
        ? { pendingPermissionDefaults: parsed.pendingPermissionDefaults }
        : {}),
    };

    const updated = applyValidatedOrganizationSettingsUpdate(current, normalizedPatch, now);

    await this.deps.transactionPort.run(
      [TRANSACTION_RESOURCES.ORGANIZATION_SETTINGS, TRANSACTION_RESOURCES.AUDIT_EVENTS],
      async () => {
        await this.deps.organizationSettings.save(updated);

        await this.deps.context.appendAuditEvent({
          organizationId: validatedOrgId,
          actorId: validatedActorId,
          occurredAt: now,
          eventType: 'organization.settings.updated',
          resourceType: 'OrganizationSettings',
          resourceId: validatedOrgId,
          before: {
            calendar: current.calendar,
            feedbackManifestationWindowMs: current.feedbackManifestationWindowMs,
            feedbackContestWindowMs: current.feedbackContestWindowMs,
            invitationExpiryDays: current.invitationExpiryDays,
            pendingPermissionDefaults: current.pendingPermissionDefaults,
          },
          after: {
            calendar: updated.calendar,
            feedbackManifestationWindowMs: updated.feedbackManifestationWindowMs,
            feedbackContestWindowMs: updated.feedbackContestWindowMs,
            invitationExpiryDays: updated.invitationExpiryDays,
            pendingPermissionDefaults: updated.pendingPermissionDefaults,
          },
          ...(parsed.justification !== undefined ? { justification: parsed.justification } : {}),
          result: 'SUCCESS',
          correlationId,
        });

        await this.deps.eventBus.publish(
          createDomainEvent({
            eventId: asEventId(this.nextUuid()),
            eventType: 'organization.settings.updated',
            occurredAt: now,
            organizationId: validatedOrgId,
            actorId: validatedActorId,
            correlationId,
            aggregateType: 'OrganizationSettings',
            aggregateId: validatedOrgId,
            payload: {
              organizationId: validatedOrgId,
              updatedAt: updated.updatedAt,
            },
          }),
        );
      },
    );

    this.logger.info('organization.settings.updated', {
      organizationId: validatedOrgId,
      actorId: validatedActorId,
    });

    return updated;
  }
}
