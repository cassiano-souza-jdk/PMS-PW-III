import { createBrowserRouter, type RouteObject } from 'react-router';
import { AppShell } from '@/app/layout/app-shell';
import {
  LazyAcceptInvitationPage,
  LazyAnalyticsPage,
  LazyAuditPage,
  LazyBackupsPage,
  LazyBottlenecksPage,
  LazyDemoPage,
  LazyFeedbackDetailPage,
  LazyFeedbackGovernancePage,
  LazyFeedbackPage,
  LazyFocusPage,
  LazyFoundationHomePage,
  LazyHelpPage,
  LazyInvitationsPage,
  LazyLoginPage,
  LazyMonitoringPage,
  LazyNotFoundPage,
  LazyNotificationPreferencesPage,
  LazyNotificationsPage,
  LazyOnboardingPage,
  LazyOrganizationSettingsPage,
  LazyOrganizationsPage,
  LazyPermissionsPage,
  LazyProfilePage,
  LazyProjectBoardPage,
  LazyProjectTasksPage,
  LazyProjectsPage,
  LazyRecoverPasswordPage,
  LazyRegisterPage,
  LazyReportsPage,
  LazySearchPage,
  LazyTaskDetailPage,
  LazyTeamsPage,
  LazyTrashPage,
} from './lazy-pages';
import { RequireAuth } from './require-auth';

export const appRoutes: RouteObject[] = [
  {
    path: '/',
    element: <AppShell />,
    children: [
      {
        index: true,
        element: <LazyFoundationHomePage />,
      },
      {
        path: 'login',
        element: <LazyLoginPage />,
      },
      {
        path: 'register',
        element: <LazyRegisterPage />,
      },
      {
        path: 'recover-password',
        element: <LazyRecoverPasswordPage />,
      },
      {
        path: 'demo',
        element: <LazyDemoPage />,
      },
      {
        element: <RequireAuth />,
        children: [
          {
            path: 'organizations',
            element: <LazyOrganizationsPage />,
          },
          {
            path: 'teams',
            element: <LazyTeamsPage />,
          },
          {
            path: 'projects',
            element: <LazyProjectsPage />,
          },
          {
            path: 'projects/:projectId/board',
            element: <LazyProjectBoardPage />,
          },
          {
            path: 'projects/:projectId/tasks',
            element: <LazyProjectTasksPage />,
          },
          {
            path: 'projects/:projectId/tasks/:taskId',
            element: <LazyTaskDetailPage />,
          },
          {
            path: 'focus',
            element: <LazyFocusPage />,
          },
          {
            path: 'bottlenecks',
            element: <LazyBottlenecksPage />,
          },
          {
            path: 'projects/:projectId/bottlenecks',
            element: <LazyBottlenecksPage />,
          },
          {
            path: 'feedback',
            element: <LazyFeedbackPage />,
          },
          {
            path: 'feedback/governance',
            element: <LazyFeedbackGovernancePage />,
          },
          {
            path: 'feedback/:feedbackId',
            element: <LazyFeedbackDetailPage />,
          },
          {
            path: 'analytics',
            element: <LazyAnalyticsPage />,
          },
          {
            path: 'projects/:projectId/analytics',
            element: <LazyAnalyticsPage />,
          },
          {
            path: 'reports',
            element: <LazyReportsPage />,
          },
          {
            path: 'notifications',
            element: <LazyNotificationsPage />,
          },
          {
            path: 'notifications/preferences',
            element: <LazyNotificationPreferencesPage />,
          },
          {
            path: 'audit',
            element: <LazyAuditPage />,
          },
          {
            path: 'projects/:projectId/audit',
            element: <LazyAuditPage />,
          },
          {
            path: 'search',
            element: <LazySearchPage />,
          },
          {
            path: 'invitations',
            element: <LazyInvitationsPage />,
          },
          {
            path: 'invitations/accept',
            element: <LazyAcceptInvitationPage />,
          },
          {
            path: 'permissions',
            element: <LazyPermissionsPage />,
          },
          {
            path: 'profile',
            element: <LazyProfilePage />,
          },
          {
            path: 'settings',
            element: <LazyOrganizationSettingsPage />,
          },
          {
            path: 'backups',
            element: <LazyBackupsPage />,
          },
          {
            path: 'trash',
            element: <LazyTrashPage />,
          },
          {
            path: 'onboarding',
            element: <LazyOnboardingPage />,
          },
          {
            path: 'help',
            element: <LazyHelpPage />,
          },
          {
            path: 'monitoring',
            element: <LazyMonitoringPage />,
          },
        ],
      },
      {
        path: '*',
        element: <LazyNotFoundPage />,
      },
    ],
  },
];

export function createAppRouter() {
  return createBrowserRouter(appRoutes);
}

export type AppRouterInstance = ReturnType<typeof createAppRouter>;
