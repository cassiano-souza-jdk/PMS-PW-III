import { ConflictError, ValidationError } from '@/shared/errors';
import {
  isSoftDeleted,
  parseIsoDateTimeMs,
  type IsoDateTime,
  type OrganizationId,
  type OrganizationScoped,
  type ProjectId,
  type SoftDeletable,
  type TaskId,
  type TeamId,
  type UserId,
} from '@/shared/kernel';

/**
 * Canonical entity types managed in the organization Trash (PRD.md §20, ADR-0016 DN-02).
 */
export const TRASH_ENTITY_TYPES = {
  PROJECT: 'PROJECT',
  TEAM: 'TEAM',
  TASK: 'TASK',
  TASK_COMMENT: 'TASK_COMMENT',
  FEEDBACK_CATEGORY: 'FEEDBACK_CATEGORY',
  FEEDBACK_CONTEST_REASON: 'FEEDBACK_CONTEST_REASON',
} as const;

export type TrashEntityType = (typeof TRASH_ENTITY_TYPES)[keyof typeof TRASH_ENTITY_TYPES];

export const TRASH_ENTITY_TYPE_LIST: readonly TrashEntityType[] = Object.freeze([
  TRASH_ENTITY_TYPES.PROJECT,
  TRASH_ENTITY_TYPES.TEAM,
  TRASH_ENTITY_TYPES.TASK,
  TRASH_ENTITY_TYPES.TASK_COMMENT,
  TRASH_ENTITY_TYPES.FEEDBACK_CATEGORY,
  TRASH_ENTITY_TYPES.FEEDBACK_CONTEST_REASON,
]);

const TRASH_ENTITY_TYPE_SET: ReadonlySet<string> = new Set<string>(TRASH_ENTITY_TYPE_LIST);

export function isTrashEntityType(value: unknown): value is TrashEntityType {
  return typeof value === 'string' && TRASH_ENTITY_TYPE_SET.has(value);
}

export interface TrashItemSummary extends OrganizationScoped, SoftDeletable {
  readonly entityType: TrashEntityType;
  readonly entityId: string;
  readonly organizationId: OrganizationId;
  readonly title: string;
  readonly subtitle?: string;
  readonly projectId?: ProjectId;
  readonly teamId?: TeamId;
  readonly taskId?: TaskId;
  readonly ownerUserId?: UserId;
  readonly createdByUserId?: UserId;
  readonly deletedAt: IsoDateTime;
  readonly deletedBy?: UserId;
  readonly deletionReason?: string;
  readonly parentExists?: boolean;
  readonly parentDeleted?: boolean;
  readonly parentArchived?: boolean;
  readonly activeDependentCount?: number;
  readonly historicalReferenceCount?: number;
}

export interface TrashListFilters {
  readonly entityTypes?: readonly TrashEntityType[];
  readonly projectId?: ProjectId;
  readonly searchText?: string;
}

export interface TrashRestorePreconditionInput {
  readonly entityType: TrashEntityType;
  readonly entityId: string;
  readonly deletedAt?: IsoDateTime;
  readonly parentExists?: boolean;
  readonly parentDeleted?: boolean;
  readonly parentArchived?: boolean;
  readonly parentLabel?: string;
}

export interface TrashPurgePreconditionInput {
  readonly entityType: TrashEntityType;
  readonly entityId: string;
  readonly deletedAt?: IsoDateTime;
  readonly activeDependentCount: number;
  readonly historicalReferenceCount: number;
  readonly dependentSummary?: string;
}

