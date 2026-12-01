import { ConflictError, NotFoundError } from '@/shared/errors';
import {
  ORGANIZATION_ROLES,
  parseBrandedUuid,
  type Brand,
  type IsoDateTime,
  type OrganizationRole,
  type OrganizationScoped,
  type UserId,
} from '@/shared/kernel';

export type OnboardingProgressId = Brand<string, 'OnboardingProgressId'>;

export function asOnboardingProgressId(
  value: string,
  fieldName = 'onboardingProgressId',
): OnboardingProgressId {
  return parseBrandedUuid<'OnboardingProgressId'>(value, fieldName);
}

export interface OnboardingStepDefinition {
  readonly stepId: string;
  readonly required: boolean;
  readonly applicableRoles: readonly OrganizationRole[];
  readonly titleKey?: string;
  readonly descriptionKey?: string;
  readonly targetRoute?: string;
  readonly order?: number;
}

/**
 * Per-user, per-organization onboarding progress adapted by role (PRD.md §21).
 */
export interface OnboardingProgress extends OrganizationScoped {
  readonly id: OnboardingProgressId;
  readonly userId: UserId;
  readonly role: OrganizationRole;
  readonly completedStepIds: readonly string[];
  readonly skippedStepIds: readonly string[];
  readonly dismissed: boolean;
  readonly updatedAt: IsoDateTime;
}

export interface OnboardingCompletionSummary {
  readonly totalCount: number;
  readonly completedCount: number;
  readonly skippedCount: number;
  readonly resolvedCount: number;
  readonly requiredRemainingCount: number;
  readonly isComplete: boolean;
}

const ALL_ROLES: readonly OrganizationRole[] = Object.freeze([
  ORGANIZATION_ROLES.ADMIN,
  ORGANIZATION_ROLES.MANAGER,
  ORGANIZATION_ROLES.MEMBER,
]);

const ADMIN_ONLY: readonly OrganizationRole[] = Object.freeze([ORGANIZATION_ROLES.ADMIN]);
const MANAGER_AND_ADMIN: readonly OrganizationRole[] = Object.freeze([
  ORGANIZATION_ROLES.ADMIN,
  ORGANIZATION_ROLES.MANAGER,
]);

/**
 * Curated role-adapted onboarding checklist definitions (PRD.md §21, ADR-0016 DN-05).
 */
export const ONBOARDING_STEP_DEFINITIONS: readonly OnboardingStepDefinition[] = Object.freeze([
  Object.freeze({
    stepId: 'admin-review-organization-settings',
    required: true,
    applicableRoles: ADMIN_ONLY,
    titleKey: 'onboarding.steps.adminReviewSettings.title',
    descriptionKey: 'onboarding.steps.adminReviewSettings.description',
    targetRoute: '/settings',
    order: 10,
  }),
  Object.freeze({
    stepId: 'admin-create-team-and-invite',
    required: true,
    applicableRoles: ADMIN_ONLY,
    titleKey: 'onboarding.steps.adminCreateTeamInvite.title',
    descriptionKey: 'onboarding.steps.adminCreateTeamInvite.description',
    targetRoute: '/teams',
    order: 20,
  }),
  Object.freeze({
    stepId: 'admin-configure-first-backup',
    required: false,
    applicableRoles: ADMIN_ONLY,
    titleKey: 'onboarding.steps.adminFirstBackup.title',
    descriptionKey: 'onboarding.steps.adminFirstBackup.description',
    targetRoute: '/backups',
    order: 30,
  }),
  Object.freeze({
    stepId: 'manager-review-managed-projects',
    required: true,
    applicableRoles: MANAGER_AND_ADMIN,
    titleKey: 'onboarding.steps.managerReviewProjects.title',
    descriptionKey: 'onboarding.steps.managerReviewProjects.description',
    targetRoute: '/projects',
    order: 40,
  }),
  Object.freeze({
    stepId: 'manager-inspect-kanban-wip',
    required: false,
    applicableRoles: Object.freeze([ORGANIZATION_ROLES.MANAGER]),
    titleKey: 'onboarding.steps.managerInspectKanban.title',
    descriptionKey: 'onboarding.steps.managerInspectKanban.description',
    targetRoute: '/kanban',
    order: 50,
  }),
  Object.freeze({
    stepId: 'member-complete-profile',
    required: true,
    applicableRoles: ALL_ROLES,
    titleKey: 'onboarding.steps.memberCompleteProfile.title',
    descriptionKey: 'onboarding.steps.memberCompleteProfile.description',
    targetRoute: '/profile',
    order: 60,
  }),
  Object.freeze({
    stepId: 'member-explore-focus-mode',
    required: false,
    applicableRoles: Object.freeze([ORGANIZATION_ROLES.MEMBER, ORGANIZATION_ROLES.MANAGER]),
    titleKey: 'onboarding.steps.memberExploreFocus.title',
    descriptionKey: 'onboarding.steps.memberExploreFocus.description',
    targetRoute: '/focus',
    order: 70,
  }),
  Object.freeze({
    stepId: 'all-review-help-center',
    required: false,
    applicableRoles: ALL_ROLES,
    titleKey: 'onboarding.steps.allReviewHelp.title',
    descriptionKey: 'onboarding.steps.allReviewHelp.description',
    targetRoute: '/help',
    order: 80,
  }),
]);

