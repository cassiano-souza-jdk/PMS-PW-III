import { z } from 'zod';
import {
  PERMISSION_CODES,
  assertAuthorized,
  type AuthorizationActor,
  type AuthorizationPolicyConfig,
} from '@/modules/authorization';
import { ConflictError, NotFoundError, ValidationError } from '@/shared/errors';
import {
  MEMBERSHIP_STATUSES,
  TRANSACTION_RESOURCES,
  asBackupId,
  asCorrelationId,
  asEntityId,
  asEventId,
  asIsoDateTime,
  asOrganizationId,
  asUserId,
  computeSha256Hex,
  createDomainEvent,
  isIsoDateTime,
  isUuid,
  type BackupId,
  type CorrelationId,
  type DomainEventPublisherPort,
  type IsoDateTime,
  type OrganizationId,
  type TransactionPort,
  type UserId,
} from '@/shared/kernel';
import { createLogger, type Logger } from '@/shared/logging';
import {
  BACKUP_EXPORT_FORMAT_VERSION,
  BACKUP_KINDS,
  MAX_AUTOMATIC_DAILY_BACKUPS,
  assertBackupMatchesTargetOrganization,
  assertValidBackupExportEnvelopeStructure,
  computeBackupEntityCounts,
  selectExpiredAutoBackupsForRetention,
  type Backup,
  type BackupExportEnvelope,
  type BackupKind,
} from '../../domain/backup';
import type {
  BackupActorProfileSnapshot,
  BackupContextPort,
  BackupMaintenanceEventSnapshot,
} from '../ports/backup-context.port';
import type { BackupRepositoryPort } from '../ports/backup-repository.port';

export interface CreateBackupInput {
  readonly kind?: Extract<BackupKind, 'MANUAL' | 'AUTO_DAILY'>;
  readonly reason?: string;
  readonly correlationId?: CorrelationId;
}

export interface BackupPreviewInput {
  readonly envelope: BackupExportEnvelope | string;
}

export interface RestoreBackupInput {
  readonly confirmedExplicitly?: boolean;
  readonly reason?: string;
  readonly correlationId?: CorrelationId;
}

export interface ImportOrganizationDataInput {
  readonly envelope: BackupExportEnvelope | string;
  readonly confirmedExplicitly?: boolean;
  readonly reason?: string;
  readonly correlationId?: CorrelationId;
}

export interface RestoreDemoOrganizationInput {
  readonly confirmedExplicitly?: boolean;
  readonly reason?: string;
  readonly correlationId?: CorrelationId;
}

export interface BackupPreviewResult {
  readonly valid: true;
  readonly source: 'STORED_BACKUP' | 'IMPORT_ENVELOPE';
  readonly backupId?: BackupId;
  readonly kind?: BackupKind;
  readonly organizationId: OrganizationId;
  readonly formatVersion: string;
  readonly schemaVersion: number;
  readonly exportedAt: IsoDateTime;
  readonly integrityHash: string;
  readonly integrityVerified: true;
  readonly entityCounts: Readonly<Record<string, number>>;
  readonly currentEntityCounts: Readonly<Record<string, number>>;
  readonly collectionNames: readonly string[];
}

export interface BackupRestoreResult {
  readonly restored: true;
  readonly backupId: BackupId;
  readonly preRestoreBackupId: BackupId;
  readonly organizationId: OrganizationId;
  readonly restoredAt: IsoDateTime;
  readonly entityCounts: Readonly<Record<string, number>>;
}

export interface BackupImportResult {
  readonly imported: true;
  readonly preRestoreBackupId: BackupId;
  readonly organizationId: OrganizationId;
  readonly importedAt: IsoDateTime;
  readonly integrityHash: string;
  readonly entityCounts: Readonly<Record<string, number>>;
}

export interface BackupDemoRestoreResult {
  readonly restored: true;
  readonly organizationId: OrganizationId;
  readonly preRestoreBackupId: BackupId;
  readonly maintenanceEvent: BackupMaintenanceEventSnapshot;
}

export interface BackupServiceDependencies {
  readonly backups: BackupRepositoryPort;
  readonly context: BackupContextPort;
  readonly transactionPort: TransactionPort;
  readonly eventBus: DomainEventPublisherPort;
  readonly logger?: Logger;
  readonly now?: () => IsoDateTime;
  readonly generateUuid?: () => string;
}

