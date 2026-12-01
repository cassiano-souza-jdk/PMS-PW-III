import { PERMISSION_CODES } from '@/modules/authorization';
import { asInvitationId } from '@/modules/invitations';
import type {
  NotificationActorProfileSnapshot,
  NotificationContextPort,
  NotificationEventResolutionSnapshot,
  NotificationOrganizationMemberSnapshot,
  NotificationTargetResourceSnapshot,
} from '@/modules/notifications';
import { PROJECT_MEMBER_ROLES } from '@/modules/projects';
import { asTaskCommentId } from '@/modules/tasks';
import {
  MEMBERSHIP_STATUSES,
  ORGANIZATION_ROLES,
  asFeedbackContestId,
  asFeedbackId,
  asImpedimentId,
  asIsoDateTime,
  asProjectId,
  asSubtaskId,
  asTaskId,
  asTeamId,
  asUserId,
  isSoftDeleted,
  isUuid,
  type DomainEventEnvelope,
  type IsoDateTime,
  type OrganizationId,
  type ProjectId,
  type TaskId,
  type UserId,
} from '@/shared/kernel';
import { resolveActorAuthorizationProfile } from './authorization-ports-adapter';
import type { AppRepositoriesRegistry } from './repositories-registry';

export interface NotificationsPortsAdapterOptions {
  readonly repositories: AppRepositoriesRegistry;
  readonly now?: () => IsoDateTime;
}

function defaultNowIso(): IsoDateTime {
  return asIsoDateTime(new Date().toISOString());
}

