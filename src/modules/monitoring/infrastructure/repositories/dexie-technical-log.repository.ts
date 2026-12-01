import { ValidationError } from '@/shared/errors';
import {
  assertValidPaginationParams,
  createPaginatedResult,
  parseIsoDateTimeMs,
  type IsoDateTime,
  type PaginatedResult,
  type PaginationParams,
} from '@/shared/kernel';
import { isQuotaExceededError, translateDexieError } from '@/shared/persistence';
import type { TechnicalLogRepositoryPort } from '../../application/ports/monitoring-repository.port';
import {
  MAX_TECHNICAL_LOG_RECORDS,
  assertValidMonitoringQueryFilters,
  isTechnicalLogExpired,
  type MonitoringPersistenceMode,
  type TechnicalLogEntry,
  type TechnicalLogFilters,
} from '../../domain/monitoring';
import type { MonitoringDatabase } from '../persistence/monitoring-database';

const DEFAULT_PAGINATION: PaginationParams = Object.freeze({
  page: 1,
  pageSize: 20,
});

function isMissingIndexedDbApiError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }

  const name = 'name' in error ? (error as { readonly name?: unknown }).name : undefined;
  return name === 'MissingAPIError';
}

function shouldDegradeToMemoryFallback(error: unknown): boolean {
  return isQuotaExceededError(error) || isMissingIndexedDbApiError(error);
}

function matchesFilters(
  entry: TechnicalLogEntry,
  filters: TechnicalLogFilters,
  fromMs?: number,
  toMs?: number,
  normalizedSearchText?: string,
): boolean {
  if (filters.level !== undefined && entry.level !== filters.level) {
    return false;
  }

  if (filters.source !== undefined && entry.source !== filters.source) {
    return false;
  }

  if (fromMs !== undefined || toMs !== undefined) {
    const occurredMs = parseIsoDateTimeMs(entry.occurredAt);
    if (fromMs !== undefined && occurredMs < fromMs) {
      return false;
    }
    if (toMs !== undefined && occurredMs > toMs) {
      return false;
    }
  }

  if (normalizedSearchText !== undefined && normalizedSearchText.length > 0) {
    const haystack = [
      entry.message,
      entry.errorName ?? '',
      entry.routePath ?? '',
      entry.correlationId ?? '',
      entry.source,
      entry.level,
    ]
      .join(' ')
      .toLowerCase();
    if (!haystack.includes(normalizedSearchText)) {
      return false;
    }
  }

  return true;
}

function applyMonitoringFilters(
  entries: readonly TechnicalLogEntry[],
  filters: TechnicalLogFilters,
): TechnicalLogEntry[] {
  const fromMs =
    filters.fromOccurredAt !== undefined ? parseIsoDateTimeMs(filters.fromOccurredAt) : undefined;
  const toMs =
    filters.toOccurredAt !== undefined ? parseIsoDateTimeMs(filters.toOccurredAt) : undefined;
  const normalizedSearchText = filters.searchText?.trim().toLowerCase();

  return entries.filter((entry) =>
    matchesFilters(entry, filters, fromMs, toMs, normalizedSearchText),
  );
}

function sortTechnicalLogsDescending(entries: TechnicalLogEntry[]): TechnicalLogEntry[] {
  return entries.sort(
    (a, b) =>
      parseIsoDateTimeMs(b.occurredAt) - parseIsoDateTimeMs(a.occurredAt) ||
      b.id.localeCompare(a.id),
  );
}

function dedupeScopeKeys(scopeKeys: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const key of scopeKeys) {
    const trimmed = key.trim();
    if (trimmed.length > 0) {
      unique.add(trimmed);
    }
  }
  return [...unique];
}

function mergeEntriesById(
  primary: readonly TechnicalLogEntry[],
  secondary: readonly TechnicalLogEntry[],
): TechnicalLogEntry[] {
  const byId = new Map<string, TechnicalLogEntry>();
  for (const entry of primary) {
    byId.set(entry.id, entry);
  }
  for (const entry of secondary) {
    byId.set(entry.id, entry);
  }
  return [...byId.values()];
}

