import { toCsvRow, type SpreadsheetCellValue } from '@/shared/kernel';
import type { AuditExportPayload } from './json-exporter';

const textEncoder = new TextEncoder();

const AUDIT_CSV_HEADERS: readonly string[] = Object.freeze([
  'ID',
  'Ocorrido em',
  'Categoria',
  'Tipo de Evento',
  'Resultado',
  'Ator ID',
  'Ator Nome',
  'Projeto ID',
  'Projeto Nome',
  'Tipo de Recurso',
  'Recurso ID',
  'Justificativa',
  'Correlation ID',
  'Antes (Sanitizado)',
  'Depois (Sanitizado)',
]);

/**
 * Serializes sanitized audit events to RFC 4180 UTF-8 CSV bytes using `@/shared/kernel`
 * Formula Injection sanitization (`toCsvRow` -> `sanitizeSpreadsheetCell` + `escapeCsvCell`, DN-05).
 */
export function exportAuditEventsToCsv(payload: AuditExportPayload): Uint8Array {
  const lines: string[] = [toCsvRow(AUDIT_CSV_HEADERS)];

  for (const row of payload.events) {
    const cells: SpreadsheetCellValue[] = [
      row.id,
      row.occurredAt,
      row.category,
      row.eventType,
      row.result,
      row.actorId,
      row.actorDisplayName,
      row.projectId,
      row.projectName,
      row.resourceType,
      row.resourceId,
      row.justification,
      row.correlationId,
      row.before !== undefined ? JSON.stringify(row.before) : '',
      row.after !== undefined ? JSON.stringify(row.after) : '',
    ];
    lines.push(toCsvRow(cells));
  }

  return textEncoder.encode(lines.join('\r\n'));
}