const createBackupInputSchema = z
  .object({
    kind: z.enum([BACKUP_KINDS.MANUAL, BACKUP_KINDS.AUTO_DAILY]).default(BACKUP_KINDS.MANUAL),
    reason: z.string().trim().min(1).max(500).optional(),
    correlationId: z.string().uuid().optional(),
  })
  .strict();

const restoreBackupInputSchema = z
  .object({
    confirmedExplicitly: z.boolean().optional(),
    reason: z.string().trim().min(1).max(500).optional(),
    correlationId: z.string().uuid().optional(),
  })
  .strict();

const backupEnvelopeSchema = z
  .object({
    formatVersion: z.string().trim().min(1),
    schemaVersion: z.number().int().positive(),
    organizationId: z.string().uuid(),
    exportedAt: z.string().refine(isIsoDateTime, { message: 'exportedAt must be ISO-8601 UTC.' }),
    integrityHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/i, 'integrityHash must be a 64-character hex SHA-256 digest.'),
    entityCounts: z.record(z.string(), z.number().int().nonnegative()),
    collections: z.record(z.string(), z.array(z.unknown())),
  })
  .strict();

const backupPreviewInputSchema = z
  .object({
    envelope: z.union([z.string().min(2), backupEnvelopeSchema]),
  })
  .strict();

const importOrganizationDataInputSchema = z
  .object({
    envelope: z.union([z.string().min(2), backupEnvelopeSchema]),
    confirmedExplicitly: z.boolean().optional(),
    reason: z.string().trim().min(1).max(500).optional(),
    correlationId: z.string().uuid().optional(),
  })
  .strict();

const restoreDemoInputSchema = z
  .object({
    confirmedExplicitly: z.boolean().optional(),
    reason: z.string().trim().min(1).max(500).optional(),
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

/**
 * Produces a deterministic canonical JSON representation independent of object key insertion order
 * so SHA-256 integrity verification is reproducible across export, storage, and import.
 */
function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }

  const record = value as Record<string, unknown>;
  const sortedKeys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  const entries = sortedKeys.map(
    (key) => `${JSON.stringify(key)}:${canonicalizeJson(record[key])}`,
  );
  return `{${entries.join(',')}}`;
}

