import type { IsoDateTime, PaginatedResult, PaginationParams } from '@/shared/kernel';
import type {
  MonitoringPersistenceMode,
  TechnicalLogEntry,
  TechnicalLogFilters,
} from '../../domain/monitoring';

/**
 * Persistence port for isolated local technical logs (`pms_monitoring_db`, ADR-0017 DN-02).
 * Implementations must never purge or overwrite business data in `pms_local_db` on quota errors.
 */
export interface TechnicalLogRepositoryPort {
  append(entry: TechnicalLogEntry): Promise<void>;
  listByScope(
    scopeKeys: readonly string[],
    filters?: TechnicalLogFilters,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<TechnicalLogEntry>>;
  listAllByScope(
    scopeKeys: readonly string[],
    filters?: TechnicalLogFilters,
    maxRecords?: number,
  ): Promise<readonly TechnicalLogEntry[]>;
  countByScope(scopeKey: string): Promise<number>;
  purgeExpired(referenceNow: IsoDateTime): Promise<number>;
  purgeByScope(scopeKey: string): Promise<number>;
  trimOverflow(maxRecords: number): Promise<number>;
  getPersistenceMode(): MonitoringPersistenceMode;
}
