import { lazy } from 'react';
import { RouteSuspense } from './route-suspense';

const FoundationHomePage = lazy(() => import('./pages/foundation-home-page'));
const NotFoundPage = lazy(() => import('./pages/not-found-page'));
const LoginPage = lazy(() => import('./pages/login-page'));
const RegisterPage = lazy(() => import('./pages/register-page'));
const RecoverPasswordPage = lazy(() => import('./pages/recover-password-page'));
const DemoPage = lazy(() => import('./pages/demo-page'));
const ProfilePage = lazy(() => import('./pages/profile-page'));
const OrganizationsPage = lazy(() => import('./pages/organizations-page'));
const OrganizationSettingsPage = lazy(() => import('./pages/organization-settings-page'));
const InvitationsPage = lazy(() => import('./pages/invitations-page'));
const AcceptInvitationPage = lazy(() => import('./pages/accept-invitation-page'));
const TeamsPage = lazy(() => import('./pages/teams-page'));
const ProjectsPage = lazy(() => import('./pages/projects-page'));
const ProjectBoardPage = lazy(() => import('./pages/project-board-page'));
const ProjectTasksPage = lazy(() => import('./pages/project-tasks-page'));
const TaskDetailPage = lazy(() => import('./pages/task-detail-page'));
const FocusPage = lazy(() => import('./pages/focus-page'));
const BottlenecksPage = lazy(() => import('./pages/bottlenecks-page'));
const FeedbackPage = lazy(() => import('./pages/feedback-page'));
const FeedbackDetailPage = lazy(() => import('./pages/feedback-detail-page'));
const FeedbackGovernancePage = lazy(() => import('./pages/feedback-governance-page'));
const AnalyticsPage = lazy(() => import('./pages/analytics-page'));
const ReportsPage = lazy(() => import('./pages/reports-page'));
const NotificationsPage = lazy(() => import('./pages/notifications-page'));
const NotificationPreferencesPage = lazy(() => import('./pages/notification-preferences-page'));
const AuditPage = lazy(() => import('./pages/audit-page'));
const SearchPage = lazy(() => import('./pages/search-page'));
const PermissionsPage = lazy(() => import('./pages/permissions-page'));
const BackupsPage = lazy(() => import('./pages/backups-page'));
const TrashPage = lazy(() => import('./pages/trash-page'));
const OnboardingPage = lazy(() => import('./pages/onboarding-page'));
const HelpPage = lazy(() => import('./pages/help-page'));
const MonitoringPage = lazy(() => import('./pages/monitoring-page'));

export function LazyFoundationHomePage() {
  return (
    <RouteSuspense>
      <FoundationHomePage />
    </RouteSuspense>
  );
}

export function LazyNotFoundPage() {
  return (
    <RouteSuspense>
      <NotFoundPage />
    </RouteSuspense>
  );
}

export function LazyLoginPage() {
  return (
    <RouteSuspense>
      <LoginPage />
    </RouteSuspense>
  );
}

export function LazyRegisterPage() {
  return (
    <RouteSuspense>
      <RegisterPage />
    </RouteSuspense>
  );
}

export function LazyRecoverPasswordPage() {
  return (
    <RouteSuspense>
      <RecoverPasswordPage />
    </RouteSuspense>
  );
}

export function LazyDemoPage() {
  return (
    <RouteSuspense>
      <DemoPage />
    </RouteSuspense>
  );
}

export function LazyProfilePage() {
  return (
    <RouteSuspense>
      <ProfilePage />
    </RouteSuspense>
  );
}

export function LazyOrganizationsPage() {
  return (
    <RouteSuspense>
      <OrganizationsPage />
    </RouteSuspense>
  );
}

export function LazyOrganizationSettingsPage() {
  return (
    <RouteSuspense>
      <OrganizationSettingsPage />
    </RouteSuspense>
  );
}

export function LazyInvitationsPage() {
  return (
    <RouteSuspense>
      <InvitationsPage />
    </RouteSuspense>
  );
}

export function LazyAcceptInvitationPage() {
  return (
    <RouteSuspense>
      <AcceptInvitationPage />
    </RouteSuspense>
  );
}

export function LazyTeamsPage() {
  return (
    <RouteSuspense>
      <TeamsPage />
    </RouteSuspense>
  );
}

export function LazyProjectsPage() {
  return (
    <RouteSuspense>
      <ProjectsPage />
    </RouteSuspense>
  );
}

export function LazyProjectBoardPage() {
  return (
    <RouteSuspense>
      <ProjectBoardPage />
    </RouteSuspense>
  );
}

export function LazyProjectTasksPage() {
  return (
    <RouteSuspense>
      <ProjectTasksPage />
    </RouteSuspense>
  );
}

export function LazyTaskDetailPage() {
  return (
    <RouteSuspense>
      <TaskDetailPage />
    </RouteSuspense>
  );
}

export function LazyFocusPage() {
  return (
    <RouteSuspense>
      <FocusPage />
    </RouteSuspense>
  );
}

export function LazyBottlenecksPage() {
  return (
    <RouteSuspense>
      <BottlenecksPage />
    </RouteSuspense>
  );
}

export function LazyFeedbackPage() {
  return (
    <RouteSuspense>
      <FeedbackPage />
    </RouteSuspense>
  );
}

export function LazyFeedbackDetailPage() {
  return (
    <RouteSuspense>
      <FeedbackDetailPage />
    </RouteSuspense>
  );
}

export function LazyFeedbackGovernancePage() {
  return (
    <RouteSuspense>
      <FeedbackGovernancePage />
    </RouteSuspense>
  );
}

export function LazyAnalyticsPage() {
  return (
    <RouteSuspense>
      <AnalyticsPage />
    </RouteSuspense>
  );
}

export function LazyReportsPage() {
  return (
    <RouteSuspense>
      <ReportsPage />
    </RouteSuspense>
  );
}

export function LazyNotificationsPage() {
  return (
    <RouteSuspense>
      <NotificationsPage />
    </RouteSuspense>
  );
}

export function LazyNotificationPreferencesPage() {
  return (
    <RouteSuspense>
      <NotificationPreferencesPage />
    </RouteSuspense>
  );
}

export function LazyAuditPage() {
  return (
    <RouteSuspense>
      <AuditPage />
    </RouteSuspense>
  );
}

export function LazySearchPage() {
  return (
    <RouteSuspense>
      <SearchPage />
    </RouteSuspense>
  );
}

export function LazyPermissionsPage() {
  return (
    <RouteSuspense>
      <PermissionsPage />
    </RouteSuspense>
  );
}

export function LazyBackupsPage() {
  return (
    <RouteSuspense>
      <BackupsPage />
    </RouteSuspense>
  );
}

export function LazyTrashPage() {
  return (
    <RouteSuspense>
      <TrashPage />
    </RouteSuspense>
  );
}

export function LazyOnboardingPage() {
  return (
    <RouteSuspense>
      <OnboardingPage />
    </RouteSuspense>
  );
}

export function LazyHelpPage() {
  return (
    <RouteSuspense>
      <HelpPage />
    </RouteSuspense>
  );
}

export function LazyMonitoringPage() {
  return (
    <RouteSuspense>
      <MonitoringPage />
    </RouteSuspense>
  );
}
