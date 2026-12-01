import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEMO_ADMIN_USER_ID,
  DEMO_BOARD_ID,
  DEMO_COLUMN_IDS,
  DEMO_FEEDBACK_IDS,
  DEMO_MANAGER_USER_ID,
  DEMO_MEMBER_USER_ID,
  DEMO_ORG_ID,
  DEMO_PROJECT_ID,
  DEMO_TASK_IDS,
  DEMO_TEAM_ID,
  createAppContainer,
  type AppCompositionContainer,
} from '@/app/composition';
import { InMemoryEphemeralSessionPointer } from '@/modules/authentication/infrastructure/session/ephemeral-session-pointer';
import { PERMISSION_CODES, PERMISSION_SCOPE_TYPES, asDenyRuleId } from '@/modules/authorization';
import { asOrganizationMemberId } from '@/modules/organizations';
import { PROJECT_MEMBER_ROLES, asProjectMemberId } from '@/modules/projects';
import { AuthorizationError, ConflictError } from '@/shared/errors';
import {
  MEMBERSHIP_STATUSES,
  ORGANIZATION_ROLES,
  PRIORITIES,
  asAttachmentId,
  asBoardColumnId,
  asEntityId,
  asIsoDateTime,
  asOrganizationId,
  asUserId,
  type IsoDateTime,
} from '@/shared/kernel';
import { PMS_DATABASE_NAME, ensureDatabaseOpen } from '@/shared/persistence';
import { TRASH_ENTITY_TYPES } from '../../index';

const FIXED_NOW = asIsoDateTime('2026-07-02T10:00:00.000Z');
const ORG_B_ID = asOrganizationId('99999999-9999-4999-8999-999999998001');
const ORG_B_ADMIN_ID = asUserId('99999999-9999-4999-8999-999999998002');

