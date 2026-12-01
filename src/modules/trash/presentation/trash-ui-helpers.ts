import { APP_ERROR_CODES, isAppError } from '@/shared/errors';
import { getErrorMessageId, type MessageId } from '@/shared/i18n';
import type { OrganizationRole } from '@/shared/kernel';
import {
  TRASH_ENTITY_TYPES,
  TRASH_PURGE_ERROR_REASONS,
  TRASH_RESTORE_ERROR_REASONS,
  TRASH_VIEW_SCOPES,
  type TrashEntityType,
  type TrashItemSummary,
  type TrashPurgeErrorReason,
  type TrashRestoreErrorReason,
  type TrashViewScope,
} from '../application/contracts';

export function getTrashItemKey(item: Pick<TrashItemSummary, 'entityType' | 'entityId'>): string {
  return `${item.entityType}:${item.entityId}`;
}

export const TRASH_SELECT_CLASS_NAME =
  'flex min-h-[44px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';

export const TRASH_ENTITY_TYPE_LABEL_IDS: Readonly<Record<TrashEntityType, MessageId>> = {
  [TRASH_ENTITY_TYPES.PROJECT]: 'trash.entityTypes.PROJECT',
  [TRASH_ENTITY_TYPES.TEAM]: 'trash.entityTypes.TEAM',
  [TRASH_ENTITY_TYPES.TASK]: 'trash.entityTypes.TASK',
  [TRASH_ENTITY_TYPES.TASK_COMMENT]: 'trash.entityTypes.TASK_COMMENT',
  [TRASH_ENTITY_TYPES.FEEDBACK_CATEGORY]: 'trash.entityTypes.FEEDBACK_CATEGORY',
  [TRASH_ENTITY_TYPES.FEEDBACK_CONTEST_REASON]: 'trash.entityTypes.FEEDBACK_CONTEST_REASON',
};

export const TRASH_SCOPE_BANNER_LABEL_IDS: Readonly<Record<TrashViewScope, MessageId>> = {
  [TRASH_VIEW_SCOPES.ORGANIZATION]: 'trash.scope.ORGANIZATION',
  [TRASH_VIEW_SCOPES.MANAGED_PROJECTS]: 'trash.scope.MANAGED_PROJECTS',
  [TRASH_VIEW_SCOPES.MEMBER_LIMITED]: 'trash.scope.MEMBER_LIMITED',
  [TRASH_VIEW_SCOPES.RESTRICTED]: 'trash.scope.RESTRICTED',
};

export const TRASH_ROLE_LABEL_IDS: Readonly<Record<OrganizationRole, MessageId>> = {
  ADMIN: 'roles.ADMIN',
  MANAGER: 'roles.MANAGER',
  MEMBER: 'roles.MEMBER',
};

export function resolveTrashRestoreErrorMessageId(error: unknown): {
  readonly reason: TrashRestoreErrorReason;
  readonly messageId: MessageId;
} {
  if (!isAppError(error)) {
    return {
      reason: TRASH_RESTORE_ERROR_REASONS.UNKNOWN,
      messageId: 'errors.UNEXPECTED_ERROR',
    };
  }

  const details = error.details;
  if (details?.parentExists === false) {
    return {
      reason: TRASH_RESTORE_ERROR_REASONS.PARENT_MISSING,
      messageId: 'trash.restore.errors.PARENT_MISSING',
    };
  }
  if (details?.parentDeleted === true) {
    return {
      reason: TRASH_RESTORE_ERROR_REASONS.PARENT_DELETED,
      messageId: 'trash.restore.errors.PARENT_DELETED',
    };
  }
  if (details?.parentArchived === true) {
    return {
      reason: TRASH_RESTORE_ERROR_REASONS.PARENT_ARCHIVED,
      messageId: 'trash.restore.errors.PARENT_ARCHIVED',
    };
  }
  if (
    details?.wipLimit !== undefined ||
    details?.maxWip !== undefined ||
    error.message.toLowerCase().includes('wip')
  ) {
    return {
      reason: TRASH_RESTORE_ERROR_REASONS.WIP_LIMIT_EXCEEDED,
      messageId: 'trash.restore.errors.WIP_LIMIT_EXCEEDED',
    };
  }
  if (error.code === APP_ERROR_CODES.AUTHORIZATION_ERROR) {
    return {
      reason: TRASH_RESTORE_ERROR_REASONS.AUTHORIZATION_DENIED,
      messageId: 'errors.AUTHORIZATION_ERROR',
    };
  }

  return {
    reason: TRASH_RESTORE_ERROR_REASONS.UNKNOWN,
    messageId: getErrorMessageId(error.code),
  };
}

export function resolveTrashPurgeErrorMessageId(error: unknown): {
  readonly reason: TrashPurgeErrorReason;
  readonly messageId: MessageId;
} {
  if (!isAppError(error)) {
    return {
      reason: TRASH_PURGE_ERROR_REASONS.UNKNOWN,
      messageId: 'errors.UNEXPECTED_ERROR',
    };
  }

  const details = error.details;
  if (typeof details?.activeDependentCount === 'number' && details.activeDependentCount > 0) {
    return {
      reason: TRASH_PURGE_ERROR_REASONS.ACTIVE_DEPENDENTS,
      messageId: 'trash.purge.errors.ACTIVE_DEPENDENTS',
    };
  }
  if (
    typeof details?.historicalReferenceCount === 'number' &&
    details.historicalReferenceCount > 0
  ) {
    return {
      reason: TRASH_PURGE_ERROR_REASONS.HISTORICAL_REFERENCES,
      messageId: 'trash.purge.errors.HISTORICAL_REFERENCES',
    };
  }
  if (error.code === APP_ERROR_CODES.AUTHORIZATION_ERROR) {
    return {
      reason: TRASH_PURGE_ERROR_REASONS.AUTHORIZATION_DENIED,
      messageId: 'errors.AUTHORIZATION_ERROR',
    };
  }

  return {
    reason: TRASH_PURGE_ERROR_REASONS.UNKNOWN,
    messageId: getErrorMessageId(error.code),
  };
}
