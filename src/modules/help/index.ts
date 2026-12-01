export {
  CONTEXTUAL_HELP_TIPS,
  HELP_CATALOG_ENTRIES,
  HELP_CATEGORIES,
  HELP_CATEGORY_LIST,
  HELP_ENTRY_TYPES,
  HELP_ENTRY_TYPE_LIST,
  filterHelpCatalog,
  isHelpCategory,
  isHelpEntryType,
  resolveContextualHelpTips,
  type ContextualHelpContext,
  type ContextualHelpTip,
  type HelpCatalogFilter,
  type HelpCategory,
  type HelpEntry,
  type HelpEntryType,
} from './domain/help';
export {
  groupHelpEntriesByType,
  resolveRelatedHelpEntriesForTips,
  type ContextualHelpPanelState,
  type HelpCatalogSectionView,
  type HelpPanelFeedback,
  type HelpSearchFilterState,
} from './application/contracts';
export type {
  HelpActorProfileSnapshot,
  HelpContextPort,
} from './application/ports/help-context.port';
export {
  HelpService,
  type HelpContextualTipsInput,
  type HelpSearchInput,
  type HelpServiceDependencies,
} from './application/services/help-service';
