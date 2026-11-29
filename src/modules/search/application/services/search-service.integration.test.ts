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
import {
  GRANT_STATUSES,
  PERMISSION_CODES,
  PERMISSION_SCOPE_TYPES,
  asDenyRuleId,
} from '@/modules/authorization';
import {
  FEEDBACK_STATUSES,
  asFeedbackInternalNoteId,
  asFeedbackMessageId,
} from '@/modules/feedback/domain/feedback';
import { IMPEDIMENT_CATEGORIES, IMPEDIMENT_STATUSES } from '@/modules/impediments';
import { asOrganizationMemberId } from '@/modules/organizations';
import { PROJECT_MEMBER_ROLES, PROJECT_STATUSES, asProjectMemberId } from '@/modules/projects';
import { SUBTASK_STATUSES, asTagId, asTaskCommentId } from '@/modules/tasks';
import { asTeamMemberId } from '@/modules/teams';
import {
  IMPEDIMENT_SEVERITIES,
  MEMBERSHIP_STATUSES,
  ORGANIZATION_ROLES,
  PRIORITIES,
  TASK_STATUSES,
  asAttachmentId,
  asEntityId,
  asFeedbackCycleId,
  asFeedbackId,
  asGrantId,
  asImpedimentId,
  asIsoDateTime,
  asOrganizationId,
  asProjectId,
  asSubtaskId,
  asTaskId,
  asTeamId,
  asUserId,
} from '@/shared/kernel';
import { createLogger, createMemoryLogSink } from '@/shared/logging';
import { PMS_DATABASE_NAME, ensureDatabaseOpen } from '@/shared/persistence';
import { SEARCH_ENTITY_TYPES } from '../../index';

const FIXED_NOW = asIsoDateTime('2026-05-18T10:00:00.000Z');

const PRIVATE_PROJECT_ID = asProjectId('88888888-8888-4888-8888-888888888901');
const ARCHIVED_PROJECT_ID = asProjectId('88888888-8888-4888-8888-888888888902');
const DELETED_PROJECT_ID = asProjectId('88888888-8888-4888-8888-888888888903');

const PRIVATE_TEAM_ID = asTeamId('88888888-8888-4888-8888-888888888911');
const DELETED_TEAM_ID = asTeamId('88888888-8888-4888-8888-888888888912');

const VISIBLE_TASK_ID = asTaskId('88888888-8888-4888-8888-888888888921');
const PRIVATE_TASK_ID = asTaskId('88888888-8888-4888-8888-888888888922');
const DELETED_TASK_ID = asTaskId('88888888-8888-4888-8888-888888888923');
const ARCHIVED_TASK_ID = asTaskId('88888888-8888-4888-8888-888888888924');

const VISIBLE_SUBTASK_ID = asSubtaskId('88888888-8888-4888-8888-888888888931');
const PRIVATE_SUBTASK_ID = asSubtaskId('88888888-8888-4888-8888-888888888932');
const DELETED_TASK_SUBTASK_ID = asSubtaskId('88888888-8888-4888-8888-888888888933');

const VISIBLE_IMPEDIMENT_ID = asImpedimentId('88888888-8888-4888-8888-888888888941');
const PRIVATE_IMPEDIMENT_ID = asImpedimentId('88888888-8888-4888-8888-888888888942');

const VISIBLE_COMMENT_ID = asTaskCommentId('88888888-8888-4888-8888-888888888951');
const DELETED_COMMENT_ID = asTaskCommentId('88888888-8888-4888-8888-888888888952');

const VISIBLE_TAG_ID = asTagId('88888888-8888-4888-8888-888888888961');
const PRIVATE_TAG_ID = asTagId('88888888-8888-4888-8888-888888888962');

const OTHER_FEEDBACK_ID = asFeedbackId('88888888-8888-4888-8888-888888888971');
const VISIBLE_FB_MSG_ID = asFeedbackMessageId('88888888-8888-4888-8888-888888888972');
const OTHER_FB_MSG_ID = asFeedbackMessageId('88888888-8888-4888-8888-888888888973');

