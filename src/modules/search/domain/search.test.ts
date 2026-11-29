import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors';
import { asIsoDateTime, asProjectId } from '@/shared/kernel';
import {
  SEARCH_ENTITY_TYPES,
  SEARCH_ENTITY_TYPE_LIST,
  buildSafeSearchSnippet,
  calculateSearchRelevanceScore,
  groupAndRankSearchResults,
  isSearchCandidateEligible,
  normalizeSearchTerm,
  validateSearchQuery,
  type SearchCandidate,
} from './search';

const PROJECT_A = asProjectId('11000000-0000-4000-8000-000000000001');
const PROJECT_B = asProjectId('22000000-0000-4000-8000-000000000002');

describe('Search Domain (ADR-0015 DN-01 & DN-06)', () => {
  it('excludes internal notes and internalNoteId attachments from SEARCH_ENTITY_TYPES', () => {
    expect(SEARCH_ENTITY_TYPE_LIST).toEqual([
      'PROJECT',
      'TEAM',
      'TASK',
      'SUBTASK',
      'IMPEDIMENT',
      'FEEDBACK',
      'TAG',
      'USER',
      'TASK_COMMENT',
      'FEEDBACK_MESSAGE',
    ]);
    expect(SEARCH_ENTITY_TYPE_LIST).not.toContain('FEEDBACK_INTERNAL_NOTE');
    expect(SEARCH_ENTITY_TYPE_LIST).not.toContain('INTERNAL_NOTE');
  });

  it('normalizes search terms removing diacritics, collapsing spaces and lowercasing', () => {
    expect(normalizeSearchTerm('  Relatório   de   Atenção  ')).toBe('relatorio de atencao');
    expect(normalizeSearchTerm('ÁÉÍÓÚ ÇÃÕ')).toBe('aeiou cao');
  });

  it('validates search query term length, entity types and limitPerType', () => {
    expect(() => validateSearchQuery({ term: ' a ' })).toThrow(ValidationError);
    expect(() => validateSearchQuery({ term: 'x'.repeat(121) })).toThrow(ValidationError);
    expect(() =>
      validateSearchQuery({
        term: 'kanban',
        entityTypes: ['INVALID_TYPE' as never],
      }),
    ).toThrow(ValidationError);
    expect(() => validateSearchQuery({ term: 'kanban', limitPerType: 0 })).toThrow(ValidationError);

    const validated = validateSearchQuery({
      term: '  Auditoria  Projeto ',
      entityTypes: [SEARCH_ENTITY_TYPES.PROJECT, SEARCH_ENTITY_TYPES.PROJECT],
      projectId: PROJECT_A,
      limitPerType: 15,
    });

    expect(validated).toEqual({
      rawTerm: 'Auditoria  Projeto',
      normalizedTerm: 'auditoria projeto',
      entityTypes: [SEARCH_ENTITY_TYPES.PROJECT],
      projectId: PROJECT_A,
      includeArchived: false,
      limitPerType: 15,
    });
  });

  it('computes deterministic relevance scores prioritizing exact/prefix title matches', () => {
    const term = normalizeSearchTerm('kanban');
    const exactScore = calculateSearchRelevanceScore(term, { title: 'Kanban' });
    const prefixScore = calculateSearchRelevanceScore(term, { title: 'Kanban Board Alpha' });
    const substringScore = calculateSearchRelevanceScore(term, { title: 'Fluxo Kanbanizado' });
    const bodyOnlyScore = calculateSearchRelevanceScore(term, {
      title: 'Tarefa Alpha',
      body: 'Mover cartao no kanban do projeto.',
    });
    const noMatchScore = calculateSearchRelevanceScore(term, {
      title: 'Feedback SLA',
      body: 'Atendimento concluido',
    });

    expect(exactScore).toBeGreaterThan(prefixScore);
    expect(prefixScore).toBeGreaterThan(substringScore);
    expect(substringScore).toBeGreaterThan(bodyOnlyScore);
    expect(noMatchScore).toBe(0);
  });

  it('excludes soft-deleted entities unconditionally and builds bounded safe snippets', () => {
    const deletedCandidate: SearchCandidate = {
      entityType: SEARCH_ENTITY_TYPES.TASK,
      entityId: 'task-deleted',
      title: 'Tarefa confidencial removida',
      body: 'Conteudo que nao pode aparecer',
      deletedAt: asIsoDateTime('2026-11-20T10:00:00.000Z'),
    };
    const archivedCandidate: SearchCandidate = {
      entityType: SEARCH_ENTITY_TYPES.PROJECT,
      entityId: 'project-archived',
      title: 'Projeto Arquivado',
      isArchived: true,
    };

    expect(isSearchCandidateEligible(deletedCandidate, true)).toBe(false);
    expect(isSearchCandidateEligible(archivedCandidate, false)).toBe(false);
    expect(isSearchCandidateEligible(archivedCandidate, true)).toBe(true);

    const longBody =
      'Texto introdutorio longo sobre operacao diaria antes do ponto de interesse chamado auditoria organizacional e muitas outras palavras ao final.';
    const snippet = buildSafeSearchSnippet(longBody, 'auditoria', 60);
    expect(snippet).toBeDefined();
    expect(snippet!.toLowerCase()).toContain('auditoria');
    expect(snippet!.length).toBeLessThanOrEqual(66);
  });

  it('groups and ranks eligible results deterministically while preserving totalCount per group', () => {
    const candidates: SearchCandidate[] = [
      {
        entityType: SEARCH_ENTITY_TYPES.TASK,
        entityId: 'task-2',
        title: 'Revisar Auditoria Interna',
        projectId: PROJECT_A,
      },
      {
        entityType: SEARCH_ENTITY_TYPES.TASK,
        entityId: 'task-1',
        title: 'Auditoria',
        projectId: PROJECT_A,
      },
      {
        entityType: SEARCH_ENTITY_TYPES.TASK,
        entityId: 'task-deleted',
        title: 'Auditoria Excluida',
        projectId: PROJECT_A,
        deletedAt: asIsoDateTime('2026-11-25T10:00:00.000Z'),
      },
      {
        entityType: SEARCH_ENTITY_TYPES.TASK,
        entityId: 'task-other-project',
        title: 'Auditoria Projeto B',
        projectId: PROJECT_B,
      },
      {
        entityType: SEARCH_ENTITY_TYPES.PROJECT,
        entityId: PROJECT_A,
        title: 'Projeto Auditoria',
        projectId: PROJECT_A,
      },
    ];

    const result = groupAndRankSearchResults('auditoria', candidates, {
      projectId: PROJECT_A,
      limitPerType: 1,
    });

    expect(result.normalizedTerm).toBe('auditoria');
    expect(result.totalCount).toBe(3);
    expect(result.groups).toHaveLength(2);
    expect(result.groups[0]).toEqual({
      entityType: SEARCH_ENTITY_TYPES.PROJECT,
      totalCount: 1,
      items: [
        expect.objectContaining({
          entityType: SEARCH_ENTITY_TYPES.PROJECT,
          entityId: PROJECT_A,
          title: 'Projeto Auditoria',
        }),
      ],
    });
    expect(result.groups[1]?.entityType).toBe(SEARCH_ENTITY_TYPES.TASK);
    expect(result.groups[1]?.totalCount).toBe(2);
    expect(result.groups[1]?.items).toHaveLength(1);
    expect(result.groups[1]?.items[0]?.entityId).toBe('task-1');
  });
});
