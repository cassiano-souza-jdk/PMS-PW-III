import { useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import { useComposition } from '@/app/composition';
import { useAuth, useOrganization, usePermission } from '@/app/providers';
import { PERMISSION_CODES } from '@/modules/authorization';
import type {
  NotificationPanelFeedback,
  NotificationPreferenceView,
  UpdateNotificationPreferencesInput,
} from '@/modules/notifications';
import { NotificationPreferencesPanel } from '@/modules/notifications/presentation';
import { resolveTaskPageErrorMessageId } from './task-page-helpers';
import { TaskPageStatusView } from './task-page-status-view';

interface LoadedPreferencesState {
  readonly contextKey: string | null;
  readonly preferenceView: NotificationPreferenceView | null;
}

const INITIAL_PREFERENCES_STATE: LoadedPreferencesState = {
  contextKey: null,
  preferenceView: null,
};

export function NotificationPreferencesPage() {
  const intl = useIntl();
  const { services } = useComposition();
  const { user } = useAuth();
  const { activeOrganization } = useOrganization();
  const { can } = usePermission();

  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<NotificationPanelFeedback | null>(null);
  const [announcement, setAnnouncement] = useState<string>('');
  const [state, setState] = useState<LoadedPreferencesState>(INITIAL_PREFERENCES_STATE);

  const canManagePreferences =
    user !== null &&
    activeOrganization !== null &&
    can(PERMISSION_CODES.NOTIFICATION_PREFERENCES_MANAGE, {
      kind: 'NOTIFICATION',
      ownerUserId: user.id,
    });

  const contextKey =
    user !== null && activeOrganization !== null ? `${user.id}:${activeOrganization.id}` : null;

  useEffect(() => {
    if (
      user === null ||
      activeOrganization === null ||
      contextKey === null ||
      !canManagePreferences
    ) {
      return;
    }

    let isActive = true;
    const targetUserId = user.id;
    const targetOrgId = activeOrganization.id;
    const targetKey = contextKey;

    async function load() {
      try {
        const preferenceView = await services.notifications.getPreferences(
          targetUserId,
          targetOrgId,
        );
        if (!isActive) {
          return;
        }
        setState({
          contextKey: targetKey,
          preferenceView,
        });
      } catch (error) {
        if (!isActive) {
          return;
        }
        setState({
          contextKey: targetKey,
          preferenceView: null,
        });
        setFeedback({
          type: 'destructive',
          message: intl.formatMessage({ id: resolveTaskPageErrorMessageId(error) }),
        });
      }
    }

    void load();

    return () => {
      isActive = false;
    };
  }, [activeOrganization, canManagePreferences, contextKey, intl, services.notifications, user]);

  useEffect(() => {
    const shortName = intl.formatMessage({ id: 'app.shortName' });
    if (activeOrganization === null) {
      document.title = `${intl.formatMessage({ id: 'organizations.title' })} | ${shortName}`;
      return;
    }
    document.title = intl.formatMessage({ id: 'notifications.preferences.pageTitle' });
  }, [activeOrganization, intl]);

  if (user === null) {
    return null;
  }

  if (activeOrganization === null) {
    return (
      <TaskPageStatusView
        kind="no-org"
        headingId="notification-preferences-no-org-heading"
        headingText=""
      />
    );
  }

  const isCurrentContext = contextKey !== null && state.contextKey === contextKey;
  const isLoading = canManagePreferences && contextKey !== null && !isCurrentContext;
  const preferenceView = isCurrentContext ? state.preferenceView : null;

  const handleSave = async (input: UpdateNotificationPreferencesInput) => {
    if (contextKey === null) {
      return;
    }
    setFeedback(null);
    setIsSaving(true);
    try {
      const saved = await services.notifications.updatePreferences(
        user.id,
        activeOrganization.id,
        input,
      );
      setState({
        contextKey,
        preferenceView: {
          id: saved.id,
          organizationId: saved.organizationId,
          userId: saved.userId,
          enabledCategories: saved.enabledCategories,
          inAppEnabled: saved.inAppEnabled,
          simulatedEmailEnabled: saved.simulatedEmailEnabled,
          updatedAt: saved.updatedAt,
          isDefault: false,
        },
      });
      const message = intl.formatMessage({ id: 'notifications.preferences.saveSuccess' });
      setFeedback({ type: 'success', message });
      setAnnouncement(message);
    } catch (error) {
      setFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: resolveTaskPageErrorMessageId(error) }),
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <NotificationPreferencesPanel
      organizationName={activeOrganization.name}
      isDemoOrganization={activeOrganization.isDemo}
      canManagePreferences={canManagePreferences}
      preferenceView={preferenceView}
      isLoading={isLoading}
      isSaving={isSaving}
      feedback={feedback}
      announcement={announcement}
      focusHeadingTrigger={`${user.id}:${activeOrganization.id}`}
      onSave={handleSave}
    />
  );
}

export default NotificationPreferencesPage;
