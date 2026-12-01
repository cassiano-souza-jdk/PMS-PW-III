import { Dexie, type DexieOptions, type Table } from 'dexie';
import { withPersistenceErrorHandling } from '@/shared/persistence';
import {
  MONITORING_DATABASE_NAME,
  type TechnicalLogEntry,
  type TechnicalLogId,
} from '../../domain/monitoring';

export const MONITORING_SCHEMA_VERSION = 1 as const;

export const MONITORING_TABLES = {
  TECHNICAL_LOGS: 'technicalLogs',
} as const;

export type MonitoringTableName = (typeof MONITORING_TABLES)[keyof typeof MONITORING_TABLES];

/**
 * Isolated Dexie v4 schema v1 for local technical logs (`pms_monitoring_db`, ADR-0017 DN-02).
 *
 * Completely decoupled from `PmsDatabase` (`pms_local_db`, Schema `v2`) and `BackupService`.
 * Uses mandatory non-optional `organizationScopeKey` (`organizationId` or `'__GLOBAL__'`)
 * to avoid optional properties inside IndexedDB indexes.
 */
export const MONITORING_SCHEMA_V1_STORES: Readonly<Record<MonitoringTableName, string>> =
  Object.freeze({
    [MONITORING_TABLES.TECHNICAL_LOGS]:
      'id, occurredAt, expiresAt, level, source, organizationScopeKey, [organizationScopeKey+occurredAt], [level+occurredAt]',
  });

export interface CreateMonitoringDatabaseOptions extends DexieOptions {
  readonly databaseName?: string;
}

export class MonitoringDatabase extends Dexie {
  readonly technicalLogs!: Table<TechnicalLogEntry, TechnicalLogId, TechnicalLogEntry>;

  constructor(databaseName: string = MONITORING_DATABASE_NAME, options?: DexieOptions) {
    super(databaseName, options);
    this.version(MONITORING_SCHEMA_VERSION).stores({ ...MONITORING_SCHEMA_V1_STORES });
  }
}

export function createMonitoringDatabase(
  options: CreateMonitoringDatabaseOptions = {},
): MonitoringDatabase {
  const { databaseName = MONITORING_DATABASE_NAME, ...dexieOptions } = options;
  return new MonitoringDatabase(databaseName, dexieOptions);
}

export async function ensureMonitoringDatabaseOpen(
  db: MonitoringDatabase,
): Promise<MonitoringDatabase> {
  return withPersistenceErrorHandling('MonitoringDatabase.ensureOpen', async () => {
    if (!db.isOpen()) {
      await db.open();
    }
    return db;
  });
}
