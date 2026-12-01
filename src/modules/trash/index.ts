export {
  TRASH_ENTITY_TYPES,
  TRASH_ENTITY_TYPE_LIST,
  assertCanPurgeTrashItem,
  assertCanRestoreTrashItem,
  filterAndSortTrashItems,
  isTrashEntityType,
  type TrashEntityType,
  type TrashItemSummary,
  type TrashListFilters,
  type TrashPurgePreconditionInput,
  type TrashRestorePreconditionInput,
} from './domain/trash';
export {
  TRASH_PURGE_ERROR_REASONS,
  TRASH_RESTORE_ERROR_REASONS,
  TRASH_VIEW_SCOPES,
  deriveTrashItemActionCapabilities,
  type TrashFilterState,
  type TrashItemActionCapabilities,
  type TrashPanelFeedback,
  type TrashProjectOption,
  type TrashPurgeConfirmationState,
  type TrashPurgeErrorReason,
  type TrashRestoreErrorReason,
  type TrashScopeBannerState,
  type TrashViewScope,
} from './application/contracts';

export type {
  TrashActorProfileSnapshot,
  TrashAuditCategory,
  TrashAuditEntry,
  TrashAuditResult,
  TrashContextPort,
  TrashItemCandidateSnapshot,
  TrashPurgePreconditionSnapshot,
  TrashRestorePreconditionSnapshot,
  TrashTaskRestoreInput,
  TrashTaskRestoreResult,
} from './application/ports/trash-context.port';
export {
  TrashService,
  type PurgeTrashItemInput,
  type PurgeTrashItemResult,
  type RestoreTrashItemInput,
  type RestoreTrashItemResult,
  type TrashServiceDependencies,
} from './application/services/trash-service';
