import { generateTabularPdf } from '@/shared/kernel';
import type { ReportSnapshot } from '../../domain/report-snapshot';

/**
 * Zero-dependency deterministic PDF 1.4 tabular report generator (ADR-0014 DN-02, ADR-0015 DN-05).
 * Delegates binary PDF generation to the shared `@/shared/kernel` tabular PDF engine.
 */
export function exportReportToPdf(snapshot: ReportSnapshot): Uint8Array {
  const kpiItems = snapshot.kpis.map(
    (kpi) => `${kpi.label}: ${kpi.value}${kpi.unavailableReason ? ` (${kpi.unavailableReason})` : ''}`,
  );

  return generateTabularPdf({
    title: snapshot.title,
    subtitleLines: [
      {
        text: `Organizacao: ${snapshot.organizationName}${snapshot.projectName ? ` | Projeto: ${snapshot.projectName}` : ''} | Escopo: ${snapshot.scope}`,
        fontSize: 9,
      },
      {
        text: `Periodo: ${snapshot.filters.period.start} ate ${snapshot.filters.period.end} | Gerado em: ${snapshot.snapshotGeneratedAt}`,
        fontSize: 9,
      },
      {
        text: `Metricas nominais de terceiros: ${snapshot.includesThirdPartyIndividualMetrics ? 'Sim' : 'Nao (oculto por politica)'}`,
        fontSize: 8,
      },
    ],
    sections: kpiItems.length > 0 ? [{ title: 'Indicadores (KPIs)', items: kpiItems }] : [],
    columns: snapshot.columns,
    rows: snapshot.rows,
    emptyTableMessage: 'Sem registros para os filtros selecionados.',
  });
}
