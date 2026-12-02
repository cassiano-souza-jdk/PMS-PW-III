import { z } from 'zod';
import {
  PERMISSION_CODES,
  assertAuthorized,
  type AuthorizationActor,
} from '@/modules/authorization';
import { ValidationError } from '@/shared/errors';
import {
  asCorrelationId,
  asEntityId,
  asIsoDateTime,
  asOrganizationId,
  asUserId,
  assertActiveOrganizationMembership,
  assertValidPaginationParams,
  isIsoDateTime,
  isUuid,
  type CorrelationId,
  type IsoDateTime,
  type OrganizationId,
  type PaginatedResult,
  type PaginationParams,
  type UserId,
} from '@/shared/kernel';
import { REDACTED_VALUE, redactSensitiveData } from '@/shared/logging';
import {
  GLOBAL_MONITORING_SCOPE_KEY,
  MAX_TECHNICAL_LOG_RECORDS,
  MONITORING_DATABASE_NAME,
  MONITORING_EXPORT_FORMAT_VERSION,
  TECHNICAL_LOG_LEVELS,
  TECHNICAL_LOG_RETENTION_DAYS,
  TECHNICAL_LOG_SOURCES,
  asTechnicalLogId,
  assertValidMonitoringQueryFilters,
  computeLogExpiresAt,
  resolveOrganizationScopeKey,
  sanitizeInlineSecrets,
  truncateSafeText,
  type MonitoringDiagnosticsSnapshot,
  type MonitoringPersistenceMode,
  type TechnicalLogEntry,
  type TechnicalLogExportEnvelope,
  type TechnicalLogFilters,
  type TechnicalLogId,
  type TechnicalLogLevel,
  type TechnicalLogSource,
} from '../../domain/monitoring';
import type {
  MonitoringActorProfileSnapshot,
  MonitoringContextPort,
} from '../ports/monitoring-context.port';
import type { TechnicalLogRepositoryPort } from '../ports/monitoring-repository.port';

const MAX_LOG_PAGE_SIZE = 100;
const MAX_SAFE_TEXT_LENGTH = 500;

const technicalLogLevelSchema = z.enum([
  TECHNICAL_LOG_LEVELS.INFO,
  TECHNICAL_LOG_LEVELS.WARN,
  TECHNICAL_LOG_LEVELS.ERROR,
  TECHNICAL_LOG_LEVELS.FATAL,
]);

const technicalLogSourceSchema = z.enum([
  TECHNICAL_LOG_SOURCES.LOGGER,
  TECHNICAL_LOG_SOURCES.ERROR_BOUNDARY,
  TECHNICAL_LOG_SOURCES.WINDOW_ERROR,
  TECHNICAL_LOG_SOURCES.UNHANDLED_REJECTION,
  TECHNICAL_LOG_SOURCES.PERSISTENCE,
  TECHNICAL_LOG_SOURCES.NETWORK,
  TECHNICAL_LOG_SOURCES.PWA,
]);

const recordTechnicalLogSchema = z
  .object({
    id: z.string().uuid().optional(),
    organizationId: z.string().uuid().nullable().optional(),
    level: technicalLogLevelSchema,
    source: technicalLogSourceSchema,
    message: z.string().trim().min(1),
    occurredAt: z
      .string()
      .refine(isIsoDateTime, { message: 'occurredAt must be a valid ISO-8601 datetime.' })
      .optional(),
    correlationId: z.string().uuid().optional(),
    routePath: z.string().trim().min(1).max(300).optional(),
    errorName: z.string().trim().min(1).max(160).optional(),
    stackSummary: z.string().trim().min(1).optional(),
    context: z.record(z.unknown()).optional(),
  })
  .strict();

const purgeLogsInputSchema = z
  .object({
    purgeOrganizationScope: z.boolean().optional(),
    includeGlobalScope: z.boolean().optional(),
    correlationId: z.string().uuid().optional(),
  })
  .strict();

const exportDiagnosticsInputSchema = z
  .object({
    level: technicalLogLevelSchema.optional(),
    source: technicalLogSourceSchema.optional(),
    searchText: z.string().max(200).optional(),
    includeGlobalScope: z.boolean().optional(),
    fromOccurredAt: z.string().optional(),
    toOccurredAt: z.string().optional(),
    correlationId: z.string().uuid().optional(),
  })
  .strict();