/** Only non-mandatory onboarding steps may be skipped (PRD.md §21). */
export function canSkipOnboardingStep(step: OnboardingStepDefinition): boolean {
  return !step.required;
}

/**
 * Returns curated onboarding steps applicable to the given organization role in deterministic order.
 */
export function getOnboardingStepsForRole(
  role: OrganizationRole,
  definitions: readonly OnboardingStepDefinition[] = ONBOARDING_STEP_DEFINITIONS,
): readonly OnboardingStepDefinition[] {
  return Object.freeze(
    definitions
      .filter((step) => step.applicableRoles.includes(role))
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.stepId.localeCompare(b.stepId)),
  );
}

/**
 * Validates that a step belongs to the actor's role checklist.
 */
export function assertValidOnboardingStepForRole(
  stepId: string,
  role: OrganizationRole,
  definitions: readonly OnboardingStepDefinition[] = ONBOARDING_STEP_DEFINITIONS,
): OnboardingStepDefinition {
  const step = getOnboardingStepsForRole(role, definitions).find((item) => item.stepId === stepId);
  if (!step) {
    throw new NotFoundError(`Onboarding step "${stepId}" is not applicable to role "${role}".`, {
      details: { stepId, role },
    });
  }
  return step;
}

/**
 * Enforces that mandatory onboarding steps cannot be skipped (PRD.md §21, ADR-0016 DN-05).
 */
export function assertCanSkipOnboardingStep(step: OnboardingStepDefinition): void {
  if (!canSkipOnboardingStep(step)) {
    throw new ConflictError(`Mandatory onboarding step "${step.stepId}" cannot be skipped.`, {
      details: { stepId: step.stepId, required: true },
    });
  }
}

/**
 * Computes deterministic completion progress over the role's checklist.
 */
export function computeOnboardingCompletionSummary(
  steps: readonly OnboardingStepDefinition[],
  progress: Pick<OnboardingProgress, 'completedStepIds' | 'skippedStepIds'>,
): OnboardingCompletionSummary {
  const completedSet = new Set(progress.completedStepIds);
  const skippedSet = new Set(progress.skippedStepIds);

  let completedCount = 0;
  let skippedCount = 0;
  let requiredRemainingCount = 0;

  for (const step of steps) {
    if (completedSet.has(step.stepId)) {
      completedCount += 1;
      continue;
    }

    if (skippedSet.has(step.stepId) && canSkipOnboardingStep(step)) {
      skippedCount += 1;
      continue;
    }

    if (step.required) {
      requiredRemainingCount += 1;
    }
  }

  const resolvedCount = completedCount + skippedCount;
  const totalCount = steps.length;

  return Object.freeze({
    totalCount,
    completedCount,
    skippedCount,
    resolvedCount,
    requiredRemainingCount,
    isComplete: resolvedCount === totalCount && requiredRemainingCount === 0,
  });
}
