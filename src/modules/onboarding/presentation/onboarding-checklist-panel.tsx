import {
  IconArrowRight,
  IconCheck,
  IconChecklist,
  IconEyeOff,
  IconPlayerSkipForward,
  IconRefresh,
} from '@tabler/icons-react';
import { useEffect, useId, useRef } from 'react';
import { useIntl } from 'react-intl';
import { Link } from 'react-router';
import type { MessageId } from '@/shared/i18n';
import type { OrganizationRole } from '@/shared/kernel';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/shared/ui';
import {
  ONBOARDING_STEP_STATUSES,
  canSkipOnboardingStep,
  type OnboardingChecklistView,
  type OnboardingPanelFeedback,
  type OnboardingStepStatus,
} from '../application/contracts';

export interface OnboardingChecklistPanelProps {
  readonly organizationName: string;
  readonly view: OnboardingChecklistView | null;
  readonly isLoading: boolean;
  readonly busyStepId: string | null;
  readonly isTogglingDismiss: boolean;
  readonly feedback: OnboardingPanelFeedback | null;
  readonly announcement: string;
  readonly focusHeadingTrigger?: string;
  readonly onCompleteStep: (stepId: string) => Promise<void>;
  readonly onSkipStep: (stepId: string) => Promise<void>;
  readonly onDismissOnboarding: () => Promise<void>;
  readonly onReopenOnboarding: () => Promise<void>;
}

const ROLE_LABEL_IDS: Readonly<Record<OrganizationRole, MessageId>> = {
  ADMIN: 'roles.ADMIN',
  MANAGER: 'roles.MANAGER',
  MEMBER: 'roles.MEMBER',
};

const STEP_STATUS_LABEL_IDS: Readonly<Record<OnboardingStepStatus, MessageId>> = {
  [ONBOARDING_STEP_STATUSES.COMPLETED]: 'onboarding.status.COMPLETED',
  [ONBOARDING_STEP_STATUSES.SKIPPED]: 'onboarding.status.SKIPPED',
  [ONBOARDING_STEP_STATUSES.PENDING]: 'onboarding.status.PENDING',
};

