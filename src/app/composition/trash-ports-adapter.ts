import {
  DEFAULT_AUTHORIZATION_POLICY_CONFIG,
  type AuthorizationPolicyConfig,
} from '@/modules/authorization';
import { asFeedbackCategoryId, asFeedbackContestReasonId } from '@/modules/feedback';
import { toAuthorizationPolicyConfig } from '@/modules/settings';
import { asTaskCommentId, type TaskService } from '@/modules/tasks';
import {
  TRASH_ENTITY_TYPES,
  type TrashActorProfileSnapshot,
  type TrashAuditEntry,
  type TrashContextPort,
  type TrashEntityType,
  type TrashItemCandidateSnapshot,
  type TrashPurgePreconditionSnapshot,
  type TrashRestorePreconditionSnapshot,
  type TrashTaskRestoreInput,
  type TrashTaskRestoreResult,
} from '@/modules/trash';
import { ValidationError } from '@/shared/errors';
import {
  TRANSACTION_RESOURCES,
  asAuditEventId,
  asIsoDateTime,
  asProjectId,
  asTaskId,
  asTeamId,
  isSoftDeleted,
  type AttachmentBlobStorePort,
  type IsoDateTime,
  type OrganizationId,
  type TransactionPort,
  type TransactionResource,
  type UserId,
} from '@/shared/kernel';
import { resolveActorAuthorizationProfile } from './authorization-ports-adapter';
import type { AppRepositoriesRegistry } from './repositories-registry';

