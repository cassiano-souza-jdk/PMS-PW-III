import type { AppErrorCode } from '@/shared/errors';
import type { IsoDateTime, OrganizationId, OrganizationRole, UserId } from '@/shared/kernel';
import {
  ONBOARDING_STEP_DEFINITIONS,
  canSkipOnboardingStep,
  computeOnboardingCompletionSummary,
  getOnboardingStepsForRole,
  type OnboardingCompletionSummary,
  type OnboardingProgress,
  type OnboardingStepDefinition,
} from '../domain/onboarding';
import type { OnboardingStateView, OnboardingStepInput } from './services/onboarding-service';

export {
  ONBOARDING_STEP_DEFINITIONS,
  canSkipOnboardingStep,
  computeOnboardingCompletionSummary,
  getOnboardingStepsForRole,
  type OnboardingCompletionSummary,
  type OnboardingProgress,
  type OnboardingStateView,
  type OnboardingStepDefinition,
  type OnboardingStepInput,
};

export const ONBOARDING_STEP_STATUSES = {
  COMPLETED: 'COMPLETED',
  SKIPPED: 'SKIPPED',
  PENDING: 'PENDING',
} as const;

export type OnboardingStepStatus =
  (typeof ONBOARDING_STEP_STATUSES)[keyof typeof ONBOARDING_STEP_STATUSES];

export interface OnboardingChecklistItemView {
  readonly stepId: string;
  readonly titleKey: string;
  readonly descriptionKey: string;
  readonly targetRoute: string;
  readonly order: number;
  readonly required: boolean;
  readonly canSkip: boolean;
  readonly status: OnboardingStepStatus;
}

export interface OnboardingChecklistView {
  readonly organizationId: OrganizationId;
  readonly userId: UserId;
  readonly role: OrganizationRole;
  readonly items: readonly OnboardingChecklistItemView[];
  readonly summary: OnboardingCompletionSummary;
  readonly dismissed: boolean;
  readonly shouldShowBanner: boolean;
  readonly progressPercentage: number;
  readonly updatedAt: IsoDateTime;
}

/**
 * Projects `OnboardingStateView` into a deterministic UI checklist + banner visibility state.
 */
export function toOnboardingChecklistView(state: OnboardingStateView): OnboardingChecklistView {
  const completedSet = new Set(state.completedStepIds);
  const skippedSet = new Set(state.skippedStepIds);

  const items: readonly OnboardingChecklistItemView[] = Object.freeze(
    state.steps.map((step) => {
      const skippable = canSkipOnboardingStep(step);
      let status: OnboardingStepStatus = ONBOARDING_STEP_STATUSES.PENDING;
      if (completedSet.has(step.stepId)) {
        status = ONBOARDING_STEP_STATUSES.COMPLETED;
      } else if (skippedSet.has(step.stepId) && skippable) {
        status = ONBOARDING_STEP_STATUSES.SKIPPED;
      }

      return Object.freeze({
        stepId: step.stepId,
        titleKey: step.titleKey ?? step.stepId,
        descriptionKey: step.descriptionKey ?? step.stepId,
        targetRoute: step.targetRoute ?? '/',
        order: step.order ?? 0,
        required: step.required,
        canSkip: skippable,
        status,
      });
    }),
  );

  const progressPercentage =
    state.summary.totalCount > 0
      ? Math.round((state.summary.resolvedCount / state.summary.totalCount) * 100)
      : 100;

  return Object.freeze({
    organizationId: state.organizationId,
    userId: state.userId,
    role: state.role,
    items,
    summary: state.summary,
    dismissed: state.dismissed,
    shouldShowBanner: !state.dismissed && !state.summary.isComplete,
    progressPercentage,
    updatedAt: state.updatedAt,
  });
}

export interface OnboardingPanelFeedback {
  readonly type: 'success' | 'destructive' | 'warning' | 'info';
  readonly message: string;
  readonly errorCode?: AppErrorCode;
}