/**
 * Dexie repository for isolated technical logs (`pms_monitoring_db`, ADR-0017 DN-02).
 *
 * On `QuotaExceededError` (or missing IndexedDB API), degrades non-destructively to
 * `MEMORY_FALLBACK` with a bounded circular buffer without ever touching business data
 * in `pms_local_db` or throwing unhandled errors on log capture.
 */
export class DexieTechnicalLogRepository implements TechnicalLogRepositoryPort {
  private readonly db: MonitoringDatabase;
  private readonly maxMemoryRecords: number;
  private persistenceMode: MonitoringPersistenceMode = 'INDEXEDDB';
  private readonly memoryBuffer: TechnicalLogEntry[] = [];

  constructor(db: MonitoringDatabase, maxMemoryRecords: number = MAX_TECHNICAL_LOG_RECORDS) {
    if (!Number.isInteger(maxMemoryRecords) || maxMemoryRecords < 1) {
      throw new ValidationError('maxMemoryRecords must be a positive integer.', {
        details: { field: 'maxMemoryRecords' },
      });
    }
    this.db = db;
    this.maxMemoryRecords = maxMemoryRecords;
  }

  getPersistenceMode(): MonitoringPersistenceMode {
    return this.persistenceMode;
  }

  private appendToMemoryBuffer(entry: TechnicalLogEntry): void {
    const existingIndex = this.memoryBuffer.findIndex((item) => item.id === entry.id);
    if (existingIndex !== -1) {
      this.memoryBuffer.splice(existingIndex, 1);
    }
    this.memoryBuffer.push(entry);
    this.trimMemoryBuffer(this.maxMemoryRecords);
  }

  private trimMemoryBuffer(maxRecords: number): number {
    if (this.memoryBuffer.length <= maxRecords) {
      return 0;
    }

    // Sort oldest first so overflow removal preserves the newest records deterministically.
    this.memoryBuffer.sort(
      (a, b) =>
        parseIsoDateTimeMs(a.occurredAt) - parseIsoDateTimeMs(b.occurredAt) ||
        a.id.localeCompare(b.id),
    );
    const overflow = this.memoryBuffer.length - maxRecords;
    this.memoryBuffer.splice(0, overflow);
    return overflow;
  }

  private listMemoryByScopes(scopeKeys: readonly string[]): TechnicalLogEntry[] {
    if (scopeKeys.length === 0) {
      return [];
    }
    const scopeSet = new Set(scopeKeys);
    return this.memoryBuffer.filter((entry) => scopeSet.has(entry.organizationScopeKey));
  }

  private async readDexieByScopesBestEffort(
    scopeKeys: readonly string[],
  ): Promise<TechnicalLogEntry[]> {
    if (scopeKeys.length === 0) {
      return [];
    }
    try {
      return await this.db.technicalLogs
        .where('organizationScopeKey')
        .anyOf([...scopeKeys])
        .toArray();
    } catch {
      return [];
    }
  }

  async append(entry: TechnicalLogEntry): Promise<void> {
    if (this.persistenceMode === 'MEMORY_FALLBACK') {
      this.appendToMemoryBuffer(entry);
      return;
    }

    try {
      await this.db.technicalLogs.add(entry);
    } catch (error: unknown) {
      if (shouldDegradeToMemoryFallback(error)) {
        this.persistenceMode = 'MEMORY_FALLBACK';
        this.appendToMemoryBuffer(entry);
        return;
      }
      throw translateDexieError(error, 'TechnicalLog.append');
    }
  }

