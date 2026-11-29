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
} from '@/modules/search';
import {
  MEMBERSHIP_STATUSES,
  asIsoDateTime,
  isSoftDeleted,
  type IsoDateTime,
  type OrganizationId,
  type ProjectId,
  type TaskId,
  type TeamId,
  type UserId,
} from '@/shared/kernel';
import { resolveActorAuthorizationProfile } from './authorization-ports-adapter';
import type { AppRepositoriesRegistry } from './repositories-registry';

export interface SearchPortsAdapterOptions {
  readonly repositories: AppRepositoriesRegistry;
  readonly now?: () => IsoDateTime;
}

function defaultNowIso(): IsoDateTime {
  return asIsoDateTime(new Date().toISOString());
}

/**
 * Anti-cycle composition adapter implementing `SearchContextPort` over Dexie v2 repositories
 * (ADR-0015 §2 & §4, DN-01 & DN-06).
 *
 * Strictly excludes `feedbackInternalNotes` and `internalNoteId` attachments.
 */
export function createSearchContextAdapter(options: SearchPortsAdapterOptions): SearchContextPort {
  const { repositories } = options;
  const nowFn = options.now ?? defaultNowIso;

  async function buildTaskContextLookups(organizationId: OrganizationId) {
    const [tasks, projects, participants] = await Promise.all([
      repositories.tasks.tasks.listByOrganization(organizationId, { includeDeleted: true }),
      repositories.projects.projects.listByOrganization(organizationId, {
        includeArchived: true,
        includeDeleted: true,
      }),
      repositories.tasks.taskParticipants.listByOrganization(organizationId),
    ]);

    const projectsById = new Map(projects.map((p) => [p.id, p]));
    const tasksById = new Map(tasks.map((t) => [t.id, t]));
    const participantsByTaskId = new Map<TaskId, UserId[]>();

    for (const participant of participants) {
      if (participant.removedAt !== undefined) {
        continue;
      }
      const list = participantsByTaskId.get(participant.taskId);
      if (list) {
        list.push(participant.userId);
      } else {
        participantsByTaskId.set(participant.taskId, [participant.userId]);
      }
    }

    return { tasks, projectsById, tasksById, participantsByTaskId };
  }

  return {
    async getActorProfile(
      organizationId: OrganizationId,
      actorUserId: UserId,
    ): Promise<SearchActorProfileSnapshot | null> {
      return resolveActorAuthorizationProfile(repositories, organizationId, actorUserId, nowFn());
    },

    async listProjects(organizationId: OrganizationId): Promise<readonly SearchProjectSnapshot[]> {
      const projects = await repositories.projects.projects.listByOrganization(organizationId, {
        includeArchived: true,
        includeDeleted: false,
      });

      return projects
        .filter((p) => !isSoftDeleted(p))
        .map((p) =>
          Object.freeze({
            projectId: p.id,
            name: p.name,
            ...(p.description !== undefined ? { description: p.description } : {}),
            status: p.status,
            ...(p.teamId !== undefined ? { teamId: p.teamId } : {}),
            ownerUserId: p.ownerUserId,
            ...(p.archivedAt !== undefined ? { archivedAt: p.archivedAt } : {}),
            updatedAt: p.updatedAt,
          }),
        );
    },

    async listTeams(organizationId: OrganizationId): Promise<readonly SearchTeamSnapshot[]> {
      const teams = await repositories.teams.teams.listByOrganization(organizationId, {
        includeArchived: true,
        includeDeleted: false,
      });

      return teams
        .filter((t) => !isSoftDeleted(t))
        .map((t) =>
          Object.freeze({
            teamId: t.id,
            name: t.name,
            ...(t.description !== undefined ? { description: t.description } : {}),
            status: t.archivedAt !== undefined ? 'ARCHIVED' : 'ACTIVE',
            ...(t.archivedAt !== undefined ? { archivedAt: t.archivedAt } : {}),
            updatedAt: t.updatedAt,
          }),
        );
    },

    async listTasks(organizationId: OrganizationId): Promise<readonly SearchTaskSnapshot[]> {
      const { tasks, projectsById, participantsByTaskId } =
        await buildTaskContextLookups(organizationId);

      return tasks
        .filter((task) => {
          if (isSoftDeleted(task)) {
            return false;
          }
          const project = projectsById.get(task.projectId);
          return project !== undefined && !isSoftDeleted(project);
        })
        .map((task) => {
          const project = projectsById.get(task.projectId);
          return Object.freeze({
            taskId: task.id,
            projectId: task.projectId,
            title: task.title,
            ...(task.description !== undefined ? { description: task.description } : {}),
            status: task.status,
            priority: task.priority,
            createdByUserId: task.createdByUserId,
            ...(task.assigneeId !== undefined ? { assigneeId: task.assigneeId } : {}),
            participantIds: Object.freeze(participantsByTaskId.get(task.id) ?? []),
            ...(project?.archivedAt !== undefined ? { projectArchivedAt: project.archivedAt } : {}),
            updatedAt: task.updatedAt,
          });
        });
    },

    async listSubtasks(organizationId: OrganizationId): Promise<readonly SearchSubtaskSnapshot[]> {
      const [subtasks, lookups] = await Promise.all([
        repositories.tasks.subtasks.listByOrganization(organizationId),
        buildTaskContextLookups(organizationId),
      ]);

      const snapshots: SearchSubtaskSnapshot[] = [];
      for (const subtask of subtasks) {
        const task = lookups.tasksById.get(subtask.taskId);
        if (!task || isSoftDeleted(task)) {
          continue;
        }
        const project = lookups.projectsById.get(task.projectId);
        if (!project || isSoftDeleted(project)) {
          continue;
        }

        snapshots.push(
          Object.freeze({
            subtaskId: subtask.id,
            taskId: task.id,
            projectId: task.projectId,
            taskTitle: task.title,
            title: subtask.title,
            status: subtask.status,
            ...(subtask.assigneeId !== undefined ? { assigneeId: subtask.assigneeId } : {}),
            taskCreatedByUserId: task.createdByUserId,
            ...(task.assigneeId !== undefined ? { taskAssigneeId: task.assigneeId } : {}),
            taskParticipantIds: Object.freeze(lookups.participantsByTaskId.get(task.id) ?? []),
            ...(project.archivedAt !== undefined ? { projectArchivedAt: project.archivedAt } : {}),
            updatedAt: subtask.updatedAt,
          }),
        );
      }
      return snapshots;
    },

    async listImpediments(
      organizationId: OrganizationId,
    ): Promise<readonly SearchImpedimentSnapshot[]> {
      const lookups = await buildTaskContextLookups(organizationId);
      const activeProjects = [...lookups.projectsById.values()].filter((p) => !isSoftDeleted(p));
      const nestedImpediments = await Promise.all(
        activeProjects.map((project) =>
          repositories.impediments.impediments.listByProject(organizationId, project.id),
        ),
      );
      const impediments = nestedImpediments.flat();

      const snapshots: SearchImpedimentSnapshot[] = [];
      for (const impediment of impediments) {
        const task = lookups.tasksById.get(impediment.taskId);
        if (!task || isSoftDeleted(task)) {
          continue;
        }
        const project = lookups.projectsById.get(task.projectId);
        if (!project || isSoftDeleted(project)) {
          continue;
        }

        snapshots.push(
          Object.freeze({
            impedimentId: impediment.id,
            taskId: task.id,
            projectId: task.projectId,
            taskTitle: task.title,
            title: impediment.description,
            description: impediment.description,
            category: impediment.category,
            severity: impediment.severity,
            status: impediment.status,
            openedByUserId: impediment.openedByUserId,
            taskCreatedByUserId: task.createdByUserId,
            ...(task.assigneeId !== undefined ? { taskAssigneeId: task.assigneeId } : {}),
            taskParticipantIds: Object.freeze(lookups.participantsByTaskId.get(task.id) ?? []),
            updatedAt: impediment.updatedAt,
          }),
        );
      }
      return snapshots;
    },

    async listFeedbacks(
      organizationId: OrganizationId,
    ): Promise<readonly SearchFeedbackSnapshot[]> {
      const feedbacks = await repositories.feedback.feedbacks.listByOrganization(organizationId);
      return feedbacks.map((fb) =>
        Object.freeze({
          feedbackId: fb.id,
          title: fb.title,
          description: fb.description,
          moduleKey: fb.moduleKey,
          status: fb.status,
          priority: fb.priority,
          authorUserId: fb.authorUserId,
          ...(fb.assigneeId !== undefined ? { assigneeUserId: fb.assigneeId } : {}),
          updatedAt: fb.updatedAt,
        }),
      );
    },

    async listTags(organizationId: OrganizationId): Promise<readonly SearchTagSnapshot[]> {
      const [tags, tasks, projects] = await Promise.all([
        repositories.tasks.tags.listByOrganization(organizationId),
        repositories.tasks.tasks.listByOrganization(organizationId, { includeDeleted: false }),
        repositories.projects.projects.listByOrganization(organizationId, {
          includeArchived: true,
          includeDeleted: false,
        }),
      ]);

      const activeProjectIds = new Set(projects.filter((p) => !isSoftDeleted(p)).map((p) => p.id));
      const projectIdsByTagId = new Map<string, Set<ProjectId>>();

      for (const task of tasks) {
        if (isSoftDeleted(task) || !activeProjectIds.has(task.projectId)) {
          continue;
        }
        for (const tagId of task.tagIds) {
          let set = projectIdsByTagId.get(tagId);
          if (!set) {
            set = new Set<ProjectId>();
            projectIdsByTagId.set(tagId, set);
          }
          set.add(task.projectId);
        }
      }

      return tags.map((tag) =>
        Object.freeze({
          tagId: tag.id,
          name: tag.name,
          ...(tag.colorToken !== undefined ? { color: tag.colorToken } : {}),
          linkedProjectIds: Object.freeze([...(projectIdsByTagId.get(tag.id) ?? [])]),
          updatedAt: tag.updatedAt,
        }),
      );
    },

    async listUsers(organizationId: OrganizationId): Promise<readonly SearchUserSnapshot[]> {
      const [memberships, teams, projects] = await Promise.all([
        repositories.organizations.organizationMembers.listByOrganization(organizationId),
        repositories.teams.teams.listByOrganization(organizationId, {
          includeArchived: true,
          includeDeleted: false,
        }),
        repositories.projects.projects.listByOrganization(organizationId, {
          includeArchived: true,
          includeDeleted: false,
        }),
      ]);

      const activeMemberships = memberships.filter((m) => m.status === MEMBERSHIP_STATUSES.ACTIVE);
      if (activeMemberships.length === 0) {
        return [];
      }

      const activeTeams = teams.filter((t) => !isSoftDeleted(t));
      const activeProjects = projects.filter((p) => !isSoftDeleted(p));

      const [users, teamMembersNested, projectMembersNested] = await Promise.all([
        repositories.users.users.findByIds(activeMemberships.map((m) => m.userId)),
        Promise.all(
          activeTeams.map((team) =>
            repositories.teams.teamMembers.listByTeam(organizationId, team.id),
          ),
        ),
        Promise.all(
          activeProjects.map((project) =>
            repositories.projects.projectMembers.listByProject(organizationId, project.id),
          ),
        ),
      ]);

      const teamIdsByUser = new Map<UserId, Set<TeamId>>();
      for (const team of activeTeams) {
        for (const managerId of team.managerUserIds) {
          let set = teamIdsByUser.get(managerId);
          if (!set) {
            set = new Set<TeamId>();
            teamIdsByUser.set(managerId, set);
          }
          set.add(team.id);
        }
      }
      for (const members of teamMembersNested) {
        for (const member of members) {
          if (member.removedAt !== undefined) {
            continue;
          }
          let set = teamIdsByUser.get(member.userId);
          if (!set) {
            set = new Set<TeamId>();
            teamIdsByUser.set(member.userId, set);
          }
          set.add(member.teamId);
        }
      }

      const projectIdsByUser = new Map<UserId, Set<ProjectId>>();
      for (const members of projectMembersNested) {
        for (const member of members) {
          if (member.removedAt !== undefined) {
            continue;
          }
          let set = projectIdsByUser.get(member.userId);
          if (!set) {
            set = new Set<ProjectId>();
            projectIdsByUser.set(member.userId, set);
          }
          set.add(member.projectId);
        }
      }

      const userById = new Map(users.map((u) => [u.id, u]));
      const snapshots: SearchUserSnapshot[] = [];

      for (const membership of activeMemberships) {
        const user = userById.get(membership.userId);
        if (!user || isSoftDeleted(user)) {
          continue;
        }

        snapshots.push(
          Object.freeze({
            userId: user.id,
            displayName: user.displayName,
            email: user.email,
            role: membership.role,
            membershipStatus: membership.status,
            teamIds: Object.freeze([...(teamIdsByUser.get(user.id) ?? [])]),
            projectIds: Object.freeze([...(projectIdsByUser.get(user.id) ?? [])]),
            updatedAt: user.updatedAt,
          }),
        );
      }

      return snapshots;
    },

    async listTaskComments(
      organizationId: OrganizationId,
    ): Promise<readonly SearchTaskCommentSnapshot[]> {
      const [comments, lookups] = await Promise.all([
        repositories.tasks.taskComments.listByOrganization(organizationId, {
          includeDeleted: false,
        }),
        buildTaskContextLookups(organizationId),
      ]);

      const snapshots: SearchTaskCommentSnapshot[] = [];
      for (const comment of comments) {
        if (isSoftDeleted(comment)) {
          continue;
        }
        const task = lookups.tasksById.get(comment.taskId);
        if (!task || isSoftDeleted(task)) {
          continue;
        }
        const project = lookups.projectsById.get(task.projectId);
        if (!project || isSoftDeleted(project)) {
          continue;
        }

        snapshots.push(
          Object.freeze({
            commentId: comment.id,
            taskId: task.id,
            projectId: task.projectId,
            taskTitle: task.title,
            authorUserId: comment.authorUserId,
            content: comment.body,
            taskCreatedByUserId: task.createdByUserId,
            ...(task.assigneeId !== undefined ? { taskAssigneeId: task.assigneeId } : {}),
            taskParticipantIds: Object.freeze(lookups.participantsByTaskId.get(task.id) ?? []),
            updatedAt: comment.updatedAt,
          }),
        );
      }
      return snapshots;
    },

    async listFeedbackMessages(
      organizationId: OrganizationId,
    ): Promise<readonly SearchFeedbackMessageSnapshot[]> {
      // Strictly reads public `feedbackMessages`; NEVER touches `feedbackInternalNotes` (DN-06).
      const [messages, feedbacks] = await Promise.all([
        repositories.feedback.feedbackMessages.listByOrganization(organizationId),
        repositories.feedback.feedbacks.listByOrganization(organizationId),
      ]);

      const feedbacksById = new Map(feedbacks.map((fb) => [fb.id, fb]));
      const snapshots: SearchFeedbackMessageSnapshot[] = [];

      for (const message of messages) {
        const feedback = feedbacksById.get(message.feedbackId);
        if (!feedback) {
          continue;
        }

        snapshots.push(
          Object.freeze({
            messageId: message.id,
            feedbackId: feedback.id,
            feedbackTitle: feedback.title,
            authorUserId: message.authorUserId,
            feedbackAuthorUserId: feedback.authorUserId,
            ...(feedback.assigneeId !== undefined
              ? { feedbackAssigneeUserId: feedback.assigneeId }
              : {}),
            content: message.body,
            createdAt: message.createdAt,
          }),
        );
      }
      return snapshots;
    },
  };
}
