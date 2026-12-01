import type { AppErrorCode } from '@/shared/errors';
import type { OrganizationRole, ProjectId } from '@/shared/kernel';
import {
  TRASH_ENTITY_TYPES,
  TRASH_ENTITY_TYPE_LIST,
  type TrashEntityType,
  type TrashItemSummary,
  type TrashListFilters,
} from '../domain/trash';
import type {
  PurgeTrashItemInput,
  PurgeTrashItemResult,
  RestoreTrashItemInput,
  RestoreTrashItemResult,
} from './services/trash-service';

export {
  TRASH_ENTITY_TYPES,
  TRASH_ENTITY_TYPE_LIST,
  type PurgeTrashItemInput,
  type PurgeTrashItemResult,
  type RestoreTrashItemInput,
  type RestoreTrashItemResult,
  type TrashEntityType,
  type TrashItemSummary,
  type TrashListFilters,
};

export const TRASH_VIEW_SCOPES = {
  ORGANIZATION: 'ORGANIZATION',
  MANAGED_PROJECTS: 'MANAGED_PROJECTS',
  MEMBER_LIMITED: 'MEMBER_LIMITED',
  RESTRICTED: 'RESTRICTED',
} as const;

export type TrashViewScope = (typeof TRASH_VIEW_SCOPES)[keyof typeof TRASH_VIEW_SCOPES];

export interface TrashScopeBannerState {
  readonly scope: TrashViewScope;
  readonly actorRole: OrganizationRole;
  readonly allowMemberTrashAccess: boolean;
  readonly managedProjectCount: number;
  readonly retentionDays: number | null;
}

export interface TrashFilterState {
  readonly entityType?: TrashEntityType;
  readonly projectId?: ProjectId;
  readonly searchText: string;
}

export interface TrashProjectOption {
  readonly id: ProjectId;
  readonly name: string;
}

export const TRASH_RESTORE_ERROR_REASONS = {
  NOT_DELETED: 'NOT_DELETED',
  PARENT_MISSING: 'PARENT_MISSING',
  PARENT_DELETED: 'PARENT_DELETED',
  PARENT_ARCHIVED: 'PARENT_ARCHIVED',
  WIP_LIMIT_EXCEEDED: 'WIP_LIMIT_EXCEEDED',
  AUTHORIZATION_DENIED: 'AUTHORIZATION_DENIED',
  UNKNOWN: 'UNKNOWN',
} as const;

export type TrashRestoreErrorReason =
  (typeof TRASH_RESTORE_ERROR_REASONS)[keyof typeof TRASH_RESTORE_ERROR_REASONS];

export const TRASH_PURGE_ERROR_REASONS = {
  NOT_DELETED: 'NOT_DELETED',
  ACTIVE_DEPENDENTS: 'ACTIVE_DEPENDENTS',
  HISTORICAL_REFERENCES: 'HISTORICAL_REFERENCES',
  CONFIRMATION_REQUIRED: 'CONFIRMATION_REQUIRED',
  AUTHORIZATION_DENIED: 'AUTHORIZATION_DENIED',
  UNKNOWN: 'UNKNOWN',
} as const;

export type TrashPurgeErrorReason =
  (typeof TRASH_PURGE_ERROR_REASONS)[keyof typeof TRASH_PURGE_ERROR_REASONS];

export interface TrashItemActionCapabilities {
  readonly canRestore: boolean;
  readonly restoreBlockedReason?: TrashRestoreErrorReason;
  readonly canPurge: boolean;
  readonly purgeBlockedReason?: TrashPurgeErrorReason;
}

/**
 * Derives UI-level restore/purge capability flags and referential block reasons (Cenário 19)
 * without duplicating backend authorization decisions.
 */
export function deriveTrashItemActionCapabilities(
  item: TrashItemSummary,
  options: {
    readonly canAttemptRestore: boolean;
    readonly canAttemptPurge: boolean;
  },
): TrashItemActionCapabilities {
  let restoreBlockedReason: TrashRestoreErrorReason | undefined;
  if (!options.canAttemptRestore) {
    restoreBlockedReason = TRASH_RESTORE_ERROR_REASONS.AUTHORIZATION_DENIED;
  } else if (item.parentExists === false) {
    restoreBlockedReason = TRASH_RESTORE_ERROR_REASONS.PARENT_MISSING;
  } else if (item.parentDeleted === true) {
    restoreBlockedReason = TRASH_RESTORE_ERROR_REASONS.PARENT_DELETED;
  } else if (item.parentArchived === true) {
    restoreBlockedReason = TRASH_RESTORE_ERROR_REASONS.PARENT_ARCHIVED;
  }

  let purgeBlockedReason: TrashPurgeErrorReason | undefined;
  if (!options.canAttemptPurge) {
    purgeBlockedReason = TRASH_PURGE_ERROR_REASONS.AUTHORIZATION_DENIED;
  } else if ((item.activeDependentCount ?? 0) > 0) {
    purgeBlockedReason = TRASH_PURGE_ERROR_REASONS.ACTIVE_DEPENDENTS;
  } else if ((item.historicalReferenceCount ?? 0) > 0) {
    purgeBlockedReason = TRASH_PURGE_ERROR_REASONS.HISTORICAL_REFERENCES;
  }

  return Object.freeze({
    canRestore: restoreBlockedReason === undefined,
    ...(restoreBlockedReason !== undefined ? { restoreBlockedReason } : {}),
    canPurge: purgeBlockedReason === undefined,
    ...(purgeBlockedReason !== undefined ? { purgeBlockedReason } : {}),
  });
}

export interface TrashPurgeConfirmationState {
  readonly isOpen: boolean;
  readonly item: TrashItemSummary | null;
  readonly confirmedExplicitly: boolean;
  readonly reason: string;
  readonly requiresReinforcedConfirmation: boolean;
}

export interface TrashPanelFeedback {
  readonly type: 'success' | 'destructive' | 'warning' | 'info';
  readonly message: string;
  readonly errorCode?: AppErrorCode;
  readonly restoreErrorReason?: TrashRestoreErrorReason;
  readonly purgeErrorReason?: TrashPurgeErrorReason;
}
