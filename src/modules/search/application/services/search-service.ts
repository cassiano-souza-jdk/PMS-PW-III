import { z } from 'zod';
import {
  PERMISSION_CODES,
  assertAuthorized,
  evaluateAuthorization,
  type AuthorizationActor,
} from '@/modules/authorization';
import { ValidationError } from '@/shared/errors';
import {
  MEMBERSHIP_STATUSES,
  ORGANIZATION_ROLES,
  asEntityId,
  asIsoDateTime,
  asOrganizationId,
  asUserId,
  type IsoDateTime,
  type OrganizationId,
  type ProjectId,
  type TeamId,
  type UserId,
} from '@/shared/kernel';
import {
  SEARCH_ENTITY_TYPES,
  SEARCH_ENTITY_TYPE_LIST,
  groupAndRankSearchResults,
  validateSearchQuery,
  type GlobalSearchResult,
  type SearchCandidate,
  type SearchEntityType,
  type SearchQuery,
} from '../../domain/search';
import type {
  SearchActorProfileSnapshot,
  SearchContextPort,
  SearchFeedbackMessageSnapshot,
  SearchFeedbackSnapshot,
  SearchImpedimentSnapshot,
  SearchProjectSnapshot,
  SearchSubtaskSnapshot,
  SearchTagSnapshot,
  SearchTaskCommentSnapshot,
  SearchTaskSnapshot,
  SearchTeamSnapshot,
  SearchUserSnapshot,
} from '../ports/search-context.port';

const resolveAccessSchema = z
  .object({
    entityType: z.enum([
      SEARCH_ENTITY_TYPES.PROJECT,
      SEARCH_ENTITY_TYPES.TEAM,
      SEARCH_ENTITY_TYPES.TASK,
      SEARCH_ENTITY_TYPES.SUBTASK,
      SEARCH_ENTITY_TYPES.IMPEDIMENT,
      SEARCH_ENTITY_TYPES.FEEDBACK,
      SEARCH_ENTITY_TYPES.TAG,
      SEARCH_ENTITY_TYPES.USER,
      SEARCH_ENTITY_TYPES.TASK_COMMENT,
      SEARCH_ENTITY_TYPES.FEEDBACK_MESSAGE,
    ]),
    entityId: z.string().trim().min(1),
  })
  .strict();

export interface ResolveSearchResultAccessInput {
  readonly entityType: SearchEntityType;
  readonly entityId: string;
}

export interface SearchResultAccessResolution {
  readonly entityType: SearchEntityType;
  readonly entityId: string;
  readonly allowed: boolean;
  readonly reason: string;
  readonly targetRoute?: string;
}

export interface SearchServiceDependencies {
  readonly context: SearchContextPort;
  readonly now?: () => IsoDateTime;
}

function defaultNowIso(): IsoDateTime {
  return asIsoDateTime(new Date().toISOString());
}

