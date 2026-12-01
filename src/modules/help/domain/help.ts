import { ORGANIZATION_ROLES, type OrganizationRole } from '@/shared/kernel';

export const HELP_ENTRY_TYPES = {
  ARTICLE: 'ARTICLE',
  TUTORIAL: 'TUTORIAL',
  FAQ: 'FAQ',
} as const;

export type HelpEntryType = (typeof HELP_ENTRY_TYPES)[keyof typeof HELP_ENTRY_TYPES];

export const HELP_ENTRY_TYPE_LIST: readonly HelpEntryType[] = Object.freeze([
  HELP_ENTRY_TYPES.ARTICLE,
  HELP_ENTRY_TYPES.TUTORIAL,
  HELP_ENTRY_TYPES.FAQ,
]);

const HELP_ENTRY_TYPE_SET: ReadonlySet<string> = new Set<string>(HELP_ENTRY_TYPE_LIST);

export function isHelpEntryType(value: unknown): value is HelpEntryType {
  return typeof value === 'string' && HELP_ENTRY_TYPE_SET.has(value);
}

export const HELP_CATEGORIES = {
  GETTING_STARTED: 'GETTING_STARTED',
  PROJECTS_KANBAN: 'PROJECTS_KANBAN',
  TASKS_EXECUTION: 'TASKS_EXECUTION',
  FOCUS_ANALYTICS: 'FOCUS_ANALYTICS',
  FEEDBACK_SLA: 'FEEDBACK_SLA',
  GOVERNANCE_PERMISSIONS: 'GOVERNANCE_PERMISSIONS',
  BACKUPS_TRASH_SETTINGS: 'BACKUPS_TRASH_SETTINGS',
} as const;

export type HelpCategory = (typeof HELP_CATEGORIES)[keyof typeof HELP_CATEGORIES];

export const HELP_CATEGORY_LIST: readonly HelpCategory[] = Object.freeze([
  HELP_CATEGORIES.GETTING_STARTED,
  HELP_CATEGORIES.PROJECTS_KANBAN,
  HELP_CATEGORIES.TASKS_EXECUTION,
  HELP_CATEGORIES.FOCUS_ANALYTICS,
  HELP_CATEGORIES.FEEDBACK_SLA,
  HELP_CATEGORIES.GOVERNANCE_PERMISSIONS,
  HELP_CATEGORIES.BACKUPS_TRASH_SETTINGS,
]);

const HELP_CATEGORY_SET: ReadonlySet<string> = new Set<string>(HELP_CATEGORY_LIST);

export function isHelpCategory(value: unknown): value is HelpCategory {
  return typeof value === 'string' && HELP_CATEGORY_SET.has(value);
}

export interface HelpEntry {
  readonly id: string;
  readonly type: HelpEntryType;
  readonly category: HelpCategory;
  readonly moduleKey: string;
  readonly titleKey: string;
  readonly summaryKey: string;
  readonly contentKey: string;
  readonly searchKeywords: readonly string[];
  readonly applicableRoles: readonly OrganizationRole[];
  readonly estimatedMinutes?: number;
  readonly order: number;
}

export interface ContextualHelpTip {
  readonly id: string;
  readonly routePrefix: string;
  readonly moduleKey: string;
  readonly titleKey: string;
  readonly bodyKey: string;
  readonly relatedEntryIds: readonly string[];
  readonly applicableRoles: readonly OrganizationRole[];
  readonly order: number;
}

export interface HelpCatalogFilter {
  readonly type?: HelpEntryType;
  readonly category?: HelpCategory;
  readonly moduleKey?: string;
  readonly role?: OrganizationRole;
  readonly query?: string;
}

export interface ContextualHelpContext {
  readonly routePath: string;
  readonly moduleKey?: string;
  readonly role?: OrganizationRole;
}

const ALL_ROLES: readonly OrganizationRole[] = Object.freeze([
  ORGANIZATION_ROLES.ADMIN,
  ORGANIZATION_ROLES.MANAGER,
  ORGANIZATION_ROLES.MEMBER,
]);

const ADMIN_AND_MANAGER_ROLES: readonly OrganizationRole[] = Object.freeze([
  ORGANIZATION_ROLES.ADMIN,
  ORGANIZATION_ROLES.MANAGER,
]);

