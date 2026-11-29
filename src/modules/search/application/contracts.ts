import type { AppErrorCode } from '@/shared/errors';
import type { ProjectId } from '@/shared/kernel';
import {
  DEFAULT_SEARCH_LIMIT_PER_TYPE,
  DEFAULT_SEARCH_SNIPPET_LENGTH,
  MAX_SEARCH_LIMIT_PER_TYPE,
  MAX_SEARCH_TERM_LENGTH,
  MIN_SEARCH_TERM_LENGTH,
  SEARCH_ENTITY_TYPES,
  SEARCH_ENTITY_TYPE_LIST,
  buildSafeSearchSnippet,
  calculateSearchRelevanceScore,
  groupAndRankSearchResults,
  isSearchCandidateEligible,
  isSearchEntityType,
  normalizeSearchTerm,
  normalizeSearchText,
  validateSearchQuery,
  type GlobalSearchResult,
  type GroupSearchResultsOptions,
  type SearchCandidate,
  type SearchEntityType,
  type SearchQuery,
  type SearchResultGroup,
  type SearchResultItem,
  type ValidatedSearchQuery,
} from '../domain/search';
import type {
  ResolveSearchResultAccessInput,
  SearchResultAccessResolution,
} from './services/search-service';

export {
  DEFAULT_SEARCH_LIMIT_PER_TYPE,
  DEFAULT_SEARCH_SNIPPET_LENGTH,
  MAX_SEARCH_LIMIT_PER_TYPE,
  MAX_SEARCH_TERM_LENGTH,
  MIN_SEARCH_TERM_LENGTH,
  SEARCH_ENTITY_TYPES,
  SEARCH_ENTITY_TYPE_LIST,
  buildSafeSearchSnippet,
  calculateSearchRelevanceScore,
  groupAndRankSearchResults,
  isSearchCandidateEligible,
  isSearchEntityType,
  normalizeSearchTerm,
  normalizeSearchText,
  validateSearchQuery,
  type GlobalSearchResult,
  type GroupSearchResultsOptions,
  type ResolveSearchResultAccessInput,
  type SearchCandidate,
  type SearchEntityType,
  type SearchQuery,
  type SearchResultAccessResolution,
  type SearchResultGroup,
  type SearchResultItem,
  type ValidatedSearchQuery,
};

export const SEARCH_EXECUTION_STATUSES = {
  IDLE: 'IDLE',
  TOO_SHORT: 'TOO_SHORT',
  LOADING: 'LOADING',
  READY: 'READY',
  EMPTY: 'EMPTY',
  ERROR: 'ERROR',
} as const;

export type SearchExecutionStatus =
  (typeof SEARCH_EXECUTION_STATUSES)[keyof typeof SEARCH_EXECUTION_STATUSES];

export const SEARCH_ACCESS_DENIED_REASONS = {
  RESOURCE_NOT_FOUND: 'DENIED_RESOURCE_NOT_FOUND',
  OUT_OF_SCOPE: 'DENIED_OUT_OF_SCOPE',
} as const;

export interface SearchFilterState {
  readonly term: string;
  readonly entityTypes: readonly SearchEntityType[];
  readonly projectId?: ProjectId;
  readonly includeArchived: boolean;
  readonly limitPerType: number;
}

export interface SearchHighlightSegment {
  readonly text: string;
  readonly matched: boolean;
}

/**
 * Splits `text` into safe highlight segments for deterministic UI rendering without `dangerouslySetInnerHTML`.
 * Uses accent-insensitive normalization aligned with `normalizeSearchText`.
 */
export function buildSearchHighlightSegments(
  text: string,
  normalizedTerm: string,
): readonly SearchHighlightSegment[] {
  if (text.length === 0) {
    return Object.freeze([]);
  }

  const trimmedTerm = normalizeSearchText(normalizedTerm);
  if (trimmedTerm.length === 0) {
    return Object.freeze([{ text, matched: false }]);
  }

  const lowerText = text.toLowerCase();
  const normalizedChars: string[] = [];
  const originalIndexMap: number[] = [];

  for (let i = 0; i < lowerText.length; i += 1) {
    const ch = lowerText[i]!;
    const stripped = ch.normalize('NFD').replace(/[\u0300-\u036f]/gu, '');
    for (let j = 0; j < stripped.length; j += 1) {
      normalizedChars.push(stripped[j]!);
      originalIndexMap.push(i);
    }
  }

  const normalizedSource = normalizedChars.join('');
  const segments: SearchHighlightSegment[] = [];
  let cursor = 0;
  let searchFrom = 0;

  while (searchFrom < normalizedSource.length) {
    const matchIndex = normalizedSource.indexOf(trimmedTerm, searchFrom);
    if (matchIndex < 0) {
      break;
    }

    const origStart = originalIndexMap[matchIndex]!;
    const lastNormIdx = matchIndex + trimmedTerm.length - 1;
    const origEnd = (originalIndexMap[lastNormIdx] ?? origStart) + 1;

    if (origStart > cursor) {
      segments.push({ text: text.slice(cursor, origStart), matched: false });
    }
    segments.push({ text: text.slice(origStart, origEnd), matched: true });
    cursor = origEnd;
    searchFrom = matchIndex + trimmedTerm.length;
  }

  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), matched: false });
  }

  return Object.freeze(segments.length > 0 ? segments : [{ text, matched: false }]);
}

export interface SearchResultPresentationItem extends SearchResultItem {
  readonly titleSegments: readonly SearchHighlightSegment[];
  readonly snippetSegments: readonly SearchHighlightSegment[];
}

export interface SearchProjectOption {
  readonly id: ProjectId;
  readonly name: string;
  readonly isArchived: boolean;
}

export interface SearchDestinationAllowedOutcome {
  readonly entityType: SearchEntityType;
  readonly entityId: string;
  readonly allowed: true;
  readonly reason: string;
  readonly targetRoute: string;
}

export interface SearchDestinationDeniedOutcome {
  readonly entityType: SearchEntityType;
  readonly entityId: string;
  readonly allowed: false;
  readonly reason: string;
}

export type SearchDestinationOutcome =
  SearchDestinationAllowedOutcome | SearchDestinationDeniedOutcome;

export function toSearchDestinationOutcome(
  resolution: SearchResultAccessResolution,
): SearchDestinationOutcome {
  if (resolution.allowed && resolution.targetRoute !== undefined) {
    return Object.freeze({
      entityType: resolution.entityType,
      entityId: resolution.entityId,
      allowed: true,
      reason: resolution.reason,
      targetRoute: resolution.targetRoute,
    });
  }

  return Object.freeze({
    entityType: resolution.entityType,
    entityId: resolution.entityId,
    allowed: false,
    reason: resolution.reason,
  });
}

export interface SearchPanelFeedback {
  readonly type: 'success' | 'destructive' | 'warning' | 'info';
  readonly message: string;
  readonly errorCode?: AppErrorCode;
}