function toAuthorizationActor(
  actorUserId: UserId,
  profile: SearchActorProfileSnapshot | null,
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

export class SearchService {
  private readonly deps: SearchServiceDependencies;
  private readonly now: () => IsoDateTime;

  constructor(deps: SearchServiceDependencies) {
    this.deps = deps;
    this.now = deps.now ?? defaultNowIso;
  }

  private canViewProject(
    actor: AuthorizationActor,
    organizationId: OrganizationId,
    project: SearchProjectSnapshot,
    now: IsoDateTime,
  ): boolean {
    if (project.deletedAt !== undefined) {
      return false;
    }

    const decision = evaluateAuthorization({
      actor,
      action: PERMISSION_CODES.PROJECT_VIEW,
      resource: {
        kind: 'PROJECT',
        id: asEntityId(project.projectId),
        exists: true,
        organizationId,
        projectId: project.projectId,
        ...(project.teamId !== undefined ? { teamId: project.teamId } : {}),
        ...(project.ownerUserId !== undefined ? { ownerUserId: project.ownerUserId } : {}),
        ...(project.archivedAt !== undefined ? { archivedAt: project.archivedAt } : {}),
        ...(project.deletedAt !== undefined ? { deletedAt: project.deletedAt } : {}),
      },
      context: { now },
    });
    return decision.allowed;
  }

  private canViewTeam(
    actor: AuthorizationActor,
    organizationId: OrganizationId,
    team: SearchTeamSnapshot,
    now: IsoDateTime,
  ): boolean {
    if (team.deletedAt !== undefined) {
      return false;
    }

    const decision = evaluateAuthorization({
      actor,
      action: PERMISSION_CODES.TEAM_VIEW,
      resource: {
        kind: 'TEAM',
        id: asEntityId(team.teamId),
        exists: true,
        organizationId,
        teamId: team.teamId,
        ...(team.archivedAt !== undefined ? { archivedAt: team.archivedAt } : {}),
        ...(team.deletedAt !== undefined ? { deletedAt: team.deletedAt } : {}),
      },
      context: { now },
    });
    return decision.allowed;
  }

  private canViewTask(
    actor: AuthorizationActor,
    organizationId: OrganizationId,
    task: SearchTaskSnapshot,
    project: SearchProjectSnapshot | undefined,
    now: IsoDateTime,
  ): boolean {
    if (task.deletedAt !== undefined || project?.deletedAt !== undefined) {
      return false;
    }

    const decision = evaluateAuthorization({
      actor,
      action: PERMISSION_CODES.TASK_VIEW,
      resource: {
        kind: 'TASK',
        id: asEntityId(task.taskId),
        exists: true,
        organizationId,
        projectId: task.projectId,
        ...(project?.teamId !== undefined ? { teamId: project.teamId } : {}),
        ...(project?.ownerUserId !== undefined ? { ownerUserId: project.ownerUserId } : {}),
        taskId: task.taskId,
        ...(task.createdByUserId !== undefined ? { createdBy: task.createdByUserId } : {}),
        ...(task.assigneeId !== undefined ? { assigneeId: task.assigneeId } : {}),
        participantIds: task.participantIds,
        ...(task.projectArchivedAt !== undefined
          ? { projectArchivedAt: task.projectArchivedAt }
          : project?.archivedAt !== undefined
            ? { projectArchivedAt: project.archivedAt }
            : {}),
      },
      context: { now },
    });
    return decision.allowed;
  }

  private canViewSubtask(
    actor: AuthorizationActor,
    organizationId: OrganizationId,
    subtask: SearchSubtaskSnapshot,
    project: SearchProjectSnapshot | undefined,
    now: IsoDateTime,
  ): boolean {
    if (subtask.taskDeletedAt !== undefined || project?.deletedAt !== undefined) {
      return false;
    }

    // Subtask visibility requires TASK_VIEW on the parent task (Cenário 6 / ADR-0015 §5.2).
    const decision = evaluateAuthorization({
      actor,
      action: PERMISSION_CODES.TASK_VIEW,
      resource: {
        kind: 'TASK',
        id: asEntityId(subtask.taskId),
        exists: true,
        organizationId,
        projectId: subtask.projectId,
        ...(project?.teamId !== undefined ? { teamId: project.teamId } : {}),
        ...(project?.ownerUserId !== undefined ? { ownerUserId: project.ownerUserId } : {}),
        taskId: subtask.taskId,
        subtaskId: subtask.subtaskId,
        ...(subtask.taskCreatedByUserId !== undefined
          ? { createdBy: subtask.taskCreatedByUserId }
          : {}),
        ...(subtask.taskAssigneeId !== undefined ? { assigneeId: subtask.taskAssigneeId } : {}),
        taskParticipantIds: subtask.taskParticipantIds,
        participantIds: subtask.taskParticipantIds,
        ...(subtask.projectArchivedAt !== undefined
          ? { projectArchivedAt: subtask.projectArchivedAt }
          : project?.archivedAt !== undefined
            ? { projectArchivedAt: project.archivedAt }
            : {}),
      } as unknown as Parameters<typeof evaluateAuthorization>[0]['resource'],
      context: { now },
    });
    return decision.allowed;
  }

  private canViewTaskComment(
    actor: AuthorizationActor,
    organizationId: OrganizationId,
    comment: SearchTaskCommentSnapshot,
    project: SearchProjectSnapshot | undefined,
    now: IsoDateTime,
  ): boolean {
    if (
      comment.deletedAt !== undefined ||
      comment.taskDeletedAt !== undefined ||
      project?.deletedAt !== undefined
    ) {
      return false;
    }

    const decision = evaluateAuthorization({
      actor,
      action: PERMISSION_CODES.TASK_VIEW,
      resource: {
        kind: 'TASK',
        id: asEntityId(comment.taskId),
        exists: true,
        organizationId,
        projectId: comment.projectId,
        ...(project?.teamId !== undefined ? { teamId: project.teamId } : {}),
        ...(project?.ownerUserId !== undefined ? { ownerUserId: project.ownerUserId } : {}),
        taskId: comment.taskId,
        ...(comment.taskCreatedByUserId !== undefined
          ? { createdBy: comment.taskCreatedByUserId }
          : {}),
        ...(comment.taskAssigneeId !== undefined ? { assigneeId: comment.taskAssigneeId } : {}),
        participantIds: comment.taskParticipantIds,
      },
      context: { now },
    });
    return decision.allowed;
  }

  private canViewImpediment(
    actor: AuthorizationActor,
    organizationId: OrganizationId,
    impediment: SearchImpedimentSnapshot,
    project: SearchProjectSnapshot | undefined,
    now: IsoDateTime,
  ): boolean {
    if (
      impediment.deletedAt !== undefined ||
      impediment.taskDeletedAt !== undefined ||
      project?.deletedAt !== undefined
    ) {
      return false;
    }

    const resource = {
      kind: 'IMPEDIMENT' as const,
      id: asEntityId(impediment.impedimentId),
      exists: true,
      organizationId,
      projectId: impediment.projectId,
      ...(project?.teamId !== undefined ? { teamId: project.teamId } : {}),
      ...(project?.ownerUserId !== undefined ? { ownerUserId: project.ownerUserId } : {}),
      taskId: impediment.taskId,
      createdBy: impediment.taskCreatedByUserId ?? impediment.openedByUserId,
      ...(impediment.taskAssigneeId !== undefined ? { assigneeId: impediment.taskAssigneeId } : {}),
      participantIds: impediment.taskParticipantIds,
    };

    const impDecision = evaluateAuthorization({
      actor,
      action: PERMISSION_CODES.IMPEDIMENT_VIEW,
      resource,
      context: { now },
    });
    if (!impDecision.allowed) {
      return false;
    }

    const taskDecision = evaluateAuthorization({
      actor,
      action: PERMISSION_CODES.TASK_VIEW,
      resource: {
        ...resource,
        kind: 'TASK',
        id: asEntityId(impediment.taskId),
      },
      context: { now },
    });
    return taskDecision.allowed;
  }

  private canViewFeedback(
    actor: AuthorizationActor,
    organizationId: OrganizationId,
    feedback: SearchFeedbackSnapshot,
    now: IsoDateTime,
  ): boolean {
    if (feedback.deletedAt !== undefined) {
      return false;
    }

    const decision = evaluateAuthorization({
      actor,
      action: PERMISSION_CODES.FEEDBACK_VIEW,
      resource: {
        kind: 'FEEDBACK',
        id: asEntityId(feedback.feedbackId),
        exists: true,
        organizationId,
        feedbackId: feedback.feedbackId,
        ...(feedback.projectId !== undefined ? { projectId: feedback.projectId } : {}),
        createdBy: feedback.authorUserId,
        ...(feedback.assigneeUserId !== undefined ? { assigneeId: feedback.assigneeUserId } : {}),
      },
      context: { now },
    });
    return decision.allowed;
  }

  private canViewFeedbackMessage(
    actor: AuthorizationActor,
    organizationId: OrganizationId,
    message: SearchFeedbackMessageSnapshot,
    now: IsoDateTime,
  ): boolean {
    if (message.feedbackDeletedAt !== undefined) {
      return false;
    }

    const decision = evaluateAuthorization({
      actor,
      action: PERMISSION_CODES.FEEDBACK_VIEW,
      resource: {
        kind: 'FEEDBACK',
        id: asEntityId(message.feedbackId),
        exists: true,
        organizationId,
        feedbackId: message.feedbackId,
        createdBy: message.feedbackAuthorUserId,
        ...(message.feedbackAssigneeUserId !== undefined
          ? { assigneeId: message.feedbackAssigneeUserId }
          : {}),
      },
      context: { now },
    });
    return decision.allowed;
  }

  private resolveVisibleTagProjectId(
    actor: AuthorizationActor,
    profile: SearchActorProfileSnapshot,
    organizationId: OrganizationId,
    tag: SearchTagSnapshot,
    projectsById: ReadonlyMap<ProjectId, SearchProjectSnapshot>,
    requestedProjectId: ProjectId | undefined,
    now: IsoDateTime,
  ): { readonly allowed: boolean; readonly projectId?: ProjectId } {
    if (requestedProjectId !== undefined) {
      if (!tag.linkedProjectIds.includes(requestedProjectId)) {
        return { allowed: false };
      }
      const project = projectsById.get(requestedProjectId);
      if (!project || !this.canViewProject(actor, organizationId, project, now)) {
        return { allowed: false };
      }
      return { allowed: true, projectId: requestedProjectId };
    }

    for (const linkedProjectId of tag.linkedProjectIds) {
      const project = projectsById.get(linkedProjectId);
      if (project && this.canViewProject(actor, organizationId, project, now)) {
        return { allowed: true, projectId: linkedProjectId };
      }
    }

    if (profile.role === ORGANIZATION_ROLES.ADMIN && tag.linkedProjectIds.length === 0) {
      const adminDecision = evaluateAuthorization({
        actor,
        action: PERMISSION_CODES.PROJECT_VIEW,
        resource: {
          kind: 'PROJECT',
          exists: true,
          organizationId,
        },
        context: { now },
      });
      return { allowed: adminDecision.allowed };
    }

    return { allowed: false };
  }

  private canViewUser(
    actor: AuthorizationActor,
    actorUserId: UserId,
    organizationId: OrganizationId,
    targetUser: SearchUserSnapshot,
    visibleActorTeamIds: ReadonlySet<TeamId>,
    visibleActorProjectIds: ReadonlySet<ProjectId>,
    now: IsoDateTime,
  ): boolean {
    if (targetUser.membershipStatus !== MEMBERSHIP_STATUSES.ACTIVE) {
      return false;
    }

    const orgMembersDecision = evaluateAuthorization({
      actor,
      action: PERMISSION_CODES.ORGANIZATION_MEMBERS_VIEW,
      resource: {
        kind: 'ORGANIZATION',
        exists: true,
        organizationId,
      },
      context: { now },
    });
    if (orgMembersDecision.allowed) {
      return true;
    }

    if (targetUser.userId === actorUserId) {
      return true;
    }

    const sharesTeam = targetUser.teamIds.some((teamId) => visibleActorTeamIds.has(teamId));
    if (sharesTeam) {
      return true;
    }

    return targetUser.projectIds.some((projectId) => visibleActorProjectIds.has(projectId));
  }

  /**
   * Executes global cross-entity search strictly filtered item-by-item BEFORE scoring, counting or grouping
   * (permission-matrix.md §11 scenario 15, ADR-0015 DN-06).
   * Strictly excludes `deletedAt` entities, `FeedbackInternalNote` and `internalNoteId` attachments.
   */
  async search(
    actorUserId: UserId,
    organizationId: OrganizationId,
    query: SearchQuery,
  ): Promise<GlobalSearchResult> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const validatedQuery = validateSearchQuery(query);
    const now = this.now();

    const profile = await this.deps.context.getActorProfile(validatedOrgId, validatedActorId);
    const actor = toAuthorizationActor(validatedActorId, profile);

    assertAuthorized({
      actor,
      action: PERMISSION_CODES.SEARCH_EXECUTE,
      resource: {
        kind: 'SEARCH',
        exists: true,
        organizationId: validatedOrgId,
      },
      context: { now },
    });

    const activeProfile = profile!;
    const requestedTypes = new Set<SearchEntityType>(
      validatedQuery.entityTypes !== undefined && validatedQuery.entityTypes.length > 0
        ? validatedQuery.entityTypes
        : SEARCH_ENTITY_TYPE_LIST,
    );

    const needsProjects =
      requestedTypes.has(SEARCH_ENTITY_TYPES.PROJECT) ||
      requestedTypes.has(SEARCH_ENTITY_TYPES.TASK) ||
      requestedTypes.has(SEARCH_ENTITY_TYPES.SUBTASK) ||
      requestedTypes.has(SEARCH_ENTITY_TYPES.IMPEDIMENT) ||
      requestedTypes.has(SEARCH_ENTITY_TYPES.TASK_COMMENT) ||
      requestedTypes.has(SEARCH_ENTITY_TYPES.TAG) ||
      requestedTypes.has(SEARCH_ENTITY_TYPES.USER);

    const needsTeams =
      requestedTypes.has(SEARCH_ENTITY_TYPES.TEAM) || requestedTypes.has(SEARCH_ENTITY_TYPES.USER);

    const [
      projects,
      teams,
      tasks,
      subtasks,
      impediments,
      feedbacks,
      tags,
      users,
      taskComments,
      feedbackMessages,
    ] = await Promise.all([
      needsProjects ? this.deps.context.listProjects(validatedOrgId) : Promise.resolve([]),
      needsTeams ? this.deps.context.listTeams(validatedOrgId) : Promise.resolve([]),
      requestedTypes.has(SEARCH_ENTITY_TYPES.TASK)
        ? this.deps.context.listTasks(validatedOrgId)
        : Promise.resolve([]),
      requestedTypes.has(SEARCH_ENTITY_TYPES.SUBTASK)
        ? this.deps.context.listSubtasks(validatedOrgId)
        : Promise.resolve([]),
      requestedTypes.has(SEARCH_ENTITY_TYPES.IMPEDIMENT)
        ? this.deps.context.listImpediments(validatedOrgId)
        : Promise.resolve([]),
      requestedTypes.has(SEARCH_ENTITY_TYPES.FEEDBACK)
        ? this.deps.context.listFeedbacks(validatedOrgId)
        : Promise.resolve([]),
      requestedTypes.has(SEARCH_ENTITY_TYPES.TAG)
        ? this.deps.context.listTags(validatedOrgId)
        : Promise.resolve([]),
      requestedTypes.has(SEARCH_ENTITY_TYPES.USER)
        ? this.deps.context.listUsers(validatedOrgId)
        : Promise.resolve([]),
      requestedTypes.has(SEARCH_ENTITY_TYPES.TASK_COMMENT)
        ? this.deps.context.listTaskComments(validatedOrgId)
        : Promise.resolve([]),
      requestedTypes.has(SEARCH_ENTITY_TYPES.FEEDBACK_MESSAGE)
        ? this.deps.context.listFeedbackMessages(validatedOrgId)
        : Promise.resolve([]),
    ]);

    const projectsById = new Map<ProjectId, SearchProjectSnapshot>(
      projects.map((p) => [p.projectId, p]),
    );

    const candidates: SearchCandidate[] = [];

    if (requestedTypes.has(SEARCH_ENTITY_TYPES.PROJECT)) {
      for (const project of projects) {
        if (!this.canViewProject(actor, validatedOrgId, project, now)) {
          continue;
        }
        candidates.push({
          entityType: SEARCH_ENTITY_TYPES.PROJECT,
          entityId: project.projectId,
          title: project.name,
          ...(project.description !== undefined ? { body: project.description } : {}),
          secondaryText: project.status,
          projectId: project.projectId,
          isArchived: project.archivedAt !== undefined || project.status === 'ARCHIVED',
          deletedAt: project.deletedAt,
          updatedAt: project.updatedAt,
        });
      }
    }

    if (requestedTypes.has(SEARCH_ENTITY_TYPES.TEAM)) {
      for (const team of teams) {
        if (!this.canViewTeam(actor, validatedOrgId, team, now)) {
          continue;
        }
        candidates.push({
          entityType: SEARCH_ENTITY_TYPES.TEAM,
          entityId: team.teamId,
          title: team.name,
          ...(team.description !== undefined ? { body: team.description } : {}),
          secondaryText: team.status,
          isArchived: team.archivedAt !== undefined || team.status === 'ARCHIVED',
          deletedAt: team.deletedAt,
          updatedAt: team.updatedAt,
        });
      }
    }

    if (requestedTypes.has(SEARCH_ENTITY_TYPES.TASK)) {
      for (const task of tasks) {
        const project = projectsById.get(task.projectId);
        if (!this.canViewTask(actor, validatedOrgId, task, project, now)) {
          continue;
        }
        candidates.push({
          entityType: SEARCH_ENTITY_TYPES.TASK,
          entityId: task.taskId,
          title: task.title,
          ...(task.description !== undefined ? { body: task.description } : {}),
          secondaryText: `${task.status} ${task.priority}`,
          projectId: task.projectId,
          isArchived: project?.archivedAt !== undefined || project?.status === 'ARCHIVED',
          deletedAt: task.deletedAt,
          updatedAt: task.updatedAt,
        });
      }
    }

    if (requestedTypes.has(SEARCH_ENTITY_TYPES.SUBTASK)) {
      for (const subtask of subtasks) {
        const project = projectsById.get(subtask.projectId);
        if (!this.canViewSubtask(actor, validatedOrgId, subtask, project, now)) {
          continue;
        }
        candidates.push({
          entityType: SEARCH_ENTITY_TYPES.SUBTASK,
          entityId: subtask.subtaskId,
          title: subtask.title,
          secondaryText: `${subtask.taskTitle} ${subtask.status}`,
          projectId: subtask.projectId,
          parentEntityId: subtask.taskId,
          isArchived: project?.archivedAt !== undefined || project?.status === 'ARCHIVED',
          deletedAt: subtask.taskDeletedAt,
          updatedAt: subtask.updatedAt,
        });
      }
    }

    if (requestedTypes.has(SEARCH_ENTITY_TYPES.IMPEDIMENT)) {
      for (const impediment of impediments) {
        const project = projectsById.get(impediment.projectId);
        if (!this.canViewImpediment(actor, validatedOrgId, impediment, project, now)) {
          continue;
        }
        candidates.push({
          entityType: SEARCH_ENTITY_TYPES.IMPEDIMENT,
          entityId: impediment.impedimentId,
          title: impediment.title,
          ...(impediment.description !== undefined ? { body: impediment.description } : {}),
          secondaryText: `${impediment.taskTitle} ${impediment.severity} ${impediment.status}`,
          projectId: impediment.projectId,
          parentEntityId: impediment.taskId,
          isArchived: project?.archivedAt !== undefined || project?.status === 'ARCHIVED',
          deletedAt: impediment.deletedAt ?? impediment.taskDeletedAt,
          updatedAt: impediment.updatedAt,
        });
      }
    }

    if (requestedTypes.has(SEARCH_ENTITY_TYPES.FEEDBACK)) {
      for (const feedback of feedbacks) {
        if (!this.canViewFeedback(actor, validatedOrgId, feedback, now)) {
          continue;
        }
        candidates.push({
          entityType: SEARCH_ENTITY_TYPES.FEEDBACK,
          entityId: feedback.feedbackId,
          title: feedback.title,
          body: feedback.description,
          secondaryText: `${feedback.status} ${feedback.priority}${feedback.moduleKey ? ` ${feedback.moduleKey}` : ''}`,
          ...(feedback.projectId !== undefined ? { projectId: feedback.projectId } : {}),
          isArchived: false,
          deletedAt: feedback.deletedAt,
          updatedAt: feedback.updatedAt,
        });
      }
    }

    if (requestedTypes.has(SEARCH_ENTITY_TYPES.TAG)) {
      for (const tag of tags) {
        const tagAccess = this.resolveVisibleTagProjectId(
          actor,
          activeProfile,
          validatedOrgId,
          tag,
          projectsById,
          validatedQuery.projectId,
          now,
        );
        if (!tagAccess.allowed) {
          continue;
        }
        candidates.push({
          entityType: SEARCH_ENTITY_TYPES.TAG,
          entityId: tag.tagId,
          title: tag.name,
          ...(tagAccess.projectId !== undefined ? { projectId: tagAccess.projectId } : {}),
          isArchived: false,
          updatedAt: tag.updatedAt,
        });
      }
    }

    if (requestedTypes.has(SEARCH_ENTITY_TYPES.USER)) {
      const visibleActorTeamIds = new Set<TeamId>(
        teams
          .filter((team) => this.canViewTeam(actor, validatedOrgId, team, now))
          .map((team) => team.teamId),
      );
      const visibleActorProjectIds = new Set<ProjectId>(
        projects
          .filter((project) => this.canViewProject(actor, validatedOrgId, project, now))
          .map((project) => project.projectId),
      );

      for (const user of users) {
        if (
          !this.canViewUser(
            actor,
            validatedActorId,
            validatedOrgId,
            user,
            visibleActorTeamIds,
            visibleActorProjectIds,
            now,
          )
        ) {
          continue;
        }
        candidates.push({
          entityType: SEARCH_ENTITY_TYPES.USER,
          entityId: user.userId,
          title: user.displayName,
          secondaryText: `${user.email} ${user.role}`,
          isArchived: false,
          updatedAt: user.updatedAt,
        });
      }
    }

    if (requestedTypes.has(SEARCH_ENTITY_TYPES.TASK_COMMENT)) {
      for (const comment of taskComments) {
        const project = projectsById.get(comment.projectId);
        if (!this.canViewTaskComment(actor, validatedOrgId, comment, project, now)) {
          continue;
        }
        candidates.push({
          entityType: SEARCH_ENTITY_TYPES.TASK_COMMENT,
          entityId: comment.commentId,
          title: comment.taskTitle,
          body: comment.content,
          projectId: comment.projectId,
          parentEntityId: comment.taskId,
          isArchived: project?.archivedAt !== undefined || project?.status === 'ARCHIVED',
          deletedAt: comment.deletedAt ?? comment.taskDeletedAt,
          updatedAt: comment.updatedAt,
        });
      }
    }

    if (requestedTypes.has(SEARCH_ENTITY_TYPES.FEEDBACK_MESSAGE)) {
      for (const message of feedbackMessages) {
        if (!this.canViewFeedbackMessage(actor, validatedOrgId, message, now)) {
          continue;
        }
        candidates.push({
          entityType: SEARCH_ENTITY_TYPES.FEEDBACK_MESSAGE,
          entityId: message.messageId,
          title: message.feedbackTitle,
          body: message.content,
          parentEntityId: message.feedbackId,
          isArchived: false,
          deletedAt: message.feedbackDeletedAt,
          updatedAt: message.createdAt,
        });
      }
    }

    return groupAndRankSearchResults(validatedQuery.normalizedTerm, candidates, {
      entityTypes: validatedQuery.entityTypes,
      projectId: validatedQuery.projectId,
      includeArchived: validatedQuery.includeArchived,
      limitPerType: validatedQuery.limitPerType,
    });
  }

  /**
   * Revalidates current authorization on a search result before opening its target route
   * (permission-matrix.md §5.8 & §11 scenario 15).
   */
  async resolveSearchResultAccess(
    actorUserId: UserId,
    organizationId: OrganizationId,
    input: ResolveSearchResultAccessInput,
  ): Promise<SearchResultAccessResolution> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const parsedResult = resolveAccessSchema.safeParse(input);
    if (!parsedResult.success) {
      throw new ValidationError('Invalid search result resolution payload.');
    }

    const { entityType, entityId } = parsedResult.data;
    const now = this.now();
    const profile = await this.deps.context.getActorProfile(validatedOrgId, validatedActorId);
    const actor = toAuthorizationActor(validatedActorId, profile);

    assertAuthorized({
      actor,
      action: PERMISSION_CODES.SEARCH_EXECUTE,
      resource: {
        kind: 'SEARCH',
        exists: true,
        organizationId: validatedOrgId,
      },
      context: { now },
    });

    const activeProfile = profile!;
    const denyResolution = (reason: string): SearchResultAccessResolution =>
      Object.freeze({
        entityType,
        entityId,
        allowed: false,
        reason,
      });

    const allowResolution = (targetRoute: string): SearchResultAccessResolution =>
      Object.freeze({
        entityType,
        entityId,
        allowed: true,
        reason: 'ALLOWED',
        targetRoute,
      });

    switch (entityType) {
      case SEARCH_ENTITY_TYPES.PROJECT: {
        const projects = await this.deps.context.listProjects(validatedOrgId);
        const project = projects.find((item) => item.projectId === entityId);
        if (!project || project.deletedAt !== undefined) {
          return denyResolution('DENIED_RESOURCE_NOT_FOUND');
        }
        return this.canViewProject(actor, validatedOrgId, project, now)
          ? allowResolution(`/projects/${project.projectId}/board`)
          : denyResolution('DENIED_OUT_OF_SCOPE');
      }

      case SEARCH_ENTITY_TYPES.TEAM: {
        const teams = await this.deps.context.listTeams(validatedOrgId);
        const team = teams.find((item) => item.teamId === entityId);
        if (!team || team.deletedAt !== undefined) {
          return denyResolution('DENIED_RESOURCE_NOT_FOUND');
        }
        return this.canViewTeam(actor, validatedOrgId, team, now)
          ? allowResolution(`/teams/${team.teamId}`)
          : denyResolution('DENIED_OUT_OF_SCOPE');
      }

      case SEARCH_ENTITY_TYPES.TASK: {
        const [tasks, projects] = await Promise.all([
          this.deps.context.listTasks(validatedOrgId),
          this.deps.context.listProjects(validatedOrgId),
        ]);
        const task = tasks.find((item) => item.taskId === entityId);
        if (!task || task.deletedAt !== undefined) {
          return denyResolution('DENIED_RESOURCE_NOT_FOUND');
        }
        const project = projects.find((p) => p.projectId === task.projectId);
        return this.canViewTask(actor, validatedOrgId, task, project, now)
          ? allowResolution(`/projects/${task.projectId}/tasks/${task.taskId}`)
          : denyResolution('DENIED_OUT_OF_SCOPE');
      }

      case SEARCH_ENTITY_TYPES.SUBTASK: {
        const [subtasks, projects] = await Promise.all([
          this.deps.context.listSubtasks(validatedOrgId),
          this.deps.context.listProjects(validatedOrgId),
        ]);
        const subtask = subtasks.find((item) => item.subtaskId === entityId);
        if (!subtask || subtask.taskDeletedAt !== undefined) {
          return denyResolution('DENIED_RESOURCE_NOT_FOUND');
        }
        const project = projects.find((p) => p.projectId === subtask.projectId);
        return this.canViewSubtask(actor, validatedOrgId, subtask, project, now)
          ? allowResolution(`/projects/${subtask.projectId}/tasks/${subtask.taskId}`)
          : denyResolution('DENIED_OUT_OF_SCOPE');
      }

      case SEARCH_ENTITY_TYPES.TASK_COMMENT: {
        const [comments, projects] = await Promise.all([
          this.deps.context.listTaskComments(validatedOrgId),
          this.deps.context.listProjects(validatedOrgId),
        ]);
        const comment = comments.find((item) => item.commentId === entityId);
        if (!comment || comment.deletedAt !== undefined || comment.taskDeletedAt !== undefined) {
          return denyResolution('DENIED_RESOURCE_NOT_FOUND');
        }
        const project = projects.find((p) => p.projectId === comment.projectId);
        return this.canViewTaskComment(actor, validatedOrgId, comment, project, now)
          ? allowResolution(`/projects/${comment.projectId}/tasks/${comment.taskId}`)
          : denyResolution('DENIED_OUT_OF_SCOPE');
      }

      case SEARCH_ENTITY_TYPES.IMPEDIMENT: {
        const [impediments, projects] = await Promise.all([
          this.deps.context.listImpediments(validatedOrgId),
          this.deps.context.listProjects(validatedOrgId),
        ]);
        const impediment = impediments.find((item) => item.impedimentId === entityId);
        if (
          !impediment ||
          impediment.deletedAt !== undefined ||
          impediment.taskDeletedAt !== undefined
        ) {
          return denyResolution('DENIED_RESOURCE_NOT_FOUND');
        }
        const project = projects.find((p) => p.projectId === impediment.projectId);
        return this.canViewImpediment(actor, validatedOrgId, impediment, project, now)
          ? allowResolution(`/projects/${impediment.projectId}/tasks/${impediment.taskId}`)
          : denyResolution('DENIED_OUT_OF_SCOPE');
      }

      case SEARCH_ENTITY_TYPES.FEEDBACK: {
        const feedbacks = await this.deps.context.listFeedbacks(validatedOrgId);
        const feedback = feedbacks.find((item) => item.feedbackId === entityId);
        if (!feedback || feedback.deletedAt !== undefined) {
          return denyResolution('DENIED_RESOURCE_NOT_FOUND');
        }
        return this.canViewFeedback(actor, validatedOrgId, feedback, now)
          ? allowResolution(`/feedback/${feedback.feedbackId}`)
          : denyResolution('DENIED_OUT_OF_SCOPE');
      }

      case SEARCH_ENTITY_TYPES.FEEDBACK_MESSAGE: {
        const messages = await this.deps.context.listFeedbackMessages(validatedOrgId);
        const message = messages.find((item) => item.messageId === entityId);
        if (!message || message.feedbackDeletedAt !== undefined) {
          return denyResolution('DENIED_RESOURCE_NOT_FOUND');
        }
        return this.canViewFeedbackMessage(actor, validatedOrgId, message, now)
          ? allowResolution(`/feedback/${message.feedbackId}`)
          : denyResolution('DENIED_OUT_OF_SCOPE');
      }

      case SEARCH_ENTITY_TYPES.TAG: {
        const [tags, projects] = await Promise.all([
          this.deps.context.listTags(validatedOrgId),
          this.deps.context.listProjects(validatedOrgId),
        ]);
        const tag = tags.find((item) => item.tagId === entityId);
        if (!tag) {
          return denyResolution('DENIED_RESOURCE_NOT_FOUND');
        }
        const projectsById = new Map(projects.map((p) => [p.projectId, p]));
        const tagAccess = this.resolveVisibleTagProjectId(
          actor,
          activeProfile,
          validatedOrgId,
          tag,
          projectsById,
          undefined,
          now,
        );
        if (!tagAccess.allowed) {
          return denyResolution('DENIED_OUT_OF_SCOPE');
        }
        return allowResolution(
          tagAccess.projectId !== undefined
            ? `/projects/${tagAccess.projectId}/board`
            : '/projects',
        );
      }

      case SEARCH_ENTITY_TYPES.USER: {
        const [users, teams, projects] = await Promise.all([
          this.deps.context.listUsers(validatedOrgId),
          this.deps.context.listTeams(validatedOrgId),
          this.deps.context.listProjects(validatedOrgId),
        ]);
        const user = users.find((item) => item.userId === entityId);
        if (!user) {
          return denyResolution('DENIED_RESOURCE_NOT_FOUND');
        }
        const visibleActorTeamIds = new Set<TeamId>(
          teams
            .filter((team) => this.canViewTeam(actor, validatedOrgId, team, now))
            .map((team) => team.teamId),
        );
        const visibleActorProjectIds = new Set<ProjectId>(
          projects
            .filter((project) => this.canViewProject(actor, validatedOrgId, project, now))
            .map((project) => project.projectId),
        );
        return this.canViewUser(
          actor,
          validatedActorId,
          validatedOrgId,
          user,
          visibleActorTeamIds,
          visibleActorProjectIds,
          now,
        )
          ? allowResolution('/teams')
          : denyResolution('DENIED_OUT_OF_SCOPE');
      }
    }
  }
}
