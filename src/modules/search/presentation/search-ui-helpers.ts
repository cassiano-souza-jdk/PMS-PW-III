import type { MessageId } from '@/shared/i18n';
import { SEARCH_ENTITY_TYPES, type SearchEntityType } from '../application/contracts';

export const SEARCH_CONTROL_SELECT_CLASS_NAME =
  'flex min-h-[44px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';

export const SEARCH_ENTITY_TYPE_LABEL_IDS: Readonly<Record<SearchEntityType, MessageId>> = {
  [SEARCH_ENTITY_TYPES.PROJECT]: 'search.entityTypes.PROJECT',
  [SEARCH_ENTITY_TYPES.TEAM]: 'search.entityTypes.TEAM',
  [SEARCH_ENTITY_TYPES.TASK]: 'search.entityTypes.TASK',
  [SEARCH_ENTITY_TYPES.SUBTASK]: 'search.entityTypes.SUBTASK',
  [SEARCH_ENTITY_TYPES.IMPEDIMENT]: 'search.entityTypes.IMPEDIMENT',
  [SEARCH_ENTITY_TYPES.FEEDBACK]: 'search.entityTypes.FEEDBACK',
  [SEARCH_ENTITY_TYPES.TAG]: 'search.entityTypes.TAG',
  [SEARCH_ENTITY_TYPES.USER]: 'search.entityTypes.USER',
  [SEARCH_ENTITY_TYPES.TASK_COMMENT]: 'search.entityTypes.TASK_COMMENT',
  [SEARCH_ENTITY_TYPES.FEEDBACK_MESSAGE]: 'search.entityTypes.FEEDBACK_MESSAGE',
};

export function buildSearchPageHref(term: string, entityType?: SearchEntityType): string {
  const params = new URLSearchParams();
  const trimmed = term.trim();
  if (trimmed.length > 0) {
    params.set('q', trimmed);
  }
  if (entityType !== undefined) {
    params.set('type', entityType);
  }
  const queryString = params.toString();
  return queryString.length > 0 ? `/search?${queryString}` : '/search';
}
