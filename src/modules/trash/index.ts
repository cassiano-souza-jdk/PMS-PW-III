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
