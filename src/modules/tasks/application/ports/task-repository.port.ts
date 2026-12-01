import type {
  AttachmentId,
  BoardColumnId,
  OrganizationId,
  ProjectId,
  SubtaskId,
  TaskId,
  UserId,
} from '@/shared/kernel';
import type {
  Subtask,
  Tag,
  TagId,
  Task,
  TaskAttachment,
  TaskComment,
  TaskCommentId,
  TaskDeadlineHistoryEntry,
  TaskExecutionCycle,
  TaskParticipant,
  TaskPause,
} from '../../domain/task';

export interface TaskRepositoryPort {
  findById(organizationId: OrganizationId, taskId: TaskId): Promise<Task | null>;
  listByOrganization(
    organizationId: OrganizationId,
    options?: { readonly includeDeleted?: boolean },
  ): Promise<readonly Task[]>;
  listByProject(
    organizationId: OrganizationId,
    projectId: ProjectId,
    options?: { readonly includeDeleted?: boolean },
  ): Promise<readonly Task[]>;
  listByColumn(
    organizationId: OrganizationId,
    columnId: BoardColumnId,
    options?: { readonly includeDeleted?: boolean },
  ): Promise<readonly Task[]>;
  listByAssignee(organizationId: OrganizationId, assigneeId: UserId): Promise<readonly Task[]>;
  save(task: Task): Promise<void>;
  saveMany(organizationId: OrganizationId, tasks: readonly Task[]): Promise<void>;
  delete(organizationId: OrganizationId, taskId: TaskId): Promise<void>;
  deleteByIds(organizationId: OrganizationId, taskIds: readonly TaskId[]): Promise<number>;
  deleteByProject(organizationId: OrganizationId, projectId: ProjectId): Promise<number>;
}

export interface TaskParticipantRepositoryPort {
  findByTaskAndUser(
    organizationId: OrganizationId,
    taskId: TaskId,
    userId: UserId,
  ): Promise<TaskParticipant | null>;
  listByOrganization(organizationId: OrganizationId): Promise<readonly TaskParticipant[]>;
  listByTask(organizationId: OrganizationId, taskId: TaskId): Promise<readonly TaskParticipant[]>;
  listByUser(organizationId: OrganizationId, userId: UserId): Promise<readonly TaskParticipant[]>;
  save(participant: TaskParticipant): Promise<void>;
  deleteByTask(organizationId: OrganizationId, taskId: TaskId): Promise<number>;
}

export interface SubtaskRepositoryPort {
  findById(organizationId: OrganizationId, subtaskId: SubtaskId): Promise<Subtask | null>;
  listByOrganization(organizationId: OrganizationId): Promise<readonly Subtask[]>;
  listByTask(organizationId: OrganizationId, taskId: TaskId): Promise<readonly Subtask[]>;
  save(subtask: Subtask): Promise<void>;
  saveMany(organizationId: OrganizationId, subtasks: readonly Subtask[]): Promise<void>;
  delete(organizationId: OrganizationId, subtaskId: SubtaskId): Promise<void>;
  deleteByTask(organizationId: OrganizationId, taskId: TaskId): Promise<number>;
}

export interface TaskPauseRepositoryPort {
  listByTask(organizationId: OrganizationId, taskId: TaskId): Promise<readonly TaskPause[]>;
  /** Bulk organization-scoped read for Analytics (ADR-0014 §5), avoiding N+1 per task. */
  listByOrganization(organizationId: OrganizationId): Promise<readonly TaskPause[]>;
  save(pause: TaskPause): Promise<void>;
  deleteByTask(organizationId: OrganizationId, taskId: TaskId): Promise<number>;
}

export interface TaskExecutionCycleRepositoryPort {
  listByTask(
    organizationId: OrganizationId,
    taskId: TaskId,
  ): Promise<readonly TaskExecutionCycle[]>;
  /** Bulk organization-scoped read for Analytics (ADR-0014 §5), avoiding N+1 per task. */
  listByOrganization(organizationId: OrganizationId): Promise<readonly TaskExecutionCycle[]>;
  listByProject(
    organizationId: OrganizationId,
    projectId: ProjectId,
  ): Promise<readonly TaskExecutionCycle[]>;
  save(cycle: TaskExecutionCycle): Promise<void>;
  deleteByTask(organizationId: OrganizationId, taskId: TaskId): Promise<number>;
}

export interface TaskCommentRepositoryPort {
  findById(organizationId: OrganizationId, commentId: TaskCommentId): Promise<TaskComment | null>;
  listByOrganization(
    organizationId: OrganizationId,
    options?: { readonly includeDeleted?: boolean },
  ): Promise<readonly TaskComment[]>;
  listByTask(
    organizationId: OrganizationId,
    taskId: TaskId,
    options?: { readonly includeDeleted?: boolean },
  ): Promise<readonly TaskComment[]>;
  save(comment: TaskComment): Promise<void>;
  delete(organizationId: OrganizationId, commentId: TaskCommentId): Promise<void>;
  deleteByTask(organizationId: OrganizationId, taskId: TaskId): Promise<number>;
}

export interface TaskAttachmentRepositoryPort {
  findById(
    organizationId: OrganizationId,
    attachmentId: AttachmentId,
  ): Promise<TaskAttachment | null>;
  listByTask(organizationId: OrganizationId, taskId: TaskId): Promise<readonly TaskAttachment[]>;
  save(attachment: TaskAttachment): Promise<void>;
  delete(organizationId: OrganizationId, attachmentId: AttachmentId): Promise<void>;
  deleteByTask(organizationId: OrganizationId, taskId: TaskId): Promise<number>;
}

export interface TagRepositoryPort {
  findById(organizationId: OrganizationId, tagId: TagId): Promise<Tag | null>;
  findByNormalizedName(organizationId: OrganizationId, name: string): Promise<Tag | null>;
  listByOrganization(organizationId: OrganizationId): Promise<readonly Tag[]>;
  save(tag: Tag): Promise<void>;
  delete(organizationId: OrganizationId, tagId: TagId): Promise<void>;
}

export interface TaskDeadlineHistoryRepositoryPort {
  listByTask(
    organizationId: OrganizationId,
    taskId: TaskId,
  ): Promise<readonly TaskDeadlineHistoryEntry[]>;
  append(entry: TaskDeadlineHistoryEntry): Promise<void>;
  deleteByTask(organizationId: OrganizationId, taskId: TaskId): Promise<number>;
}