  async listByScope(
    scopeKeys: readonly string[],
    filters: TechnicalLogFilters = {},
    pagination: PaginationParams = DEFAULT_PAGINATION,
  ): Promise<PaginatedResult<TechnicalLogEntry>> {
    const validatedFilters = assertValidMonitoringQueryFilters(filters);
    assertValidPaginationParams(pagination);

    const uniqueScopes = dedupeScopeKeys(scopeKeys);
    if (uniqueScopes.length === 0) {
      return createPaginatedResult([], 0, pagination);
    }

    const sorted = await this.loadSortedFilteredEntries(uniqueScopes, validatedFilters);
    const total = sorted.length;
    const offset = (pagination.page - 1) * pagination.pageSize;
    const items = sorted.slice(offset, offset + pagination.pageSize);

    return createPaginatedResult(items, total, pagination);
  }

  async listAllByScope(
    scopeKeys: readonly string[],
    filters: TechnicalLogFilters = {},
    maxRecords?: number,
  ): Promise<readonly TechnicalLogEntry[]> {
    const validatedFilters = assertValidMonitoringQueryFilters(filters);
    if (maxRecords !== undefined && (!Number.isInteger(maxRecords) || maxRecords < 1)) {
      throw new ValidationError('maxRecords must be a positive integer.', {
        details: { field: 'maxRecords' },
      });
    }

    const uniqueScopes = dedupeScopeKeys(scopeKeys);
    if (uniqueScopes.length === 0) {
      return Object.freeze([]);
    }

    const sorted = await this.loadSortedFilteredEntries(uniqueScopes, validatedFilters);
    const sliced = maxRecords !== undefined ? sorted.slice(0, maxRecords) : sorted;
    return Object.freeze(sliced);
  }

  private async loadSortedFilteredEntries(
    uniqueScopes: readonly string[],
    validatedFilters: TechnicalLogFilters,
  ): Promise<TechnicalLogEntry[]> {
    if (this.persistenceMode === 'MEMORY_FALLBACK') {
      const dexieEntries = await this.readDexieByScopesBestEffort(uniqueScopes);
      const memoryEntries = this.listMemoryByScopes(uniqueScopes);
      const merged = mergeEntriesById(dexieEntries, memoryEntries);
      return sortTechnicalLogsDescending(applyMonitoringFilters(merged, validatedFilters));
    }

    try {
      const records = await this.db.technicalLogs
        .where('organizationScopeKey')
        .anyOf([...uniqueScopes])
        .toArray();
      return sortTechnicalLogsDescending(applyMonitoringFilters(records, validatedFilters));
    } catch (error: unknown) {
      if (shouldDegradeToMemoryFallback(error)) {
        this.persistenceMode = 'MEMORY_FALLBACK';
        return sortTechnicalLogsDescending(
          applyMonitoringFilters(this.listMemoryByScopes(uniqueScopes), validatedFilters),
        );
      }
      throw translateDexieError(error, 'TechnicalLog.listByScope');
    }
  }

  async countByScope(scopeKey: string): Promise<number> {
    const trimmedScope = scopeKey.trim();
    if (trimmedScope.length === 0) {
      return 0;
    }

    if (this.persistenceMode === 'MEMORY_FALLBACK') {
      const dexieEntries = await this.readDexieByScopesBestEffort([trimmedScope]);
      const memoryEntries = this.listMemoryByScopes([trimmedScope]);
      return mergeEntriesById(dexieEntries, memoryEntries).length;
    }

    try {
      return await this.db.technicalLogs.where('organizationScopeKey').equals(trimmedScope).count();
    } catch (error: unknown) {
      if (shouldDegradeToMemoryFallback(error)) {
        this.persistenceMode = 'MEMORY_FALLBACK';
        return this.listMemoryByScopes([trimmedScope]).length;
      }
      throw translateDexieError(error, 'TechnicalLog.countByScope');
    }
  }

