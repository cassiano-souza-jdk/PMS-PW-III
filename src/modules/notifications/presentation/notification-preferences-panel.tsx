import { IconArrowLeft, IconDeviceFloppy, IconSettings } from '@tabler/icons-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useIntl } from 'react-intl';
import { Link } from 'react-router';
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
  NOTIFICATION_CATEGORY_LIST,
  type NotificationCategory,
  type NotificationPanelFeedback,
  type NotificationPreferenceView,
  type UpdateNotificationPreferencesInput,
} from '../application/contracts';
import { NOTIFICATION_CATEGORY_LABEL_IDS } from './notifications-ui-helpers';

export interface NotificationPreferencesPanelProps {
  readonly organizationName: string;
  readonly isDemoOrganization?: boolean;
  readonly canManagePreferences: boolean;
  readonly preferenceView: NotificationPreferenceView | null;
  readonly isLoading: boolean;
  readonly isSaving: boolean;
  readonly feedback?: NotificationPanelFeedback | null;
  readonly announcement?: string;
  readonly focusHeadingTrigger?: string;
  readonly onSave: (input: UpdateNotificationPreferencesInput) => Promise<void>;
}

interface PreferencesDraft {
  readonly sourceUpdatedAt: string | null;
  readonly inAppEnabled: boolean;
  readonly simulatedEmailEnabled: boolean;
  readonly enabledCategories: readonly NotificationCategory[];
}