function normalizeSearchToken(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

/**
 * Filters soft-deleted items (`deletedAt !== undefined`) and sorts deterministically
 * by `deletedAt` descending (most recently deleted first), then `entityType` and `entityId`.
 */
export function filterAndSortTrashItems<TItem extends TrashItemSummary>(
  items: readonly TItem[],
  filters?: TrashListFilters,
): readonly TItem[] {
  const allowedTypes =
    filters?.entityTypes !== undefined && filters.entityTypes.length > 0
      ? new Set<TrashEntityType>(filters.entityTypes)
      : null;
  const normalizedQuery =
    filters?.searchText !== undefined && filters.searchText.trim().length > 0
      ? normalizeSearchToken(filters.searchText)
      : null;

  const filtered = items.filter((item) => {
    if (!isSoftDeleted(item)) {
      return false;
    }

    if (allowedTypes !== null && !allowedTypes.has(item.entityType)) {
      return false;
    }

    if (filters?.projectId !== undefined && item.projectId !== filters.projectId) {
      return false;
    }

    if (normalizedQuery !== null) {
      const searchable = [item.title, item.subtitle ?? '', item.deletionReason ?? '']
        .map(normalizeSearchToken)
        .join(' ');
      if (!searchable.includes(normalizedQuery)) {
        return false;
      }
    }

    return true;
  });

  return Object.freeze(
    [...filtered].sort(
      (a, b) =>
        parseIsoDateTimeMs(b.deletedAt) - parseIsoDateTimeMs(a.deletedAt) ||
        a.entityType.localeCompare(b.entityType) ||
        a.entityId.localeCompare(b.entityId),
    ),
  );
}

/**
 * Pure domain precondition guard for restoring an item from Trash (Cenário 19, ADR-0016 DN-02).
 * Rejects non-deleted items and items whose parent entity is missing, deleted, or archived.
 */
export function assertCanRestoreTrashItem(input: TrashRestorePreconditionInput): void {
  if (input.deletedAt === undefined) {
    throw new ConflictError(
      `Cannot restore ${input.entityType} "${input.entityId}" because it is not in the trash.`,
      {
        details: {
          entityType: input.entityType,
          entityId: input.entityId,
        },
      },
    );
  }

  const parentLabel = input.parentLabel ?? 'parent entity';

  if (input.parentExists === false) {
    throw new ConflictError(
      `Cannot restore ${input.entityType} "${input.entityId}" because its ${parentLabel} no longer exists.`,
      {
        details: {
          entityType: input.entityType,
          entityId: input.entityId,
          parentExists: false,
        },
      },
    );
  }

  if (input.parentDeleted === true) {
    throw new ConflictError(
      `Cannot restore ${input.entityType} "${input.entityId}" while its ${parentLabel} is deleted. Restore the parent first.`,
      {
        details: {
          entityType: input.entityType,
          entityId: input.entityId,
          parentDeleted: true,
        },
      },
    );
  }

  if (input.parentArchived === true) {
    throw new ConflictError(
      `Cannot restore ${input.entityType} "${input.entityId}" while its ${parentLabel} is archived.`,
      {
        details: {
          entityType: input.entityType,
          entityId: input.entityId,
          parentArchived: true,
        },
      },
    );
  }
}

/**
 * Pure domain precondition guard for permanent deletion (`TRASH_DELETE_PERMANENTLY`, ADR-0016 DN-02).
 * Rejects non-deleted items and items that still have active dependents or historical references.
 */
export function assertCanPurgeTrashItem(input: TrashPurgePreconditionInput): void {
  if (
    !Number.isInteger(input.activeDependentCount) ||
    input.activeDependentCount < 0 ||
    !Number.isInteger(input.historicalReferenceCount) ||
    input.historicalReferenceCount < 0
  ) {
    throw new ValidationError(
      'activeDependentCount and historicalReferenceCount must be non-negative integers.',
      {
        details: {
          activeDependentCount: input.activeDependentCount,
          historicalReferenceCount: input.historicalReferenceCount,
        },
      },
    );
  }

  if (input.deletedAt === undefined) {
    throw new ConflictError(
      `Cannot permanently delete ${input.entityType} "${input.entityId}" because it is not in the trash.`,
      {
        details: {
          entityType: input.entityType,
          entityId: input.entityId,
        },
      },
    );
  }

  if (input.activeDependentCount > 0) {
    throw new ConflictError(
      `Cannot permanently delete ${input.entityType} "${input.entityId}" while ${input.activeDependentCount} active dependent record(s) exist${input.dependentSummary ? ` (${input.dependentSummary})` : ''}.`,
      {
        details: {
          entityType: input.entityType,
          entityId: input.entityId,
          activeDependentCount: input.activeDependentCount,
        },
      },
    );
  }

  if (input.historicalReferenceCount > 0) {
    throw new ConflictError(
      `Cannot permanently delete ${input.entityType} "${input.entityId}" because ${input.historicalReferenceCount} historical reference(s) depend on it.`,
      {
        details: {
          entityType: input.entityType,
          entityId: input.entityId,
          historicalReferenceCount: input.historicalReferenceCount,
        },
      },
    );
  }
}