export interface RecordTechnicalLogInput {
  readonly id?: TechnicalLogId;
  readonly organizationId?: OrganizationId | null;
  readonly level: TechnicalLogLevel;
  readonly source: TechnicalLogSource;
  readonly message: string;
  readonly occurredAt?: IsoDateTime;
  readonly correlationId?: CorrelationId;
  readonly routePath?: string;
  readonly errorName?: string;
  readonly stackSummary?: string;
  readonly context?: Readonly<Record<string, unknown>>;
}

export interface PurgeMonitoringLogsInput {
  readonly purgeOrganizationScope?: boolean;
  readonly includeGlobalScope?: boolean;
  readonly correlationId?: CorrelationId;
}

export interface PurgeMonitoringLogsResult {
  readonly expiredDeletedCount: number;
  readonly organizationDeletedCount: number;
  readonly globalDeletedCount: number;
  readonly totalDeletedCount: number;
  readonly purgedAt: IsoDateTime;
  readonly persistenceMode: MonitoringPersistenceMode;
}

export interface ExportDiagnosticsInput extends TechnicalLogFilters {
  readonly correlationId?: CorrelationId;
}

export interface MonitoringServiceDependencies {
  readonly technicalLogs: TechnicalLogRepositoryPort;
  readonly context: MonitoringContextPort;
  readonly now?: () => IsoDateTime;
  readonly generateUuid?: () => string;
}

function defaultNowIso(): IsoDateTime {
  return asIsoDateTime(new Date().toISOString());
}

function defaultUuidGenerator(): string {
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.randomUUID === 'function'
  ) {
    return globalThis.crypto.randomUUID();
  }
  return '00000000-0000-4000-8000-000000000001';
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function redactContextRecord(
  context: Readonly<Record<string, unknown>> | undefined,
): Readonly<Record<string, unknown>> | undefined {
  if (context === undefined) {
    return undefined;
  }
  const redacted = redactSensitiveData(context);
  return isPlainRecord(redacted) ? Object.freeze(redacted) : Object.freeze({});
}

function sanitizeEntryForOutput(entry: TechnicalLogEntry): TechnicalLogEntry {
  const sanitizedContext = redactContextRecord(entry.context);
  return Object.freeze({
    ...entry,
    message: truncateSafeText(
      sanitizeInlineSecrets(entry.message, REDACTED_VALUE),
      MAX_SAFE_TEXT_LENGTH,
    ),
    ...(entry.stackSummary !== undefined
      ? {
          stackSummary: truncateSafeText(
            sanitizeInlineSecrets(entry.stackSummary, REDACTED_VALUE),
            MAX_SAFE_TEXT_LENGTH,
          ),
        }
      : {}),
    ...(sanitizedContext !== undefined ? { context: sanitizedContext } : {}),
  });
}

function isQuotaErrorLike(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const name = 'name' in error ? (error as { readonly name?: unknown }).name : undefined;
  if (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    name === 'MissingAPIError'
  ) {
    return true;
  }
  const details =
    'details' in error && isPlainRecord((error as { readonly details?: unknown }).details)
      ? (error as { readonly details: Record<string, unknown> }).details
      : undefined;
  if (details?.reason === 'STORAGE_QUOTA_EXCEEDED') {
    return true;
  }
  const message =
    'message' in error ? (error as { readonly message?: unknown }).message : undefined;
  if (typeof message === 'string') {
    const normalized = message.toLowerCase();
    return (
      normalized.includes('quotaexceedederror') ||
      normalized.includes('ns_error_dom_quota_reached') ||
      normalized.includes('quota has been exceeded')
    );
  }
  return false;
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
  profile: MonitoringActorProfileSnapshot,
): AuthorizationActor {
  return {
    isAuthenticated: true,
    userId: actorUserId,
    organizationMembership: {
      organizationId: profile.organizationId,
      role: profile.role,
      status: profile.membershipStatus,
    },
    managedProjectIds: profile.managedProjectIds,
    participatedProjectIds: profile.participatedProjectIds,
    managedTeamIds: profile.managedTeamIds,
    memberTeamIds: profile.memberTeamIds,
    grants: profile.grants,
    explicitDenies: profile.explicitDenies,
  };
}