function toAuthorizationActor(
  actorUserId: UserId,
  profile: BackupActorProfileSnapshot | null,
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

function parseEnvelopePayload(rawEnvelope: BackupExportEnvelope | string): BackupExportEnvelope {
  let candidate: unknown = rawEnvelope;
  if (typeof rawEnvelope === 'string') {
    try {
      candidate = JSON.parse(rawEnvelope) as unknown;
    } catch {
      throw new ValidationError('Backup JSON payload is not valid JSON.', {
        details: { field: 'envelope', reason: 'INVALID_JSON' },
      });
    }
  }

  const parsed = parseWithZod(
    backupEnvelopeSchema,
    candidate,
    'Invalid backup export envelope structure.',
  );

  return {
    formatVersion: parsed.formatVersion,
    schemaVersion: parsed.schemaVersion,
    organizationId: asOrganizationId(parsed.organizationId, 'organizationId'),
    exportedAt: asIsoDateTime(parsed.exportedAt, 'exportedAt'),
    integrityHash: parsed.integrityHash.toLowerCase(),
    entityCounts: Object.freeze({ ...parsed.entityCounts }),
    collections: Object.freeze({ ...parsed.collections }),
  };
}

export class BackupService {
  private readonly deps: BackupServiceDependencies;
  private readonly logger: Logger;
  private readonly now: () => IsoDateTime;
  private readonly nextUuid: () => string;

  constructor(deps: BackupServiceDependencies) {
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

  private async loadAuthContext(
    actorUserId: UserId,
    organizationId: OrganizationId,
  ): Promise<{
    readonly actor: AuthorizationActor;
    readonly orgExists: boolean;
    readonly isDemoOrganization: boolean;
    readonly policyConfig: AuthorizationPolicyConfig;
  }> {
    const [profile, orgMetadata, policyConfig] = await Promise.all([
      this.deps.context.getActorProfile(organizationId, actorUserId),
      this.deps.context.getOrganizationMetadata(organizationId),
      this.deps.context.getPolicyConfig(organizationId),
    ]);

    return {
      actor: toAuthorizationActor(actorUserId, profile),
      orgExists: orgMetadata !== null,
      isDemoOrganization: orgMetadata?.isDemoOrganization ?? false,
      policyConfig,
    };
  }

  private async verifyEnvelopeAndIntegrity(
    envelope: BackupExportEnvelope,
    targetOrganizationId: OrganizationId,
    expectedBackupIntegrityHash?: string,
  ): Promise<Readonly<Record<string, number>>> {
    const expectedSchemaVersion = this.deps.context.getSchemaVersion();
    assertValidBackupExportEnvelopeStructure(envelope, targetOrganizationId, expectedSchemaVersion);

    if (envelope.formatVersion !== BACKUP_EXPORT_FORMAT_VERSION) {
      throw new ValidationError(
        `Unsupported backup formatVersion "${envelope.formatVersion}". Expected "${BACKUP_EXPORT_FORMAT_VERSION}".`,
        {
          details: {
            formatVersion: envelope.formatVersion,
            expectedFormatVersion: BACKUP_EXPORT_FORMAT_VERSION,
          },
        },
      );
    }

    const computedHash = await computeSha256Hex(canonicalizeJson(envelope.collections));
    if (computedHash !== envelope.integrityHash.toLowerCase()) {
      throw new ValidationError('Backup integrityHash verification failed.', {
        details: {
          reason: 'INTEGRITY_HASH_MISMATCH',
          expectedHash: envelope.integrityHash,
          computedHash,
        },
      });
    }

    if (
      expectedBackupIntegrityHash !== undefined &&
      computedHash !== expectedBackupIntegrityHash.toLowerCase()
    ) {
      throw new ValidationError('Stored backup metadata hash does not match payload digest.', {
        details: {
          reason: 'INTEGRITY_HASH_MISMATCH',
        },
      });
    }

    return computeBackupEntityCounts(envelope.collections);
  }

  private async createPreventivePreRestoreBackup(
    actorUserId: UserId,
    organizationId: OrganizationId,
    now: IsoDateTime,
  ): Promise<Backup> {
    const snapshot = await this.deps.context.collectOrganizationSnapshot(organizationId);
    const schemaVersion = this.deps.context.getSchemaVersion();
    // Compute SHA-256 digest outside Dexie transactions (ADR-0008 / ADR-0016).
    const integrityHash = await computeSha256Hex(canonicalizeJson(snapshot.collections));
    const envelope: BackupExportEnvelope = {
      formatVersion: BACKUP_EXPORT_FORMAT_VERSION,
      schemaVersion,
      organizationId,
      exportedAt: now,
      integrityHash,
      entityCounts: snapshot.entityCounts,
      collections: snapshot.collections,
    };

    const backup: Backup = Object.freeze({
      id: asBackupId(this.nextUuid()),
      organizationId,
      kind: BACKUP_KINDS.PRE_RESTORE,
      schemaVersion,
      integrityHash,
      entityCounts: snapshot.entityCounts,
      createdAt: now,
      createdByUserId: actorUserId,
    });

    await this.deps.backups.save(backup, canonicalizeJson(envelope));
    return backup;
  }

  async listBackups(
    actorUserId: UserId,
    organizationId: OrganizationId,
    kind?: BackupKind,
  ): Promise<readonly Backup[]> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    if (kind !== undefined && !Object.values(BACKUP_KINDS).includes(kind)) {
      throw new ValidationError(`Invalid backup kind "${String(kind)}".`, {
        details: { field: 'kind', value: kind },
      });
    }
    const now = this.now();
    const { actor, orgExists, policyConfig } = await this.loadAuthContext(
      validatedActorId,
      validatedOrgId,
    );

    assertAuthorized({
      actor,
      action: PERMISSION_CODES.BACKUP_VIEW,
      resource: {
        kind: 'BACKUP',
        id: asEntityId(validatedOrgId),
        exists: orgExists,
        organizationId: validatedOrgId,
      },
      context: { now, policyConfig },
    });

    return this.deps.backups.listByOrganization(validatedOrgId, kind);
  }

  async createBackup(
    actorUserId: UserId,
    organizationId: OrganizationId,
    input: CreateBackupInput = {},
  ): Promise<Backup> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const parsed = parseWithZod(createBackupInputSchema, input, 'Invalid backup creation payload.');
    const now = this.now();
    const correlationId = this.resolveCorrelationId(parsed.correlationId);

    const { actor, orgExists, policyConfig } = await this.loadAuthContext(
      validatedActorId,
      validatedOrgId,
    );

    assertAuthorized({
      actor,
      action: PERMISSION_CODES.BACKUP_CREATE,
      resource: {
        kind: 'BACKUP',
        id: asEntityId(validatedOrgId),
        exists: orgExists,
        organizationId: validatedOrgId,
      },
      context: { now, policyConfig },
    });

    const snapshot = await this.deps.context.collectOrganizationSnapshot(validatedOrgId);
    const schemaVersion = this.deps.context.getSchemaVersion();
    const integrityHash = await computeSha256Hex(canonicalizeJson(snapshot.collections));
    const envelope: BackupExportEnvelope = {
      formatVersion: BACKUP_EXPORT_FORMAT_VERSION,
      schemaVersion,
      organizationId: validatedOrgId,
      exportedAt: now,
      integrityHash,
      entityCounts: snapshot.entityCounts,
      collections: snapshot.collections,
    };
    const payloadJson = canonicalizeJson(envelope);

    const backup: Backup = Object.freeze({
      id: asBackupId(this.nextUuid()),
      organizationId: validatedOrgId,
      kind: parsed.kind,
      schemaVersion,
      integrityHash,
      entityCounts: snapshot.entityCounts,
      createdAt: now,
      createdByUserId: validatedActorId,
    });

    await this.deps.transactionPort.run(
      [TRANSACTION_RESOURCES.BACKUPS, TRANSACTION_RESOURCES.AUDIT_EVENTS],
      async () => {
        await this.deps.backups.save(backup, payloadJson);

        await this.deps.context.appendAuditEvent({
          organizationId: validatedOrgId,
          actorId: validatedActorId,
          occurredAt: now,
          category: 'BACKUP',
          eventType: 'backup.created',
          resourceType: 'Backup',
          resourceId: backup.id,
          after: {
            kind: backup.kind,
            schemaVersion: backup.schemaVersion,
            integrityHash: backup.integrityHash,
            entityCounts: backup.entityCounts,
          },
          ...(parsed.reason !== undefined ? { justification: parsed.reason } : {}),
          result: 'SUCCESS',
          correlationId,
        });

        await this.deps.eventBus.publish(
          createDomainEvent({
            eventId: asEventId(this.nextUuid()),
            eventType: 'backup.created',
            occurredAt: now,
            organizationId: validatedOrgId,
            actorId: validatedActorId,
            correlationId,
            aggregateType: 'Backup',
            aggregateId: backup.id,
            payload: {
              backupId: backup.id,
              kind: backup.kind,
              integrityHash: backup.integrityHash,
            },
          }),
        );
      },
    );

    // Retention pruning runs ONLY AFTER the new snapshot is safely persisted (DATA-PERSISTENCE.md).
    if (parsed.kind === BACKUP_KINDS.AUTO_DAILY) {
      const autoBackups = await this.deps.backups.listByOrganization(
        validatedOrgId,
        BACKUP_KINDS.AUTO_DAILY,
      );
      const expired = selectExpiredAutoBackupsForRetention(
        autoBackups,
        MAX_AUTOMATIC_DAILY_BACKUPS,
      );
      for (const oldBackup of expired) {
        await this.deps.backups.delete(validatedOrgId, oldBackup.id);
      }
    }

    this.logger.info('backup.created', {
      organizationId: validatedOrgId,
      backupId: backup.id,
      kind: backup.kind,
    });

    return backup;
  }

  async exportOrganizationBackup(
    actorUserId: UserId,
    organizationId: OrganizationId,
    options: { readonly correlationId?: CorrelationId } = {},
  ): Promise<BackupExportEnvelope> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const now = this.now();
    const correlationId = this.resolveCorrelationId(options.correlationId);

    const { actor, orgExists, policyConfig } = await this.loadAuthContext(
      validatedActorId,
      validatedOrgId,
    );

    assertAuthorized({
      actor,
      action: PERMISSION_CODES.DATA_EXPORT,
      resource: {
        kind: 'DATA',
        id: asEntityId(validatedOrgId),
        exists: orgExists,
        organizationId: validatedOrgId,
      },
      context: { now, policyConfig },
    });

    const snapshot = await this.deps.context.collectOrganizationSnapshot(validatedOrgId);
    const schemaVersion = this.deps.context.getSchemaVersion();
    const integrityHash = await computeSha256Hex(canonicalizeJson(snapshot.collections));

    const envelope: BackupExportEnvelope = Object.freeze({
      formatVersion: BACKUP_EXPORT_FORMAT_VERSION,
      schemaVersion,
      organizationId: validatedOrgId,
      exportedAt: now,
      integrityHash,
      entityCounts: snapshot.entityCounts,
      collections: snapshot.collections,
    });

    await this.deps.transactionPort.run([TRANSACTION_RESOURCES.AUDIT_EVENTS], async () => {
      await this.deps.context.appendAuditEvent({
        organizationId: validatedOrgId,
        actorId: validatedActorId,
        occurredAt: now,
        category: 'EXPORT',
        eventType: 'data.exported',
        resourceType: 'Organization',
        resourceId: validatedOrgId,
        after: {
          formatVersion: envelope.formatVersion,
          schemaVersion: envelope.schemaVersion,
          integrityHash: envelope.integrityHash,
          entityCounts: envelope.entityCounts,
        },
        result: 'SUCCESS',
        correlationId,
      });

      await this.deps.eventBus.publish(
        createDomainEvent({
          eventId: asEventId(this.nextUuid()),
          eventType: 'data.exported',
          occurredAt: now,
          organizationId: validatedOrgId,
          actorId: validatedActorId,
          correlationId,
          aggregateType: 'Organization',
          aggregateId: validatedOrgId,
          payload: {
            integrityHash: envelope.integrityHash,
            schemaVersion: envelope.schemaVersion,
          },
        }),
      );
    });

    return envelope;
  }

  async previewBackupRestore(
    actorUserId: UserId,
    organizationId: OrganizationId,
    backupId: BackupId,
  ): Promise<BackupPreviewResult> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const validatedBackupId = asBackupId(backupId, 'backupId');
    const now = this.now();

    const { actor, orgExists, policyConfig } = await this.loadAuthContext(
      validatedActorId,
      validatedOrgId,
    );

    const backup = orgExists
      ? await this.deps.backups.findById(validatedOrgId, validatedBackupId)
      : null;

    assertAuthorized({
      actor,
      action: PERMISSION_CODES.BACKUP_VIEW,
      resource: {
        kind: 'BACKUP',
        id: asEntityId(validatedBackupId),
        exists: orgExists && backup !== null,
        organizationId: backup?.organizationId ?? validatedOrgId,
      },
      context: { now, policyConfig },
    });

    const resolvedBackup = backup!;
    assertBackupMatchesTargetOrganization(resolvedBackup, validatedOrgId);

    const payloadJson = await this.deps.backups.getPayloadJson(validatedOrgId, validatedBackupId);
    if (payloadJson === null) {
      throw new NotFoundError(`Backup payload "${validatedBackupId}" was not found.`);
    }

    const envelope = parseEnvelopePayload(payloadJson);
    const verifiedCounts = await this.verifyEnvelopeAndIntegrity(
      envelope,
      validatedOrgId,
      resolvedBackup.integrityHash,
    );
    const currentSnapshot = await this.deps.context.collectOrganizationSnapshot(validatedOrgId);

    return Object.freeze({
      valid: true,
      source: 'STORED_BACKUP',
      backupId: resolvedBackup.id,
      kind: resolvedBackup.kind,
      organizationId: validatedOrgId,
      formatVersion: envelope.formatVersion,
      schemaVersion: envelope.schemaVersion,
      exportedAt: envelope.exportedAt,
      integrityHash: envelope.integrityHash,
      integrityVerified: true,
      entityCounts: verifiedCounts,
      currentEntityCounts: currentSnapshot.entityCounts,
      collectionNames: Object.freeze(Object.keys(envelope.collections).sort()),
    });
  }

  async previewBackupImport(
    actorUserId: UserId,
    organizationId: OrganizationId,
    input: BackupPreviewInput,
  ): Promise<BackupPreviewResult> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const parsed = parseWithZod(backupPreviewInputSchema, input, 'Invalid backup preview payload.');
    const now = this.now();

    const { actor, orgExists, policyConfig } = await this.loadAuthContext(
      validatedActorId,
      validatedOrgId,
    );

    assertAuthorized({
      actor,
      action: PERMISSION_CODES.DATA_IMPORT,
      resource: {
        kind: 'DATA',
        id: asEntityId(validatedOrgId),
        exists: orgExists,
        organizationId: validatedOrgId,
      },
      context: { now, policyConfig },
    });

    const envelope = parseEnvelopePayload(parsed.envelope as BackupExportEnvelope | string);
    const verifiedCounts = await this.verifyEnvelopeAndIntegrity(envelope, validatedOrgId);
    const currentSnapshot = await this.deps.context.collectOrganizationSnapshot(validatedOrgId);

    return Object.freeze({
      valid: true,
      source: 'IMPORT_ENVELOPE',
      organizationId: validatedOrgId,
      formatVersion: envelope.formatVersion,
      schemaVersion: envelope.schemaVersion,
      exportedAt: envelope.exportedAt,
      integrityHash: envelope.integrityHash,
      integrityVerified: true,
      entityCounts: verifiedCounts,
      currentEntityCounts: currentSnapshot.entityCounts,
      collectionNames: Object.freeze(Object.keys(envelope.collections).sort()),
    });
  }

  async restoreBackup(
    actorUserId: UserId,
    organizationId: OrganizationId,
    backupId: BackupId,
    input: RestoreBackupInput = {},
  ): Promise<BackupRestoreResult> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const validatedBackupId = asBackupId(backupId, 'backupId');
    const parsed = parseWithZod(restoreBackupInputSchema, input, 'Invalid backup restore payload.');
    const now = this.now();
    const correlationId = this.resolveCorrelationId(parsed.correlationId);

    const { actor, orgExists, policyConfig } = await this.loadAuthContext(
      validatedActorId,
      validatedOrgId,
    );

    const backup = orgExists
      ? await this.deps.backups.findById(validatedOrgId, validatedBackupId)
      : null;

    assertAuthorized({
      actor,
      action: PERMISSION_CODES.BACKUP_RESTORE,
      resource: {
        kind: 'BACKUP',
        id: asEntityId(validatedBackupId),
        exists: orgExists && backup !== null,
        organizationId: backup?.organizationId ?? validatedOrgId,
        confirmedExplicitly: parsed.confirmedExplicitly === true,
      },
      context: { now, policyConfig },
    });

    const resolvedBackup = backup!;
    assertBackupMatchesTargetOrganization(resolvedBackup, validatedOrgId);

    const payloadJson = await this.deps.backups.getPayloadJson(validatedOrgId, validatedBackupId);
    if (payloadJson === null) {
      throw new NotFoundError(`Backup payload "${validatedBackupId}" was not found.`);
    }

    const envelope = parseEnvelopePayload(payloadJson);
    const verifiedCounts = await this.verifyEnvelopeAndIntegrity(
      envelope,
      validatedOrgId,
      resolvedBackup.integrityHash,
    );

    const preRestoreBackup = await this.createPreventivePreRestoreBackup(
      validatedActorId,
      validatedOrgId,
      now,
    );

    await this.deps.transactionPort.run(
      [...this.deps.context.getSnapshotTransactionResources(), TRANSACTION_RESOURCES.AUDIT_EVENTS],
      async () => {
        await this.deps.context.replaceOrganizationSnapshot(validatedOrgId, envelope.collections);

        await this.deps.context.appendAuditEvent({
          organizationId: validatedOrgId,
          actorId: validatedActorId,
          occurredAt: now,
          category: 'BACKUP',
          eventType: 'backup.restored',
          resourceType: 'Backup',
          resourceId: resolvedBackup.id,
          after: {
            restoredBackupId: resolvedBackup.id,
            preRestoreBackupId: preRestoreBackup.id,
            entityCounts: verifiedCounts,
          },
          ...(parsed.reason !== undefined ? { justification: parsed.reason } : {}),
          result: 'SUCCESS',
          correlationId,
        });

        await this.deps.eventBus.publish(
          createDomainEvent({
            eventId: asEventId(this.nextUuid()),
            eventType: 'backup.restored',
            occurredAt: now,
            organizationId: validatedOrgId,
            actorId: validatedActorId,
            correlationId,
            aggregateType: 'Backup',
            aggregateId: resolvedBackup.id,
            payload: {
              backupId: resolvedBackup.id,
              preRestoreBackupId: preRestoreBackup.id,
            },
          }),
        );
      },
    );

    return Object.freeze({
      restored: true,
      backupId: resolvedBackup.id,
      preRestoreBackupId: preRestoreBackup.id,
      organizationId: validatedOrgId,
      restoredAt: now,
      entityCounts: verifiedCounts,
    });
  }

  async importOrganizationData(
    actorUserId: UserId,
    organizationId: OrganizationId,
    input: ImportOrganizationDataInput,
  ): Promise<BackupImportResult> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const parsed = parseWithZod(
      importOrganizationDataInputSchema,
      input,
      'Invalid organization data import payload.',
    );
    const now = this.now();
    const correlationId = this.resolveCorrelationId(parsed.correlationId);

    const { actor, orgExists, policyConfig } = await this.loadAuthContext(
      validatedActorId,
      validatedOrgId,
    );

    assertAuthorized({
      actor,
      action: PERMISSION_CODES.DATA_IMPORT,
      resource: {
        kind: 'DATA',
        id: asEntityId(validatedOrgId),
        exists: orgExists,
        organizationId: validatedOrgId,
        confirmedExplicitly: parsed.confirmedExplicitly === true,
      },
      context: { now, policyConfig },
    });

    // Reinforced confirmation guard (ADR-0016 §2.1): DATA_IMPORT is not in policy-engine's
    // IRREVERSIBLE_CONFIRMATION_PERMISSIONS, so BackupService enforces confirmation explicitly.
    if (parsed.confirmedExplicitly !== true && !policyConfig.allowUnconfirmedIrreversibleActions) {
      throw new ConflictError(
        'Explicit confirmation is required before importing organization data.',
        {
          details: {
            action: PERMISSION_CODES.DATA_IMPORT,
            reasonCode: 'DENIED_CONFIRMATION_REQUIRED',
          },
        },
      );
    }

    const envelope = parseEnvelopePayload(parsed.envelope as BackupExportEnvelope | string);
    const verifiedCounts = await this.verifyEnvelopeAndIntegrity(envelope, validatedOrgId);

    const preRestoreBackup = await this.createPreventivePreRestoreBackup(
      validatedActorId,
      validatedOrgId,
      now,
    );

    await this.deps.transactionPort.run(
      [...this.deps.context.getSnapshotTransactionResources(), TRANSACTION_RESOURCES.AUDIT_EVENTS],
      async () => {
        await this.deps.context.replaceOrganizationSnapshot(validatedOrgId, envelope.collections);

        await this.deps.context.appendAuditEvent({
          organizationId: validatedOrgId,
          actorId: validatedActorId,
          occurredAt: now,
          category: 'BACKUP',
          eventType: 'data.imported',
          resourceType: 'Organization',
          resourceId: validatedOrgId,
          after: {
            preRestoreBackupId: preRestoreBackup.id,
            integrityHash: envelope.integrityHash,
            entityCounts: verifiedCounts,
          },
          ...(parsed.reason !== undefined ? { justification: parsed.reason } : {}),
          result: 'SUCCESS',
          correlationId,
        });

        await this.deps.eventBus.publish(
          createDomainEvent({
            eventId: asEventId(this.nextUuid()),
            eventType: 'data.imported',
            occurredAt: now,
            organizationId: validatedOrgId,
            actorId: validatedActorId,
            correlationId,
            aggregateType: 'Organization',
            aggregateId: validatedOrgId,
            payload: {
              preRestoreBackupId: preRestoreBackup.id,
              integrityHash: envelope.integrityHash,
            },
          }),
        );
      },
    );

    return Object.freeze({
      imported: true,
      preRestoreBackupId: preRestoreBackup.id,
      organizationId: validatedOrgId,
      importedAt: now,
      integrityHash: envelope.integrityHash,
      entityCounts: verifiedCounts,
    });
  }

  async listDemoMaintenanceEvents(
    actorUserId: UserId,
    organizationId: OrganizationId,
  ): Promise<readonly BackupMaintenanceEventSnapshot[]> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const now = this.now();

    const { actor, orgExists, isDemoOrganization, policyConfig } = await this.loadAuthContext(
      validatedActorId,
      validatedOrgId,
    );

    assertAuthorized({
      actor,
      action: PERMISSION_CODES.DEMO_MAINTENANCE_VIEW,
      resource: {
        kind: 'DEMO',
        id: asEntityId(validatedOrgId),
        exists: orgExists,
        organizationId: validatedOrgId,
      },
      context: { now, policyConfig },
    });

    if (!isDemoOrganization) {
      throw new ConflictError(
        'Demo maintenance history is only available for the demo organization.',
        {
          details: { organizationId: validatedOrgId },
        },
      );
    }

    return this.deps.context.listMaintenanceEvents(validatedOrgId);
  }

  async restoreDemoOrganization(
    actorUserId: UserId,
    organizationId: OrganizationId,
    input: RestoreDemoOrganizationInput = {},
  ): Promise<BackupDemoRestoreResult> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const parsed = parseWithZod(
      restoreDemoInputSchema,
      input,
      'Invalid demo maintenance restore payload.',
    );
    const now = this.now();
    const correlationId = this.resolveCorrelationId(parsed.correlationId);

    const { actor, orgExists, isDemoOrganization, policyConfig } = await this.loadAuthContext(
      validatedActorId,
      validatedOrgId,
    );

    assertAuthorized({
      actor,
      action: PERMISSION_CODES.DEMO_MAINTENANCE_RESTORE,
      resource: {
        kind: 'DEMO',
        id: asEntityId(validatedOrgId),
        exists: orgExists,
        organizationId: validatedOrgId,
        confirmedExplicitly: parsed.confirmedExplicitly === true,
      },
      context: { now, policyConfig },
    });

    if (!isDemoOrganization) {
      throw new ConflictError(
        'Demo baseline restore is only available for the demo organization.',
        {
          details: { organizationId: validatedOrgId },
        },
      );
    }

    const preRestoreBackup = await this.createPreventivePreRestoreBackup(
      validatedActorId,
      validatedOrgId,
      now,
    );

    const maintenanceEvent = await this.deps.context.restoreDemoBaseline({
      organizationId: validatedOrgId,
      actorUserId: validatedActorId,
      occurredAt: now,
      backupId: preRestoreBackup.id,
      ...(parsed.reason !== undefined ? { details: parsed.reason } : {}),
    });

    await this.deps.transactionPort.run([TRANSACTION_RESOURCES.AUDIT_EVENTS], async () => {
      await this.deps.context.appendAuditEvent({
        organizationId: validatedOrgId,
        actorId: validatedActorId,
        occurredAt: now,
        category: 'DEMO_MAINTENANCE',
        eventType: 'demo.organization.restored',
        resourceType: 'Organization',
        resourceId: validatedOrgId,
        after: {
          preRestoreBackupId: preRestoreBackup.id,
          maintenanceEventId: maintenanceEvent.id,
          maintenanceAction: maintenanceEvent.action,
        },
        ...(parsed.reason !== undefined ? { justification: parsed.reason } : {}),
        result: 'SUCCESS',
        correlationId,
      });

      await this.deps.eventBus.publish(
        createDomainEvent({
          eventId: asEventId(this.nextUuid()),
          eventType: 'demo.organization.restored',
          occurredAt: now,
          organizationId: validatedOrgId,
          actorId: validatedActorId,
          correlationId,
          aggregateType: 'Organization',
          aggregateId: validatedOrgId,
          payload: {
            preRestoreBackupId: preRestoreBackup.id,
            maintenanceEventId: maintenanceEvent.id,
          },
        }),
      );
    });

    return Object.freeze({
      restored: true,
      organizationId: validatedOrgId,
      preRestoreBackupId: preRestoreBackup.id,
      maintenanceEvent,
    });
  }
}