  async purgeExpired(referenceNow: IsoDateTime): Promise<number> {
    const referenceMs = parseIsoDateTimeMs(referenceNow);
    const canonicalNowIso = new Date(referenceMs).toISOString();

    const removeExpiredFromMemory = (): number => {
      let deleted = 0;
      for (let idx = this.memoryBuffer.length - 1; idx >= 0; idx -= 1) {
        const entry = this.memoryBuffer[idx];
        if (entry !== undefined && isTechnicalLogExpired(entry, referenceNow)) {
          this.memoryBuffer.splice(idx, 1);
          deleted += 1;
        }
      }
      return deleted;
    };

    if (this.persistenceMode === 'MEMORY_FALLBACK') {
      return removeExpiredFromMemory();
    }

    try {
      const expiredKeys = await this.db.technicalLogs
        .where('expiresAt')
        .belowOrEqual(canonicalNowIso)
        .primaryKeys();
      if (expiredKeys.length > 0) {
        await this.db.technicalLogs.bulkDelete(expiredKeys);
      }
      return expiredKeys.length;
    } catch (error: unknown) {
      if (shouldDegradeToMemoryFallback(error)) {
        this.persistenceMode = 'MEMORY_FALLBACK';
        return removeExpiredFromMemory();
      }
      throw translateDexieError(error, 'TechnicalLog.purgeExpired');
    }
  }

  async purgeByScope(scopeKey: string): Promise<number> {
    const trimmedScope = scopeKey.trim();
    if (trimmedScope.length === 0) {
      return 0;
    }

    const removeScopeFromMemory = (): number => {
      let deleted = 0;
      for (let idx = this.memoryBuffer.length - 1; idx >= 0; idx -= 1) {
        const entry = this.memoryBuffer[idx];
        if (entry !== undefined && entry.organizationScopeKey === trimmedScope) {
          this.memoryBuffer.splice(idx, 1);
          deleted += 1;
        }
      }
      return deleted;
    };

    if (this.persistenceMode === 'MEMORY_FALLBACK') {
      let dexieDeleted = 0;
      try {
        const keys = await this.db.technicalLogs
          .where('organizationScopeKey')
          .equals(trimmedScope)
          .primaryKeys();
        if (keys.length > 0) {
          await this.db.technicalLogs.bulkDelete(keys);
          dexieDeleted = keys.length;
        }
      } catch {
        // Best-effort cleanup when operating in memory fallback.
      }
      return dexieDeleted + removeScopeFromMemory();
    }

    try {
      const keys = await this.db.technicalLogs
        .where('organizationScopeKey')
        .equals(trimmedScope)
        .primaryKeys();
      if (keys.length > 0) {
        await this.db.technicalLogs.bulkDelete(keys);
      }
      return keys.length;
    } catch (error: unknown) {
      if (shouldDegradeToMemoryFallback(error)) {
        this.persistenceMode = 'MEMORY_FALLBACK';
        return removeScopeFromMemory();
      }
      throw translateDexieError(error, 'TechnicalLog.purgeByScope');
    }
  }

  async trimOverflow(maxRecords: number): Promise<number> {
    if (!Number.isInteger(maxRecords) || maxRecords < 0) {
      throw new ValidationError('maxRecords must be a non-negative integer.', {
        details: { field: 'maxRecords' },
      });
    }

    if (this.persistenceMode === 'MEMORY_FALLBACK') {
      return this.trimMemoryBuffer(maxRecords);
    }

    try {
      const total = await this.db.technicalLogs.count();
      if (total <= maxRecords) {
        return 0;
      }

      const overflowCount = total - maxRecords;
      const oldestKeys = await this.db.technicalLogs
        .orderBy('occurredAt')
        .limit(overflowCount)
        .primaryKeys();
      if (oldestKeys.length > 0) {
        await this.db.technicalLogs.bulkDelete(oldestKeys);
      }
      return oldestKeys.length;
    } catch (error: unknown) {
      if (shouldDegradeToMemoryFallback(error)) {
        this.persistenceMode = 'MEMORY_FALLBACK';
        return this.trimMemoryBuffer(maxRecords);
      }
      throw translateDexieError(error, 'TechnicalLog.trimOverflow');
    }
  }
}
