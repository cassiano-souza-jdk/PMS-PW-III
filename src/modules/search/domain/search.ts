import { ValidationError } from '@/shared/errors';
import {
  isSoftDeleted,
  type IsoDateTime,
  type ProjectId,
  type SoftDeletable,
} from '@/shared/kernel';

/**
 * Searchable entity types across the organization (ADR-0015 DN-06).
 * Strictly excludes `FeedbackInternalNote` and `internalNoteId` attachments.
 */
export const SEARCH_ENTITY_TYPES = {
  PROJECT: 'PROJECT',
  TEAM: 'TEAM',
  TASK: 'TASK',
  SUBTASK: 'SUBTASK',
  IMPEDIMENT: 'IMPEDIMENT',
  FEEDBACK: 'FEEDBACK',
  TAG: 'TAG',
  USER: 'USER',
  TASK_COMMENT: 'TASK_COMMENT',
  FEEDBACK_MESSAGE: 'FEEDBACK_MESSAGE',
} as const;

export type SearchEntityType = (typeof SEARCH_ENTITY_TYPES)[keyof typeof SEARCH_ENTITY_TYPES];

export const SEARCH_ENTITY_TYPE_LIST: readonly SearchEntityType[] = Object.freeze([
  SEARCH_ENTITY_TYPES.PROJECT,
  SEARCH_ENTITY_TYPES.TEAM,
  SEARCH_ENTITY_TYPES.TASK,
  SEARCH_ENTITY_TYPES.SUBTASK,
  SEARCH_ENTITY_TYPES.IMPEDIMENT,
  SEARCH_ENTITY_TYPES.FEEDBACK,
  SEARCH_ENTITY_TYPES.TAG,
  SEARCH_ENTITY_TYPES.USER,
  SEARCH_ENTITY_TYPES.TASK_COMMENT,
  SEARCH_ENTITY_TYPES.FEEDBACK_MESSAGE,
]);

const SEARCH_ENTITY_TYPE_SET: ReadonlySet<string> = new Set<string>(SEARCH_ENTITY_TYPE_LIST);

export const MIN_SEARCH_TERM_LENGTH = 2;
export const MAX_SEARCH_TERM_LENGTH = 120;
export const DEFAULT_SEARCH_LIMIT_PER_TYPE = 10;
export const MAX_SEARCH_LIMIT_PER_TYPE = 50;
export const DEFAULT_SEARCH_SNIPPET_LENGTH = 140;

export function isSearchEntityType(value: unknown): value is SearchEntityType {
  return typeof value === 'string' && SEARCH_ENTITY_TYPE_SET.has(value);
}

export interface SearchQuery {
  readonly term: string;
  readonly entityTypes?: readonly SearchEntityType[];
  readonly projectId?: ProjectId;
  readonly includeArchived?: boolean;
  readonly limitPerType?: number;
}

export interface ValidatedSearchQuery {
  readonly rawTerm: string;
  readonly normalizedTerm: string;
  readonly entityTypes?: readonly SearchEntityType[];
  readonly projectId?: ProjectId;
  readonly includeArchived: boolean;
  readonly limitPerType: number;
}

export interface SearchCandidate extends SoftDeletable {
  readonly entityType: SearchEntityType;
  readonly entityId: string;
  readonly title: string;
  readonly secondaryText?: string;
  readonly body?: string;
  readonly projectId?: ProjectId;
  readonly parentEntityId?: string;
  readonly isArchived?: boolean;
  readonly updatedAt?: IsoDateTime;
}

export interface SearchResultItem {
  readonly entityType: SearchEntityType;
  readonly entityId: string;
  readonly title: string;
  readonly snippet?: string;
  readonly score: number;
  readonly projectId?: ProjectId;
  readonly parentEntityId?: string;
  readonly isArchived: boolean;
  readonly updatedAt?: IsoDateTime;
}

export interface SearchResultGroup {
  readonly entityType: SearchEntityType;
  readonly totalCount: number;
  readonly items: readonly SearchResultItem[];
}

export interface GlobalSearchResult {
  readonly normalizedTerm: string;
  readonly totalCount: number;
  readonly groups: readonly SearchResultGroup[];
}

/**
 * Normalizes text for deterministic accent-insensitive and whitespace-collapsed search matching.
 */
export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .trim();
}

export function normalizeSearchTerm(term: string): string {
  return normalizeSearchText(term);
}

/**
 * Validates and normalizes an incoming global search query.
 */