export function OnboardingChecklistPanel({
  organizationName,
  view,
  isLoading,
  busyStepId,
  isTogglingDismiss,
  feedback,
  announcement,
  focusHeadingTrigger,
  onCompleteStep,
  onSkipStep,
  onDismissOnboarding,
  onReopenOnboarding,
}: OnboardingChecklistPanelProps) {
  const intl = useIntl();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const headingId = useId();

  useEffect(() => {
    if (focusHeadingTrigger !== undefined) {
      headingRef.current?.focus();
    }
  }, [focusHeadingTrigger]);

  const roleLabel = view !== null ? intl.formatMessage({ id: ROLE_LABEL_IDS[view.role] }) : '';

  const progressLabel =
    view !== null
      ? intl.formatMessage(
          { id: 'onboarding.progress.label' },
          {
            resolved: view.summary.resolvedCount,
            total: view.summary.totalCount,
            percent: view.progressPercentage,
          },
        )
      : '';

  return (
    <section aria-labelledby={headingId} className="mx-auto w-full max-w-5xl space-y-6">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1
            ref={headingRef}
            id={headingId}
            tabIndex={-1}
            className="text-3xl font-bold tracking-tight text-foreground focus:outline-none sm:text-4xl"
          >
            {intl.formatMessage({ id: 'onboarding.title' })}
          </h1>
          <Badge variant="outline">{organizationName}</Badge>
          {view !== null ? <Badge variant="secondary">{roleLabel}</Badge> : null}
        </div>
        <p className="max-w-3xl text-base text-muted-foreground">
          {intl.formatMessage({ id: 'onboarding.subtitle' })}
        </p>
      </div>

      <div
        role="status"
        aria-live="polite"
        aria-label={intl.formatMessage({ id: 'onboarding.liveRegionLabel' })}
        className="sr-only"
      >
        {announcement}
      </div>

      {feedback !== null ? (
        <Alert variant={feedback.type} role={feedback.type === 'destructive' ? 'alert' : 'status'}>
          <AlertDescription>{feedback.message}</AlertDescription>
        </Alert>
      ) : null}

      {isLoading || view === null ? (
        <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
          {intl.formatMessage({ id: 'app.loading' })}
        </p>
      ) : (
        <>
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4 space-y-0">
              <div className="flex items-start gap-3">
                <IconChecklist
                  className="mt-0.5 h-5 w-5 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <CardTitle className="text-xl">{progressLabel}</CardTitle>
                  <CardDescription>
                    {view.summary.isComplete
                      ? intl.formatMessage({ id: 'onboarding.progress.completedSummary' })
                      : intl.formatMessage(
                          { id: 'onboarding.progress.mandatoryRemaining' },
                          { count: view.summary.requiredRemainingCount },
                        )}
                  </CardDescription>
                </div>
              </div>

              <div>
                {view.dismissed ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isTogglingDismiss}
                    onClick={() => void onReopenOnboarding()}
                    className="min-h-[44px]"
                  >
                    <IconRefresh className="h-4 w-4" aria-hidden="true" />
                    <span>{intl.formatMessage({ id: 'onboarding.actions.reopen' })}</span>
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={isTogglingDismiss}
                    onClick={() => void onDismissOnboarding()}
                    className="min-h-[44px]"
                  >
                    <IconEyeOff className="h-4 w-4" aria-hidden="true" />
                    <span>{intl.formatMessage({ id: 'onboarding.actions.dismiss' })}</span>
                  </Button>
                )}
              </div>
            </CardHeader>

            <CardContent className="space-y-4">
              <div
                role="progressbar"
                aria-label={progressLabel}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={view.progressPercentage}
                className="h-3 w-full overflow-hidden rounded-full bg-secondary"
              >
                <div
                  className="h-full bg-primary transition-all"
                  style={{ width: `${view.progressPercentage}%` }}
                />
              </div>

              <ul className="space-y-3">
                {view.items.map((item) => {
                  const isCompleted = item.status === ONBOARDING_STEP_STATUSES.COMPLETED;
                  const isSkipped = item.status === ONBOARDING_STEP_STATUSES.SKIPPED;
                  const isBusy = busyStepId === item.stepId || isTogglingDismiss;
                  const skippable = canSkipOnboardingStep({
                    stepId: item.stepId,
                    required: item.required,
                    applicableRoles: [view.role],
                  });

                  return (
                    <li
                      key={item.stepId}
                      className="flex flex-col gap-4 rounded-lg border p-4 sm:flex-row sm:items-start sm:justify-between"
                    >
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-semibold text-foreground">
                            {intl.formatMessage({ id: item.titleKey as MessageId })}
                          </h3>
                          <Badge variant={item.required ? 'default' : 'outline'}>
                            {intl.formatMessage({
                              id: item.required
                                ? 'onboarding.badges.required'
                                : 'onboarding.badges.optional',
                            })}
                          </Badge>
                          <Badge
                            variant={isCompleted ? 'secondary' : isSkipped ? 'outline' : 'outline'}
                          >
                            {intl.formatMessage({ id: STEP_STATUS_LABEL_IDS[item.status] })}
                          </Badge>
                        </div>

                        <p className="text-sm text-muted-foreground">
                          {intl.formatMessage({ id: item.descriptionKey as MessageId })}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button asChild variant="outline" className="min-h-[44px]">
                          <Link to={item.targetRoute}>
                            <span>
                              {intl.formatMessage({ id: 'onboarding.actions.openTarget' })}
                            </span>
                            <IconArrowRight className="h-4 w-4" aria-hidden="true" />
                          </Link>
                        </Button>

                        <Button
                          type="button"
                          disabled={isCompleted || isBusy}
                          onClick={() => void onCompleteStep(item.stepId)}
                          className="min-h-[44px]"
                        >
                          <IconCheck className="h-4 w-4" aria-hidden="true" />
                          <span>{intl.formatMessage({ id: 'onboarding.actions.complete' })}</span>
                        </Button>

                        {skippable ? (
                          <Button
                            type="button"
                            variant="ghost"
                            disabled={isCompleted || isSkipped || isBusy}
                            onClick={() => void onSkipStep(item.stepId)}
                            className="min-h-[44px]"
                          >
                            <IconPlayerSkipForward className="h-4 w-4" aria-hidden="true" />
                            <span>{intl.formatMessage({ id: 'onboarding.actions.skip' })}</span>
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </CardContent>
          </Card>
        </>
      )}
    </section>
  );
}
