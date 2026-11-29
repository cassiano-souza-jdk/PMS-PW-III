import { generateTabularPdf, type PdfTabularColumn } from '@/shared/kernel';
import type { AuditExportPayload } from './json-exporter';

const AUDIT_PDF_COLUMNS: readonly PdfTabularColumn[] = Object.freeze([
  { key: 'occurredAt', label: 'Data/Hora' },
  { key: 'category', label: 'Categoria' },
  { key: 'eventType', label: 'Evento' },
  { key: 'result', label: 'Resultado' },
  { key: 'actorDisplayName', label: 'Ator' },
  { key: 'projectName', label: 'Projeto' },
  { key: 'resourceType', label: 'Recurso' },
  { key: 'justification', label: 'Justificativa' },
]);

/**
 * Zero-dependency deterministic PDF 1.4 tabular audit exporter (ADR-0015 DN-05).
 * Delegates binary PDF generation to the shared `@/shared/kernel` tabular PDF engine.
 */
export function exportAuditEventsToPdf(payload: AuditExportPayload): Uint8Array {
  return generateTabularPdf({
    title: 'Trilha de Auditoria',
    subtitleLines: [
      {
        text: `Organizacao: ${payload.organizationName} | Escopo: ${payload.scope} | Total: ${payload.totalCount}`,
        fontSize: 9,
      },
      {
        text: `Filtros: ${payload.filtersSummary} | Exportado em: ${payload.exportedAt}`,
        fontSize: 9,
      },
    ],
    columns: AUDIT_PDF_COLUMNS,
    rows: payload.events.map((row) => ({
      occurredAt: row.occurredAt,
      category: row.category,
      eventType: row.eventType,
      result: row.result,
      actorDisplayName: row.actorDisplayName,
      projectName: row.projectName,
      resourceType: row.resourceType,
      justification: row.justification,
    })),
    emptyTableMessage: 'Nenhum evento de auditoria encontrado para os filtros informados.',
  });
}