function readPayloadString(
  payload: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined {
  const value = payload[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function readPayloadNumber(
  payload: Readonly<Record<string, unknown>>,
  key: string,
): number | undefined {
  const value = payload[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Anti-cycle composition adapter implementing `NotificationContextPort` over Dexie v2 repositories
 * (ADR-0015 §2 & §4, DN-02 & DN-04).
 */
export function createNotificationsContextAdapter(
  options: NotificationsPortsAdapterOptions,
): NotificationContextPort {
  const { repositories } = options;
  const nowFn = options.now ?? defaultNowIso;

  async function listProjectManagerUserIds(
    organizationId: OrganizationId,
    projectId: ProjectId,
  ): Promise<readonly UserId[]> {
    const members = await repositories.projects.projectMembers.listByProject(
      organizationId,
      projectId,
    );
    return members
      .filter((m) => m.removedAt === undefined && m.projectRole === PROJECT_MEMBER_ROLES.MANAGER)
      .map((m) => m.userId);
  }

  async function listTaskActorAndParticipantIds(
    organizationId: OrganizationId,
    taskId: TaskId,
  ): Promise<{
    readonly task: Awaited<ReturnType<typeof repositories.tasks.tasks.findById>>;
    readonly participantIds: readonly UserId[];
  }> {
    const [task, participants] = await Promise.all([
      repositories.tasks.tasks.findById(organizationId, taskId),
      repositories.tasks.taskParticipants.listByTask(organizationId, taskId),
    ]);
    const participantIds = participants
      .filter((p) => p.removedAt === undefined)
      .map((p) => p.userId);
    return { task, participantIds };
  }

  return {
    async getActorProfile(
      organizationId: OrganizationId,
      actorUserId: UserId,
    ): Promise<NotificationActorProfileSnapshot | null> {
      return resolveActorAuthorizationProfile(repositories, organizationId, actorUserId, nowFn());
    },

    async listActiveMembers(
      organizationId: OrganizationId,
    ): Promise<readonly NotificationOrganizationMemberSnapshot[]> {
      const memberships =
        await repositories.organizations.organizationMembers.listByOrganization(organizationId);
      const activeMemberships = memberships.filter((m) => m.status === MEMBERSHIP_STATUSES.ACTIVE);
      if (activeMemberships.length === 0) {
        return [];
      }

      const users = await repositories.users.users.findByIds(
        activeMemberships.map((m) => m.userId),
      );
      const userById = new Map(users.map((u) => [u.id, u]));

      return activeMemberships.map((m) => {
        const user = userById.get(m.userId);
        return Object.freeze({
          userId: m.userId,
          displayName: user?.displayName ?? m.userId,
          role: m.role,
          membershipStatus: m.status,
        });
      });
    },

    async resolveEventContext(
      event: DomainEventEnvelope,
    ): Promise<NotificationEventResolutionSnapshot | null> {
      if (event.organizationId === undefined) {
        return null;
      }

      const organizationId = event.organizationId;
      const org = await repositories.organizations.organizations.findById(organizationId);
      if (!org || isSoftDeleted(org)) {
        return null;
      }

      const memberships =
        await repositories.organizations.organizationMembers.listByOrganization(organizationId);
      const activeMemberships = memberships.filter((m) => m.status === MEMBERSHIP_STATUSES.ACTIVE);
      const activeMemberByUserId = new Map(activeMemberships.map((m) => [m.userId, m]));
      const adminUserIds = activeMemberships
        .filter((m) => m.role === ORGANIZATION_ROLES.ADMIN)
        .map((m) => m.userId);

      const filterRecipients = (
        candidates: readonly (UserId | undefined)[],
        includeActor = false,
      ): readonly UserId[] => {
        const result: UserId[] = [];
        const seen = new Set<UserId>();
        for (const candidate of candidates) {
          if (candidate === undefined || seen.has(candidate)) {
            continue;
          }
          if (!activeMemberByUserId.has(candidate)) {
            continue;
          }
          if (!includeActor && candidate === event.actorId) {
            continue;
          }
          seen.add(candidate);
          result.push(candidate);
        }
        return Object.freeze(result);
      };

      const payload = event.payload;

      switch (event.eventType) {
        case 'task.created':
        case 'task.assigned':
        case 'task.completed':
        case 'task.reopened':
        case 'task.cancelled':
        case 'task.cancellation_requested':
        case 'task.comment.created':
        case 'kanban.card.moved': {
          const rawTaskId =
            readPayloadString(payload, 'taskId') ??
            (event.aggregateType === 'Task' ? event.aggregateId : undefined);
          if (!rawTaskId || !isUuid(rawTaskId)) {
            return null;
          }
          const taskId = asTaskId(rawTaskId, 'taskId');
          const { task, participantIds } = await listTaskActorAndParticipantIds(
            organizationId,
            taskId,
          );
          if (!task || isSoftDeleted(task)) {
            return null;
          }

          let candidates: (UserId | undefined)[];
          if (event.eventType === 'task.assigned' || event.eventType === 'task.created') {
            const payloadAssignee = readPayloadString(payload, 'assigneeId');
            const targetAssignee =
              payloadAssignee && isUuid(payloadAssignee)
                ? asUserId(payloadAssignee, 'assigneeId')
                : task.assigneeId;
            candidates = [targetAssignee, ...participantIds];
          } else if (
            event.eventType === 'task.completed' ||
            event.eventType === 'task.reopened' ||
            event.eventType === 'task.cancelled' ||
            event.eventType === 'task.cancellation_requested'
          ) {
            const projectManagers = await listProjectManagerUserIds(organizationId, task.projectId);
            candidates = [
              task.createdByUserId,
              task.assigneeId,
              ...participantIds,
              ...projectManagers,
            ];
          } else if (event.eventType === 'task.comment.created') {
            candidates = [task.createdByUserId, task.assigneeId, ...participantIds];
          } else {
            candidates = [task.assigneeId, ...participantIds];
          }

          const toStatus = readPayloadString(payload, 'status');
          return Object.freeze({
            organizationId,
            recipientUserIds: filterRecipients(candidates),
            targetResourceType: 'Task',
            targetResourceId: task.id,
            projectId: task.projectId,
            summaryMetadata: Object.freeze({
              taskId: task.id,
              projectId: task.projectId,
              ...(toStatus !== undefined ? { status: toStatus } : {}),
            }),
          });
        }

        case 'task.participant.added': {
          const rawTaskId = readPayloadString(payload, 'taskId');
          const rawUserId = readPayloadString(payload, 'userId');
          if (!rawTaskId || !isUuid(rawTaskId) || !rawUserId || !isUuid(rawUserId)) {
            return null;
          }
          const taskId = asTaskId(rawTaskId, 'taskId');
          const task = await repositories.tasks.tasks.findById(organizationId, taskId);
          if (!task || isSoftDeleted(task)) {
            return null;
          }

          return Object.freeze({
            organizationId,
            recipientUserIds: filterRecipients([asUserId(rawUserId, 'userId')]),
            targetResourceType: 'Task',
            targetResourceId: task.id,
            projectId: task.projectId,
            summaryMetadata: Object.freeze({
              taskId: task.id,
              projectId: task.projectId,
            }),
          });
        }

        case 'task.subtask.assigned': {
          const rawTaskId = readPayloadString(payload, 'taskId');
          const rawAssigneeId = readPayloadString(payload, 'assigneeId');
          if (!rawTaskId || !isUuid(rawTaskId) || !rawAssigneeId || !isUuid(rawAssigneeId)) {
            return null;
          }
          const taskId = asTaskId(rawTaskId, 'taskId');
          const task = await repositories.tasks.tasks.findById(organizationId, taskId);
          if (!task || isSoftDeleted(task)) {
            return null;
          }

          return Object.freeze({
            organizationId,
            recipientUserIds: filterRecipients([asUserId(rawAssigneeId, 'assigneeId')]),
            targetResourceType: 'Task',
            targetResourceId: task.id,
            projectId: task.projectId,
            summaryMetadata: Object.freeze({
              taskId: task.id,
              projectId: task.projectId,
            }),
          });
        }

        case 'task.impediment.created':
        case 'task.impediment.transitioned': {
          const rawImpedimentId = readPayloadString(payload, 'impedimentId') ?? event.aggregateId;
          const rawTaskId = readPayloadString(payload, 'taskId');
          if (!rawTaskId || !isUuid(rawTaskId) || !isUuid(rawImpedimentId)) {
            return null;
          }
          const impedimentId = asImpedimentId(rawImpedimentId, 'impedimentId');
          const taskId = asTaskId(rawTaskId, 'taskId');
          const [impediment, taskContext] = await Promise.all([
            repositories.impediments.impediments.findById(organizationId, impedimentId),
            listTaskActorAndParticipantIds(organizationId, taskId),
          ]);
          if (!impediment || !taskContext.task || isSoftDeleted(taskContext.task)) {
            return null;
          }
          const projectManagers = await listProjectManagerUserIds(
            organizationId,
            taskContext.task.projectId,
          );
          const toStatus = readPayloadString(payload, 'toStatus') ?? impediment.status;

          return Object.freeze({
            organizationId,
            recipientUserIds: filterRecipients([
              impediment.openedByUserId,
              taskContext.task.assigneeId,
              ...taskContext.participantIds,
              ...projectManagers,
            ]),
            targetResourceType: 'Impediment',
            targetResourceId: impediment.id,
            projectId: taskContext.task.projectId,
            summaryMetadata: Object.freeze({
              impedimentId: impediment.id,
              taskId: taskContext.task.id,
              projectId: taskContext.task.projectId,
              severity: impediment.severity,
              status: toStatus,
            }),
          });
        }

        case 'bottleneck.project.evaluated': {
          const rawProjectId = readPayloadString(payload, 'projectId') ?? event.aggregateId;
          if (!isUuid(rawProjectId)) {
            return null;
          }
          const upsertedAlertCount = readPayloadNumber(payload, 'upsertedAlertCount') ?? 0;
          if (upsertedAlertCount <= 0) {
            return null;
          }
          const projectId = asProjectId(rawProjectId, 'projectId');
          const project = await repositories.projects.projects.findById(organizationId, projectId);
          if (!project || isSoftDeleted(project)) {
            return null;
          }
          const projectManagers = await listProjectManagerUserIds(organizationId, projectId);

          // System/bottleneck alerts may include actorId when triggered during evaluation
          return Object.freeze({
            organizationId,
            recipientUserIds: filterRecipients([...projectManagers, ...adminUserIds], true),
            targetResourceType: 'Project',
            targetResourceId: projectId,
            projectId,
            summaryMetadata: Object.freeze({
              projectId,
              upsertedAlertCount,
            }),
          });
        }

        case 'feedback.created':
        case 'feedback.assigned':
        case 'feedback.status.transitioned':
        case 'feedback.resolution.confirmed':
        case 'feedback.message.created':
        case 'feedback.internal_note.created':
        case 'feedback.contest.opened':
        case 'feedback.contest.delegated':
        case 'feedback.contest.analysis_submitted':
        case 'feedback.contest.decided':
        case 'feedback.reopen.requested':
        case 'feedback.reopen.decided': {
          const rawFeedbackId =
            readPayloadString(payload, 'feedbackId') ??
            (event.aggregateType === 'Feedback' ? event.aggregateId : undefined);
          if (!rawFeedbackId || !isUuid(rawFeedbackId)) {
            return null;
          }
          const feedbackId = asFeedbackId(rawFeedbackId, 'feedbackId');
          const feedback = await repositories.feedback.feedbacks.findById(
            organizationId,
            feedbackId,
          );
          if (!feedback) {
            return null;
          }

          if (event.eventType === 'feedback.internal_note.created') {
            // DN-02: restrict internal note alerts strictly to ADMINs and assigned MANAGER,
            // never to the feedback author (unless ADMIN) and NEVER exposing note text.
            const assignedMember =
              feedback.assigneeId !== undefined
                ? activeMemberByUserId.get(feedback.assigneeId)
                : undefined;
            const eligibleAssignee =
              assignedMember !== undefined &&
              (assignedMember.role === ORGANIZATION_ROLES.ADMIN ||
                assignedMember.role === ORGANIZATION_ROLES.MANAGER) &&
              feedback.assigneeId !== feedback.authorUserId
                ? feedback.assigneeId
                : undefined;

            return Object.freeze({
              organizationId,
              recipientUserIds: filterRecipients([...adminUserIds, eligibleAssignee]),
              targetResourceType: 'FeedbackInternalNote',
              targetResourceId: feedback.id,
              summaryMetadata: Object.freeze({
                feedbackId: feedback.id,
                status: feedback.status,
              }),
            });
          }

          let candidates: (UserId | undefined)[];
          switch (event.eventType) {
            case 'feedback.created':
            case 'feedback.contest.analysis_submitted':
            case 'feedback.reopen.requested':
              candidates = [...adminUserIds];
              break;
            case 'feedback.resolution.confirmed':
            case 'feedback.contest.opened':
              candidates = [feedback.assigneeId, ...adminUserIds];
              break;
            case 'feedback.contest.delegated': {
              const rawAnalyst = readPayloadString(payload, 'delegatedAnalystUserId');
              const contestIdRaw = readPayloadString(payload, 'contestId');
              let analystId: UserId | undefined =
                rawAnalyst && isUuid(rawAnalyst)
                  ? asUserId(rawAnalyst, 'delegatedAnalystUserId')
                  : undefined;
              if (!analystId && contestIdRaw && isUuid(contestIdRaw)) {
                const contestId = asFeedbackContestId(contestIdRaw, 'contestId');
                const contests = await repositories.feedback.feedbackContests.listByFeedback(
                  organizationId,
                  feedback.id,
                );
                const contest = contests.find((c) => c.id === contestId);
                analystId = contest?.delegatedAnalystUserId;
              }
              candidates = [analystId];
              break;
            }
            case 'feedback.message.created':
              candidates =
                feedback.assigneeId !== undefined
                  ? [feedback.authorUserId, feedback.assigneeId]
                  : [feedback.authorUserId, ...adminUserIds];
              break;
            default:
              candidates = [feedback.authorUserId, feedback.assigneeId];
              break;
          }

          const toStatus =
            readPayloadString(payload, 'toStatus') ??
            readPayloadString(payload, 'nextFeedbackStatus') ??
            feedback.status;
          const outcome =
            readPayloadString(payload, 'outcome') ?? readPayloadString(payload, 'decision');

          return Object.freeze({
            organizationId,
            recipientUserIds: filterRecipients(candidates),
            targetResourceType: 'Feedback',
            targetResourceId: feedback.id,
            summaryMetadata: Object.freeze({
              feedbackId: feedback.id,
              status: toStatus,
              priority: feedback.priority,
              ...(outcome !== undefined ? { outcome } : {}),
            }),
          });
        }

        case 'invitation.created': {
          const rawInvId = readPayloadString(payload, 'invitationId') ?? event.aggregateId;
          if (!isUuid(rawInvId)) {
            return null;
          }
          const invitationId = asInvitationId(rawInvId, 'invitationId');
          const invitations =
            await repositories.invitations.invitations.listByOrganization(organizationId);
          const invitation = invitations.find((inv) => inv.id === invitationId);
          if (!invitation) {
            return null;
          }
          const existingUser = await repositories.users.users.findByEmail(invitation.email);
          return Object.freeze({
            organizationId,
            recipientUserIds: filterRecipients([existingUser?.id]),
            targetResourceType: 'Invitation',
            targetResourceId: invitation.id,
            summaryMetadata: Object.freeze({
              invitationId: invitation.id,
              initialRole: invitation.initialRole,
            }),
          });
        }

        case 'invitation.accepted': {
          const rawInvId = readPayloadString(payload, 'invitationId') ?? event.aggregateId;
          const invitationId = asInvitationId(rawInvId, 'invitationId');
          const invitations =
            await repositories.invitations.invitations.listByOrganization(organizationId);
          const invitation = invitations.find((inv) => inv.id === invitationId);
          const role = readPayloadString(payload, 'role') ?? invitation?.initialRole ?? 'MEMBER';
          return Object.freeze({
            organizationId,
            recipientUserIds: filterRecipients([invitation?.invitedByUserId, ...adminUserIds]),
            targetResourceType: 'Organization',
            targetResourceId: organizationId,
            summaryMetadata: Object.freeze({
              organizationId,
              role,
            }),
          });
        }

        case 'project.member.added':
        case 'project.member.role_updated': {
          const rawProjectId = readPayloadString(payload, 'projectId');
          const rawUserId = readPayloadString(payload, 'userId');
          if (!rawProjectId || !isUuid(rawProjectId) || !rawUserId || !isUuid(rawUserId)) {
            return null;
          }
          const projectId = asProjectId(rawProjectId, 'projectId');
          const projectRole = readPayloadString(payload, 'projectRole') ?? 'PARTICIPANT';
          return Object.freeze({
            organizationId,
            recipientUserIds: filterRecipients([asUserId(rawUserId, 'userId')]),
            targetResourceType: 'Project',
            targetResourceId: projectId,
            projectId,
            summaryMetadata: Object.freeze({
              projectId,
              projectRole,
            }),
          });
        }

        case 'team.member.added':
        case 'team.managers.updated': {
          const rawTeamId = readPayloadString(payload, 'teamId');
          if (!rawTeamId || !isUuid(rawTeamId)) {
            return null;
          }
          const teamId = asTeamId(rawTeamId, 'teamId');
          const team = await repositories.teams.teams.findById(organizationId, teamId);
          if (!team || isSoftDeleted(team)) {
            return null;
          }

          let candidates: readonly (UserId | undefined)[];
          if (event.eventType === 'team.member.added') {
            const rawUserId = readPayloadString(payload, 'userId');
            candidates = [
              rawUserId && isUuid(rawUserId) ? asUserId(rawUserId, 'userId') : undefined,
            ];
          } else {
            candidates = team.managerUserIds;
          }

          return Object.freeze({
            organizationId,
            recipientUserIds: filterRecipients(candidates),
            targetResourceType: 'Team',
            targetResourceId: team.id,
            summaryMetadata: Object.freeze({
              teamId: team.id,
            }),
          });
        }

        default:
          return null;
      }
    },

    async resolveTargetResource(
      organizationId: OrganizationId,
      resourceType: string,
      resourceId: string,
    ): Promise<NotificationTargetResourceSnapshot | null> {
      if (!isUuid(resourceId)) {
        return {
          exists: false,
          resourceType,
          resourceId,
          requiredPermission: PERMISSION_CODES.ORGANIZATION_VIEW,
          targetRoute: '/notifications',
        };
      }

      switch (resourceType) {
        case 'Task':
        case 'TaskComment':
        case 'Subtask': {
          let targetTaskId: TaskId | undefined;
          let commentDeletedAt: IsoDateTime | undefined;
          if (resourceType === 'Task') {
            targetTaskId = asTaskId(resourceId, 'resourceId');
          } else if (resourceType === 'TaskComment') {
            const comment = await repositories.tasks.taskComments.findById(
              organizationId,
              asTaskCommentId(resourceId, 'resourceId'),
            );
            targetTaskId = comment?.taskId;
            commentDeletedAt = comment?.deletedAt;
          } else {
            const subtask = await repositories.tasks.subtasks.findById(
              organizationId,
              asSubtaskId(resourceId, 'resourceId'),
            );
            targetTaskId = subtask?.taskId;
          }

          if (!targetTaskId) {
            return {
              exists: false,
              resourceType,
              resourceId,
              requiredPermission: PERMISSION_CODES.TASK_VIEW,
              targetRoute: '/projects',
            };
          }

          const { task, participantIds } = await listTaskActorAndParticipantIds(
            organizationId,
            targetTaskId,
          );
          if (!task) {
            return {
              exists: false,
              resourceType,
              resourceId,
              requiredPermission: PERMISSION_CODES.TASK_VIEW,
              targetRoute: '/projects',
            };
          }

          const project = await repositories.projects.projects.findById(
            organizationId,
            task.projectId,
          );
          return {
            exists: true,
            organizationId: task.organizationId,
            resourceType,
            resourceId,
            requiredPermission: PERMISSION_CODES.TASK_VIEW,
            projectId: task.projectId,
            ...(project?.teamId !== undefined ? { teamId: project.teamId } : {}),
            ...(project?.ownerUserId !== undefined ? { ownerUserId: project.ownerUserId } : {}),
            taskId: task.id,
            createdBy: task.createdByUserId,
            ...(task.assigneeId !== undefined ? { assigneeId: task.assigneeId } : {}),
            participantIds,
            ...(task.deletedAt !== undefined
              ? { deletedAt: task.deletedAt }
              : project?.deletedAt !== undefined
                ? { deletedAt: project.deletedAt }
                : commentDeletedAt !== undefined
                  ? { deletedAt: commentDeletedAt }
                  : {}),
            ...(project?.archivedAt !== undefined ? { archivedAt: project.archivedAt } : {}),
            targetRoute: `/projects/${task.projectId}/tasks/${task.id}`,
          };
        }

        case 'Impediment': {
          const impediment = await repositories.impediments.impediments.findById(
            organizationId,
            asImpedimentId(resourceId, 'resourceId'),
          );
          if (!impediment) {
            return {
              exists: false,
              resourceType,
              resourceId,
              requiredPermission: PERMISSION_CODES.IMPEDIMENT_VIEW,
              targetRoute: '/projects',
            };
          }
          const { task, participantIds } = await listTaskActorAndParticipantIds(
            organizationId,
            impediment.taskId,
          );
          const project = task
            ? await repositories.projects.projects.findById(organizationId, task.projectId)
            : null;
          return {
            exists: task !== null,
            organizationId: impediment.organizationId,
            resourceType,
            resourceId,
            requiredPermission: PERMISSION_CODES.IMPEDIMENT_VIEW,
            additionalRequiredPermissions: [PERMISSION_CODES.TASK_VIEW],
            projectId: impediment.projectId,
            ...(project?.teamId !== undefined ? { teamId: project.teamId } : {}),
            ...(project?.ownerUserId !== undefined ? { ownerUserId: project.ownerUserId } : {}),
            taskId: impediment.taskId,
            ...(task?.createdByUserId !== undefined ? { createdBy: task.createdByUserId } : {}),
            ...(task?.assigneeId !== undefined ? { assigneeId: task.assigneeId } : {}),
            participantIds,
            ...(task?.deletedAt !== undefined
              ? { deletedAt: task.deletedAt }
              : project?.deletedAt !== undefined
                ? { deletedAt: project.deletedAt }
                : {}),
            ...(project?.archivedAt !== undefined ? { archivedAt: project.archivedAt } : {}),
            targetRoute: `/projects/${impediment.projectId}/tasks/${impediment.taskId}`,
          };
        }

        case 'Project': {
          const project = await repositories.projects.projects.findById(
            organizationId,
            asProjectId(resourceId, 'resourceId'),
          );
          if (!project) {
            return {
              exists: false,
              resourceType,
              resourceId,
              requiredPermission: PERMISSION_CODES.PROJECT_VIEW,
              targetRoute: '/projects',
            };
          }
          return {
            exists: true,
            organizationId: project.organizationId,
            resourceType,
            resourceId,
            requiredPermission: PERMISSION_CODES.PROJECT_VIEW,
            projectId: project.id,
            ...(project.teamId !== undefined ? { teamId: project.teamId } : {}),
            ownerUserId: project.ownerUserId,
            ...(project.deletedAt !== undefined ? { deletedAt: project.deletedAt } : {}),
            ...(project.archivedAt !== undefined ? { archivedAt: project.archivedAt } : {}),
            targetRoute: `/projects/${project.id}/board`,
          };
        }

        case 'Team': {
          const team = await repositories.teams.teams.findById(
            organizationId,
            asTeamId(resourceId, 'resourceId'),
          );
          if (!team) {
            return {
              exists: false,
              resourceType,
              resourceId,
              requiredPermission: PERMISSION_CODES.TEAM_VIEW,
              targetRoute: '/teams',
            };
          }
          return {
            exists: true,
            organizationId: team.organizationId,
            resourceType,
            resourceId,
            requiredPermission: PERMISSION_CODES.TEAM_VIEW,
            teamId: team.id,
            ...(team.deletedAt !== undefined ? { deletedAt: team.deletedAt } : {}),
            ...(team.archivedAt !== undefined ? { archivedAt: team.archivedAt } : {}),
            targetRoute: `/teams/${team.id}`,
          };
        }

        case 'Feedback':
        case 'FeedbackMessage':
        case 'FeedbackInternalNote': {
          const feedback = await repositories.feedback.feedbacks.findById(
            organizationId,
            asFeedbackId(resourceId, 'resourceId'),
          );
          const requiredPermission =
            resourceType === 'FeedbackInternalNote'
              ? PERMISSION_CODES.FEEDBACK_INTERNAL_NOTE_VIEW
              : PERMISSION_CODES.FEEDBACK_VIEW;
          if (!feedback) {
            return {
              exists: false,
              resourceType,
              resourceId,
              requiredPermission,
              targetRoute: '/feedback',
            };
          }
          return {
            exists: true,
            organizationId: feedback.organizationId,
            resourceType,
            resourceId,
            requiredPermission,
            feedbackId: feedback.id,
            createdBy: feedback.authorUserId,
            ...(feedback.assigneeId !== undefined ? { assigneeId: feedback.assigneeId } : {}),
            targetRoute: `/feedback/${feedback.id}`,
          };
        }

        case 'Organization': {
          const org = await repositories.organizations.organizations.findById(organizationId);
          return {
            exists: org !== null,
            organizationId,
            resourceType,
            resourceId,
            requiredPermission: PERMISSION_CODES.ORGANIZATION_MEMBERS_VIEW,
            ...(org?.deletedAt !== undefined ? { deletedAt: org.deletedAt } : {}),
            targetRoute: '/organization',
          };
        }

        case 'Invitation': {
          const invitationId = asInvitationId(resourceId, 'resourceId');
          const invitations =
            await repositories.invitations.invitations.listByOrganization(organizationId);
          const invitation = invitations.find((inv) => inv.id === invitationId);
          return {
            exists: invitation !== undefined,
            organizationId,
            resourceType,
            resourceId,
            requiredPermission: PERMISSION_CODES.INVITATION_CREATE,
            targetRoute: '/organization/invitations',
          };
        }

        default:
          return {
            exists: false,
            resourceType,
            resourceId,
            requiredPermission: PERMISSION_CODES.ORGANIZATION_VIEW,
            targetRoute: '/notifications',
          };
      }
    },
  };
}
