import { useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import { useComposition } from '@/app/composition';
import { useAuth, useOrganization } from '@/app/providers';
import {
  toOnboardingChecklistView,
  type OnboardingPanelFeedback,
  type OnboardingStateView,
} from '@/modules/onboarding';
import { OnboardingChecklistPanel } from '@/modules/onboarding/presentation';
import { APP_ERROR_CODES, isAppError } from '@/shared/errors';
import { getErrorMessageId } from '@/shared/i18n';
import { TaskPageStatusView } from './task-page-status-view';

interface LoadedOnboardingState {
  readonly contextKey: string | null;
  readonly state: OnboardingStateView | null;
}

export function OnboardingPage() {
  const intl = useIntl();
  const { services } = useComposition();
  const { user } = useAuth();
  const { activeOrganization } = useOrganization();

  const [loaded, setLoaded] = useState<LoadedOnboardingState>({
    contextKey: null,
    state: null,
  });
  const [busyStepId, setBusyStepId] = useState<string | null>(null);
  const [isTogglingDismiss, setIsTogglingDismiss] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<OnboardingPanelFeedback | null>(null);
  const [announcement, setAnnouncement] = useState<string>('');

  const contextKey =
    user !== null && activeOrganization !== null ? `${user.id}:${activeOrganization.id}` : null;

  useEffect(() => {
    if (user === null || activeOrganization === null || contextKey === null) {
      return;
    }

    let isActive = true;
    const actorUserId = user.id;
    const targetOrgId = activeOrganization.id;
    const targetKey = contextKey;

    async function load() {
      try {
        const nextState = await services.onboarding.getOnboardingState(actorUserId, targetOrgId);
        if (!isActive) {
          return;
        }
        setLoaded({
          contextKey: targetKey,
          state: nextState,
        });
      } catch (error) {
        if (!isActive) {
          return;
        }
        setLoaded({
          contextKey: targetKey,
          state: null,
        });
        const messageId = isAppError(error)
          ? getErrorMessageId(error.code)
          : 'errors.UNEXPECTED_ERROR';
        setFeedback({
          type: 'destructive',
          message: intl.formatMessage({ id: messageId }),
        });
      }
    }

    void load();

    return () => {
      isActive = false;
    };
  }, [activeOrganization, contextKey, intl, services.onboarding, user]);

  useEffect(() => {
    const shortName = intl.formatMessage({ id: 'app.shortName' });
    if (activeOrganization === null) {
      document.title = `${intl.formatMessage({ id: 'organizations.title' })} | ${shortName}`;
      return;
    }
    document.title = intl.formatMessage({ id: 'onboarding.pageTitle' });
  }, [activeOrganization, intl]);

  if (user === null) {
    return null;
  }

  if (activeOrganization === null) {
    return (
      <TaskPageStatusView
        kind="no-org"
        headingId="onboarding-no-org-heading"
        headingText={intl.formatMessage({ id: 'onboarding.emptyOrgTitle' })}
      />
    );
  }

  const isCurrentContext = contextKey !== null && loaded.contextKey === contextKey;
  const isLoading = contextKey !== null && !isCurrentContext;
  const view =
    isCurrentContext && loaded.state !== null ? toOnboardingChecklistView(loaded.state) : null;

  const handleCompleteStep = async (stepId: string) => {
    if (contextKey === null) {
      return;
    }
    setFeedback(null);
    setBusyStepId(stepId);
    try {
      const updated = await services.onboarding.completeStep(user.id, activeOrganization.id, {
        stepId,
      });
      setLoaded({ contextKey, state: updated });
      const message = intl.formatMessage({ id: 'onboarding.feedback.stepCompleted' });
      setFeedback({ type: 'success', message });
      setAnnouncement(message);
    } catch (error) {
      const messageId = isAppError(error)
        ? getErrorMessageId(error.code)
        : 'errors.UNEXPECTED_ERROR';
      setFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: messageId }),
      });
    } finally {
      setBusyStepId(null);
    }
  };

  const handleSkipStep = async (stepId: string) => {
    if (contextKey === null) {
      return;
    }
    setFeedback(null);
    setBusyStepId(stepId);
    try {
      const updated = await services.onboarding.skipStep(user.id, activeOrganization.id, {
        stepId,
      });
      setLoaded({ contextKey, state: updated });
      const message = intl.formatMessage({ id: 'onboarding.feedback.stepSkipped' });
      setFeedback({ type: 'success', message });
      setAnnouncement(message);
    } catch (error) {
      if (isAppError(error) && error.code === APP_ERROR_CODES.CONFLICT) {
        setFeedback({
          type: 'warning',
          message: intl.formatMessage({ id: 'onboarding.feedback.mandatorySkipBlocked' }),
          errorCode: error.code,
        });
        return;
      }
      const messageId = isAppError(error)
        ? getErrorMessageId(error.code)
        : 'errors.UNEXPECTED_ERROR';
      setFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: messageId }),
      });
    } finally {
      setBusyStepId(null);
    }
  };

  const handleDismissOnboarding = async () => {
    if (contextKey === null) {
      return;
    }
    setFeedback(null);
    setIsTogglingDismiss(true);
    try {
      const updated = await services.onboarding.dismissOnboarding(user.id, activeOrganization.id);
      setLoaded({ contextKey, state: updated });
      const message = intl.formatMessage({ id: 'onboarding.feedback.dismissed' });
      setFeedback({ type: 'info', message });
      setAnnouncement(message);
    } catch (error) {
      const messageId = isAppError(error)
        ? getErrorMessageId(error.code)
        : 'errors.UNEXPECTED_ERROR';
      setFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: messageId }),
      });
    } finally {
      setIsTogglingDismiss(false);
    }
  };

  const handleReopenOnboarding = async () => {
    if (contextKey === null) {
      return;
    }
    setFeedback(null);
    setIsTogglingDismiss(true);
    try {
      const updated = await services.onboarding.reopenOnboarding(user.id, activeOrganization.id);
      setLoaded({ contextKey, state: updated });
      const message = intl.formatMessage({ id: 'onboarding.feedback.reopened' });
      setFeedback({ type: 'success', message });
      setAnnouncement(message);
    } catch (error) {
      const messageId = isAppError(error)
        ? getErrorMessageId(error.code)
        : 'errors.UNEXPECTED_ERROR';
      setFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: messageId }),
      });
    } finally {
      setIsTogglingDismiss(false);
    }
  };

  return (
    <OnboardingChecklistPanel
      organizationName={activeOrganization.name}
      view={view}
      isLoading={isLoading}
      busyStepId={busyStepId}
      isTogglingDismiss={isTogglingDismiss}
      feedback={feedback}
      announcement={announcement}
      focusHeadingTrigger={`${user.id}:${activeOrganization.id}`}
      onCompleteStep={handleCompleteStep}
      onSkipStep={handleSkipStep}
      onDismissOnboarding={handleDismissOnboarding}
      onReopenOnboarding={handleReopenOnboarding}
    />
  );
}

export default OnboardingPage;