/**
 * Local technical monitoring and diagnostics application service (ADR-0017 DN-02, DN-03, DN-04).
 *
 * Enforces `ORGANIZATION_SETTINGS_MANAGE` (`ADMIN` exclusive) + active membership for all
 * administrative queries, purges, and exports, while preserving strict multi-organization isolation.
 */
export class MonitoringService {
  private readonly deps: MonitoringServiceDependencies;
  private readonly now: () => IsoDateTime;
  private readonly nextUuid: () => string;

  constructor(deps: MonitoringServiceDependencies) {
    this.deps = deps;
    this.now = deps.now ?? defaultNowIso;
    this.nextUuid = deps.generateUuid ?? defaultUuidGenerator;
  }

  private resolveCorrelationId(candidate?: string): CorrelationId {
    if (candidate !== undefined && isUuid(candidate)) {
      return asCorrelationId(candidate);
    }
    return asCorrelationId(this.nextUuid());
  }

  private async authorizeAdminAccess(
    actorUserId: UserId,
    organizationId: OrganizationId,
    now: IsoDateTime,
  ): Promise<{ readonly actorId: UserId; readonly organizationId: OrganizationId }> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');

    const [profile, orgExists] = await Promise.all([
      this.deps.context.getActorProfile(validatedOrgId, validatedActorId),
      this.deps.context.organizationExists(validatedOrgId),
    ]);

    const activeProfile = assertActiveOrganizationMembership({
      organizationExists: orgExists,
      organizationId: validatedOrgId,
      profile,
    });

    assertAuthorized({
      actor: toAuthorizationActor(validatedActorId, activeProfile),
      action: PERMISSION_CODES.ORGANIZATION_SETTINGS_MANAGE,
      resource: {
        kind: 'ORGANIZATION',
        id: asEntityId(validatedOrgId),
        exists: orgExists,
        organizationId: validatedOrgId,
      },
      context: { now },
    });