const SHARED_PEER_USER_ID = asUserId('88888888-8888-4888-8888-888888888981');
const ISOLATED_USER_ID = asUserId('88888888-8888-4888-8888-888888888982');

const ORG_B_ID = asOrganizationId('99999999-9999-4999-8999-999999999501');
const ORG_B_ADMIN_ID = asUserId('99999999-9999-4999-8999-999999999502');
const ORG_B_PROJECT_ID = asProjectId('99999999-9999-4999-8999-999999999503');

describe('SearchService — Integration, Scenario 15 Item-by-Item Auth, deletedAt & Internal Note Segregation (F11-T05)', () => {
  let container: AppCompositionContainer;

  beforeEach(async () => {
    const logger = createLogger({ minLevel: 'warn', sink: createMemoryLogSink() });
    container = createAppContainer({
      logger,
      ephemeralSessionPointer: new InMemoryEphemeralSessionPointer(),
      dbOptions: {
        databaseName: `${PMS_DATABASE_NAME}_search_int_${crypto.randomUUID()}`,
        indexedDB: new IDBFactory(),
        IDBKeyRange,
      },
      now: () => FIXED_NOW,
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

  it('enforces Scenario 15 item-by-item authorization across all 10 entity types before counting/grouping and blocks SUBTASK_COMPLETE without TASK_VIEW', async () => {
    // 1. Seed visible & private projects, archived project, and deleted project
    await container.repositories.projects.projects.save({
      id: PRIVATE_PROJECT_ID,
      organizationId: DEMO_ORG_ID,
      name: 'Projeto Orion Privado',
      status: PROJECT_STATUSES.ACTIVE,
      ownerUserId: DEMO_ADMIN_USER_ID,
      inactivityThresholdDays: 7,
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.projects.projects.save({
      id: ARCHIVED_PROJECT_ID,
      organizationId: DEMO_ORG_ID,
      name: 'Projeto Orion Arquivado',
      status: PROJECT_STATUSES.ARCHIVED,
      archivedAt: FIXED_NOW,
      ownerUserId: DEMO_ADMIN_USER_ID,
      inactivityThresholdDays: 7,
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.projects.projectMembers.save({
      id: asProjectMemberId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      projectId: ARCHIVED_PROJECT_ID,
      userId: DEMO_MEMBER_USER_ID,
      projectRole: PROJECT_MEMBER_ROLES.PARTICIPANT,
      joinedAt: FIXED_NOW,
    });
    await container.repositories.projects.projects.save({
      id: DELETED_PROJECT_ID,
      organizationId: DEMO_ORG_ID,
      name: 'Projeto Orion Excluido',
      status: PROJECT_STATUSES.ACTIVE,
      ownerUserId: DEMO_ADMIN_USER_ID,
      inactivityThresholdDays: 7,
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
      deletedAt: FIXED_NOW,
    });

    // 2. Seed teams (DEMO_TEAM_ID already has DEMO_MEMBER_USER_ID; PRIVATE_TEAM_ID does not)
    const demoTeam = await container.repositories.teams.teams.findById(DEMO_ORG_ID, DEMO_TEAM_ID);
    await container.repositories.teams.teams.save({
      ...demoTeam!,
      name: 'Equipe Orion Visivel',
    });
    await container.repositories.teams.teams.save({
      id: PRIVATE_TEAM_ID,
      organizationId: DEMO_ORG_ID,
      name: 'Equipe Orion Privada',
      managerUserIds: [DEMO_ADMIN_USER_ID],
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.teams.teams.save({
      id: DELETED_TEAM_ID,
      organizationId: DEMO_ORG_ID,
      name: 'Equipe Orion Excluida',
      managerUserIds: [DEMO_ADMIN_USER_ID],
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
      deletedAt: FIXED_NOW,
    });

    // 3. Seed Tags and Tasks (visible, private, archived, deleted)
    await container.repositories.tasks.tags.save({
      id: VISIBLE_TAG_ID,
      organizationId: DEMO_ORG_ID,
      name: 'OrionTagVisivel',
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.tasks.tags.save({
      id: PRIVATE_TAG_ID,
      organizationId: DEMO_ORG_ID,
      name: 'OrionTagPrivada',
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });

    await container.repositories.tasks.tasks.save({
      id: VISIBLE_TASK_ID,
      organizationId: DEMO_ORG_ID,
      projectId: DEMO_PROJECT_ID,
      boardId: DEMO_BOARD_ID,
      columnId: DEMO_COLUMN_IDS.TODO,
      title: 'Tarefa Orion Visivel',
      status: TASK_STATUSES.TODO,
      priority: PRIORITIES.HIGH,
      assigneeId: DEMO_MEMBER_USER_ID,
      order: 10,
      tagIds: [VISIBLE_TAG_ID],
      lastMovedAt: FIXED_NOW,
      lastActivityAt: FIXED_NOW,
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });

    await container.repositories.tasks.tasks.save({
      id: PRIVATE_TASK_ID,
      organizationId: DEMO_ORG_ID,
      projectId: PRIVATE_PROJECT_ID,
      boardId: DEMO_BOARD_ID,
      columnId: DEMO_COLUMN_IDS.TODO,
      title: 'Tarefa Orion Privada',
      status: TASK_STATUSES.TODO,
      priority: PRIORITIES.HIGH,
      assigneeId: DEMO_ADMIN_USER_ID,
      order: 11,
      tagIds: [PRIVATE_TAG_ID],
      lastMovedAt: FIXED_NOW,
      lastActivityAt: FIXED_NOW,
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });

    // Grant SUBTASK_COMPLETE on PRIVATE_TASK_ID to MEMBER WITHOUT TASK_VIEW -> MUST NOT expose subtask or task!
    await container.repositories.authorization.permissionGrants.save({
      id: asGrantId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      granteeUserId: DEMO_MEMBER_USER_ID,
      grantedByUserId: DEMO_ADMIN_USER_ID,
      grantedByRole: ORGANIZATION_ROLES.ADMIN,
      permission: PERMISSION_CODES.SUBTASK_COMPLETE,
      scopeType: PERMISSION_SCOPE_TYPES.RESOURCE,
      scopeId: asEntityId(PRIVATE_TASK_ID),
      status: GRANT_STATUSES.ACTIVE,
      reason: 'Grant pontual sem TASK_VIEW',
      grantedAt: FIXED_NOW,
    });

    await container.repositories.tasks.tasks.save({
      id: DELETED_TASK_ID,
      organizationId: DEMO_ORG_ID,
      projectId: DEMO_PROJECT_ID,
      boardId: DEMO_BOARD_ID,
      columnId: DEMO_COLUMN_IDS.TODO,
      title: 'Tarefa Orion Excluida',
      status: TASK_STATUSES.TODO,
      priority: PRIORITIES.LOW,
      assigneeId: DEMO_MEMBER_USER_ID,
      order: 12,
      tagIds: [],
      lastMovedAt: FIXED_NOW,
      lastActivityAt: FIXED_NOW,
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
      deletedAt: FIXED_NOW,
    });

    await container.repositories.tasks.tasks.save({
      id: ARCHIVED_TASK_ID,
      organizationId: DEMO_ORG_ID,
      projectId: ARCHIVED_PROJECT_ID,
      boardId: DEMO_BOARD_ID,
      columnId: DEMO_COLUMN_IDS.TODO,
      title: 'Tarefa Orion Arquivada',
      status: TASK_STATUSES.TODO,
      priority: PRIORITIES.LOW,
      assigneeId: DEMO_MEMBER_USER_ID,
      order: 13,
      tagIds: [],
      lastMovedAt: FIXED_NOW,
      lastActivityAt: FIXED_NOW,
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });

    // 4. Subtasks, Impediments, Comments
    await container.repositories.tasks.subtasks.save({
      id: VISIBLE_SUBTASK_ID,
      organizationId: DEMO_ORG_ID,
      taskId: VISIBLE_TASK_ID,
      title: 'Subtarefa Orion Visivel',
      required: true,
      status: SUBTASK_STATUSES.OPEN,
      order: 1,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.tasks.subtasks.save({
      id: PRIVATE_SUBTASK_ID,
      organizationId: DEMO_ORG_ID,
      taskId: PRIVATE_TASK_ID,
      title: 'Subtarefa Orion Privada',
      required: true,
      status: SUBTASK_STATUSES.OPEN,
      assigneeId: DEMO_MEMBER_USER_ID,
      order: 1,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.tasks.subtasks.save({
      id: DELETED_TASK_SUBTASK_ID,
      organizationId: DEMO_ORG_ID,
      taskId: DELETED_TASK_ID,
      title: 'Subtarefa Orion de Tarefa Excluida',
      required: false,
      status: SUBTASK_STATUSES.OPEN,
      order: 1,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });

    await container.repositories.impediments.impediments.save({
      id: VISIBLE_IMPEDIMENT_ID,
      organizationId: DEMO_ORG_ID,
      projectId: DEMO_PROJECT_ID,
      taskId: VISIBLE_TASK_ID,
      category: IMPEDIMENT_CATEGORIES.TECHNICAL_ISSUE,
      severity: IMPEDIMENT_SEVERITIES.HIGH,
      description: 'Impedimento Orion Visivel',
      status: IMPEDIMENT_STATUSES.OPEN,
      openedByUserId: DEMO_MEMBER_USER_ID,
      openedAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.impediments.impediments.save({
      id: PRIVATE_IMPEDIMENT_ID,
      organizationId: DEMO_ORG_ID,
      projectId: PRIVATE_PROJECT_ID,
      taskId: PRIVATE_TASK_ID,
      category: IMPEDIMENT_CATEGORIES.EXTERNAL_DEPENDENCY,
      severity: IMPEDIMENT_SEVERITIES.CRITICAL,
      description: 'Impedimento Orion Privado',
      status: IMPEDIMENT_STATUSES.OPEN,
      openedByUserId: DEMO_ADMIN_USER_ID,
      openedAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });

    await container.repositories.tasks.taskComments.save({
      id: VISIBLE_COMMENT_ID,
      organizationId: DEMO_ORG_ID,
      taskId: VISIBLE_TASK_ID,
      authorUserId: DEMO_MEMBER_USER_ID,
      body: 'Comentario Orion Visivel',
      isSystem: false,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.tasks.taskComments.save({
      id: DELETED_COMMENT_ID,
      organizationId: DEMO_ORG_ID,
      taskId: VISIBLE_TASK_ID,
      authorUserId: DEMO_MEMBER_USER_ID,
      body: 'Comentario Orion Excluido',
      isSystem: false,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
      deletedAt: FIXED_NOW,
    });

    // 5. Feedback + FeedbackMessage (own vs other author)
    const categories =
      await container.repositories.feedback.feedbackCategories.listByOrganization(DEMO_ORG_ID);
    const versions =
      await container.repositories.feedback.feedbackCategories.listAllVersionsByOrganization(
        DEMO_ORG_ID,
      );
    await container.repositories.feedback.feedbacks.save({
      id: OTHER_FEEDBACK_ID,
      organizationId: DEMO_ORG_ID,
      authorUserId: DEMO_MANAGER_USER_ID,
      moduleKey: 'tasks',
      categoryId: categories[0]!.id,
      categoryVersionId: versions[0]!.id,
      title: 'Feedback Orion Outro Autor',
      description: 'Descricao Orion privada',
      priority: PRIORITIES.MEDIUM,
      status: FEEDBACK_STATUSES.RECEIVED,
      currentCycleId: asFeedbackCycleId(crypto.randomUUID()),
      authorConfirmedResolution: false,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.feedback.feedbackMessages.append({
      id: VISIBLE_FB_MSG_ID,
      organizationId: DEMO_ORG_ID,
      feedbackId: DEMO_FEEDBACK_IDS.IN_PROGRESS_BUG,
      cycleId: asFeedbackCycleId(crypto.randomUUID()),
      authorUserId: DEMO_MEMBER_USER_ID,
      body: 'Mensagem publica Orion visivel ao autor',
      createdAt: FIXED_NOW,
    });
    await container.repositories.feedback.feedbackMessages.append({
      id: OTHER_FB_MSG_ID,
      organizationId: DEMO_ORG_ID,
      feedbackId: OTHER_FEEDBACK_ID,
      cycleId: asFeedbackCycleId(crypto.randomUUID()),
      authorUserId: DEMO_MANAGER_USER_ID,
      body: 'Mensagem publica Orion de outro feedback',
      createdAt: FIXED_NOW,
    });

    // 6. Users: shared peer (same visible team) vs isolated user (only in private team)
    await container.repositories.users.users.save({
      id: SHARED_PEER_USER_ID,
      email: 'orion-peer@demo.local',
      displayName: 'Usuario Orion Compartilhado',
      acceptedTermsAt: FIXED_NOW,
      emailVerifiedSimulated: true,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.organizations.organizationMembers.save({
      id: asOrganizationMemberId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      userId: SHARED_PEER_USER_ID,
      role: ORGANIZATION_ROLES.MEMBER,
      status: MEMBERSHIP_STATUSES.ACTIVE,
      joinedAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.teams.teamMembers.save({
      id: asTeamMemberId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      teamId: DEMO_TEAM_ID,
      userId: SHARED_PEER_USER_ID,
      joinedAt: FIXED_NOW,
    });

    await container.repositories.users.users.save({
      id: ISOLATED_USER_ID,
      email: 'orion-isolated@demo.local',
      displayName: 'Usuario Orion Isolado',
      acceptedTermsAt: FIXED_NOW,
      emailVerifiedSimulated: true,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.organizations.organizationMembers.save({
      id: asOrganizationMemberId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      userId: ISOLATED_USER_ID,
      role: ORGANIZATION_ROLES.MEMBER,
      status: MEMBERSHIP_STATUSES.ACTIVE,
      joinedAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.teams.teamMembers.save({
      id: asTeamMemberId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      teamId: PRIVATE_TEAM_ID,
      userId: ISOLATED_USER_ID,
      joinedAt: FIXED_NOW,
    });

    // Execute search as MEMBER ("Orion") with includeArchived=false
    const memberResult = await container.services.search.search(DEMO_MEMBER_USER_ID, DEMO_ORG_ID, {
      term: 'Orion',
    });
    const memberReturnedIds = memberResult.groups.flatMap((g) => g.items.map((i) => i.entityId));

    // Exact count matches sum of authorized items (never counts unauthorized/deleted)
    expect(memberResult.totalCount).toBe(memberReturnedIds.length);

    // Authorized visible items across entity types
    expect(memberReturnedIds).toContain(DEMO_TEAM_ID);
    expect(memberReturnedIds).toContain(VISIBLE_TASK_ID);
    expect(memberReturnedIds).toContain(VISIBLE_SUBTASK_ID);
    expect(memberReturnedIds).toContain(VISIBLE_IMPEDIMENT_ID);
    expect(memberReturnedIds).toContain(VISIBLE_COMMENT_ID);
    expect(memberReturnedIds).toContain(VISIBLE_TAG_ID);
    expect(memberReturnedIds).toContain(VISIBLE_FB_MSG_ID);
    expect(memberReturnedIds).toContain(SHARED_PEER_USER_ID);

    // Unauthorized, private (even with SUBTASK_COMPLETE grant without TASK_VIEW), archived, or deleted items excluded
    expect(memberReturnedIds).not.toContain(PRIVATE_PROJECT_ID);
    expect(memberReturnedIds).not.toContain(ARCHIVED_PROJECT_ID);
    expect(memberReturnedIds).not.toContain(DELETED_PROJECT_ID);
    expect(memberReturnedIds).not.toContain(PRIVATE_TEAM_ID);
    expect(memberReturnedIds).not.toContain(DELETED_TEAM_ID);
    expect(memberReturnedIds).not.toContain(PRIVATE_TASK_ID);
    expect(memberReturnedIds).not.toContain(DELETED_TASK_ID);
    expect(memberReturnedIds).not.toContain(ARCHIVED_TASK_ID);
    expect(memberReturnedIds).not.toContain(PRIVATE_SUBTASK_ID);
    expect(memberReturnedIds).not.toContain(DELETED_TASK_SUBTASK_ID);
    expect(memberReturnedIds).not.toContain(PRIVATE_IMPEDIMENT_ID);
    expect(memberReturnedIds).not.toContain(DELETED_COMMENT_ID);
    expect(memberReturnedIds).not.toContain(PRIVATE_TAG_ID);
    expect(memberReturnedIds).not.toContain(OTHER_FEEDBACK_ID);
    expect(memberReturnedIds).not.toContain(OTHER_FB_MSG_ID);
    expect(memberReturnedIds).not.toContain(ISOLATED_USER_ID);

    // ExplicitDenyRule on IMPEDIMENT_VIEW hides impediment even though TASK_VIEW is allowed
    const impDenyId = asDenyRuleId(crypto.randomUUID());
    await container.repositories.authorization.explicitDenyRules.save({
      id: impDenyId,
      organizationId: DEMO_ORG_ID,
      targetUserId: DEMO_MEMBER_USER_ID,
      permission: PERMISSION_CODES.IMPEDIMENT_VIEW,
      scopeType: PERMISSION_SCOPE_TYPES.PROJECT,
      scopeId: asEntityId(DEMO_PROJECT_ID),
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      reason: 'Negar visualizacao de impedimentos',
    });
    const afterImpDeny = await container.services.search.search(DEMO_MEMBER_USER_ID, DEMO_ORG_ID, {
      term: 'Orion',
      entityTypes: [SEARCH_ENTITY_TYPES.IMPEDIMENT],
    });
    expect(afterImpDeny.totalCount).toBe(0);
    await container.repositories.authorization.explicitDenyRules.revoke(
      DEMO_ORG_ID,
      impDenyId,
      FIXED_NOW,
    );

    // includeArchived=true exposes authorized archived project & task, still NEVER deleted items
    const withArchived = await container.services.search.search(DEMO_MEMBER_USER_ID, DEMO_ORG_ID, {
      term: 'Orion',
      includeArchived: true,
    });
    const archivedReturnedIds = withArchived.groups.flatMap((g) => g.items.map((i) => i.entityId));
    expect(archivedReturnedIds).toContain(ARCHIVED_PROJECT_ID);
    expect(archivedReturnedIds).toContain(ARCHIVED_TASK_ID);
    expect(archivedReturnedIds).not.toContain(DELETED_PROJECT_ID);
    expect(archivedReturnedIds).not.toContain(DELETED_TASK_ID);
  });

  it('strictly excludes FeedbackInternalNote and internalNoteId attachments (0 results even for ADMIN), enforces cross-org isolation, and revalidates destination access after revocation', async () => {
    const internalNoteId = asFeedbackInternalNoteId(crypto.randomUUID());
    await container.repositories.feedback.feedbackInternalNotes.append({
      id: internalNoteId,
      organizationId: DEMO_ORG_ID,
      feedbackId: DEMO_FEEDBACK_IDS.IN_PROGRESS_BUG,
      cycleId: asFeedbackCycleId(crypto.randomUUID()),
      authorUserId: DEMO_ADMIN_USER_ID,
      body: 'TOKEN_EXCLUSIVO_NOTA_INTERNA_445566',
      mentionedUserIds: [DEMO_MANAGER_USER_ID],
      createdAt: FIXED_NOW,
    });

    await container.repositories.feedback.feedbackAttachments.save({
      id: asAttachmentId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      feedbackId: DEMO_FEEDBACK_IDS.IN_PROGRESS_BUG,
      cycleId: asFeedbackCycleId(crypto.randomUUID()),
      internalNoteId,
      fileName: 'ANEXO_SIGILOSO_NOTA_INTERNA_778899.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 1024,
      checksumSha256: 'a'.repeat(64),
      uploadedBy: DEMO_ADMIN_USER_ID,
      uploadedAt: FIXED_NOW,
    });

    // Even ADMIN gets 0 results for terms existing only in FeedbackInternalNote or its attachment
    const adminNoteSearch = await container.services.search.search(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      { term: 'TOKEN_EXCLUSIVO_NOTA_INTERNA_445566' },
    );
    expect(adminNoteSearch.totalCount).toBe(0);
    expect(adminNoteSearch.groups).toEqual([]);

    const adminAttachmentSearch = await container.services.search.search(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      { term: 'ANEXO_SIGILOSO_NOTA_INTERNA_778899' },
    );
    expect(adminAttachmentSearch.totalCount).toBe(0);

    // Cross-organization isolation: Org B project never leaks into Org A search or resolve
    await container.repositories.organizations.organizations.save({
      id: ORG_B_ID,
      name: 'Org B Busca',
      slug: 'org-b-busca',
      isDemo: false,
      createdByUserId: ORG_B_ADMIN_ID,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.projects.projects.save({
      id: ORG_B_PROJECT_ID,
      organizationId: ORG_B_ID,
      name: 'Projeto CrossOrg Omega',
      status: PROJECT_STATUSES.ACTIVE,
      ownerUserId: ORG_B_ADMIN_ID,
      inactivityThresholdDays: 7,
      createdByUserId: ORG_B_ADMIN_ID,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });

    const crossOrgSearch = await container.services.search.search(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
      term: 'CrossOrg',
    });
    expect(crossOrgSearch.totalCount).toBe(0);

    const crossOrgResolve = await container.services.search.resolveSearchResultAccess(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      {
        entityType: SEARCH_ENTITY_TYPES.PROJECT,
        entityId: ORG_B_PROJECT_ID,
      },
    );
    expect(crossOrgResolve.allowed).toBe(false);
    expect(crossOrgResolve.targetRoute).toBeUndefined();

    // Destination revalidation after revocation (Scenario 15)
    const allowedBefore = await container.services.search.resolveSearchResultAccess(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
      {
        entityType: SEARCH_ENTITY_TYPES.TASK,
        entityId: DEMO_TASK_IDS.FOUNDATION_TASK,
      },
    );
    expect(allowedBefore.allowed).toBe(true);
    expect(allowedBefore.targetRoute).toBe(
      `/projects/${DEMO_PROJECT_ID}/tasks/${DEMO_TASK_IDS.FOUNDATION_TASK}`,
    );

    await container.repositories.authorization.explicitDenyRules.save({
      id: asDenyRuleId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      targetUserId: DEMO_MEMBER_USER_ID,
      permission: PERMISSION_CODES.TASK_VIEW,
      scopeType: PERMISSION_SCOPE_TYPES.PROJECT,
      scopeId: asEntityId(DEMO_PROJECT_ID),
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      reason: 'Revogacao destino busca',
    });

    const deniedAfter = await container.services.search.resolveSearchResultAccess(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
      {
        entityType: SEARCH_ENTITY_TYPES.TASK,
        entityId: DEMO_TASK_IDS.FOUNDATION_TASK,
      },
    );
    expect(deniedAfter.allowed).toBe(false);
    expect(deniedAfter.reason).toBe('DENIED_OUT_OF_SCOPE');
    expect(deniedAfter.targetRoute).toBeUndefined();
  });
});
