import { z } from 'zod';
import {
  PERMISSION_CODES,
  assertAuthorized,
  type AuthorizationActor,
} from '@/modules/authorization';
import { ValidationError } from '@/shared/errors';
import {
  MEMBERSHIP_STATUSES,
  asEntityId,
  asIsoDateTime,
  asOrganizationId,
  asUserId,
  type IsoDateTime,
  type OrganizationId,
  type OrganizationRole,
  type UserId,
} from '@/shared/kernel';
import {
  CONTEXTUAL_HELP_TIPS,
  HELP_CATALOG_ENTRIES,
  HELP_CATEGORIES,
  HELP_ENTRY_TYPES,
  filterHelpCatalog,
  resolveContextualHelpTips,
  type ContextualHelpTip,
  type HelpCatalogFilter,
  type HelpCategory,
  type HelpEntry,
  type HelpEntryType,
} from '../../domain/help';
import type { HelpActorProfileSnapshot, HelpContextPort } from '../ports/help-context.port';

export interface HelpSearchInput {
  readonly type?: HelpEntryType;
  readonly category?: HelpCategory;
  readonly moduleKey?: string;
  readonly query?: string;
}

export interface HelpContextualTipsInput {
  readonly routePath: string;
  readonly moduleKey?: string;
}

export interface HelpServiceDependencies {
  readonly context: HelpContextPort;
  readonly now?: () => IsoDateTime;
}

const helpTypeSchema = z.enum([
  HELP_ENTRY_TYPES.ARTICLE,
  HELP_ENTRY_TYPES.TUTORIAL,
  HELP_ENTRY_TYPES.FAQ,
]);

const helpCategorySchema = z.enum([
  HELP_CATEGORIES.GETTING_STARTED,
  HELP_CATEGORIES.PROJECTS_KANBAN,
  HELP_CATEGORIES.TASKS_EXECUTION,
  HELP_CATEGORIES.FOCUS_ANALYTICS,
  HELP_CATEGORIES.FEEDBACK_SLA,
  HELP_CATEGORIES.GOVERNANCE_PERMISSIONS,
  HELP_CATEGORIES.BACKUPS_TRASH_SETTINGS,
]);

const helpSearchInputSchema = z
  .object({
    type: helpTypeSchema.optional(),
    category: helpCategorySchema.optional(),
    moduleKey: z.string().trim().min(1).max(80).optional(),
    query: z.string().max(160).optional(),
  })
  .strict();

const contextualTipsInputSchema = z
  .object({
    routePath: z.string().trim().min(1).max(200),
    moduleKey: z.string().trim().min(1).max(80).optional(),
  })
  .strict();

function defaultNow(): IsoDateTime {
  return asIsoDateTime(new Date().toISOString());
}

function parseWithZod<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  input: unknown,
  message: string,
): z.infer<TSchema> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ValidationError(message, {
      details: {
        issues: result.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    });
  }
  return result.data;
}

function toAuthorizationActor(
  actorUserId: UserId,
  profile: HelpActorProfileSnapshot | null,
): AuthorizationActor {
  if (!profile) {
    return {
      isAuthenticated: true,
      userId: actorUserId,
    };
  }

  return {
    isAuthenticated: true,
    userId: actorUserId,
    organizationMembership: {
      organizationId: profile.organizationId,
      role: profile.role,
      status: profile.membershipStatus ?? MEMBERSHIP_STATUSES.ACTIVE,
    },
  };
}

export class HelpService {
  private readonly deps: HelpServiceDependencies;
  private readonly now: () => IsoDateTime;

  constructor(deps: HelpServiceDependencies) {
    this.deps = deps;
    this.now = deps.now ?? defaultNow;
  }

  private async resolveAuthorizedRole(
    actorUserId: UserId,
    organizationId: OrganizationId,
  ): Promise<OrganizationRole> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const now = this.now();

