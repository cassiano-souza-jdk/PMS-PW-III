import { describe, expect, it } from 'vitest';
import { ConflictError, ValidationError } from '@/shared/errors';
import { asIsoDateTime, asOrganizationId, asProjectId, asTaskId, asUserId } from '@/shared/kernel';
import {
  TRASH_ENTITY_TYPES,
  TRASH_ENTITY_TYPE_LIST,
  assertCanPurgeTrashItem,
  assertCanRestoreTrashItem,
  filterAndSortTrashItems,
  isTrashEntityType,
  type TrashItemSummary,
} from './trash';

const ORG_ID = asOrganizationId('11111111-1111-4111-8111-111111111101');
const PROJECT_A = asProjectId('11111111-1111-4111-8111-111111111501');
const PROJECT_B = asProjectId('11111111-1111-4111-8111-111111111502');
const TASK_ID = asTaskId('11111111-1111-4111-8111-111111111801');
const USER_ID = asUserId('11111111-1111-4111-8111-111111111201');

describe('Trash domain rules (ADR-0016 DN-02)', () => {
  it('exposes the 6 canonical trash entity types and validates membership', () => {
    expect(TRASH_ENTITY_TYPE_LIST).toEqual([
      'PROJECT',
      'TEAM',
      'TASK',
      'TASK_COMMENT',
      'FEEDBACK_CATEGORY',
      'FEEDBACK_CONTEST_REASON',
    ]);
    expect(isTrashEntityType(TRASH_ENTITY_TYPES.TASK)).toBe(true);
    expect(isTrashEntityType('FEEDBACK_INTERNAL_NOTE')).toBe(false);
    expect(isTrashEntityType(123)).toBe(false);
  });

  it('filters by entityType, projectId, and normalized searchText and sorts deterministically by deletedAt desc', () => {
    const items: TrashItemSummary[] = [
      {
        entityType: TRASH_ENTITY_TYPES.TASK,
        entityId: TASK_ID,
        organizationId: ORG_ID,
        title: 'Revisão de Segurança',
        subtitle: 'Projeto Alpha',
        projectId: PROJECT_A,
        deletedAt: asIsoDateTime('2026-05-01T10:00:00.000Z'),
        deletedBy: USER_ID,
      },
      {
        entityType: TRASH_ENTITY_TYPES.PROJECT,
        entityId: PROJECT_B,
        organizationId: ORG_ID,
        title: 'Projeto Beta Arquivado',
        projectId: PROJECT_B,
        deletedAt: asIsoDateTime('2026-05-03T12:00:00.000Z'),
        deletedBy: USER_ID,
        deletionReason: 'Escopo encerrado',
      },
      {
        entityType: TRASH_ENTITY_TYPES.TASK_COMMENT,
        entityId: 'comment-1',
        organizationId: ORG_ID,
        title: 'Comentário removido',
        projectId: PROJECT_A,
        taskId: TASK_ID,
        deletedAt: asIsoDateTime('2026-05-03T12:00:00.000Z'),
        deletedBy: USER_ID,
      },
      {
        entityType: TRASH_ENTITY_TYPES.TEAM,
        entityId: 'team-not-deleted',
        organizationId: ORG_ID,
        title: 'Equipe Ativa',
        deletedAt: undefined as unknown as ReturnType<typeof asIsoDateTime>,
      },
    ];

    const allSorted = filterAndSortTrashItems(items);
    expect(allSorted.map((item) => item.entityId)).toEqual([PROJECT_B, 'comment-1', TASK_ID]);

    const byProjectAndSearch = filterAndSortTrashItems(items, {
      projectId: PROJECT_A,
      searchText: 'seguranca',
    });
    expect(byProjectAndSearch.map((item) => item.entityId)).toEqual([TASK_ID]);

    const byEntityType = filterAndSortTrashItems(items, {
      entityTypes: [TRASH_ENTITY_TYPES.TASK_COMMENT],
    });
    expect(byEntityType.map((item) => item.entityId)).toEqual(['comment-1']);
  });

  it('enforces parent integrity and deletedAt presence before restoration (Cenário 19)', () => {
    expect(() =>
      assertCanRestoreTrashItem({
        entityType: TRASH_ENTITY_TYPES.TASK,
        entityId: TASK_ID,
        deletedAt: undefined,
      }),
    ).toThrow(ConflictError);

    expect(() =>
      assertCanRestoreTrashItem({
        entityType: TRASH_ENTITY_TYPES.TASK,
        entityId: TASK_ID,
        deletedAt: asIsoDateTime('2026-05-01T10:00:00.000Z'),
        parentExists: false,
        parentLabel: 'project',
      }),
    ).toThrow(ConflictError);

    expect(() =>
      assertCanRestoreTrashItem({
        entityType: TRASH_ENTITY_TYPES.TASK,
        entityId: TASK_ID,
        deletedAt: asIsoDateTime('2026-05-01T10:00:00.000Z'),
        parentExists: true,
        parentDeleted: true,
        parentLabel: 'project',
      }),
    ).toThrow(ConflictError);

    expect(() =>
      assertCanRestoreTrashItem({
        entityType: TRASH_ENTITY_TYPES.TASK,
        entityId: TASK_ID,
        deletedAt: asIsoDateTime('2026-05-01T10:00:00.000Z'),
        parentExists: true,
        parentDeleted: false,
        parentArchived: true,
        parentLabel: 'project',
      }),
    ).toThrow(ConflictError);

    expect(() =>
      assertCanRestoreTrashItem({
        entityType: TRASH_ENTITY_TYPES.TASK,
        entityId: TASK_ID,
        deletedAt: asIsoDateTime('2026-05-01T10:00:00.000Z'),
        parentExists: true,
        parentDeleted: false,
        parentArchived: false,
        parentLabel: 'project',
      }),
    ).not.toThrow();
  });

  it('blocks permanent purge when item is not deleted or retains active dependents/historical references', () => {
    expect(() =>
      assertCanPurgeTrashItem({
        entityType: TRASH_ENTITY_TYPES.PROJECT,
        entityId: PROJECT_A,
        deletedAt: undefined,
        activeDependentCount: 0,
        historicalReferenceCount: 0,
      }),
    ).toThrow(ConflictError);

    expect(() =>
      assertCanPurgeTrashItem({
        entityType: TRASH_ENTITY_TYPES.PROJECT,
        entityId: PROJECT_A,
        deletedAt: asIsoDateTime('2026-05-01T10:00:00.000Z'),
        activeDependentCount: 2,
        historicalReferenceCount: 0,
        dependentSummary: 'tasks',
      }),
    ).toThrow(ConflictError);

    expect(() =>
      assertCanPurgeTrashItem({
        entityType: TRASH_ENTITY_TYPES.FEEDBACK_CATEGORY,
        entityId: 'cat-1',
        deletedAt: asIsoDateTime('2026-05-01T10:00:00.000Z'),
        activeDependentCount: 0,
        historicalReferenceCount: 3,
      }),
    ).toThrow(ConflictError);

    expect(() =>
      assertCanPurgeTrashItem({
        entityType: TRASH_ENTITY_TYPES.TASK,
        entityId: TASK_ID,
        deletedAt: asIsoDateTime('2026-05-01T10:00:00.000Z'),
        activeDependentCount: -1,
        historicalReferenceCount: 0,
      }),
    ).toThrow(ValidationError);

    expect(() =>
      assertCanPurgeTrashItem({
        entityType: TRASH_ENTITY_TYPES.TASK_COMMENT,
        entityId: 'comment-1',
        deletedAt: asIsoDateTime('2026-05-01T10:00:00.000Z'),
        activeDependentCount: 0,
        historicalReferenceCount: 0,
      }),
    ).not.toThrow();
  });
});
