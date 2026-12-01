import type { AppErrorCode } from '@/shared/errors';
import {
  CONTEXTUAL_HELP_TIPS,
  HELP_CATALOG_ENTRIES,
  HELP_CATEGORIES,
  HELP_CATEGORY_LIST,
  HELP_ENTRY_TYPES,
  HELP_ENTRY_TYPE_LIST,
  type ContextualHelpContext,
  type ContextualHelpTip,
  type HelpCatalogFilter,
  type HelpCategory,
  type HelpEntry,
  type HelpEntryType,
} from '../domain/help';
import type { HelpContextualTipsInput, HelpSearchInput } from './services/help-service';

export {
  CONTEXTUAL_HELP_TIPS,
  HELP_CATALOG_ENTRIES,
  HELP_CATEGORIES,
  HELP_CATEGORY_LIST,
  HELP_ENTRY_TYPES,
  HELP_ENTRY_TYPE_LIST,
  type ContextualHelpContext,
  type ContextualHelpTip,
  type HelpCatalogFilter,
  type HelpCategory,
  type HelpContextualTipsInput,
  type HelpEntry,
  type HelpEntryType,
  type HelpSearchInput,
};

export interface HelpSearchFilterState {
  readonly type?: HelpEntryType;
  readonly category?: HelpCategory;
  readonly moduleKey?: string;
  readonly query: string;
}

export interface HelpCatalogSectionView {
  readonly type: HelpEntryType;
  readonly entries: readonly HelpEntry[];
}

export interface ContextualHelpPanelState {
  readonly routePath: string;
  readonly moduleKey?: string;
  readonly tips: readonly ContextualHelpTip[];
  readonly relatedEntries: readonly HelpEntry[];
}

/**
 * Groups filtered help entries deterministically in canonical section order
 * (`TUTORIAL`, `ARTICLE`, `FAQ`).
 */
export function groupHelpEntriesByType(
  entries: readonly HelpEntry[],
): readonly HelpCatalogSectionView[] {
  const orderedTypes: readonly HelpEntryType[] = [
    HELP_ENTRY_TYPES.TUTORIAL,
    HELP_ENTRY_TYPES.ARTICLE,
    HELP_ENTRY_TYPES.FAQ,
  ];

  const sections: HelpCatalogSectionView[] = [];
  for (const type of orderedTypes) {
    const matched = entries.filter((entry) => entry.type === type);
    if (matched.length > 0) {
      sections.push(
        Object.freeze({
          type,
          entries: Object.freeze(matched),
        }),
      );
    }
  }

  return Object.freeze(sections);
}

/**
 * Resolves unique related catalog entries referenced by contextual tips,
 * preserving tip order and entry order.
 */
export function resolveRelatedHelpEntriesForTips(
  tips: readonly ContextualHelpTip[],
  catalog: readonly HelpEntry[] = HELP_CATALOG_ENTRIES,
): readonly HelpEntry[] {
  const byId = new Map<string, HelpEntry>(catalog.map((entry) => [entry.id, entry]));
  const seen = new Set<string>();
  const resolved: HelpEntry[] = [];

  for (const tip of tips) {
    for (const entryId of tip.relatedEntryIds) {
      if (seen.has(entryId)) {
        continue;
      }
      const found = byId.get(entryId);
      if (found) {
        seen.add(entryId);
        resolved.push(found);
      }
    }
  }

  return Object.freeze(resolved);
}

export interface HelpPanelFeedback {
  readonly type: 'success' | 'destructive' | 'warning' | 'info';
  readonly message: string;
  readonly errorCode?: AppErrorCode;
}
