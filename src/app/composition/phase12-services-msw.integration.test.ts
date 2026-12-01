import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { setupServer, type SetupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  GRANT_STATUSES,
  PERMISSION_CODES,
  PERMISSION_SCOPE_TYPES,
  asDenyRuleId,
  type AuthorizationPolicyConfig,
} from '@/modules/authorization';
import type {
  Backup,
  BackupDemoRestoreResult,
  BackupExportEnvelope,
  BackupImportResult,
  BackupMaintenanceEventSnapshot,
  BackupPreviewResult,
  BackupRestoreResult,
} from '@/modules/backups';
import type { ContextualHelpTip, HelpEntry } from '@/modules/help';
import { IMPEDIMENT_CATEGORIES } from '@/modules/impediments';
import type { OpenNotificationResult } from '@/modules/notifications';
import type { OnboardingStateView } from '@/modules/onboarding';
import { asOrganizationMemberId } from '@/modules/organizations';
import type { OrganizationSettings } from '@/modules/settings';
import {
  TRASH_ENTITY_TYPES,
  type PurgeTrashItemResult,
  type RestoreTrashItemResult,
  type TrashItemSummary,
} from '@/modules/trash';
import {
  AuthenticationError,
  AuthorizationError,
  ConflictError,
  ValidationError,
} from '@/shared/errors';
import { HTTP_HEADERS } from '@/shared/http';
import {
  MEMBERSHIP_STATUSES,
  ORGANIZATION_ROLES,
  PRIORITIES,
  asEntityId,
  asEventId,
  asFeedbackCycleId,
  asFeedbackId,
  asGrantId,
  asIsoDateTime,
  asNotificationId,
  asOrganizationId,
  asUserId,
  type DomainEventEnvelope,
} from '@/shared/kernel';
import { PMS_DATABASE_NAME, ensureDatabaseOpen } from '@/shared/persistence';
import {
  DEMO_ADMIN_USER_ID,
  DEMO_COLUMN_IDS,
  DEMO_MANAGER_USER_ID,
  DEMO_MEMBER_USER_ID,
  DEMO_ORG_ID,
  DEMO_PROJECT_ID,
  DEMO_TASK_IDS,
  DEMO_TEAM_ID,
  createAppContainer,
  createMswHandlers,
  type AppCompositionContainer,
} from './index';

const FIXED_NOW = asIsoDateTime('2026-06-15T12:00:00.000Z');
const ORG_B_ID = asOrganizationId('99999999-9999-4999-8999-999999999901');
const ORG_B_ADMIN_ID = asUserId('99999999-9999-4999-8999-999999999902');

function headersFor(actorUserId: string): Record<string, string> {
  return {
    [HTTP_HEADERS.ACTOR_USER_ID]: actorUserId,
    [HTTP_HEADERS.CORRELATION_ID]: crypto.randomUUID(),
    'content-type': 'application/json',
  };
}