    const [profile, orgExists] = await Promise.all([
      this.deps.context.getActorProfile(validatedOrgId, validatedActorId),
      this.deps.context.organizationExists(validatedOrgId),
    ]);

    assertAuthorized({
      actor: toAuthorizationActor(validatedActorId, profile),
      action: PERMISSION_CODES.SEARCH_EXECUTE,
      resource: {
        kind: 'ORGANIZATION',
        id: asEntityId(validatedOrgId),
        exists: orgExists,
        organizationId: validatedOrgId,
      },
      context: { now },
    });

    return profile!.role;
  }

  async listArticles(
    actorUserId: UserId,
    organizationId: OrganizationId,
    filter: Omit<HelpSearchInput, 'type'> = {},
  ): Promise<readonly HelpEntry[]> {
    const parsed = parseWithZod(
      helpSearchInputSchema.omit({ type: true }),
      filter,
      'Invalid help articles filter.',
    );
    const role = await this.resolveAuthorizedRole(actorUserId, organizationId);

    return filterHelpCatalog(HELP_CATALOG_ENTRIES, {
      ...parsed,
      type: HELP_ENTRY_TYPES.ARTICLE,
      role,
    });
  }

  async listTutorials(
    actorUserId: UserId,
    organizationId: OrganizationId,
    filter: Omit<HelpSearchInput, 'type'> = {},
  ): Promise<readonly HelpEntry[]> {
    const parsed = parseWithZod(
      helpSearchInputSchema.omit({ type: true }),
      filter,
      'Invalid help tutorials filter.',
    );
    const role = await this.resolveAuthorizedRole(actorUserId, organizationId);

    return filterHelpCatalog(HELP_CATALOG_ENTRIES, {
      ...parsed,
      type: HELP_ENTRY_TYPES.TUTORIAL,
      role,
    });
  }

  async listFaqs(
    actorUserId: UserId,
    organizationId: OrganizationId,
    filter: Omit<HelpSearchInput, 'type'> = {},
  ): Promise<readonly HelpEntry[]> {
    const parsed = parseWithZod(
      helpSearchInputSchema.omit({ type: true }),
      filter,
      'Invalid help FAQs filter.',
    );
    const role = await this.resolveAuthorizedRole(actorUserId, organizationId);

    return filterHelpCatalog(HELP_CATALOG_ENTRIES, {
      ...parsed,
      type: HELP_ENTRY_TYPES.FAQ,
      role,
    });
  }

  async searchCatalog(
    actorUserId: UserId,
    organizationId: OrganizationId,
    filter: HelpSearchInput = {},
  ): Promise<readonly HelpEntry[]> {
    const parsed = parseWithZod(helpSearchInputSchema, filter, 'Invalid help search parameters.');
    const role = await this.resolveAuthorizedRole(actorUserId, organizationId);

    const catalogFilter: HelpCatalogFilter = {
      ...(parsed.type !== undefined ? { type: parsed.type } : {}),
      ...(parsed.category !== undefined ? { category: parsed.category } : {}),
      ...(parsed.moduleKey !== undefined ? { moduleKey: parsed.moduleKey } : {}),
      ...(parsed.query !== undefined ? { query: parsed.query } : {}),
      role,
    };

    return filterHelpCatalog(HELP_CATALOG_ENTRIES, catalogFilter);
  }

  async getContextualTips(
    actorUserId: UserId,
    organizationId: OrganizationId,
    input: HelpContextualTipsInput,
  ): Promise<readonly ContextualHelpTip[]> {
    const parsed = parseWithZod(
      contextualTipsInputSchema,
      input,
      'Invalid contextual help tips parameters.',
    );
    const role = await this.resolveAuthorizedRole(actorUserId, organizationId);

    return resolveContextualHelpTips(
      {
        routePath: parsed.routePath,
        ...(parsed.moduleKey !== undefined ? { moduleKey: parsed.moduleKey } : {}),
        role,
      },
      CONTEXTUAL_HELP_TIPS,
    );
  }
}
