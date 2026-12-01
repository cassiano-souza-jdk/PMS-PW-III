import { describe, expect, it } from 'vitest';
import { ORGANIZATION_ROLES } from '@/shared/kernel';
import {
  CONTEXTUAL_HELP_TIPS,
  HELP_CATALOG_ENTRIES,
  HELP_CATEGORIES,
  HELP_CATEGORY_LIST,
  HELP_ENTRY_TYPES,
  HELP_ENTRY_TYPE_LIST,
  filterHelpCatalog,
  isHelpCategory,
  isHelpEntryType,
  resolveContextualHelpTips,
} from './help';

describe('Help domain catalog and contextual tips (ADR-0016 DN-05)', () => {
  it('exposes canonical entry types and categories with deterministic type guards', () => {
    expect(HELP_ENTRY_TYPE_LIST).toEqual(['ARTICLE', 'TUTORIAL', 'FAQ']);
    expect(HELP_CATEGORY_LIST).toHaveLength(7);
    expect(isHelpEntryType(HELP_ENTRY_TYPES.TUTORIAL)).toBe(true);
    expect(isHelpEntryType('VIDEO')).toBe(false);
    expect(isHelpCategory(HELP_CATEGORIES.BACKUPS_TRASH_SETTINGS)).toBe(true);
    expect(isHelpCategory('UNKNOWN')).toBe(false);
  });

  it('filters catalog entries by type, category, role, and accent-insensitive query deterministically', () => {
    const memberResults = filterHelpCatalog(HELP_CATALOG_ENTRIES, {
      role: ORGANIZATION_ROLES.MEMBER,
    });
    expect(memberResults.some((entry) => entry.id === 'backups-export-import-faq')).toBe(false);
    expect(memberResults.some((entry) => entry.id === 'trash-restore-purge-faq')).toBe(true);

    const adminBackupsFaq = filterHelpCatalog(HELP_CATALOG_ENTRIES, {
      type: HELP_ENTRY_TYPES.FAQ,
      category: HELP_CATEGORIES.BACKUPS_TRASH_SETTINGS,
      role: ORGANIZATION_ROLES.ADMIN,
      query: 'exportacao',
    });
    expect(adminBackupsFaq.map((entry) => entry.id)).toEqual(['backups-export-import-faq']);

    const tutorials = filterHelpCatalog(HELP_CATALOG_ENTRIES, {
      type: HELP_ENTRY_TYPES.TUTORIAL,
    });
    expect(tutorials.map((entry) => entry.order)).toEqual(
      [...tutorials.map((entry) => entry.order)].sort((a, b) => a - b),
    );
  });

  it('resolves contextual help tips by route prefix, moduleKey, and role', () => {
    const memberBackupTips = resolveContextualHelpTips(
      { routePath: '/backups', role: ORGANIZATION_ROLES.MEMBER },
      CONTEXTUAL_HELP_TIPS,
    );
    expect(memberBackupTips).toEqual([]);

    const adminBackupTips = resolveContextualHelpTips(
      { routePath: '/backups', role: ORGANIZATION_ROLES.ADMIN },
      CONTEXTUAL_HELP_TIPS,
    );
    expect(adminBackupTips.map((tip) => tip.id)).toEqual(['tip-backups-safety']);

    const trashTipsByModule = resolveContextualHelpTips(
      { routePath: '/unknown', moduleKey: 'trash', role: ORGANIZATION_ROLES.MANAGER },
      CONTEXTUAL_HELP_TIPS,
    );
    expect(trashTipsByModule.map((tip) => tip.id)).toEqual(['tip-trash-restore']);
  });
});