describe('Phase 12 — Backups, Trash, Settings, Onboarding, Help, MSW §15 & Phase 11 Low Backlog', () => {
  let server: SetupServer;
  let container: AppCompositionContainer;
  let clockMs: number;

  beforeAll(() => {
    server = setupServer();
    server.listen({ onUnhandledRequest: 'error' });
  });

  afterAll(() => {
    server.close();
  });

  beforeEach(async () => {
    clockMs = Date.parse(FIXED_NOW);
    const nowFn = () => {
      clockMs += 1000;
      return asIsoDateTime(new Date(clockMs).toISOString());
    };

    container = createAppContainer({
      dbOptions: {
        databaseName: `${PMS_DATABASE_NAME}_f12_${crypto.randomUUID()}`,
        indexedDB: new IDBFactory(),
        IDBKeyRange,
      },
      now: nowFn,
    });
    await ensureDatabaseOpen(container.db);
    await container.seedDemoOrganization(FIXED_NOW);

    server.use(
      ...createMswHandlers({
        db: container.db,
        repositories: container.repositories,
        transactionPort: container.transactionPort,
        eventBus: container.eventBus,
        simulationController: container.simulationController,
        attachmentBlobStore: container.attachmentBlobStore,
        services: container.services,
        now: nowFn,
      }),
    );
  });

  afterEach(async () => {
    server.resetHandlers();
    container.simulationController.clearRules();
    if (container.db.isOpen()) {
      container.db.close();
    }
    await container.db.delete();
  });

  it('creates backups, enforces 7 AUTO_DAILY retention preserving MANUAL, exports SHA-256 envelope without secrets, and restores/imports atomically without touching other orgs', async () => {
    // Seed an isolated second organization B to verify zero cross-org deletion on restore/import
    await container.repositories.users.users.save({
      id: ORG_B_ADMIN_ID,
      email: 'orgb-admin@example.com',
      displayName: 'Org B Admin',
      acceptedTermsAt: FIXED_NOW,
      emailVerifiedSimulated: true,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.organizations.organizations.save({
      id: ORG_B_ID,
      name: 'Organization B',
      slug: 'org-b',
      isDemo: false,
      createdByUserId: ORG_B_ADMIN_ID,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.organizations.organizationMembers.save({
      id: asOrganizationMemberId('99999999-9999-4999-8999-999999999903'),
      organizationId: ORG_B_ID,
      userId: ORG_B_ADMIN_ID,
      role: ORGANIZATION_ROLES.ADMIN,
      status: MEMBERSHIP_STATUSES.ACTIVE,
      joinedAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });

    // Non-admin cannot create or list backups
    await expect(
      container.httpClient.get(`http://localhost/api/v1/organizations/${DEMO_ORG_ID}/backups`, {
        headers: headersFor(DEMO_MANAGER_USER_ID),
      }),
    ).rejects.toThrow(AuthorizationError);

    // Create 1 MANUAL backup and 8 AUTO_DAILY backups via MSW
    const manualBackup = await container.httpClient.post<Backup>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/backups`,
      { kind: 'MANUAL', reason: 'Before changes' },
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(manualBackup.kind).toBe('MANUAL');

    for (let i = 0; i < 8; i++) {
      const autoBackup = await container.httpClient.post<Backup>(
        `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/backups`,
        { kind: 'AUTO_DAILY' },
        { headers: headersFor(DEMO_ADMIN_USER_ID) },
      );
      expect(autoBackup.kind).toBe('AUTO_DAILY');
    }

    const allBackups = await container.httpClient.get<readonly Backup[]>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/backups`,
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(allBackups.filter((b) => b.kind === 'AUTO_DAILY')).toHaveLength(7);
    expect(allBackups.some((b) => b.id === manualBackup.id && b.kind === 'MANUAL')).toBe(true);

    // Export JSON envelope and verify zero secrets/credentials/sessions
    const exportedEnvelope = await container.httpClient.get<BackupExportEnvelope>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/backups/export`,
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(exportedEnvelope.schemaVersion).toBe(2);
    expect(exportedEnvelope.collections.localCredentials).toBeUndefined();
    expect(exportedEnvelope.collections.userSessions).toBeUndefined();
    expect(exportedEnvelope.collections.backups).toBeUndefined();
    expect(exportedEnvelope.collections.backupPayloads).toBeUndefined();

    // Mutate DEMO_ORG_ID after manual backup: create a new task and export a snapshot containing it
    const extraTask = await container.services.tasks.createTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_PROJECT_ID,
      { title: 'Temporary task to be rolled back on restore' },
    );
    expect(
      await container.repositories.tasks.tasks.findById(DEMO_ORG_ID, extraTask.id),
    ).not.toBeNull();
    const exportedWithExtraEnvelope = await container.httpClient.get<BackupExportEnvelope>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/backups/export`,
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );

    // Preview restore
    const preview = await container.httpClient.get<BackupPreviewResult>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/backups/${manualBackup.id}/preview`,
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(preview.integrityVerified).toBe(true);

    // Restore without confirmedExplicitly fails closed (409)
    await expect(
      container.httpClient.post(
        `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/backups/${manualBackup.id}/restore`,
        {},
        { headers: headersFor(DEMO_ADMIN_USER_ID) },
      ),
    ).rejects.toThrow(ConflictError);

    // Restore with confirmedExplicitly: true succeeds, creates PRE_RESTORE, rolls back extraTask, preserves ORG_B
    const restoreResult = await container.httpClient.post<BackupRestoreResult>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/backups/${manualBackup.id}/restore`,
      { confirmedExplicitly: true, reason: 'Rollback temporary task' },
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(restoreResult.restored).toBe(true);
    expect(await container.repositories.tasks.tasks.findById(DEMO_ORG_ID, extraTask.id)).toBeNull();
    expect(
      await container.repositories.organizations.organizations.findById(ORG_B_ID),
    ).not.toBeNull();

    const preRestoreBackups = await container.services.backups.listBackups(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      'PRE_RESTORE',
    );
    expect(preRestoreBackups).toHaveLength(1);

    // Import JSON validation: tampered hash rejected, cross-org rejected, missing confirmation rejected
    const tamperedEnvelope: BackupExportEnvelope = {
      ...exportedEnvelope,
      integrityHash: '0'.repeat(64),
    };
    await expect(
      container.httpClient.post(
        `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/backups/import/preview`,
        { envelope: tamperedEnvelope },
        { headers: headersFor(DEMO_ADMIN_USER_ID) },
      ),
    ).rejects.toThrow(ValidationError);

    await expect(
      container.httpClient.post(
        `http://localhost/api/v1/organizations/${ORG_B_ID}/backups/import/preview`,
        { envelope: exportedEnvelope },
        { headers: headersFor(ORG_B_ADMIN_ID) },
      ),
    ).rejects.toThrow(AuthorizationError);

    await expect(
      container.httpClient.post(
        `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/backups/import`,
        { envelope: exportedEnvelope },
        { headers: headersFor(DEMO_ADMIN_USER_ID) },
      ),
    ).rejects.toThrow(ConflictError);

    const importResult = await container.httpClient.post<BackupImportResult>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/backups/import`,
      { envelope: exportedWithExtraEnvelope, confirmedExplicitly: true, reason: 'Verified import' },
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(importResult.imported).toBe(true);
    expect(
      await container.repositories.tasks.tasks.findById(DEMO_ORG_ID, extraTask.id),
    ).not.toBeNull();
  });

  it('protects demo maintenance with special grants (Cenário 17) and records permanent MaintenanceEvent + PRE_RESTORE', async () => {
    // Plain ADMIN without DEMO_MAINTENANCE_* special grants is denied
    await expect(
      container.httpClient.get(
        `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/demo/maintenance-events`,
        { headers: headersFor(DEMO_ADMIN_USER_ID) },
      ),
    ).rejects.toThrow(AuthorizationError);

    await expect(
      container.httpClient.post(
        `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/demo/restore`,
        { confirmedExplicitly: true },
        { headers: headersFor(DEMO_ADMIN_USER_ID) },
      ),
    ).rejects.toThrow(AuthorizationError);

    // Grant special demo maintenance permissions to DEMO_ADMIN_USER_ID
    await container.repositories.authorization.permissionGrants.save({
      id: asGrantId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      granteeUserId: DEMO_ADMIN_USER_ID,
      permission: PERMISSION_CODES.DEMO_MAINTENANCE_VIEW,
      scopeType: PERMISSION_SCOPE_TYPES.ORGANIZATION,
      grantedByUserId: DEMO_ADMIN_USER_ID,
      grantedByRole: ORGANIZATION_ROLES.ADMIN,
      grantedByHasSpecialAuthority: true,
      grantedAt: FIXED_NOW,
      status: GRANT_STATUSES.ACTIVE,
      reason: 'Demo maintenance view operator',
    });
    await container.repositories.authorization.permissionGrants.save({
      id: asGrantId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      granteeUserId: DEMO_ADMIN_USER_ID,
      permission: PERMISSION_CODES.DEMO_MAINTENANCE_RESTORE,
      scopeType: PERMISSION_SCOPE_TYPES.ORGANIZATION,
      grantedByUserId: DEMO_ADMIN_USER_ID,
      grantedByRole: ORGANIZATION_ROLES.ADMIN,
      grantedByHasSpecialAuthority: true,
      grantedAt: FIXED_NOW,
      status: GRANT_STATUSES.ACTIVE,
      reason: 'Demo maintenance restore operator',
    });

    const extraTask = await container.services.tasks.createTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_PROJECT_ID,
      { title: 'Demo extra task before reset' },
    );

    const demoRestore = await container.httpClient.post<BackupDemoRestoreResult>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/demo/restore`,
      { confirmedExplicitly: true, reason: 'Reset demo for presentation' },
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(demoRestore.restored).toBe(true);
    expect(demoRestore.maintenanceEvent.action).toBe('RESET');
    expect(await container.repositories.tasks.tasks.findById(DEMO_ORG_ID, extraTask.id)).toBeNull();

    const events = await container.httpClient.get<readonly BackupMaintenanceEventSnapshot[]>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/demo/maintenance-events`,
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(events.length).toBeGreaterThanOrEqual(2);
  });

  it('enforces Trash RBAC/ABAC scoping, parent integrity on restore (Cenário 19), TaskService.restoreTask delegation, and safe permanent purge', async () => {
    const tempTask = await container.services.tasks.createTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_PROJECT_ID,
      { title: 'Task for trash test', assigneeId: DEMO_MEMBER_USER_ID },
    );

    await container.services.tasks.deleteTask(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, tempTask.id, {
      reason: 'Testing trash',
    });

    const standaloneTeam = await container.services.teams.createTeam(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      { name: 'Temp Team For Trash' },
    );
    const teamGrant = await container.services.authorization.grantPermission(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      {
        granteeUserId: DEMO_MANAGER_USER_ID,
        permission: PERMISSION_CODES.TEAM_UPDATE,
        scopeType: PERMISSION_SCOPE_TYPES.TEAM,
        scopeId: asEntityId(standaloneTeam.id),
        reason: 'Temporary team grant',
      },
    );
    await container.services.teams.deleteTeam(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, standaloneTeam.id);

    // ADMIN sees both TEAM and TASK in trash
    const adminTrash = await container.httpClient.get<readonly TrashItemSummary[]>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/trash`,
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(adminTrash.some((i) => i.entityId === tempTask.id)).toBe(true);
    expect(adminTrash.some((i) => i.entityId === standaloneTeam.id)).toBe(true);

    // MANAGER sees only items in managed projects (never TEAM without projectId)
    const managerTrash = await container.httpClient.get<readonly TrashItemSummary[]>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/trash`,
      { headers: headersFor(DEMO_MANAGER_USER_ID) },
    );
    expect(managerTrash.some((i) => i.entityId === tempTask.id)).toBe(true);
    expect(managerTrash.some((i) => i.entityId === standaloneTeam.id)).toBe(false);

    // MEMBER sees empty trash while allowMemberTrashAccess is false
    const memberTrash = await container.httpClient.get<readonly TrashItemSummary[]>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/trash`,
      { headers: headersFor(DEMO_MEMBER_USER_ID) },
    );
    expect(memberTrash).toHaveLength(0);

    // Restore TEAM and verify previously revoked PermissionGrant is NOT reactivated
    const restoreTeam = await container.httpClient.post<RestoreTrashItemResult>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/trash/${TRASH_ENTITY_TYPES.TEAM}/${standaloneTeam.id}/restore`,
      { reason: 'Need team back' },
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(restoreTeam.restored).toBe(true);
    const grantAfterRestore = await container.repositories.authorization.permissionGrants.findById(
      DEMO_ORG_ID,
      teamGrant.id,
    );
    expect(grantAfterRestore?.revokedAt).toBeDefined();

    // Archive project -> restoring TASK must fail (Cenário 19)
    await container.services.projects.archiveProject(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_PROJECT_ID,
    );
    await expect(
      container.httpClient.post(
        `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/trash/${TRASH_ENTITY_TYPES.TASK}/${tempTask.id}/restore`,
        {},
        { headers: headersFor(DEMO_ADMIN_USER_ID) },
      ),
    ).rejects.toThrow(ConflictError);

    // Restore project -> restoring TASK succeeds via TaskService.restoreTask delegation
    await container.services.projects.restoreProject(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_PROJECT_ID,
    );
    const restoreTask = await container.httpClient.post<RestoreTrashItemResult>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/trash/${TRASH_ENTITY_TYPES.TASK}/${tempTask.id}/restore`,
      {},
      { headers: headersFor(DEMO_MANAGER_USER_ID) },
    );
    expect(restoreTask.restored).toBe(true);
    expect(restoreTask.columnId).toBe(DEMO_COLUMN_IDS.TODO);

    // Delete and purge standaloneTeam (non-admin denied, unconfirmed denied, confirmed succeeds)
    await container.services.teams.deleteTeam(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, standaloneTeam.id);
    await expect(
      container.httpClient.delete(
        `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/trash/${TRASH_ENTITY_TYPES.TEAM}/${standaloneTeam.id}?confirmedExplicitly=true`,
        { headers: headersFor(DEMO_MANAGER_USER_ID) },
      ),
    ).rejects.toThrow(AuthorizationError);

    await expect(
      container.httpClient.delete(
        `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/trash/${TRASH_ENTITY_TYPES.TEAM}/${standaloneTeam.id}`,
        { headers: headersFor(DEMO_ADMIN_USER_ID) },
      ),
    ).rejects.toThrow(ConflictError);

    // Linked team with active project cannot be purged
    await container.repositories.teams.teams.save({
      ...(await container.repositories.teams.teams.findById(DEMO_ORG_ID, DEMO_TEAM_ID))!,
      deletedAt: FIXED_NOW,
      deletedBy: DEMO_ADMIN_USER_ID,
    });
    await expect(
      container.httpClient.delete(
        `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/trash/${TRASH_ENTITY_TYPES.TEAM}/${DEMO_TEAM_ID}?confirmedExplicitly=true`,
        { headers: headersFor(DEMO_ADMIN_USER_ID) },
      ),
    ).rejects.toThrow(ConflictError);

    const purgeResult = await container.httpClient.delete<PurgeTrashItemResult>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/trash/${TRASH_ENTITY_TYPES.TEAM}/${standaloneTeam.id}?confirmedExplicitly=true`,
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(purgeResult.purged).toBe(true);
    expect(
      await container.repositories.teams.teams.findById(DEMO_ORG_ID, standaloneTeam.id),
    ).toBeNull();
  });

  it('serves unified SettingsService, OnboardingService (mandatory skip blocked) and local HelpService via MSW §15', async () => {
    const publishedEvents: DomainEventEnvelope[] = [];
    container.eventBus.subscribe((event) => {
      publishedEvents.push(event);
    });

    // Any active MEMBER can read effective policy config
    const policy = await container.httpClient.get<AuthorizationPolicyConfig>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/settings/effective-policy`,
      { headers: headersFor(DEMO_MEMBER_USER_ID) },
    );
    expect(policy.allowMemberTrashAccess).toBe(false);

    // Non-admin cannot view full org settings or patch settings
    await expect(
      container.httpClient.get(`http://localhost/api/v1/organizations/${DEMO_ORG_ID}/settings`, {
        headers: headersFor(DEMO_MEMBER_USER_ID),
      }),
    ).rejects.toThrow(AuthorizationError);

    await expect(
      container.httpClient.patch(
        `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/settings`,
        { invitationExpiryDays: 30 },
        { headers: headersFor(DEMO_MANAGER_USER_ID) },
      ),
    ).rejects.toThrow(AuthorizationError);

    // ADMIN updates settings preserving calibratableWeights & slaPoliciesByPriority
    const beforeSettings = await container.httpClient.get<OrganizationSettings>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/settings`,
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );

    const updatedSettings = await container.httpClient.patch<OrganizationSettings>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/settings`,
      {
        invitationExpiryDays: 21,
        pendingPermissionDefaults: {
          commentEditWindowMinutes: 10,
          allowMemberTrashAccess: true,
        },
        justification: 'Enable comment edit window',
      },
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(updatedSettings.invitationExpiryDays).toBe(21);
    expect(updatedSettings.pendingPermissionDefaults.commentEditWindowMinutes).toBe(10);
    expect(updatedSettings.calibratableWeights).toEqual(beforeSettings.calibratableWeights);
    expect(updatedSettings.slaPoliciesByPriority).toEqual(beforeSettings.slaPoliciesByPriority);
    expect(publishedEvents.some((e) => e.eventType === 'organization.settings.updated')).toBe(true);

    // Onboarding per role + mandatory step skip rejection
    const memberOnboarding = await container.httpClient.get<OnboardingStateView>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/onboarding`,
      { headers: headersFor(DEMO_MEMBER_USER_ID) },
    );
    expect(memberOnboarding.steps.some((s) => s.stepId === 'member-complete-profile')).toBe(true);

    await expect(
      container.httpClient.post(
        `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/onboarding/steps/member-complete-profile/skip`,
        {},
        { headers: headersFor(DEMO_MEMBER_USER_ID) },
      ),
    ).rejects.toThrow(ConflictError);

    const completedOnboarding = await container.httpClient.post<OnboardingStateView>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/onboarding/steps/member-complete-profile/complete`,
      {},
      { headers: headersFor(DEMO_MEMBER_USER_ID) },
    );
    expect(completedOnboarding.completedStepIds).toContain('member-complete-profile');

    const skippedOnboarding = await container.httpClient.post<OnboardingStateView>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/onboarding/steps/member-explore-focus-mode/skip`,
      {},
      { headers: headersFor(DEMO_MEMBER_USER_ID) },
    );
    expect(skippedOnboarding.skippedStepIds).toContain('member-explore-focus-mode');

    const dismissedOnboarding = await container.httpClient.post<OnboardingStateView>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/onboarding/dismiss`,
      {},
      { headers: headersFor(DEMO_MEMBER_USER_ID) },
    );
    expect(dismissedOnboarding.dismissed).toBe(true);

    // Help Center role-filtered catalog and contextual tips
    const memberCatalog = await container.httpClient.get<readonly HelpEntry[]>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/help/catalog`,
      { headers: headersFor(DEMO_MEMBER_USER_ID) },
    );
    expect(memberCatalog.some((e) => e.id === 'backups-export-import-faq')).toBe(false);

    const adminTips = await container.httpClient.get<readonly ContextualHelpTip[]>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/help/tips?routePath=/backups`,
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(adminTips.map((t) => t.id)).toEqual(['tip-backups-safety']);
  });

  it('enforces Phase 11 low-backlog fixes #1/#2 (deleted comment fallback, Impediment TASK_VIEW check, and FeedbackInternalNote non-admin author guard)', async () => {
    // 1. Deleted TaskComment propagates deletedAt -> DENIED_RESOURCE_DELETED
    const comment = await container.services.tasks.addTaskComment(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
      DEMO_TASK_IDS.FOUNDATION_TASK,
      { body: 'Comment to be soft-deleted' },
    );
    await container.services.tasks.deleteTaskComment(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
      DEMO_TASK_IDS.FOUNDATION_TASK,
      comment.id,
    );
    const commentNotifId = asNotificationId(crypto.randomUUID());
    await container.repositories.notifications.notifications.save({
      id: commentNotifId,
      organizationId: DEMO_ORG_ID,
      recipientUserId: DEMO_MEMBER_USER_ID,
      eventId: asEventId(crypto.randomUUID()),
      category: 'TASK',
      priority: PRIORITIES.MEDIUM,
      titleKey: 'notifications.events.task_comment_created',
      summaryMetadata: { taskId: DEMO_TASK_IDS.FOUNDATION_TASK },
      resourceType: 'TaskComment',
      resourceId: comment.id,
      deduplicationKey: `comment-${comment.id}`,
      createdAt: FIXED_NOW,
    });
    const openCommentResult: OpenNotificationResult =
      await container.services.notifications.openNotification(
        DEMO_MEMBER_USER_ID,
        DEMO_ORG_ID,
        commentNotifId,
      );
    expect(openCommentResult.allowed).toBe(false);
    expect(openCommentResult.reason).toBe('DENIED_RESOURCE_DELETED');

    // 2. Impediment requires TASK_VIEW in addition to IMPEDIMENT_VIEW
    const impediment = await container.services.impediments.createImpediment(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
      DEMO_TASK_IDS.FOUNDATION_TASK,
      {
        category: IMPEDIMENT_CATEGORIES.TECHNICAL_ISSUE,
        severity: 'MEDIUM',
        description: 'Blocked by API',
      },
    );
    await container.repositories.authorization.explicitDenyRules.save({
      id: asDenyRuleId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      targetUserId: DEMO_MEMBER_USER_ID,
      permission: PERMISSION_CODES.TASK_VIEW,
      scopeType: PERMISSION_SCOPE_TYPES.RESOURCE,
      scopeId: asEntityId(DEMO_TASK_IDS.FOUNDATION_TASK),
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      reason: 'Deny TASK_VIEW only',
    });
    const impNotifId = asNotificationId(crypto.randomUUID());
    await container.repositories.notifications.notifications.save({
      id: impNotifId,
      organizationId: DEMO_ORG_ID,
      recipientUserId: DEMO_MEMBER_USER_ID,
      eventId: asEventId(crypto.randomUUID()),
      category: 'IMPEDIMENT',
      priority: PRIORITIES.HIGH,
      titleKey: 'notifications.events.impediment_created',
      summaryMetadata: { taskId: DEMO_TASK_IDS.FOUNDATION_TASK },
      resourceType: 'Impediment',
      resourceId: impediment.id,
      deduplicationKey: `imp-${impediment.id}`,
      createdAt: FIXED_NOW,
    });
    const openImpResult = await container.services.notifications.openNotification(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
      impNotifId,
    );
    expect(openImpResult.allowed).toBe(false);
    expect(openImpResult.reason).toBe('DENIED_EXPLICIT_DENY');

    // 3. FeedbackInternalNote blocks non-ADMIN author even if assigned as MANAGER
    const managerAuthoredFeedbackId = asFeedbackId(crypto.randomUUID());
    const categories =
      await container.repositories.feedback.feedbackCategories.listByOrganization(DEMO_ORG_ID);
    await container.repositories.feedback.feedbacks.save({
      id: managerAuthoredFeedbackId,
      organizationId: DEMO_ORG_ID,
      authorUserId: DEMO_MANAGER_USER_ID,
      moduleKey: 'kanban',
      categoryId: categories[0]!.id,
      categoryVersionId: categories[0]!.currentVersionId,
      title: 'Manager authored feedback',
      description: 'Testing internal note guard',
      priority: PRIORITIES.MEDIUM,
      status: 'ASSIGNED',
      assigneeId: DEMO_MANAGER_USER_ID,
      currentCycleId: asFeedbackCycleId(crypto.randomUUID()),
      authorConfirmedResolution: false,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    const noteNotifId = asNotificationId(crypto.randomUUID());
    await container.repositories.notifications.notifications.save({
      id: noteNotifId,
      organizationId: DEMO_ORG_ID,
      recipientUserId: DEMO_MANAGER_USER_ID,
      eventId: asEventId(crypto.randomUUID()),
      category: 'FEEDBACK',
      priority: PRIORITIES.MEDIUM,
      titleKey: 'notifications.events.feedback_internal_note_created',
      summaryMetadata: { feedbackId: managerAuthoredFeedbackId },
      resourceType: 'FeedbackInternalNote',
      resourceId: managerAuthoredFeedbackId,
      deduplicationKey: `note-${managerAuthoredFeedbackId}`,
      createdAt: FIXED_NOW,
    });
    const openNoteResult = await container.services.notifications.openNotification(
      DEMO_MANAGER_USER_ID,
      DEMO_ORG_ID,
      noteNotifId,
    );
    expect(openNoteResult.allowed).toBe(false);
    expect(openNoteResult.reason).toBe('DENIED_OUT_OF_SCOPE');
  });

  it('covers complete §15 MSW round-trips (query filters, onboarding/reopen, help filters) and verifies canonical HTTP 401/403/409/422 responses', async () => {
    // 401 AuthenticationError when actor header is absent across §15 endpoints
    const unauthResponses = await Promise.all([
      fetch(`http://localhost/api/v1/organizations/${DEMO_ORG_ID}/backups`),
      fetch(`http://localhost/api/v1/organizations/${DEMO_ORG_ID}/trash`),
      fetch(`http://localhost/api/v1/organizations/${DEMO_ORG_ID}/settings/effective-policy`),
      fetch(`http://localhost/api/v1/organizations/${DEMO_ORG_ID}/onboarding`),
      fetch(`http://localhost/api/v1/organizations/${DEMO_ORG_ID}/help/catalog`),
    ]);
    for (const response of unauthResponses) {
      expect(response.status).toBe(401);
    }

    await expect(
      container.httpClient.get(`http://localhost/api/v1/organizations/${DEMO_ORG_ID}/backups`),
    ).rejects.toThrow(AuthenticationError);

    // 403 AuthorizationError when non-admin calls privileged §15 routes
    const forbiddenBackups = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/backups`,
      { headers: headersFor(DEMO_MEMBER_USER_ID) },
    );
    expect(forbiddenBackups.status).toBe(403);

    const forbiddenSettingsPatch = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/settings`,
      {
        method: 'PATCH',
        headers: headersFor(DEMO_MANAGER_USER_ID),
        body: JSON.stringify({ invitationExpiryDays: 10 }),
      },
    );
    expect(forbiddenSettingsPatch.status).toBe(403);

    const forbiddenDemoRestore = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/demo/restore`,
      {
        method: 'POST',
        headers: headersFor(DEMO_ADMIN_USER_ID),
        body: JSON.stringify({ confirmedExplicitly: true }),
      },
    );
    expect(forbiddenDemoRestore.status).toBe(403);

    // 409 ConflictError: restore/purge without confirmation & mandatory onboarding skip
    const createdBackup = await container.httpClient.post<Backup>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/backups`,
      { kind: 'MANUAL' },
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    const conflictBackupRestore = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/backups/${createdBackup.id}/restore`,
      {
        method: 'POST',
        headers: headersFor(DEMO_ADMIN_USER_ID),
        body: JSON.stringify({ confirmedExplicitly: false }),
      },
    );
    expect(conflictBackupRestore.status).toBe(409);

    const conflictMandatorySkip = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/onboarding/steps/member-complete-profile/skip`,
      {
        method: 'POST',
        headers: headersFor(DEMO_MEMBER_USER_ID),
        body: JSON.stringify({}),
      },
    );
    expect(conflictMandatorySkip.status).toBe(409);

    // 422 ValidationError: invalid query parameters and invalid request payloads
    const validationBadKind = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/backups?kind=INVALID_KIND`,
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(validationBadKind.status).toBe(422);

    const validationBadTrashBool = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/trash/TASK/${DEMO_TASK_IDS.FOUNDATION_TASK}?confirmedExplicitly=notabool`,
      {
        method: 'DELETE',
        headers: headersFor(DEMO_ADMIN_USER_ID),
      },
    );
    expect(validationBadTrashBool.status).toBe(422);

    const validationBadSettings = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/settings`,
      {
        method: 'PATCH',
        headers: headersFor(DEMO_ADMIN_USER_ID),
        body: JSON.stringify({ invitationExpiryDays: 999 }),
      },
    );
    expect(validationBadSettings.status).toBe(422);

    // Query filters & onboarding/reopen + help filters round-trips
    const manualOnlyBackups = await container.httpClient.get<readonly Backup[]>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/backups?kind=MANUAL`,
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(manualOnlyBackups).toHaveLength(1);
    expect(manualOnlyBackups[0]?.id).toBe(createdBackup.id);

    const taskForTrashFilter = await container.services.tasks.createTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_PROJECT_ID,
      { title: 'MSW Filtered Trash Task' },
    );
    await container.services.tasks.deleteTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      taskForTrashFilter.id,
    );
    const filteredTrash = await container.httpClient.get<readonly TrashItemSummary[]>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/trash?entityTypes=TASK&projectId=${DEMO_PROJECT_ID}&searchText=MSW`,
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(filteredTrash.map((i) => i.entityId)).toEqual([taskForTrashFilter.id]);

    // Dismiss then reopen onboarding
    const dismissed = await container.httpClient.post<OnboardingStateView>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/onboarding/dismiss`,
      {},
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(dismissed.dismissed).toBe(true);

    const reopened = await container.httpClient.post<OnboardingStateView>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/onboarding/reopen`,
      {},
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(reopened.dismissed).toBe(false);

    // Help catalog & tips filters
    const filteredHelp = await container.httpClient.get<readonly HelpEntry[]>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/help/catalog?type=FAQ&category=BACKUPS_TRASH_SETTINGS&q=sha256`,
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(filteredHelp.map((e) => e.id)).toEqual(['backups-export-import-faq']);

    const moduleTips = await container.httpClient.get<readonly ContextualHelpTip[]>(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/help/tips?routePath=/unknown&moduleKey=trash`,
      { headers: headersFor(DEMO_MEMBER_USER_ID) },
    );
    expect(moduleTips.map((t) => t.id)).toEqual(['tip-trash-restore']);
  });
});