const ADMIN_ONLY_ROLES: readonly OrganizationRole[] = Object.freeze([ORGANIZATION_ROLES.ADMIN]);

/**
 * Curated local Help Center catalog keyed by i18n message identifiers (PRD.md §21, ADR-0016 DN-05).
 */
export const HELP_CATALOG_ENTRIES: readonly HelpEntry[] = Object.freeze([
  Object.freeze({
    id: 'getting-started-workspace',
    type: HELP_ENTRY_TYPES.TUTORIAL,
    category: HELP_CATEGORIES.GETTING_STARTED,
    moduleKey: 'onboarding',
    titleKey: 'help.entries.gettingStartedWorkspace.title',
    summaryKey: 'help.entries.gettingStartedWorkspace.summary',
    contentKey: 'help.entries.gettingStartedWorkspace.content',
    searchKeywords: Object.freeze([
      'onboarding',
      'primeiros passos',
      'organizacao',
      'workspace',
      'perfil',
    ]),
    applicableRoles: ALL_ROLES,
    estimatedMinutes: 3,
    order: 10,
  }),
  Object.freeze({
    id: 'projects-kanban-wip',
    type: HELP_ENTRY_TYPES.ARTICLE,
    category: HELP_CATEGORIES.PROJECTS_KANBAN,
    moduleKey: 'kanban',
    titleKey: 'help.entries.projectsKanbanWip.title',
    summaryKey: 'help.entries.projectsKanbanWip.summary',
    contentKey: 'help.entries.projectsKanbanWip.content',
    searchKeywords: Object.freeze(['kanban', 'wip', 'colunas', 'projetos', 'quadro']),
    applicableRoles: ALL_ROLES,
    estimatedMinutes: 4,
    order: 20,
  }),
  Object.freeze({
    id: 'tasks-dependencies-impediments',
    type: HELP_ENTRY_TYPES.TUTORIAL,
    category: HELP_CATEGORIES.TASKS_EXECUTION,
    moduleKey: 'tasks',
    titleKey: 'help.entries.tasksDependenciesImpediments.title',
    summaryKey: 'help.entries.tasksDependenciesImpediments.summary',
    contentKey: 'help.entries.tasksDependenciesImpediments.content',
    searchKeywords: Object.freeze([
      'tarefas',
      'subtarefas',
      'dependencias',
      'impedimentos',
      'pausas',
    ]),
    applicableRoles: ALL_ROLES,
    estimatedMinutes: 5,
    order: 30,
  }),
  Object.freeze({
    id: 'focus-mode-workload',
    type: HELP_ENTRY_TYPES.ARTICLE,
    category: HELP_CATEGORIES.FOCUS_ANALYTICS,
    moduleKey: 'focus',
    titleKey: 'help.entries.focusModeWorkload.title',
    summaryKey: 'help.entries.focusModeWorkload.summary',
    contentKey: 'help.entries.focusModeWorkload.content',
    searchKeywords: Object.freeze(['foco', 'carga', 'gargalos', 'analytics', 'produtividade']),
    applicableRoles: ALL_ROLES,
    estimatedMinutes: 4,
    order: 40,
  }),
  Object.freeze({
    id: 'feedback-sla-contestation',
    type: HELP_ENTRY_TYPES.ARTICLE,
    category: HELP_CATEGORIES.FEEDBACK_SLA,
    moduleKey: 'feedback',
    titleKey: 'help.entries.feedbackSlaContestation.title',
    summaryKey: 'help.entries.feedbackSlaContestation.summary',
    contentKey: 'help.entries.feedbackSlaContestation.content',
    searchKeywords: Object.freeze(['feedback', 'sla', 'contestacao', 'reabertura', 'chamado']),
    applicableRoles: ALL_ROLES,
    estimatedMinutes: 5,
    order: 50,
  }),
  Object.freeze({
    id: 'governance-rbac-abac',
    type: HELP_ENTRY_TYPES.FAQ,
    category: HELP_CATEGORIES.GOVERNANCE_PERMISSIONS,
    moduleKey: 'authorization',
    titleKey: 'help.entries.governanceRbacAbac.title',
    summaryKey: 'help.entries.governanceRbacAbac.summary',
    contentKey: 'help.entries.governanceRbacAbac.content',
    searchKeywords: Object.freeze([
      'permissoes',
      'rbac',
      'abac',
      'concessoes',
      'auditoria',
      'acesso',
    ]),
    applicableRoles: ADMIN_AND_MANAGER_ROLES,
    order: 60,
  }),
  Object.freeze({
    id: 'trash-restore-purge-faq',
    type: HELP_ENTRY_TYPES.FAQ,
    category: HELP_CATEGORIES.BACKUPS_TRASH_SETTINGS,
    moduleKey: 'trash',
    titleKey: 'help.entries.trashRestorePurgeFaq.title',
    summaryKey: 'help.entries.trashRestorePurgeFaq.summary',
    contentKey: 'help.entries.trashRestorePurgeFaq.content',
    searchKeywords: Object.freeze([
      'lixeira',
      'restaurar',
      'exclusao definitiva',
      'wip',
      'integridade',
    ]),
    applicableRoles: ALL_ROLES,
    order: 70,
  }),
  Object.freeze({
    id: 'backups-export-import-faq',
    type: HELP_ENTRY_TYPES.FAQ,
    category: HELP_CATEGORIES.BACKUPS_TRASH_SETTINGS,
    moduleKey: 'backups',
    titleKey: 'help.entries.backupsExportImportFaq.title',
    summaryKey: 'help.entries.backupsExportImportFaq.summary',
    contentKey: 'help.entries.backupsExportImportFaq.content',
    searchKeywords: Object.freeze([
      'backup',
      'exportacao',
      'importacao',
      'json',
      'sha256',
      'restauracao',
    ]),
    applicableRoles: ADMIN_ONLY_ROLES,
    order: 80,
  }),
  Object.freeze({
    id: 'settings-policies-calendar',
    type: HELP_ENTRY_TYPES.TUTORIAL,
    category: HELP_CATEGORIES.BACKUPS_TRASH_SETTINGS,
    moduleKey: 'settings',
    titleKey: 'help.entries.settingsPoliciesCalendar.title',
    summaryKey: 'help.entries.settingsPoliciesCalendar.summary',
    contentKey: 'help.entries.settingsPoliciesCalendar.content',
    searchKeywords: Object.freeze([
      'configuracoes',
      'calendario',
      'horario comercial',
      'politicas',
      'padroes',
    ]),
    applicableRoles: ADMIN_ONLY_ROLES,
    estimatedMinutes: 4,
    order: 90,
  }),
]);

