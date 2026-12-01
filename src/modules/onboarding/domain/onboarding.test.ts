import { describe, expect, it } from 'vitest';
import { ConflictError, NotFoundError } from '@/shared/errors';
import { ORGANIZATION_ROLES } from '@/shared/kernel';
import {
  assertCanSkipOnboardingStep,
  assertValidOnboardingStepForRole,
  canSkipOnboardingStep,
  computeOnboardingCompletionSummary,
  getOnboardingStepsForRole,
} from './onboarding';

describe('Onboarding domain checklists and skip policies (ADR-0016 DN-05)', () => {
  it('returns distinct role-adapted checklists for ADMIN, MANAGER, and MEMBER', () => {
    const adminSteps = getOnboardingStepsForRole(ORGANIZATION_ROLES.ADMIN);
    const managerSteps = getOnboardingStepsForRole(ORGANIZATION_ROLES.MANAGER);
    const memberSteps = getOnboardingStepsForRole(ORGANIZATION_ROLES.MEMBER);

    expect(adminSteps.some((s) => s.stepId === 'admin-review-organization-settings')).toBe(true);
    expect(managerSteps.some((s) => s.stepId === 'admin-review-organization-settings')).toBe(false);
    expect(managerSteps.some((s) => s.stepId === 'manager-inspect-kanban-wip')).toBe(true);
    expect(memberSteps.some((s) => s.stepId === 'manager-review-managed-projects')).toBe(false);
    expect(memberSteps.some((s) => s.stepId === 'member-complete-profile')).toBe(true);
  });

  it('allows skipping optional steps and rejects skipping mandatory steps', () => {
    const memberSteps = getOnboardingStepsForRole(ORGANIZATION_ROLES.MEMBER);
    const requiredStep = assertValidOnboardingStepForRole(
      'member-complete-profile',
      ORGANIZATION_ROLES.MEMBER,
    );
    const optionalStep = assertValidOnboardingStepForRole(
      'member-explore-focus-mode',
      ORGANIZATION_ROLES.MEMBER,
    );

    expect(memberSteps.length).toBeGreaterThanOrEqual(3);
    expect(canSkipOnboardingStep(requiredStep)).toBe(false);
    expect(canSkipOnboardingStep(optionalStep)).toBe(true);
    expect(() => assertCanSkipOnboardingStep(requiredStep)).toThrow(ConflictError);
    expect(() => assertCanSkipOnboardingStep(optionalStep)).not.toThrow();

    expect(() =>
      assertValidOnboardingStepForRole('admin-configure-first-backup', ORGANIZATION_ROLES.MEMBER),
    ).toThrow(NotFoundError);
  });

  it('computes completion summary accurately without counting skipped mandatory steps', () => {
    const memberSteps = getOnboardingStepsForRole(ORGANIZATION_ROLES.MEMBER);
    const summaryIncomplete = computeOnboardingCompletionSummary(memberSteps, {
      completedStepIds: ['member-explore-focus-mode'],
      skippedStepIds: ['member-complete-profile', 'all-review-help-center'],
    });
    expect(summaryIncomplete.requiredRemainingCount).toBe(1);
    expect(summaryIncomplete.isComplete).toBe(false);

    const summaryComplete = computeOnboardingCompletionSummary(memberSteps, {
      completedStepIds: ['member-complete-profile'],
      skippedStepIds: ['member-explore-focus-mode', 'all-review-help-center'],
    });
    expect(summaryComplete.completedCount).toBe(1);
    expect(summaryComplete.skippedCount).toBe(2);
    expect(summaryComplete.requiredRemainingCount).toBe(0);
    expect(summaryComplete.isComplete).toBe(true);
  });
});
