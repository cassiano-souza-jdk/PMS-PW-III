import type { IntlShape } from 'react-intl';
import type { MessageId } from '@/shared/i18n';
import type { IsoDateTime } from '@/shared/kernel';
import {
  NOTIFICATION_TEMPORAL_GROUPS,
  type Notification,
  type NotificationCategory,
  type NotificationPriority,
  type NotificationTemporalGroup,
} from '../application/contracts';

export const NOTIFICATION_CONTROL_SELECT_CLASS_NAME =
  'flex min-h-[44px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';

export const NOTIFICATION_CATEGORY_LABEL_IDS: Readonly<Record<NotificationCategory, MessageId>> = {
  TASK: 'notifications.categories.TASK',
  KANBAN: 'notifications.categories.KANBAN',
  IMPEDIMENT: 'notifications.categories.IMPEDIMENT',
  BOTTLENECK: 'notifications.categories.BOTTLENECK',
  FEEDBACK: 'notifications.categories.FEEDBACK',
  ORGANIZATION: 'notifications.categories.ORGANIZATION',
  SYSTEM: 'notifications.categories.SYSTEM',
};

export const NOTIFICATION_PRIORITY_LABEL_IDS: Readonly<Record<NotificationPriority, MessageId>> = {
  LOW: 'notifications.priorities.LOW',
  MEDIUM: 'notifications.priorities.MEDIUM',
  HIGH: 'notifications.priorities.HIGH',
  CRITICAL: 'notifications.priorities.CRITICAL',
};

export const NOTIFICATION_TEMPORAL_GROUP_LABEL_IDS: Readonly<
  Record<NotificationTemporalGroup, MessageId>
> = {
  TODAY: 'notifications.groups.TODAY',
  YESTERDAY: 'notifications.groups.YESTERDAY',
  EARLIER: 'notifications.groups.EARLIER',
};

export const NOTIFICATION_TEMPORAL_GROUP_ORDER: readonly NotificationTemporalGroup[] = [
  NOTIFICATION_TEMPORAL_GROUPS.TODAY,
  NOTIFICATION_TEMPORAL_GROUPS.YESTERDAY,
  NOTIFICATION_TEMPORAL_GROUPS.EARLIER,
];

export interface NotificationTemporalSection {
  readonly group: NotificationTemporalGroup;
  readonly items: readonly Notification[];
}

export function resolveNotificationTitle(titleKey: string, intl: IntlShape): string {
  if (Object.prototype.hasOwnProperty.call(intl.messages, titleKey)) {
    return intl.formatMessage({ id: titleKey as MessageId });
  }
  return titleKey;
}

export function resolveNotificationTemporalGroup(
  createdAt: IsoDateTime,
  referenceDate: Date = new Date(),
): NotificationTemporalGroup {
  const createdDate = new Date(createdAt);
  if (Number.isNaN(createdDate.getTime())) {
    return NOTIFICATION_TEMPORAL_GROUPS.EARLIER;
  }

  const todayMidnight = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate(),
  );
  const createdMidnight = new Date(
    createdDate.getFullYear(),
    createdDate.getMonth(),
    createdDate.getDate(),
  );

  const diffDays = Math.round(
    (todayMidnight.getTime() - createdMidnight.getTime()) / (24 * 60 * 60 * 1000),
  );

  if (diffDays <= 0) {
    return NOTIFICATION_TEMPORAL_GROUPS.TODAY;
  }
  if (diffDays === 1) {
    return NOTIFICATION_TEMPORAL_GROUPS.YESTERDAY;
  }
  return NOTIFICATION_TEMPORAL_GROUPS.EARLIER;
}

export function groupNotificationsByTime(
  items: readonly Notification[],
  referenceDate: Date = new Date(),
): readonly NotificationTemporalSection[] {
  const buckets = new Map<NotificationTemporalGroup, Notification[]>();
  for (const group of NOTIFICATION_TEMPORAL_GROUP_ORDER) {
    buckets.set(group, []);
  }

  for (const item of items) {
    const group = resolveNotificationTemporalGroup(item.createdAt, referenceDate);
    buckets.get(group)?.push(item);
  }

  return NOTIFICATION_TEMPORAL_GROUP_ORDER.map((group) => ({
    group,
    items: buckets.get(group) ?? [],
  })).filter((section) => section.items.length > 0);
}