export interface TrashPortsAdapterOptions {
  readonly repositories: AppRepositoriesRegistry;
  readonly transactionPort: TransactionPort;
  readonly attachmentBlobStore: AttachmentBlobStorePort;
  readonly getTaskService: () => TaskService;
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

function summarizeCommentBody(body: string): string {
  const trimmed = body.trim().replace(/\s+/g, ' ');
  if (trimmed.length <= 80) {
    return trimmed;
  }
  return `${trimmed.slice(0, 77)}...`;
}

/**
 * Anti-cycle composition adapter implementing `TrashContextPort` over Dexie v2 repositories
 * and delegating Task restoration to `TaskService.restoreTask` (ADR-0016 DN-01 & DN-02).
 */
export function createTrashPortsAdapter(options: TrashPortsAdapterOptions): TrashContextPort {
  const { repositories, transactionPort, attachmentBlobStore, getTaskService } = options;
  const nowFn = options.now ?? defaultNowIso;
  const nextUuid = options.generateUuid ?? defaultUuidGenerator;

  return {
    async getActorProfile(
      organizationId: OrganizationId,
      actorUserId: UserId,
    ): Promise<TrashActorProfileSnapshot | null> {
      return resolveActorAuthorizationProfile(repositories, organizationId, actorUserId, nowFn());
    },

    async organizationExists(organizationId: OrganizationId): Promise<boolean> {
      const org = await repositories.organizations.organizations.findById(organizationId);
      return org !== null && !isSoftDeleted(org);
    },

    async getPolicyConfig(organizationId: OrganizationId): Promise<AuthorizationPolicyConfig> {
      const settings =
        await repositories.settings.organizationSettings.findByOrganization(organizationId);
      if (!settings) {
        return DEFAULT_AUTHORIZATION_POLICY_CONFIG;
      }
      return toAuthorizationPolicyConfig(settings);
    },

    async listDeletedItems(
      organizationId: OrganizationId,
    ): Promise<readonly TrashItemCandidateSnapshot[]> {
      const [
        projects,
        teams,
        tasks,
        taskParticipants,
        comments,
        categories,
        categoryVersions,
        reasons,
        reasonVersions,
      ] = await Promise.all([
        repositories.projects.projects.listByOrganization(organizationId, {
          includeArchived: true,
          includeDeleted: true,
        }),
        repositories.teams.teams.listByOrganization(organizationId, {
          includeArchived: true,
          includeDeleted: true,
        }),
        repositories.tasks.tasks.listByOrganization(organizationId, { includeDeleted: true }),
        repositories.tasks.taskParticipants.listByOrganization(organizationId),
        repositories.tasks.taskComments.listByOrganization(organizationId, {
          includeDeleted: true,
        }),
        repositories.feedback.feedbackCategories.listByOrganization(organizationId, {
          includeInactive: true,
          includeDeleted: true,
        }),
        repositories.feedback.feedbackCategories.listAllVersionsByOrganization(organizationId),
        repositories.feedback.feedbackContestReasons.listByOrganization(organizationId, {
          includeInactive: true,
          includeDeleted: true,
        }),
        repositories.feedback.feedbackContestReasons.listAllVersionsByOrganization(organizationId),
      ]);

      const projectById = new Map(projects.map((p) => [p.id, p]));
      const teamById = new Map(teams.map((t) => [t.id, t]));
      const taskById = new Map(tasks.map((t) => [t.id, t]));
      const participantsByTaskId = new Map<string, UserId[]>();
      for (const participant of taskParticipants) {
        if (participant.removedAt !== undefined) {
          continue;
        }
        const existingList = participantsByTaskId.get(participant.taskId);
        if (existingList) {
          existingList.push(participant.userId);
        } else {
          participantsByTaskId.set(participant.taskId, [participant.userId]);
        }
      }
      const categoryVersionById = new Map(categoryVersions.map((v) => [v.id, v]));
      const reasonVersionById = new Map(reasonVersions.map((v) => [v.id, v]));

      const candidates: TrashItemCandidateSnapshot[] = [];

      for (const project of projects) {
        if (!isSoftDeleted(project)) {
          continue;
        }
        const parentTeam = project.teamId ? teamById.get(project.teamId) : undefined;
        candidates.push({
          entityType: TRASH_ENTITY_TYPES.PROJECT,
          entityId: project.id,
          organizationId: project.organizationId,
          title: project.name,
          ...(project.description !== undefined ? { subtitle: project.description } : {}),
          projectId: project.id,
          ...(project.teamId !== undefined ? { teamId: project.teamId } : {}),
          ownerUserId: project.ownerUserId,
          createdByUserId: project.createdByUserId,
          deletedAt: project.deletedAt!,
          ...(project.deletedBy !== undefined ? { deletedBy: project.deletedBy } : {}),
          ...(project.deletionReason !== undefined
            ? { deletionReason: project.deletionReason }
            : {}),
          ...(project.teamId !== undefined
            ? {
                parentLabel: 'team',
                parentExists: parentTeam !== undefined,
                parentDeleted: parentTeam !== undefined && isSoftDeleted(parentTeam),
                parentArchived: parentTeam !== undefined && parentTeam.archivedAt !== undefined,
              }
            : { parentExists: true, parentDeleted: false, parentArchived: false }),
        });
      }

      for (const team of teams) {
        if (!isSoftDeleted(team)) {
          continue;
        }
        candidates.push({
          entityType: TRASH_ENTITY_TYPES.TEAM,
          entityId: team.id,
          organizationId: team.organizationId,
          title: team.name,
          ...(team.description !== undefined ? { subtitle: team.description } : {}),
          teamId: team.id,
          createdByUserId: team.createdByUserId,
          deletedAt: team.deletedAt!,
          ...(team.deletedBy !== undefined ? { deletedBy: team.deletedBy } : {}),
          ...(team.deletionReason !== undefined ? { deletionReason: team.deletionReason } : {}),
          parentExists: true,
          parentDeleted: false,
          parentArchived: false,
        });
      }

      for (const task of tasks) {
        if (!isSoftDeleted(task)) {
          continue;
        }
        const parentProject = projectById.get(task.projectId);
        const participantIds = participantsByTaskId.get(task.id) ?? [];
        candidates.push({
          entityType: TRASH_ENTITY_TYPES.TASK,
          entityId: task.id,
          organizationId: task.organizationId,
          title: task.title,
          ...(parentProject !== undefined ? { subtitle: parentProject.name } : {}),
          projectId: task.projectId,
          taskId: task.id,
          createdByUserId: task.createdByUserId,
          ...(task.assigneeId !== undefined ? { assigneeId: task.assigneeId } : {}),
          participantIds: Object.freeze([...participantIds]),
          deletedAt: task.deletedAt!,
          ...(task.deletedBy !== undefined ? { deletedBy: task.deletedBy } : {}),
          ...(task.deletionReason !== undefined ? { deletionReason: task.deletionReason } : {}),
          parentLabel: 'project',
          parentExists: parentProject !== undefined,
          parentDeleted: parentProject !== undefined && isSoftDeleted(parentProject),
          parentArchived: parentProject !== undefined && parentProject.archivedAt !== undefined,
        });
      }

      for (const comment of comments) {
        if (!isSoftDeleted(comment)) {
          continue;
        }
        const parentTask = taskById.get(comment.taskId);
        const parentProject = parentTask ? projectById.get(parentTask.projectId) : undefined;
        const participantIds = parentTask ? (participantsByTaskId.get(parentTask.id) ?? []) : [];
        candidates.push({
          entityType: TRASH_ENTITY_TYPES.TASK_COMMENT,
          entityId: comment.id,
          organizationId: comment.organizationId,
          title: summarizeCommentBody(comment.body),
          ...(parentTask !== undefined ? { subtitle: parentTask.title } : {}),
          ...(parentTask !== undefined ? { projectId: parentTask.projectId } : {}),
          taskId: comment.taskId,
          createdByUserId: comment.authorUserId,
          ...(parentTask?.assigneeId !== undefined ? { assigneeId: parentTask.assigneeId } : {}),
          participantIds: Object.freeze([...participantIds]),
          deletedAt: comment.deletedAt!,
          ...(comment.deletedBy !== undefined ? { deletedBy: comment.deletedBy } : {}),
          ...(comment.deletionReason !== undefined
            ? { deletionReason: comment.deletionReason }
            : {}),
          ...(parentTask === undefined
            ? {
                parentLabel: 'task',
                parentExists: false,
                parentDeleted: false,
                parentArchived: false,
              }
            : isSoftDeleted(parentTask)
              ? {
                  parentLabel: 'task',
                  parentExists: true,
                  parentDeleted: true,
                  parentArchived: false,
                }
              : parentProject === undefined
                ? {
                    parentLabel: 'project',
                    parentExists: false,
                    parentDeleted: false,
                    parentArchived: false,
                  }
                : {
                    parentLabel: 'project',
                    parentExists: true,
                    parentDeleted: isSoftDeleted(parentProject),
                    parentArchived: parentProject.archivedAt !== undefined,
                  }),
        });
      }

      for (const category of categories) {
        if (!isSoftDeleted(category)) {
          continue;
        }
        const version = categoryVersionById.get(category.currentVersionId);
        candidates.push({
          entityType: TRASH_ENTITY_TYPES.FEEDBACK_CATEGORY,
          entityId: category.id,
          organizationId: category.organizationId,
          title: version?.name ?? category.code,
          subtitle: category.code,
          deletedAt: category.deletedAt!,
          ...(category.deletedBy !== undefined ? { deletedBy: category.deletedBy } : {}),
          ...(category.deletionReason !== undefined
            ? { deletionReason: category.deletionReason }
            : {}),
          parentExists: true,
          parentDeleted: false,
          parentArchived: false,
        });
      }

      for (const reason of reasons) {
        if (!isSoftDeleted(reason)) {
          continue;
        }
        const version = reasonVersionById.get(reason.currentVersionId);
        candidates.push({
          entityType: TRASH_ENTITY_TYPES.FEEDBACK_CONTEST_REASON,
          entityId: reason.id,
          organizationId: reason.organizationId,
          title: version?.name ?? reason.code,
          subtitle: reason.code,
          deletedAt: reason.deletedAt!,
          ...(reason.deletedBy !== undefined ? { deletedBy: reason.deletedBy } : {}),
          ...(reason.deletionReason !== undefined ? { deletionReason: reason.deletionReason } : {}),
          parentExists: true,
          parentDeleted: false,
          parentArchived: false,
        });
      }

      return Object.freeze(candidates);
    },

    async findDeletedItem(
      organizationId: OrganizationId,
      entityType: TrashEntityType,
      entityId: string,
    ): Promise<TrashItemCandidateSnapshot | null> {
      const allDeleted = await this.listDeletedItems(organizationId);
      return (
        allDeleted.find((item) => item.entityType === entityType && item.entityId === entityId) ??
        null
      );
    },

    async checkRestorePreconditions(
      organizationId: OrganizationId,
      entityType: TrashEntityType,
      entityId: string,
    ): Promise<TrashRestorePreconditionSnapshot> {
      switch (entityType) {
        case TRASH_ENTITY_TYPES.PROJECT: {
          const project = await repositories.projects.projects.findById(
            organizationId,
            asProjectId(entityId, 'entityId'),
          );
          if (!project) {
            return { exists: false, entityType, entityId };
          }
          if (project.teamId === undefined) {
            return {
              exists: true,
              entityType,
              entityId,
              ...(project.deletedAt !== undefined ? { deletedAt: project.deletedAt } : {}),
              parentExists: true,
              parentDeleted: false,
              parentArchived: false,
            };
          }
          const team = await repositories.teams.teams.findById(organizationId, project.teamId);
          return {
            exists: true,
            entityType,
            entityId,
            ...(project.deletedAt !== undefined ? { deletedAt: project.deletedAt } : {}),
            parentLabel: 'team',
            parentExists: team !== null,
            parentDeleted: team !== null && isSoftDeleted(team),
            parentArchived: team !== null && team.archivedAt !== undefined,
          };
        }

        case TRASH_ENTITY_TYPES.TEAM: {
          const team = await repositories.teams.teams.findById(
            organizationId,
            asTeamId(entityId, 'entityId'),
          );
          if (!team) {
            return { exists: false, entityType, entityId };
          }
          return {
            exists: true,
            entityType,
            entityId,
            ...(team.deletedAt !== undefined ? { deletedAt: team.deletedAt } : {}),
            parentExists: true,
            parentDeleted: false,
            parentArchived: false,
          };
        }

        case TRASH_ENTITY_TYPES.TASK: {
          const task = await repositories.tasks.tasks.findById(
            organizationId,
            asTaskId(entityId, 'entityId'),
          );
          if (!task) {
            return { exists: false, entityType, entityId };
          }
          const project = await repositories.projects.projects.findById(
            organizationId,
            task.projectId,
          );
          return {
            exists: true,
            entityType,
            entityId,
            ...(task.deletedAt !== undefined ? { deletedAt: task.deletedAt } : {}),
            parentLabel: 'project',
            parentExists: project !== null,
            parentDeleted: project !== null && isSoftDeleted(project),
            parentArchived: project !== null && project.archivedAt !== undefined,
          };
        }

        case TRASH_ENTITY_TYPES.TASK_COMMENT: {
          const comment = await repositories.tasks.taskComments.findById(
            organizationId,
            asTaskCommentId(entityId, 'entityId'),
          );
          if (!comment) {
            return { exists: false, entityType, entityId };
          }
          const task = await repositories.tasks.tasks.findById(organizationId, comment.taskId);
          if (!task) {
            return {
              exists: true,
              entityType,
              entityId,
              ...(comment.deletedAt !== undefined ? { deletedAt: comment.deletedAt } : {}),
              parentLabel: 'task',
              parentExists: false,
              parentDeleted: false,
              parentArchived: false,
            };
          }
          if (isSoftDeleted(task)) {
            return {
              exists: true,
              entityType,
              entityId,
              ...(comment.deletedAt !== undefined ? { deletedAt: comment.deletedAt } : {}),
              parentLabel: 'task',
              parentExists: true,
              parentDeleted: true,
              parentArchived: false,
            };
          }
          const project = await repositories.projects.projects.findById(
            organizationId,
            task.projectId,
          );
          return {
            exists: true,
            entityType,
            entityId,
            ...(comment.deletedAt !== undefined ? { deletedAt: comment.deletedAt } : {}),
            parentLabel: 'project',
            parentExists: project !== null,
            parentDeleted: project !== null && isSoftDeleted(project),
            parentArchived: project !== null && project.archivedAt !== undefined,
          };
        }

        case TRASH_ENTITY_TYPES.FEEDBACK_CATEGORY: {
          const category = await repositories.feedback.feedbackCategories.findById(
            organizationId,
            asFeedbackCategoryId(entityId, 'entityId'),
          );
          if (!category) {
            return { exists: false, entityType, entityId };
          }
          return {
            exists: true,
            entityType,
            entityId,
            ...(category.deletedAt !== undefined ? { deletedAt: category.deletedAt } : {}),
            parentExists: true,
            parentDeleted: false,
            parentArchived: false,
          };
        }

        case TRASH_ENTITY_TYPES.FEEDBACK_CONTEST_REASON: {
          const reason = await repositories.feedback.feedbackContestReasons.findById(
            organizationId,
            asFeedbackContestReasonId(entityId, 'entityId'),
          );
          if (!reason) {
            return { exists: false, entityType, entityId };
          }
          return {
            exists: true,
            entityType,
            entityId,
            ...(reason.deletedAt !== undefined ? { deletedAt: reason.deletedAt } : {}),
            parentExists: true,
            parentDeleted: false,
            parentArchived: false,
          };
        }
      }
    },

    async checkPurgePreconditions(
      organizationId: OrganizationId,
      entityType: TrashEntityType,
      entityId: string,
    ): Promise<TrashPurgePreconditionSnapshot> {
      switch (entityType) {
        case TRASH_ENTITY_TYPES.PROJECT: {
          const projectId = asProjectId(entityId, 'entityId');
          const project = await repositories.projects.projects.findById(organizationId, projectId);
          if (!project) {
            return {
              exists: false,
              entityType,
              entityId,
              activeDependentCount: 0,
              historicalReferenceCount: 0,
            };
          }
          const [tasks, dependencies, impediments, alerts, cycles] = await Promise.all([
            repositories.tasks.tasks.listByProject(organizationId, projectId, {
              includeDeleted: true,
            }),
            repositories.dependencies.taskDependencies.listByProject(organizationId, projectId),
            repositories.impediments.impediments.listByProject(organizationId, projectId),
            repositories.bottlenecks.bottleneckAlerts.listByOrganization(organizationId, {
              projectId,
            }),
            repositories.tasks.taskExecutionCycles.listByProject(organizationId, projectId),
          ]);
          const activeDependentCount =
            tasks.length + dependencies.length + impediments.length + alerts.length;
          const historicalReferenceCount = cycles.length;
          return {
            exists: true,
            entityType,
            entityId,
            ...(project.deletedAt !== undefined ? { deletedAt: project.deletedAt } : {}),
            activeDependentCount,
            historicalReferenceCount,
            ...(activeDependentCount > 0
              ? { dependentSummary: 'tasks/dependencies/impediments/alerts' }
              : {}),
          };
        }

        case TRASH_ENTITY_TYPES.TEAM: {
          const teamId = asTeamId(entityId, 'entityId');
          const team = await repositories.teams.teams.findById(organizationId, teamId);
          if (!team) {
            return {
              exists: false,
              entityType,
              entityId,
              activeDependentCount: 0,
              historicalReferenceCount: 0,
            };
          }
          const allOrgProjects = await repositories.projects.projects.listByOrganization(
            organizationId,
            { includeArchived: true, includeDeleted: true },
          );
          const linkedProjects = allOrgProjects.filter((p) => p.teamId === teamId);
          return {
            exists: true,
            entityType,
            entityId,
            ...(team.deletedAt !== undefined ? { deletedAt: team.deletedAt } : {}),
            activeDependentCount: linkedProjects.length,
            historicalReferenceCount: 0,
            ...(linkedProjects.length > 0 ? { dependentSummary: 'projects' } : {}),
          };
        }

        case TRASH_ENTITY_TYPES.TASK: {
          const taskId = asTaskId(entityId, 'entityId');
          const task = await repositories.tasks.tasks.findById(organizationId, taskId);
          if (!task) {
            return {
              exists: false,
              entityType,
              entityId,
              activeDependentCount: 0,
              historicalReferenceCount: 0,
            };
          }
          const [comments, dependencies, impediments] = await Promise.all([
            repositories.tasks.taskComments.listByTask(organizationId, taskId, {
              includeDeleted: true,
            }),
            repositories.dependencies.taskDependencies.listByTask(organizationId, taskId),
            repositories.impediments.impediments.listByTask(organizationId, taskId),
          ]);
          const activeDependentCount = comments.length + dependencies.length + impediments.length;
          return {
            exists: true,
            entityType,
            entityId,
            ...(task.deletedAt !== undefined ? { deletedAt: task.deletedAt } : {}),
            activeDependentCount,
            historicalReferenceCount: 0,
            ...(activeDependentCount > 0
              ? { dependentSummary: 'comments/dependencies/impediments' }
              : {}),
          };
        }

        case TRASH_ENTITY_TYPES.TASK_COMMENT: {
          const comment = await repositories.tasks.taskComments.findById(
            organizationId,
            asTaskCommentId(entityId, 'entityId'),
          );
          if (!comment) {
            return {
              exists: false,
              entityType,
              entityId,
              activeDependentCount: 0,
              historicalReferenceCount: 0,
            };
          }
          return {
            exists: true,
            entityType,
            entityId,
            ...(comment.deletedAt !== undefined ? { deletedAt: comment.deletedAt } : {}),
            activeDependentCount: 0,
            historicalReferenceCount: 0,
          };
        }

        case TRASH_ENTITY_TYPES.FEEDBACK_CATEGORY: {
          const categoryId = asFeedbackCategoryId(entityId, 'entityId');
          const category = await repositories.feedback.feedbackCategories.findById(
            organizationId,
            categoryId,
          );
          if (!category) {
            return {
              exists: false,
              entityType,
              entityId,
              activeDependentCount: 0,
              historicalReferenceCount: 0,
            };
          }
          const feedbacks =
            await repositories.feedback.feedbacks.listByOrganization(organizationId);
          const referencingCount = feedbacks.filter((f) => f.categoryId === categoryId).length;
          const historicalReferenceCount =
            referencingCount > 0 ? referencingCount : category.hasBeenUsed ? 1 : 0;
          return {
            exists: true,
            entityType,
            entityId,
            ...(category.deletedAt !== undefined ? { deletedAt: category.deletedAt } : {}),
            activeDependentCount: 0,
            historicalReferenceCount,
          };
        }

        case TRASH_ENTITY_TYPES.FEEDBACK_CONTEST_REASON: {
          const reasonId = asFeedbackContestReasonId(entityId, 'entityId');
          const reason = await repositories.feedback.feedbackContestReasons.findById(
            organizationId,
            reasonId,
          );
          if (!reason) {
            return {
              exists: false,
              entityType,
              entityId,
              activeDependentCount: 0,
              historicalReferenceCount: 0,
            };
          }
          const contests =
            await repositories.feedback.feedbackContests.listByOrganization(organizationId);
          const referencingCount = contests.filter((c) => c.reasonId === reasonId).length;
          const historicalReferenceCount =
            referencingCount > 0 ? referencingCount : reason.hasBeenUsed ? 1 : 0;
          return {
            exists: true,
            entityType,
            entityId,
            ...(reason.deletedAt !== undefined ? { deletedAt: reason.deletedAt } : {}),
            activeDependentCount: 0,
            historicalReferenceCount,
          };
        }
      }
    },

    getRestoreTransactionResources(entityType: TrashEntityType): readonly TransactionResource[] {
      switch (entityType) {
        case TRASH_ENTITY_TYPES.PROJECT:
          return [TRANSACTION_RESOURCES.PROJECTS];
        case TRASH_ENTITY_TYPES.TEAM:
          return [TRANSACTION_RESOURCES.TEAMS];
        case TRASH_ENTITY_TYPES.TASK:
          return [TRANSACTION_RESOURCES.TASKS];
        case TRASH_ENTITY_TYPES.TASK_COMMENT:
          return [TRANSACTION_RESOURCES.TASK_COMMENTS];
        case TRASH_ENTITY_TYPES.FEEDBACK_CATEGORY:
          return [TRANSACTION_RESOURCES.FEEDBACK_CATEGORIES];
        case TRASH_ENTITY_TYPES.FEEDBACK_CONTEST_REASON:
          return [TRANSACTION_RESOURCES.FEEDBACK_CONTEST_REASONS];
      }
    },

    getPurgeTransactionResources(entityType: TrashEntityType): readonly TransactionResource[] {
      switch (entityType) {
        case TRASH_ENTITY_TYPES.PROJECT:
          return [
            TRANSACTION_RESOURCES.PROJECTS,
            TRANSACTION_RESOURCES.PROJECT_MEMBERS,
            TRANSACTION_RESOURCES.PROJECT_BOARDS,
            TRANSACTION_RESOURCES.BOARD_COLUMNS,
          ];
        case TRASH_ENTITY_TYPES.TEAM:
          return [TRANSACTION_RESOURCES.TEAMS, TRANSACTION_RESOURCES.TEAM_MEMBERS];
        case TRASH_ENTITY_TYPES.TASK:
          return [
            TRANSACTION_RESOURCES.TASKS,
            TRANSACTION_RESOURCES.TASK_PARTICIPANTS,
            TRANSACTION_RESOURCES.SUBTASKS,
            TRANSACTION_RESOURCES.TASK_PAUSES,
            TRANSACTION_RESOURCES.TASK_EXECUTION_CYCLES,
            TRANSACTION_RESOURCES.TASK_ATTACHMENTS,
            TRANSACTION_RESOURCES.TASK_DEADLINE_HISTORY,
            TRANSACTION_RESOURCES.ATTACHMENT_BLOBS,
          ];
        case TRASH_ENTITY_TYPES.TASK_COMMENT:
          return [TRANSACTION_RESOURCES.TASK_COMMENTS];
        case TRASH_ENTITY_TYPES.FEEDBACK_CATEGORY:
          return [
            TRANSACTION_RESOURCES.FEEDBACK_CATEGORIES,
            TRANSACTION_RESOURCES.FEEDBACK_CATEGORY_VERSIONS,
          ];
        case TRASH_ENTITY_TYPES.FEEDBACK_CONTEST_REASON:
          return [
            TRANSACTION_RESOURCES.FEEDBACK_CONTEST_REASONS,
            TRANSACTION_RESOURCES.FEEDBACK_CONTEST_REASON_VERSIONS,
          ];
      }
    },

    async restoreNonTaskEntity(
      organizationId: OrganizationId,
      entityType: Exclude<TrashEntityType, 'TASK'>,
      entityId: string,
      now: IsoDateTime,
    ): Promise<void> {
      switch (entityType) {
        case TRASH_ENTITY_TYPES.PROJECT: {
          const project = await repositories.projects.projects.findById(
            organizationId,
            asProjectId(entityId, 'entityId'),
          );
          if (!project) {
            throw new ValidationError(`Project "${entityId}" was not found for restore.`);
          }
          const {
            deletedAt: _deletedAt,
            deletedBy: _deletedBy,
            deletionReason: _deletionReason,
            ...rest
          } = project;
          // Preserves previously revoked PermissionGrants (ADR-0016 DN-02).
          await repositories.projects.projects.save({
            ...rest,
            updatedAt: now,
          });
          return;
        }

        case TRASH_ENTITY_TYPES.TEAM: {
          const team = await repositories.teams.teams.findById(
            organizationId,
            asTeamId(entityId, 'entityId'),
          );
          if (!team) {
            throw new ValidationError(`Team "${entityId}" was not found for restore.`);
          }
          const {
            deletedAt: _deletedAt,
            deletedBy: _deletedBy,
            deletionReason: _deletionReason,
            ...rest
          } = team;
          // Preserves previously revoked PermissionGrants (ADR-0016 DN-02).
          await repositories.teams.teams.save({
            ...rest,
            updatedAt: now,
          });
          return;
        }

        case TRASH_ENTITY_TYPES.TASK_COMMENT: {
          const comment = await repositories.tasks.taskComments.findById(
            organizationId,
            asTaskCommentId(entityId, 'entityId'),
          );
          if (!comment) {
            throw new ValidationError(`TaskComment "${entityId}" was not found for restore.`);
          }
          const {
            deletedAt: _deletedAt,
            deletedBy: _deletedBy,
            deletionReason: _deletionReason,
            ...rest
          } = comment;
          await repositories.tasks.taskComments.save({
            ...rest,
            updatedAt: now,
          });
          return;
        }

        case TRASH_ENTITY_TYPES.FEEDBACK_CATEGORY: {
          const category = await repositories.feedback.feedbackCategories.findById(
            organizationId,
            asFeedbackCategoryId(entityId, 'entityId'),
          );
          if (!category) {
            throw new ValidationError(`FeedbackCategory "${entityId}" was not found for restore.`);
          }
          const {
            deletedAt: _deletedAt,
            deletedBy: _deletedBy,
            deletionReason: _deletionReason,
            ...rest
          } = category;
          await repositories.feedback.feedbackCategories.saveCategory({
            ...rest,
            updatedAt: now,
          });
          return;
        }

        case TRASH_ENTITY_TYPES.FEEDBACK_CONTEST_REASON: {
          const reason = await repositories.feedback.feedbackContestReasons.findById(
            organizationId,
            asFeedbackContestReasonId(entityId, 'entityId'),
          );
          if (!reason) {
            throw new ValidationError(
              `FeedbackContestReason "${entityId}" was not found for restore.`,
            );
          }
          const {
            deletedAt: _deletedAt,
            deletedBy: _deletedBy,
            deletionReason: _deletionReason,
            ...rest
          } = reason;
          await repositories.feedback.feedbackContestReasons.saveReason({
            ...rest,
            updatedAt: now,
          });
          return;
        }
      }
    },

    async restoreTask(input: TrashTaskRestoreInput): Promise<TrashTaskRestoreResult> {
      const restoredTask = await getTaskService().restoreTask(
        input.actorUserId,
        input.organizationId,
        input.taskId,
        {
          ...(input.reason !== undefined ? { reason: input.reason } : {}),
          ...(input.correlationId !== undefined ? { correlationId: input.correlationId } : {}),
        },
      );

      return Object.freeze({
        entityId: restoredTask.id,
        projectId: restoredTask.projectId,
        columnId: restoredTask.columnId,
      });
    },

    async purgeEntity(
      organizationId: OrganizationId,
      entityType: TrashEntityType,
      entityId: string,
    ): Promise<void> {
      const resources = this.getPurgeTransactionResources(entityType);

      await transactionPort.run(resources, async () => {
        switch (entityType) {
          case TRASH_ENTITY_TYPES.PROJECT: {
            const projectId = asProjectId(entityId, 'entityId');
            const primaryBoard = await repositories.kanban.projectBoards.findPrimaryByProject(
              organizationId,
              projectId,
            );
            if (primaryBoard) {
              await repositories.kanban.boardColumns.deleteByBoard(organizationId, primaryBoard.id);
              await repositories.kanban.projectBoards.delete(organizationId, primaryBoard.id);
            }
            await repositories.projects.projectMembers.deleteByProject(organizationId, projectId);
            await repositories.projects.projects.delete(organizationId, projectId);
            return;
          }

          case TRASH_ENTITY_TYPES.TEAM: {
            const teamId = asTeamId(entityId, 'entityId');
            await repositories.teams.teamMembers.deleteByTeam(organizationId, teamId);
            await repositories.teams.teams.delete(organizationId, teamId);
            return;
          }

          case TRASH_ENTITY_TYPES.TASK: {
            const taskId = asTaskId(entityId, 'entityId');
            const attachments = await repositories.tasks.taskAttachments.listByTask(
              organizationId,
              taskId,
            );
            for (const attachment of attachments) {
              await attachmentBlobStore.deleteBlob(organizationId, attachment.id);
            }
            await repositories.tasks.taskAttachments.deleteByTask(organizationId, taskId);
            await repositories.tasks.taskParticipants.deleteByTask(organizationId, taskId);
            await repositories.tasks.subtasks.deleteByTask(organizationId, taskId);
            await repositories.tasks.taskPauses.deleteByTask(organizationId, taskId);
            await repositories.tasks.taskExecutionCycles.deleteByTask(organizationId, taskId);
            await repositories.tasks.taskDeadlineHistory.deleteByTask(organizationId, taskId);
            await repositories.tasks.tasks.delete(organizationId, taskId);
            return;
          }

          case TRASH_ENTITY_TYPES.TASK_COMMENT: {
            await repositories.tasks.taskComments.delete(
              organizationId,
              asTaskCommentId(entityId, 'entityId'),
            );
            return;
          }

          case TRASH_ENTITY_TYPES.FEEDBACK_CATEGORY: {
            const categoryId = asFeedbackCategoryId(entityId, 'entityId');
            await repositories.feedback.feedbackCategories.deleteVersionsByCategory(
              organizationId,
              categoryId,
            );
            await repositories.feedback.feedbackCategories.deleteCategory(
              organizationId,
              categoryId,
            );
            return;
          }

          case TRASH_ENTITY_TYPES.FEEDBACK_CONTEST_REASON: {
            const reasonId = asFeedbackContestReasonId(entityId, 'entityId');
            await repositories.feedback.feedbackContestReasons.deleteVersionsByReason(
              organizationId,
              reasonId,
            );
            await repositories.feedback.feedbackContestReasons.deleteReason(
              organizationId,
              reasonId,
            );
            return;
          }
        }
      });
    },

    async appendAuditEvent(entry: TrashAuditEntry): Promise<void> {
      await repositories.audit.auditEvents.append({
        id: asAuditEventId(nextUuid()),
        organizationId: entry.organizationId,
        actorId: entry.actorId,
        ...(entry.projectId !== undefined ? { projectId: entry.projectId } : {}),
        occurredAt: entry.occurredAt,
        category: entry.category,
        eventType: entry.eventType,
        resourceType: entry.resourceType,
        resourceId: entry.resourceId,
        ...(entry.before !== undefined ? { before: entry.before } : {}),
        ...(entry.after !== undefined ? { after: entry.after } : {}),
        result: entry.result,
        ...(entry.justification !== undefined ? { justification: entry.justification } : {}),
        correlationId: entry.correlationId,
      });
    },
  };
}