export function validateSearchQuery(query: SearchQuery): ValidatedSearchQuery {
  if (typeof query.term !== 'string') {
    throw new ValidationError('Search term must be a string.', {
      details: { field: 'term' },
    });
  }

  const rawTerm = query.term.trim();
  const normalizedTerm = normalizeSearchTerm(rawTerm);

  if (normalizedTerm.length < MIN_SEARCH_TERM_LENGTH) {
    throw new ValidationError(
      `Search term must contain at least ${MIN_SEARCH_TERM_LENGTH} characters.`,
      {
        details: {
          field: 'term',
          minLength: MIN_SEARCH_TERM_LENGTH,
          actualLength: normalizedTerm.length,
        },
      },
    );
  }

  if (rawTerm.length > MAX_SEARCH_TERM_LENGTH) {
    throw new ValidationError(`Search term cannot exceed ${MAX_SEARCH_TERM_LENGTH} characters.`, {
      details: {
        field: 'term',
        maxLength: MAX_SEARCH_TERM_LENGTH,
        actualLength: rawTerm.length,
      },
    });
  }

  let validatedEntityTypes: readonly SearchEntityType[] | undefined;
  if (query.entityTypes !== undefined) {
    const deduped: SearchEntityType[] = [];
    for (const type of query.entityTypes) {
      if (!isSearchEntityType(type)) {
        throw new ValidationError(`Unsupported search entity type: "${String(type)}".`, {
          details: { field: 'entityTypes', value: type },
        });
      }
      if (!deduped.includes(type)) {
        deduped.push(type);
      }
    }
    validatedEntityTypes = deduped;
  }

  const limitPerType = query.limitPerType ?? DEFAULT_SEARCH_LIMIT_PER_TYPE;
  if (
    !Number.isInteger(limitPerType) ||
    limitPerType < 1 ||
    limitPerType > MAX_SEARCH_LIMIT_PER_TYPE
  ) {
    throw new ValidationError(
      `limitPerType must be an integer between 1 and ${MAX_SEARCH_LIMIT_PER_TYPE}.`,
      {
        details: { field: 'limitPerType', limitPerType },
      },
    );
  }

  return {
    rawTerm,
    normalizedTerm,
    entityTypes: validatedEntityTypes,
    projectId: query.projectId,
    includeArchived: query.includeArchived ?? false,
    limitPerType,
  };
}

/**
 * Returns `false` for soft-deleted entities (`deletedAt !== undefined`) and for archived items
 * unless `includeArchived === true` (ADR-0015 DN-06).
 */