    return { actorId: validatedActorId, organizationId: validatedOrgId };
  }

  private async buildDiagnosticsSnapshot(
    organizationId: OrganizationId,
    capturedAt: IsoDateTime,
  ): Promise<MonitoringDiagnosticsSnapshot> {
    const [runtimeEnv, totalLogsInScope, globalLogsCount] = await Promise.all([
      this.deps.context.getRuntimeEnvironment(),
      this.deps.technicalLogs.countByScope(organizationId),
      this.deps.technicalLogs.countByScope(GLOBAL_MONITORING_SCOPE_KEY),
    ]);

    return Object.freeze({
      appVersion: runtimeEnv.appVersion,
      environment: runtimeEnv.environment,
      databaseName: MONITORING_DATABASE_NAME,
      schemaVersion: runtimeEnv.schemaVersion,
      isOnline: runtimeEnv.isOnline,
      pwaSupported: runtimeEnv.pwaSupported,
      serviceWorkerStatus: runtimeEnv.serviceWorkerStatus,
      mswActive: runtimeEnv.mswActive,
      persistenceMode: this.deps.technicalLogs.getPersistenceMode(),
      storageEstimate: Object.freeze({ ...runtimeEnv.storageEstimate }),
      totalLogsInScope,
      globalLogsCount,
      retentionDays: TECHNICAL_LOG_RETENTION_DAYS,
      maxRecords: MAX_TECHNICAL_LOG_RECORDS,
      capturedAt,
    });
  }

  async recordTechnicalLog(input: RecordTechnicalLogInput): Promise<TechnicalLogEntry> {
    const parsed = parseWithZod(recordTechnicalLogSchema, input, 'Invalid technical log payload.');

    const occurredAt =
      parsed.occurredAt !== undefined ? asIsoDateTime(parsed.occurredAt) : this.now();
    const expiresAt = computeLogExpiresAt(occurredAt);
    const resolvedOrgId =
      parsed.organizationId !== undefined && parsed.organizationId !== null
        ? asOrganizationId(parsed.organizationId, 'organizationId')
        : undefined;
    const organizationScopeKey = resolveOrganizationScopeKey(resolvedOrgId);
    const safeContext = redactContextRecord(parsed.context);

    const entry: TechnicalLogEntry = Object.freeze({
      id: parsed.id !== undefined ? asTechnicalLogId(parsed.id) : asTechnicalLogId(this.nextUuid()),
      organizationScopeKey,
      ...(resolvedOrgId !== undefined ? { organizationId: resolvedOrgId } : {}),
      level: parsed.level,
      source: parsed.source,
      message: truncateSafeText(
        sanitizeInlineSecrets(parsed.message, REDACTED_VALUE),
        MAX_SAFE_TEXT_LENGTH,
      ),
      occurredAt,
      expiresAt,
      ...(parsed.correlationId !== undefined
        ? { correlationId: asCorrelationId(parsed.correlationId) }
        : {}),
      ...(parsed.routePath !== undefined ? { routePath: parsed.routePath } : {}),
      ...(parsed.errorName !== undefined ? { errorName: parsed.errorName } : {}),
      ...(parsed.stackSummary !== undefined
        ? {
            stackSummary: truncateSafeText(
              sanitizeInlineSecrets(parsed.stackSummary, REDACTED_VALUE),
              MAX_SAFE_TEXT_LENGTH,
            ),
          }
        : {}),
      ...(safeContext !== undefined ? { context: safeContext } : {}),
    });

    try {
      await this.deps.technicalLogs.append(entry);
      await this.deps.technicalLogs.trimOverflow(MAX_TECHNICAL_LOG_RECORDS);
    } catch (error: unknown) {
      if (!isQuotaErrorLike(error)) {
        throw error;
      }
    }

    return entry;
  }

  async listTechnicalLogs(
    actorUserId: UserId,
    organizationId: OrganizationId,
    filters: TechnicalLogFilters = {},
    pagination: PaginationParams = { page: 1, pageSize: 20 },
  ): Promise<PaginatedResult<TechnicalLogEntry>> {
    const now = this.now();
    const { organizationId: validatedOrgId } = await this.authorizeAdminAccess(
      actorUserId,
      organizationId,
      now,
    );

    const validatedFilters = assertValidMonitoringQueryFilters(filters);
    assertValidPaginationParams(pagination);
    if (pagination.pageSize > MAX_LOG_PAGE_SIZE) {
      throw new ValidationError(`Pagination "pageSize" must not exceed ${MAX_LOG_PAGE_SIZE}.`, {
        details: { field: 'pageSize', maxPageSize: MAX_LOG_PAGE_SIZE },
      });
    }

    const scopeKeys =
      validatedFilters.includeGlobalScope === true
        ? [validatedOrgId, GLOBAL_MONITORING_SCOPE_KEY]
        : [validatedOrgId];

    const pageResult = await this.deps.technicalLogs.listByScope(
      scopeKeys,
      validatedFilters,
      pagination,
    );

    return Object.freeze({
      ...pageResult,
      items: Object.freeze(pageResult.items.map(sanitizeEntryForOutput)),
    });
  }

  async getDiagnosticsSnapshot(
    actorUserId: UserId,
    organizationId: OrganizationId,
  ): Promise<MonitoringDiagnosticsSnapshot> {
    const now = this.now();
    const { organizationId: validatedOrgId } = await this.authorizeAdminAccess(
      actorUserId,
      organizationId,
      now,
    );

    return this.buildDiagnosticsSnapshot(validatedOrgId, now);
  }

  async purgeExpiredLogs(
    actorUserId: UserId,
    organizationId: OrganizationId,
    input: PurgeMonitoringLogsInput = {},
  ): Promise<PurgeMonitoringLogsResult> {
    const parsed = parseWithZod(purgeLogsInputSchema, input, 'Invalid purge logs input.');
    const now = this.now();
    const { actorId: validatedActorId, organizationId: validatedOrgId } =
      await this.authorizeAdminAccess(actorUserId, organizationId, now);

    const expiredDeletedCount = await this.deps.technicalLogs.purgeExpired(now);
    const organizationDeletedCount = parsed.purgeOrganizationScope
      ? await this.deps.technicalLogs.purgeByScope(validatedOrgId)
      : 0;
    const globalDeletedCount = parsed.includeGlobalScope
      ? await this.deps.technicalLogs.purgeByScope(GLOBAL_MONITORING_SCOPE_KEY)
      : 0;
    const totalDeletedCount = expiredDeletedCount + organizationDeletedCount + globalDeletedCount;
    const correlationId = this.resolveCorrelationId(parsed.correlationId);

    await this.deps.context.appendAuditEvent?.({
      organizationId: validatedOrgId,
      actorId: validatedActorId,
      occurredAt: now,
      category: 'SYSTEM',
      eventType: 'monitoring.logs.purged',
      resourceType: 'MONITORING_LOGS',
      resourceId: validatedOrgId,
      after: {
        expiredDeletedCount,
        organizationDeletedCount,
        globalDeletedCount,
        totalDeletedCount,
        purgeOrganizationScope: Boolean(parsed.purgeOrganizationScope),
        includeGlobalScope: Boolean(parsed.includeGlobalScope),
      },
      result: 'SUCCESS',
      correlationId,
    });

    return Object.freeze({
      expiredDeletedCount,
      organizationDeletedCount,
      globalDeletedCount,
      totalDeletedCount,
      purgedAt: now,
      persistenceMode: this.deps.technicalLogs.getPersistenceMode(),
    });
  }

  async exportDiagnosticsJson(
    actorUserId: UserId,
    organizationId: OrganizationId,
    input: ExportDiagnosticsInput = {},
  ): Promise<TechnicalLogExportEnvelope> {
    const parsed = parseWithZod(
      exportDiagnosticsInputSchema,
      input,
      'Invalid monitoring export input.',
    );
    const now = this.now();
    const { actorId: validatedActorId, organizationId: validatedOrgId } =
      await this.authorizeAdminAccess(actorUserId, organizationId, now);

    const validatedFilters = assertValidMonitoringQueryFilters({
      ...(parsed.level !== undefined ? { level: parsed.level } : {}),
      ...(parsed.source !== undefined ? { source: parsed.source } : {}),
      ...(parsed.searchText !== undefined ? { searchText: parsed.searchText } : {}),
      ...(parsed.includeGlobalScope !== undefined
        ? { includeGlobalScope: parsed.includeGlobalScope }
        : {}),
      ...(parsed.fromOccurredAt !== undefined
        ? { fromOccurredAt: asIsoDateTime(parsed.fromOccurredAt) }
        : {}),
      ...(parsed.toOccurredAt !== undefined
        ? { toOccurredAt: asIsoDateTime(parsed.toOccurredAt) }
        : {}),
    });

    const includeGlobalScope = validatedFilters.includeGlobalScope === true;
    const scopeKeys = includeGlobalScope
      ? [validatedOrgId, GLOBAL_MONITORING_SCOPE_KEY]
      : [validatedOrgId];

    const [rawLogs, diagnostics] = await Promise.all([
      this.deps.technicalLogs.listAllByScope(
        scopeKeys,
        validatedFilters,
        MAX_TECHNICAL_LOG_RECORDS,
      ),
      this.buildDiagnosticsSnapshot(validatedOrgId, now),
    ]);

    const sanitizedLogs = Object.freeze(rawLogs.map(sanitizeEntryForOutput));
    const correlationId = this.resolveCorrelationId(parsed.correlationId);

    await this.deps.context.appendAuditEvent?.({
      organizationId: validatedOrgId,
      actorId: validatedActorId,
      occurredAt: now,
      category: 'EXPORT',
      eventType: 'monitoring.diagnostics.exported',
      resourceType: 'MONITORING_DIAGNOSTICS',
      resourceId: validatedOrgId,
      after: {
        formatVersion: MONITORING_EXPORT_FORMAT_VERSION,
        totalLogs: sanitizedLogs.length,
        includeGlobalScope,
      },
      result: 'SUCCESS',
      correlationId,
    });

    return Object.freeze({
      formatVersion: MONITORING_EXPORT_FORMAT_VERSION,
      exportedAt: now,
      organizationId: validatedOrgId,
      includeGlobalScope,
      retentionDays: TECHNICAL_LOG_RETENTION_DAYS,
      totalLogs: sanitizedLogs.length,
      diagnostics,
      logs: sanitizedLogs,
    });
  }
}