/**
 * Contextual tips matched deterministically by route prefix or module key (PRD.md §21).
 */
export const CONTEXTUAL_HELP_TIPS: readonly ContextualHelpTip[] = Object.freeze([
  Object.freeze({
    id: 'tip-projects-overview',
    routePrefix: '/projects',
    moduleKey: 'projects',
    titleKey: 'help.tips.projectsOverview.title',
    bodyKey: 'help.tips.projectsOverview.body',
    relatedEntryIds: Object.freeze(['projects-kanban-wip']),
    applicableRoles: ALL_ROLES,
    order: 10,
  }),
  Object.freeze({
    id: 'tip-kanban-wip',
    routePrefix: '/kanban',
    moduleKey: 'kanban',
    titleKey: 'help.tips.kanbanWip.title',
    bodyKey: 'help.tips.kanbanWip.body',
    relatedEntryIds: Object.freeze(['projects-kanban-wip', 'tasks-dependencies-impediments']),
    applicableRoles: ALL_ROLES,
    order: 20,
  }),
  Object.freeze({
    id: 'tip-tasks-execution',
    routePrefix: '/tasks',
    moduleKey: 'tasks',
    titleKey: 'help.tips.tasksExecution.title',
    bodyKey: 'help.tips.tasksExecution.body',
    relatedEntryIds: Object.freeze(['tasks-dependencies-impediments', 'focus-mode-workload']),
    applicableRoles: ALL_ROLES,
    order: 30,
  }),
  Object.freeze({
    id: 'tip-focus-mode',
    routePrefix: '/focus',
    moduleKey: 'focus',
    titleKey: 'help.tips.focusMode.title',
    bodyKey: 'help.tips.focusMode.body',
    relatedEntryIds: Object.freeze(['focus-mode-workload']),
    applicableRoles: ALL_ROLES,
    order: 40,
  }),
  Object.freeze({
    id: 'tip-feedback-sla',
    routePrefix: '/feedback',
    moduleKey: 'feedback',
    titleKey: 'help.tips.feedbackSla.title',
    bodyKey: 'help.tips.feedbackSla.body',
    relatedEntryIds: Object.freeze(['feedback-sla-contestation']),
    applicableRoles: ALL_ROLES,
    order: 50,
  }),
  Object.freeze({
    id: 'tip-backups-safety',
    routePrefix: '/backups',
    moduleKey: 'backups',
    titleKey: 'help.tips.backupsSafety.title',
    bodyKey: 'help.tips.backupsSafety.body',
    relatedEntryIds: Object.freeze(['backups-export-import-faq']),
    applicableRoles: ADMIN_ONLY_ROLES,
    order: 60,
  }),
  Object.freeze({
    id: 'tip-trash-restore',
    routePrefix: '/trash',
    moduleKey: 'trash',
    titleKey: 'help.tips.trashRestore.title',
    bodyKey: 'help.tips.trashRestore.body',
    relatedEntryIds: Object.freeze(['trash-restore-purge-faq']),
    applicableRoles: ALL_ROLES,
    order: 70,
  }),
  Object.freeze({
    id: 'tip-settings-defaults',
    routePrefix: '/settings',
    moduleKey: 'settings',
    titleKey: 'help.tips.settingsDefaults.title',
    bodyKey: 'help.tips.settingsDefaults.body',
    relatedEntryIds: Object.freeze(['settings-policies-calendar', 'governance-rbac-abac']),
    applicableRoles: ADMIN_ONLY_ROLES,
    order: 80,
  }),
  Object.freeze({
    id: 'tip-onboarding-checklist',
    routePrefix: '/onboarding',
    moduleKey: 'onboarding',
    titleKey: 'help.tips.onboardingChecklist.title',
    bodyKey: 'help.tips.onboardingChecklist.body',
    relatedEntryIds: Object.freeze(['getting-started-workspace']),
    applicableRoles: ALL_ROLES,
    order: 90,
  }),
]);