export function isSearchCandidateEligible(
  candidate: Pick<SearchCandidate, 'deletedAt' | 'isArchived'>,
  includeArchived = false,
): boolean {
  if (isSoftDeleted(candidate)) {
    return false;
  }

  if (!includeArchived && candidate.isArchived === true) {
    return false;
  }

  return true;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function containsWholeWord(normalizedText: string, normalizedTerm: string): boolean {
  const tokens = normalizedTerm.split(' ').filter((token) => token.length > 0);
  if (tokens.length === 0) {
    return false;
  }
  const pattern = new RegExp(`(?:^|\\s)${tokens.map(escapeRegExp).join('\\s+')}(?:$|\\s)`, 'u');
  return pattern.test(normalizedText);
}

/**
 * Deterministic relevance score (`0` means no match).
 * Prioritizes exact/prefix title matches over substring title, secondary metadata and body matches.
 */
export function calculateSearchRelevanceScore(
  normalizedTerm: string,
  candidate: Pick<SearchCandidate, 'title' | 'secondaryText' | 'body'>,
): number {
  if (normalizedTerm.length === 0) {
    return 0;
  }

  const normalizedTitle = normalizeSearchText(candidate.title);
  const normalizedSecondary = candidate.secondaryText
    ? normalizeSearchText(candidate.secondaryText)
    : '';
  const normalizedBody = candidate.body ? normalizeSearchText(candidate.body) : '';

  let score = 0;

  if (normalizedTitle === normalizedTerm) {
    score += 100;
  } else if (normalizedTitle.startsWith(normalizedTerm)) {
    score += 80;
  } else if (containsWholeWord(normalizedTitle, normalizedTerm)) {
    score += 65;
  } else if (normalizedTitle.includes(normalizedTerm)) {
    score += 50;
  }

  if (normalizedSecondary.length > 0) {
    if (normalizedSecondary === normalizedTerm) {
      score += 40;
    } else if (normalizedSecondary.includes(normalizedTerm)) {
      score += 25;
    }
  }

  if (normalizedBody.length > 0) {
    if (containsWholeWord(normalizedBody, normalizedTerm)) {
      score += 20;
    } else if (normalizedBody.includes(normalizedTerm)) {
      score += 12;
    }
  }

  // Multi-token partial match bonus when all space-separated tokens appear across title/secondary/body
  if (score === 0) {
    const tokens = normalizedTerm.split(' ').filter((token) => token.length > 0);
    if (tokens.length > 1) {
      const combined = `${normalizedTitle} ${normalizedSecondary} ${normalizedBody}`.trim();
      if (tokens.every((token) => combined.includes(token))) {
        score = 8;
      }
    }
  }

  return score;
}

/**
 * Builds a clean, bounded contextual snippet without exposing soft-deleted content.
 */
export function buildSafeSearchSnippet(
  text: string | undefined,
  normalizedTerm: string,
  maxLength = DEFAULT_SEARCH_SNIPPET_LENGTH,
): string | undefined {
  if (text === undefined) {
    return undefined;
  }

  const collapsed = text.replace(/\s+/gu, ' ').trim();
  if (collapsed.length === 0) {
    return undefined;
  }

  if (collapsed.length <= maxLength) {
    return collapsed;
  }

  const normalized = normalizeSearchText(collapsed);
  const matchIdx = normalizedTerm.length > 0 ? normalized.indexOf(normalizedTerm) : -1;

  if (matchIdx < 0) {
    return `${collapsed.slice(0, Math.max(1, maxLength - 3)).trimEnd()}...`;
  }

  const contextLead = Math.floor(maxLength / 3);
  const start = Math.max(0, matchIdx - contextLead);
  const end = Math.min(collapsed.length, start + maxLength);
  const adjustedStart = Math.max(0, end - maxLength);

  const slice = collapsed.slice(adjustedStart, end).trim();
  const prefix = adjustedStart > 0 ? '...' : '';
  const suffix = end < collapsed.length ? '...' : '';
  return `${prefix}${slice}${suffix}`;
}

export interface GroupSearchResultsOptions {
  readonly entityTypes?: readonly SearchEntityType[];
  readonly projectId?: ProjectId;
  readonly includeArchived?: boolean;
  readonly limitPerType?: number;
}

/**
 * Filters, scores, sorts and groups authorized search candidates deterministically.
 */
export function groupAndRankSearchResults(
  normalizedTerm: string,
  candidates: readonly SearchCandidate[],
  options: GroupSearchResultsOptions = {},
): GlobalSearchResult {
  const allowedTypes =
    options.entityTypes !== undefined && options.entityTypes.length > 0
      ? new Set<SearchEntityType>(options.entityTypes)
      : undefined;
  const includeArchived = options.includeArchived ?? false;
  const limitPerType = options.limitPerType ?? DEFAULT_SEARCH_LIMIT_PER_TYPE;

  const buckets = new Map<SearchEntityType, SearchResultItem[]>();

  for (const candidate of candidates) {
    if (!isSearchCandidateEligible(candidate, includeArchived)) {
      continue;
    }

    if (allowedTypes !== undefined && !allowedTypes.has(candidate.entityType)) {
      continue;
    }

    if (options.projectId !== undefined && candidate.projectId !== options.projectId) {
      continue;
    }

    const score = calculateSearchRelevanceScore(normalizedTerm, candidate);
    if (score <= 0) {
      continue;
    }

    const snippetSource = candidate.body ?? candidate.secondaryText;
    const item: SearchResultItem = {
      entityType: candidate.entityType,
      entityId: candidate.entityId,
      title: candidate.title,
      snippet: buildSafeSearchSnippet(snippetSource, normalizedTerm),
      score,
      projectId: candidate.projectId,
      parentEntityId: candidate.parentEntityId,
      isArchived: candidate.isArchived ?? false,
      updatedAt: candidate.updatedAt,
    };

    const existingBucket = buckets.get(candidate.entityType);
    if (existingBucket !== undefined) {
      existingBucket.push(item);
    } else {
      buckets.set(candidate.entityType, [item]);
    }
  }

  const groups: SearchResultGroup[] = [];
  let totalCount = 0;

  for (const entityType of SEARCH_ENTITY_TYPE_LIST) {
    const bucket = buckets.get(entityType);
    if (bucket === undefined || bucket.length === 0) {
      continue;
    }

    bucket.sort(
      (a, b) =>
        b.score - a.score || a.title.localeCompare(b.title) || a.entityId.localeCompare(b.entityId),
    );

    totalCount += bucket.length;
    groups.push({
      entityType,
      totalCount: bucket.length,
      items: bucket.slice(0, limitPerType),
    });
  }

  return {
    normalizedTerm,
    totalCount,
    groups,
  };
}