export function NotificationPreferencesPanel({
  organizationName,
  isDemoOrganization = false,
  canManagePreferences,
  preferenceView,
  isLoading,
  isSaving,
  feedback = null,
  announcement = '',
  focusHeadingTrigger,
  onSave,
}: NotificationPreferencesPanelProps) {
  const intl = useIntl();
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  const [draft, setDraft] = useState<PreferencesDraft>(() => ({
    sourceUpdatedAt: preferenceView?.updatedAt ?? null,
    inAppEnabled: preferenceView?.inAppEnabled ?? true,
    simulatedEmailEnabled: preferenceView?.simulatedEmailEnabled ?? false,
    enabledCategories: preferenceView?.enabledCategories ?? NOTIFICATION_CATEGORY_LIST,
  }));

  useEffect(() => {
    if (focusHeadingTrigger !== undefined) {
      headingRef.current?.focus();
    }
  }, [focusHeadingTrigger]);

  const activeDraft: PreferencesDraft =
    preferenceView !== null && draft.sourceUpdatedAt !== preferenceView.updatedAt
      ? {
          sourceUpdatedAt: preferenceView.updatedAt,
          inAppEnabled: preferenceView.inAppEnabled,
          simulatedEmailEnabled: preferenceView.simulatedEmailEnabled,
          enabledCategories: preferenceView.enabledCategories,
        }
      : draft;

  const handleToggleCategory = (category: NotificationCategory, checked: boolean) => {
    const nextCategories = checked
      ? [...new Set([...activeDraft.enabledCategories, category])]
      : activeDraft.enabledCategories.filter((item) => item !== category);

    setDraft({
      ...activeDraft,
      sourceUpdatedAt: preferenceView?.updatedAt ?? activeDraft.sourceUpdatedAt,
      enabledCategories: nextCategories,
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await onSave({
      inAppEnabled: activeDraft.inAppEnabled,
      simulatedEmailEnabled: activeDraft.simulatedEmailEnabled,
      enabledCategories: activeDraft.enabledCategories,
    });
  };

  return (
    <section
      aria-labelledby="notification-preferences-heading"
      className="mx-auto w-full max-w-3xl space-y-6"
    >
      <div
        role="status"
        aria-live="polite"
        aria-label={intl.formatMessage({ id: 'notifications.liveRegionLabel' })}
        className="sr-only"
      >
        {announcement}
      </div>

      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <IconSettings className="h-6 w-6 text-primary" aria-hidden="true" />
          <h1
            ref={headingRef}
            id="notification-preferences-heading"
            tabIndex={-1}
            className="text-3xl font-bold tracking-tight text-foreground focus:outline-none sm:text-4xl"
          >
            {intl.formatMessage({ id: 'notifications.preferences.title' })}
          </h1>
          <Badge variant="secondary">{organizationName}</Badge>
          {isDemoOrganization ? (
            <Badge variant="demo">{intl.formatMessage({ id: 'demoBanner.badge' })}</Badge>
          ) : null}
        </div>
        <p className="text-base text-muted-foreground">
          {intl.formatMessage({ id: 'notifications.preferences.subtitle' })}
        </p>
        <div>
          <Button asChild variant="outline" className="min-h-[44px] gap-2">
            <Link to="/notifications">
              <IconArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>{intl.formatMessage({ id: 'notifications.actions.backToList' })}</span>
            </Link>
          </Button>
        </div>
      </header>

      {!canManagePreferences ? (
        <Alert variant="warning" role="alert">
          <AlertDescription>
            {intl.formatMessage({ id: 'notifications.preferences.noPermission' })}
          </AlertDescription>
        </Alert>
      ) : isLoading && preferenceView === null ? (
        <p role="status" className="text-sm text-muted-foreground">
          {intl.formatMessage({ id: 'app.loading' })}
        </p>
      ) : (
        <>
          {feedback !== null ? (
            <Alert
              variant={
                feedback.type === 'destructive'
                  ? 'destructive'
                  : feedback.type === 'warning'
                    ? 'warning'
                    : feedback.type === 'info'
                      ? 'info'
                      : 'success'
              }
              role={feedback.type === 'destructive' ? 'alert' : 'status'}
            >
              <AlertDescription>{feedback.message}</AlertDescription>
            </Alert>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>{intl.formatMessage({ id: 'notifications.preferences.title' })}</CardTitle>
              <CardDescription>
                {intl.formatMessage({ id: 'notifications.preferences.subtitle' })}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={(event) => void handleSubmit(event)} className="space-y-6">
                <div className="space-y-4">
                  <div className="rounded-md border p-4 space-y-1.5">
                    <label
                      htmlFor="pref-in-app-enabled"
                      className="flex min-h-[44px] cursor-pointer items-center gap-3 text-sm font-semibold text-foreground"
                    >
                      <input
                        id="pref-in-app-enabled"
                        type="checkbox"
                        checked={activeDraft.inAppEnabled}
                        aria-describedby="pref-in-app-hint"
                        disabled={isSaving}
                        onChange={(event) =>
                          setDraft({
                            ...activeDraft,
                            sourceUpdatedAt:
                              preferenceView?.updatedAt ?? activeDraft.sourceUpdatedAt,
                            inAppEnabled: event.target.checked,
                          })
                        }
                        className="h-4 w-4 rounded border-input text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                      />
                      <span>
                        {intl.formatMessage({ id: 'notifications.preferences.inAppLabel' })}
                      </span>
                    </label>
                    <p id="pref-in-app-hint" className="pl-7 text-xs text-muted-foreground">
                      {intl.formatMessage({ id: 'notifications.preferences.inAppHint' })}
                    </p>
                  </div>

                  <div className="rounded-md border p-4 space-y-3">
                    <label
                      htmlFor="pref-simulated-email-enabled"
                      className="flex min-h-[44px] cursor-pointer items-center gap-3 text-sm font-semibold text-foreground"
                    >
                      <input
                        id="pref-simulated-email-enabled"
                        type="checkbox"
                        checked={activeDraft.simulatedEmailEnabled}
                        aria-describedby="pref-simulated-email-notice"
                        disabled={isSaving}
                        onChange={(event) =>
                          setDraft({
                            ...activeDraft,
                            sourceUpdatedAt:
                              preferenceView?.updatedAt ?? activeDraft.sourceUpdatedAt,
                            simulatedEmailEnabled: event.target.checked,
                          })
                        }
                        className="h-4 w-4 rounded border-input text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                      />
                      <span>
                        {intl.formatMessage({
                          id: 'notifications.preferences.simulatedEmailLabel',
                        })}
                      </span>
                    </label>
                    <Alert id="pref-simulated-email-notice" variant="info">
                      <AlertDescription>
                        {intl.formatMessage({
                          id: 'notifications.preferences.simulatedEmailNotice',
                        })}
                      </AlertDescription>
                    </Alert>
                  </div>
                </div>

                <fieldset className="space-y-3 rounded-md border p-4">
                  <legend className="px-1 text-sm font-semibold text-foreground">
                    {intl.formatMessage({ id: 'notifications.preferences.categoriesTitle' })}
                  </legend>
                  <p className="text-xs text-muted-foreground">
                    {intl.formatMessage({ id: 'notifications.preferences.categoriesDescription' })}
                  </p>

                  <div className="grid gap-2 sm:grid-cols-2">
                    {NOTIFICATION_CATEGORY_LIST.map((category) => {
                      const isChecked = activeDraft.enabledCategories.includes(category);
                      const checkboxId = `pref-category-${category}`;
                      return (
                        <label
                          key={category}
                          htmlFor={checkboxId}
                          className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-md border px-3 py-2 text-sm text-foreground hover:bg-muted/40"
                        >
                          <input
                            id={checkboxId}
                            type="checkbox"
                            checked={isChecked}
                            disabled={isSaving}
                            onChange={(event) =>
                              handleToggleCategory(category, event.target.checked)
                            }
                            className="h-4 w-4 rounded border-input text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                          />
                          <span>
                            {intl.formatMessage({ id: NOTIFICATION_CATEGORY_LABEL_IDS[category] })}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>

                <div className="flex justify-end">
                  <Button type="submit" disabled={isSaving} className="min-h-[44px] gap-2">
                    <IconDeviceFloppy className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {intl.formatMessage({
                        id: isSaving
                          ? 'notifications.preferences.saving'
                          : 'notifications.preferences.saveAction',
                      })}
                    </span>
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </>
      )}
    </section>
  );
}