describe('TrashService — Dexie Integration, RBAC/ABAC Scopes, Cenário 19 & Safe Purge (F12-T05)', () => {
  let container: AppCompositionContainer;
  let clockMs: number;

  const nextNow = (): IsoDateTime => {
    clockMs += 1000;
    return asIsoDateTime(new Date(clockMs).toISOString());
  };

  beforeEach(async () => {
    clockMs = Date.parse(FIXED_NOW);
    container = createAppContainer({
      ephemeralSessionPointer: new InMemoryEphemeralSessionPointer(),
      dbOptions: {
        databaseName: `${PMS_DATABASE_NAME}_trash_int_${crypto.randomUUID()}`,
        indexedDB: new IDBFactory(),
        IDBKeyRange,
      },
      now: nextNow,
    });
    await ensureDatabaseOpen(container.db);
    await container.seedDemoOrganization(FIXED_NOW);
  });

  afterEach(async () => {
    if (container.db.isOpen()) {
      container.db.close();
    }
    await container.db.delete();
  });

  it('enforces strict RBAC/ABAC scopes for ADMIN (all 6 types), MANAGER (only managedProjectIds), and MEMBER (Default Deny unless allowMemberTrashAccess === true for own items in participated projects)', async () => {
    // Seed a second project NOT managed by DEMO_MANAGER_USER_ID and NOT participated by DEMO_MEMBER_USER_ID
    const unmanagedProject = await container.services.projects.createProject(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      { name: 'Projeto Privado Unmanaged' },
    );
    const unmanagedTask = await container.services.tasks.createTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      unmanagedProject.id,
      { title: 'Tarefa Projeto Não Gerido' },
    );
    await container.services.tasks.deleteTask(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, unmanagedTask.id);
    await container.services.projects.deleteProject(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      unmanagedProject.id,
    );

    // Seed deleted items of all 6 types in DEMO_ORG_ID
    const deletedTeam = await container.services.teams.createTeam(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
      name: 'Equipe Lixeira 6 Tipos',
    });
    await container.services.teams.deleteTeam(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, deletedTeam.id);

    const memberOwnTask = await container.services.tasks.createTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_PROJECT_ID,
      { title: 'Tarefa do Admin atribuída ao Membro', assigneeId: DEMO_MEMBER_USER_ID },
    );
    const memberOwnComment = await container.services.tasks.addTaskComment(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
      DEMO_TASK_IDS.FOUNDATION_TASK,
      { body: 'Comentário próprio do Membro na lixeira' },
    );
    const adminComment = await container.services.tasks.addTaskComment(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_TASK_IDS.FOUNDATION_TASK,
      { body: 'Comentário exclusivo do Admin na lixeira' },
    );
    await container.services.tasks.deleteTaskComment(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
      DEMO_TASK_IDS.FOUNDATION_TASK,
      memberOwnComment.id,
    );
    await container.services.tasks.deleteTaskComment(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_TASK_IDS.FOUNDATION_TASK,
      adminComment.id,
    );
    await container.services.tasks.deleteTask(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, memberOwnTask.id);

    const unusedCategory = await container.services.feedback.createFeedbackCategory(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      { code: 'TRASH_CAT_6', name: 'Categoria Lixeira', sortOrder: 99 },
    );
    await container.services.feedback.deleteFeedbackCategory(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      unusedCategory.category.id,
    );

    const unusedReason = await container.services.feedback.createFeedbackContestReason(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      { code: 'TRASH_REASON_6', name: 'Motivo Lixeira', sortOrder: 99 },
    );
    await container.services.feedback.deleteFeedbackContestReason(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      unusedReason.reason.id,
    );

    // 1. ADMIN sees all 6 deleted entity types
    const adminItems = await container.services.trash.listTrashItems(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
    );
    const adminTypes = new Set(adminItems.map((i) => i.entityType));
    expect(adminTypes).toEqual(
      new Set([
        TRASH_ENTITY_TYPES.PROJECT,
        TRASH_ENTITY_TYPES.TEAM,
        TRASH_ENTITY_TYPES.TASK,
        TRASH_ENTITY_TYPES.TASK_COMMENT,
        TRASH_ENTITY_TYPES.FEEDBACK_CATEGORY,
        TRASH_ENTITY_TYPES.FEEDBACK_CONTEST_REASON,
      ]),
    );

    // 2. MANAGER sees only items from managedProjectIds (DEMO_PROJECT_ID), never TEAM, categories, reasons, or unmanagedProject
    const managerItems = await container.services.trash.listTrashItems(
      DEMO_MANAGER_USER_ID,
      DEMO_ORG_ID,
    );
    expect(managerItems.some((i) => i.entityId === memberOwnTask.id)).toBe(true);
    expect(managerItems.some((i) => i.entityId === memberOwnComment.id)).toBe(true);
    expect(managerItems.some((i) => i.entityId === unmanagedProject.id)).toBe(false);
    expect(managerItems.some((i) => i.entityId === unmanagedTask.id)).toBe(false);
    expect(managerItems.some((i) => i.entityId === deletedTeam.id)).toBe(false);
    expect(managerItems.some((i) => i.entityId === unusedCategory.category.id)).toBe(false);
    expect(managerItems.some((i) => i.entityId === unusedReason.reason.id)).toBe(false);

    // MANAGER denied restoring unmanaged item
    await expect(
      container.services.trash.restoreTrashItem(DEMO_MANAGER_USER_ID, DEMO_ORG_ID, {
        entityType: TRASH_ENTITY_TYPES.PROJECT,
        entityId: unmanagedProject.id,
      }),
    ).rejects.toThrow(AuthorizationError);

    // 3. MEMBER blocked by default (Default Deny)
    const memberDefaultItems = await container.services.trash.listTrashItems(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
    );
    expect(memberDefaultItems).toHaveLength(0);
    await expect(
      container.services.trash.restoreTrashItem(DEMO_MEMBER_USER_ID, DEMO_ORG_ID, {
        entityType: TRASH_ENTITY_TYPES.TASK_COMMENT,
        entityId: memberOwnComment.id,
      }),
    ).rejects.toThrow(AuthorizationError);

    // Enable allowMemberTrashAccess via SettingsService -> MEMBER sees only own items in participated projects
    await container.services.settings.updateOrganizationSettings(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
      pendingPermissionDefaults: { allowMemberTrashAccess: true },
    });

    const memberAllowedItems = await container.services.trash.listTrashItems(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
    );
    expect(memberAllowedItems.some((i) => i.entityId === memberOwnComment.id)).toBe(true);
    expect(memberAllowedItems.some((i) => i.entityId === adminComment.id)).toBe(false);
    expect(memberAllowedItems.some((i) => i.entityId === unmanagedTask.id)).toBe(false);
    expect(memberAllowedItems.some((i) => i.entityId === deletedTeam.id)).toBe(false);

    // ExplicitDenyRule overrides allowMemberTrashAccess (Deny Overrides)
    await container.repositories.authorization.explicitDenyRules.save({
      id: asDenyRuleId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      targetUserId: DEMO_MEMBER_USER_ID,
      permission: PERMISSION_CODES.TRASH_VIEW,
      scopeType: PERMISSION_SCOPE_TYPES.ORGANIZATION,
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      reason: 'Deny Overrides test',
    });
    expect(
      await container.services.trash.listTrashItems(DEMO_MEMBER_USER_ID, DEMO_ORG_ID),
    ).toHaveLength(0);
  });

  it('Cenário 19: enforces referential integrity on restore (deleted/archived parents), delegates Task restore (relocated column & WIP), and never reactivates revoked PermissionGrants', async () => {
    // 1. Project linked to Team: deleting both blocks restoring Project until Team is restored
    const linkedTeam = await container.services.teams.createTeam(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
      name: 'Equipe Pai Cenário 19',
    });
    const linkedProject = await container.services.projects.createProject(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      { name: 'Projeto Vinculado Cenário 19', teamId: linkedTeam.id },
    );

    const projectGrant = await container.services.authorization.grantPermission(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      {
        granteeUserId: DEMO_MEMBER_USER_ID,
        permission: PERMISSION_CODES.TASK_CREATE,
        scopeType: PERMISSION_SCOPE_TYPES.PROJECT,
        scopeId: asEntityId(linkedProject.id),
        reason: 'Temporary grant before delete',
      },
    );
    const teamGrant = await container.services.authorization.grantPermission(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      {
        granteeUserId: DEMO_MANAGER_USER_ID,
        permission: PERMISSION_CODES.TEAM_UPDATE,
        scopeType: PERMISSION_SCOPE_TYPES.TEAM,
        scopeId: asEntityId(linkedTeam.id),
        reason: 'Temporary team grant before delete',
      },
    );

    await container.services.projects.deleteProject(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      linkedProject.id,
    );
    await container.services.teams.deleteTeam(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, linkedTeam.id);

    // Restoring Project while Team is deleted fails with ConflictError
    await expect(
      container.services.trash.restoreTrashItem(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
        entityType: TRASH_ENTITY_TYPES.PROJECT,
        entityId: linkedProject.id,
      }),
    ).rejects.toThrow(ConflictError);

    // Restore Team first -> succeeds, and teamGrant remains revoked
    await container.services.trash.restoreTrashItem(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
      entityType: TRASH_ENTITY_TYPES.TEAM,
      entityId: linkedTeam.id,
    });
    const teamGrantAfter = await container.repositories.authorization.permissionGrants.findById(
      DEMO_ORG_ID,
      teamGrant.id,
    );
    expect(teamGrantAfter?.revokedAt).toBeDefined();

    // Now restore Project -> succeeds, and projectGrant remains revoked
    await container.services.trash.restoreTrashItem(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
      entityType: TRASH_ENTITY_TYPES.PROJECT,
      entityId: linkedProject.id,
    });
    const projectGrantAfter = await container.repositories.authorization.permissionGrants.findById(
      DEMO_ORG_ID,
      projectGrant.id,
    );
    expect(projectGrantAfter?.revokedAt).toBeDefined();

    // 2. Task & TaskComment parent integrity (deleted/archived project, deleted task)
    const testTask = await container.services.tasks.createTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      linkedProject.id,
      { title: 'Tarefa Cenário 19' },
    );
    const testComment = await container.services.tasks.addTaskComment(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      testTask.id,
      { body: 'Comentário Cenário 19' },
    );

    await container.services.tasks.deleteTaskComment(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      testTask.id,
      testComment.id,
    );
    await container.services.tasks.deleteTask(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, testTask.id);

    // Cannot restore TaskComment while parent Task is deleted
    await expect(
      container.services.trash.restoreTrashItem(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
        entityType: TRASH_ENTITY_TYPES.TASK_COMMENT,
        entityId: testComment.id,
      }),
    ).rejects.toThrow(ConflictError);

    // Delete linkedProject -> cannot restore Task while parent Project is deleted
    await container.services.projects.deleteProject(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      linkedProject.id,
    );
    await expect(
      container.services.trash.restoreTrashItem(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
        entityType: TRASH_ENTITY_TYPES.TASK,
        entityId: testTask.id,
      }),
    ).rejects.toThrow(ConflictError);

    // Restore project and archive it -> restoring Task while Project is archived also blocked
    await container.services.trash.restoreTrashItem(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
      entityType: TRASH_ENTITY_TYPES.PROJECT,
      entityId: linkedProject.id,
    });
    await container.services.projects.archiveProject(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      linkedProject.id,
    );
    await expect(
      container.services.trash.restoreTrashItem(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
        entityType: TRASH_ENTITY_TYPES.TASK,
        entityId: testTask.id,
      }),
    ).rejects.toThrow(ConflictError);

    // Unarchive project -> restore Task -> restore TaskComment
    await container.services.projects.restoreProject(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      linkedProject.id,
    );
    await container.services.trash.restoreTrashItem(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
      entityType: TRASH_ENTITY_TYPES.TASK,
      entityId: testTask.id,
    });
    const restoredComment = await container.services.trash.restoreTrashItem(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      {
        entityType: TRASH_ENTITY_TYPES.TASK_COMMENT,
        entityId: testComment.id,
      },
    );
    expect(restoredComment.restored).toBe(true);

    // 3. TaskService.restoreTask delegation: WIP limit full & removed/archived column reallocation
    const demoTaskMoved = await container.services.tasks.createTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_PROJECT_ID,
      { title: 'Task in custom operational column' },
    );
    const customColId = asBoardColumnId(crypto.randomUUID());
    await container.repositories.kanban.boardColumns.save({
      id: customColId,
      organizationId: DEMO_ORG_ID,
      boardId: DEMO_BOARD_ID,
      name: 'Coluna Temporária',
      columnRole: 'OPERATIONAL',
      order: 25,
      wipLimit: 1,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.tasks.tasks.save({
      ...(await container.repositories.tasks.tasks.findById(DEMO_ORG_ID, demoTaskMoved.id))!,
      columnId: customColId,
    });
    await container.services.tasks.deleteTask(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, demoTaskMoved.id);

    // Place another active task in customColId to saturate WIP limit = 1
    const blockerTask = await container.services.tasks.createTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_PROJECT_ID,
      { title: 'Blocker WIP Task' },
    );
    await container.repositories.tasks.tasks.save({
      ...(await container.repositories.tasks.tasks.findById(DEMO_ORG_ID, blockerTask.id))!,
      columnId: customColId,
    });

    // Restore fails due to WIP limit exceeded in target column
    await expect(
      container.services.trash.restoreTrashItem(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
        entityType: TRASH_ENTITY_TYPES.TASK,
        entityId: demoTaskMoved.id,
      }),
    ).rejects.toThrow(ConflictError);

    // Archive/remove customColId -> restore relocates task to INITIAL column (DEMO_COLUMN_IDS.TODO)
    await container.repositories.kanban.boardColumns.save({
      ...(await container.repositories.kanban.boardColumns.findById(DEMO_ORG_ID, customColId))!,
      archivedAt: FIXED_NOW,
    });
    const relocatedRestore = await container.services.trash.restoreTrashItem(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      {
        entityType: TRASH_ENTITY_TYPES.TASK,
        entityId: demoTaskMoved.id,
      },
    );
    expect(relocatedRestore.restored).toBe(true);
    expect(relocatedRestore.columnId).toBe(DEMO_COLUMN_IDS.TODO);
  });

  it('enforces TRASH_DELETE_PERMANENTLY (ADMIN only, explicit confirmation, blocks dependents/historical refs, purges attachments/blobs safely and isolates orgs)', async () => {
    // Seed ORG_B with a deleted task to prove purge never affects ORG_B
    await container.repositories.users.users.save({
      id: ORG_B_ADMIN_ID,
      email: 'orgb-trash-admin@example.com',
      displayName: 'Org B Trash Admin',
      acceptedTermsAt: FIXED_NOW,
      emailVerifiedSimulated: true,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.organizations.organizations.save({
      id: ORG_B_ID,
      name: 'Org B Trash',
      slug: 'org-b-trash',
      isDemo: false,
      createdByUserId: ORG_B_ADMIN_ID,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.organizations.organizationMembers.save({
      id: asOrganizationMemberId('99999999-9999-4999-8999-999999998003'),
      organizationId: ORG_B_ID,
      userId: ORG_B_ADMIN_ID,
      role: ORGANIZATION_ROLES.ADMIN,
      status: MEMBERSHIP_STATUSES.ACTIVE,
      joinedAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    const orgBProject = await container.services.projects.createProject(ORG_B_ADMIN_ID, ORG_B_ID, {
      name: 'Org B Project',
    });
    const orgBTask = await container.services.tasks.createTask(
      ORG_B_ADMIN_ID,
      ORG_B_ID,
      orgBProject.id,
      { title: 'Org B Intact Task' },
    );

    // 1. Task with comment -> purge blocked until comment is purged
    const disposableTask = await container.services.tasks.createTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_PROJECT_ID,
      { title: 'Task with attachment & comment', priority: PRIORITIES.LOW },
    );
    const comment = await container.services.tasks.addTaskComment(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      disposableTask.id,
      { body: 'Comment blocking task purge' },
    );
    const attachmentId = asAttachmentId(crypto.randomUUID());
    await container.attachmentBlobStore.putBlob({
      attachmentId,
      organizationId: DEMO_ORG_ID,
      mimeType: 'text/plain',
      bytes: new Uint8Array([1, 2, 3, 4]),
    });
    await container.repositories.tasks.taskAttachments.save({
      id: attachmentId,
      organizationId: DEMO_ORG_ID,
      taskId: disposableTask.id,
      fileName: 'evidence.txt',
      mimeType: 'text/plain',
      sizeBytes: 4,
      checksumSha256: 'a'.repeat(64),
      uploadedBy: DEMO_ADMIN_USER_ID,
      uploadedAt: FIXED_NOW,
    });

    await container.services.tasks.deleteTaskComment(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      disposableTask.id,
      comment.id,
    );
    await container.services.tasks.deleteTask(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, disposableTask.id);

    // MANAGER and MEMBER denied purge even with confirmedExplicitly: true
    await expect(
      container.services.trash.purgeTrashItem(DEMO_MANAGER_USER_ID, DEMO_ORG_ID, {
        entityType: TRASH_ENTITY_TYPES.TASK,
        entityId: disposableTask.id,
        confirmedExplicitly: true,
      }),
    ).rejects.toThrow(AuthorizationError);
    await expect(
      container.services.trash.purgeTrashItem(DEMO_MEMBER_USER_ID, DEMO_ORG_ID, {
        entityType: TRASH_ENTITY_TYPES.TASK,
        entityId: disposableTask.id,
        confirmedExplicitly: true,
      }),
    ).rejects.toThrow(AuthorizationError);

    // Missing confirmedExplicitly fails closed (ConflictError)
    await expect(
      container.services.trash.purgeTrashItem(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
        entityType: TRASH_ENTITY_TYPES.TASK_COMMENT,
        entityId: comment.id,
        confirmedExplicitly: false,
      }),
    ).rejects.toThrow(ConflictError);

    // Task cannot be purged while comment dependent still exists
    await expect(
      container.services.trash.purgeTrashItem(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
        entityType: TRASH_ENTITY_TYPES.TASK,
        entityId: disposableTask.id,
        confirmedExplicitly: true,
      }),
    ).rejects.toThrow(ConflictError);

    // Purge comment first, then purge task -> cleans attachment blob too
    const purgedComment = await container.services.trash.purgeTrashItem(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      {
        entityType: TRASH_ENTITY_TYPES.TASK_COMMENT,
        entityId: comment.id,
        confirmedExplicitly: true,
      },
    );
    expect(purgedComment.purged).toBe(true);

    const purgedTask = await container.services.trash.purgeTrashItem(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      {
        entityType: TRASH_ENTITY_TYPES.TASK,
        entityId: disposableTask.id,
        confirmedExplicitly: true,
        reason: 'Clean obsolete task and blob',
      },
    );
    expect(purgedTask.purged).toBe(true);
    expect(
      await container.repositories.tasks.tasks.findById(DEMO_ORG_ID, disposableTask.id),
    ).toBeNull();
    expect(await container.attachmentBlobStore.getBlob(DEMO_ORG_ID, attachmentId)).toBeNull();

    // 2. Historical reference blocks purge of FeedbackCategory used by a Feedback
    const existingFeedback = await container.repositories.feedback.feedbacks.findById(
      DEMO_ORG_ID,
      DEMO_FEEDBACK_IDS.IN_PROGRESS_BUG,
    );
    expect(existingFeedback).not.toBeNull();
    const usedCategory = await container.repositories.feedback.feedbackCategories.findById(
      DEMO_ORG_ID,
      existingFeedback!.categoryId,
    );
    await container.repositories.feedback.feedbackCategories.saveCategory({
      ...usedCategory!,
      deletedAt: FIXED_NOW,
      deletedBy: DEMO_ADMIN_USER_ID,
    });
    await expect(
      container.services.trash.purgeTrashItem(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
        entityType: TRASH_ENTITY_TYPES.FEEDBACK_CATEGORY,
        entityId: usedCategory!.id,
        confirmedExplicitly: true,
      }),
    ).rejects.toThrow(ConflictError);

    // 3. Team with active project cannot be purged
    await container.repositories.teams.teams.save({
      ...(await container.repositories.teams.teams.findById(DEMO_ORG_ID, DEMO_TEAM_ID))!,
      deletedAt: FIXED_NOW,
      deletedBy: DEMO_ADMIN_USER_ID,
    });
    await expect(
      container.services.trash.purgeTrashItem(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
        entityType: TRASH_ENTITY_TYPES.TEAM,
        entityId: DEMO_TEAM_ID,
        confirmedExplicitly: true,
      }),
    ).rejects.toThrow(ConflictError);

    // 4. Standalone project without tasks/cycles can be purged
    const emptyProject = await container.services.projects.createProject(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      { name: 'Empty Project For Purge' },
    );
    await container.repositories.projects.projectMembers.save({
      id: asProjectMemberId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      projectId: emptyProject.id,
      userId: DEMO_MEMBER_USER_ID,
      projectRole: PROJECT_MEMBER_ROLES.PARTICIPANT,
      joinedAt: FIXED_NOW,
    });
    await container.services.projects.deleteProject(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      emptyProject.id,
    );
    const purgedProject = await container.services.trash.purgeTrashItem(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      {
        entityType: TRASH_ENTITY_TYPES.PROJECT,
        entityId: emptyProject.id,
        confirmedExplicitly: true,
      },
    );
    expect(purgedProject.purged).toBe(true);
    expect(
      await container.repositories.projects.projects.findById(DEMO_ORG_ID, emptyProject.id),
    ).toBeNull();

    // ORG_B remains 100% intact
    expect(await container.repositories.tasks.tasks.findById(ORG_B_ID, orgBTask.id)).not.toBeNull();
  });
});