function normalizeHelpText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

/**
 * Deterministically filters and sorts local Help Center entries without external dependencies.
 */
export function filterHelpCatalog(
  entries: readonly HelpEntry[] = HELP_CATALOG_ENTRIES,
  filter?: HelpCatalogFilter,
): readonly HelpEntry[] {
  const normalizedQuery =
    filter?.query !== undefined && filter.query.trim().length > 0
      ? normalizeHelpText(filter.query)
      : null;

  const filtered = entries.filter((entry) => {
    if (filter?.type !== undefined && entry.type !== filter.type) {
      return false;
    }

    if (filter?.category !== undefined && entry.category !== filter.category) {
      return false;
    }

    if (filter?.moduleKey !== undefined && entry.moduleKey !== filter.moduleKey) {
      return false;
    }

    if (filter?.role !== undefined && !entry.applicableRoles.includes(filter.role)) {
      return false;
    }

    if (normalizedQuery !== null) {
      const corpus = [
        entry.id,
        entry.moduleKey,
        entry.category,
        entry.titleKey,
        entry.summaryKey,
        ...entry.searchKeywords,
      ]
        .map(normalizeHelpText)
        .join(' ');
      if (!corpus.includes(normalizedQuery)) {
        return false;
      }
    }

    return true;
  });

  return Object.freeze([...filtered].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id)));
}

/**
 * Resolves contextual help tips for a route path and optional moduleKey/role.
 * Most specific matching `routePrefix` appears first, then ordered deterministically by `order` and `id`.
 */
export function resolveContextualHelpTips(
  context: ContextualHelpContext,
  tips: readonly ContextualHelpTip[] = CONTEXTUAL_HELP_TIPS,
): readonly ContextualHelpTip[] {
  const normalizedPath = context.routePath.trim().toLowerCase();

  const matches = tips.filter((tip) => {
    if (context.role !== undefined && !tip.applicableRoles.includes(context.role)) {
      return false;
    }

    const prefixMatches =
      normalizedPath.length > 0 && normalizedPath.startsWith(tip.routePrefix.toLowerCase());
    const moduleMatches = context.moduleKey !== undefined && tip.moduleKey === context.moduleKey;

    return prefixMatches || moduleMatches;
  });

  return Object.freeze(
    [...matches].sort(
      (a, b) =>
        b.routePrefix.length - a.routePrefix.length ||
        a.order - b.order ||
        a.id.localeCompare(b.id),
    ),
  );
}
