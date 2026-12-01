import { AnalyticsService } from '@/modules/analytics';
import { AuditService } from '@/modules/audit';
import {
  AuthService,
  type EphemeralSessionPointerPort,
  type PasswordVerifierPort,
} from '@/modules/authentication';
import { WebCryptoSimulatedPasswordVerifier } from '@/modules/authentication/infrastructure/security/web-crypto-password-verifier';
import {
  BrowserEphemeralSessionPointer,
  InMemoryEphemeralSessionPointer,
} from '@/modules/authentication/infrastructure/session/ephemeral-session-pointer';
import { AuthorizationManagementService } from '@/modules/authorization';
import { BackupService } from '@/modules/backups';
import { BottleneckService } from '@/modules/bottlenecks';
import { DependencyService } from '@/modules/dependencies';
import { FeedbackService } from '@/modules/feedback';
import { FocusService } from '@/modules/focus';
import { HelpService } from '@/modules/help';
import { ImpedimentService } from '@/modules/impediments';
import { InvitationService } from '@/modules/invitations';
import { KanbanService } from '@/modules/kanban';
import {
  MONITORING_DATABASE_NAME,
  MonitoringService,
  type TechnicalLogRepositoryPort,
} from '@/modules/monitoring';
import {
  createMonitoringDatabase,
  type CreateMonitoringDatabaseOptions,
  type MonitoringDatabase,
} from '@/modules/monitoring/infrastructure/persistence/monitoring-database';
import { DexieTechnicalLogRepository } from '@/modules/monitoring/infrastructure/repositories/dexie-technical-log.repository';
import { NotificationService } from '@/modules/notifications';
import { OnboardingService } from '@/modules/onboarding';
import { OrganizationService } from '@/modules/organizations';
import { ProjectService } from '@/modules/projects';
import { ReportService } from '@/modules/reports';
import { SearchService } from '@/modules/search';
import { SettingsService } from '@/modules/settings';
import { TaskService } from '@/modules/tasks';
import { TeamService } from '@/modules/teams';
import { TrashService } from '@/modules/trash';
import { UserService } from '@/modules/users';
import { env as defaultEnv, type AppEnv } from '@/shared/config';
import {
  SimulationScenarioController,
  createHttpClient,
  type CreateHttpClientOptions,
  type HttpClient,
} from '@/shared/http';
import {
  MEMBERSHIP_STATUSES,
  asIsoDateTime,
  type AttachmentBlobStorePort,
  type IsoDateTime,
  type OrganizationId,
  type TransactionPort,
  type UserId,
} from '@/shared/kernel';
import { createConsoleLogSink, createLogger, type LogSink, type Logger } from '@/shared/logging';
import {
  DexieAttachmentBlobStore,
  DexieTransactionAdapter,
  PostCommitDomainEventBus,
  createPmsDatabase,
  type CreatePmsDatabaseOptions,
  type PmsDatabase,
} from '@/shared/persistence';
import { createAnalyticsPortsAdapter } from './analytics-ports-adapter';
import { createAuditContextAdapter } from './audit-ports-adapter';
import {
  createAuthorizationAuditWriterAdapter,
  createAuthorizationContextLookupAdapter,
} from './authorization-ports-adapter';
import { createBackupsPortsAdapter } from './backups-ports-adapter';
import { ensureDemoOrganizationSeeded, type DemoOrganizationSeedResult } from './demo-seed';
import { createFeedbackContextAdapter } from './feedback-ports-adapter';
import { createHelpPortsAdapter } from './help-ports-adapter';
import {
  createCompositeMonitoringLogSink,
  createMonitoringPortsAdapter,
  type MonitoringPortsAdapterOptions,
} from './monitoring-ports-adapter';
import { createNotificationsContextAdapter } from './notifications-ports-adapter';
import { createOnboardingPortsAdapter } from './onboarding-ports-adapter';
import {
  createProjectBoardInitializerAdapter,
  createProjectTeamLookupAdapter,
} from './project-ports-adapter';
import { createRepositoriesRegistry, type AppRepositoriesRegistry } from './repositories-registry';
import { createSearchContextAdapter } from './search-ports-adapter';
import { createSettingsPortsAdapter } from './settings-ports-adapter';
import {
  createDependencyWorkContextAdapter,
  createImpedimentWorkContextAdapter,
  createTaskProjectContextAdapter,
} from './task-ports-adapter';
import { createTrashPortsAdapter } from './trash-ports-adapter';
import {
  createBottleneckWorkContextAdapter,
  createFocusWorkContextAdapter,
} from './work-intelligence-ports-adapter';

export interface AppServicesRegistry {
  readonly auth: AuthService;
  readonly users: UserService;
  readonly organizations: OrganizationService;
  readonly invitations: InvitationService;
  readonly teams: TeamService;
  readonly projects: ProjectService;
  readonly kanban: KanbanService;
  readonly tasks: TaskService;
  readonly dependencies: DependencyService;
  readonly impediments: ImpedimentService;
  readonly focus: FocusService;
  readonly bottlenecks: BottleneckService;
  readonly feedback: FeedbackService;
  readonly analytics: AnalyticsService;
  readonly reports: ReportService;
  readonly notifications: NotificationService;
  readonly audit: AuditService;
  readonly search: SearchService;
  readonly backups: BackupService;
  readonly trash: TrashService;
  readonly settings: SettingsService;
  readonly onboarding: OnboardingService;
  readonly help: HelpService;
  readonly monitoring: MonitoringService;
  readonly authorization: AuthorizationManagementService;
}

export interface AppCompositionContainer {
  readonly env: AppEnv;
  readonly logger: Logger;
  readonly db: PmsDatabase;
  readonly monitoringDb: MonitoringDatabase;
  readonly monitoringRepository: TechnicalLogRepositoryPort;
  readonly eventBus: PostCommitDomainEventBus;
  readonly transactionPort: TransactionPort;
  readonly attachmentBlobStore: AttachmentBlobStorePort;
  readonly repositories: AppRepositoriesRegistry;
  readonly passwordVerifier: PasswordVerifierPort;
  readonly ephemeralSessionPointer: EphemeralSessionPointerPort;
  readonly services: AppServicesRegistry;
  readonly simulationController: SimulationScenarioController;
  readonly httpClient: HttpClient;
  readonly seedDemoOrganization: (now?: IsoDateTime) => Promise<DemoOrganizationSeedResult>;
}

export interface CreateAppContainerOptions {
  readonly env?: AppEnv;
  readonly logger?: Logger;
  readonly logSink?: LogSink;
  readonly db?: PmsDatabase;
  readonly dbOptions?: CreatePmsDatabaseOptions;
  readonly monitoringDb?: MonitoringDatabase;
  readonly monitoringDbOptions?: CreateMonitoringDatabaseOptions;
  readonly monitoringRepository?: TechnicalLogRepositoryPort;
  readonly resolveActiveOrganizationId?: () => OrganizationId | null | undefined;
  readonly isMswActive?: MonitoringPortsAdapterOptions['isMswActive'];
  readonly getServiceWorkerStatus?: MonitoringPortsAdapterOptions['getServiceWorkerStatus'];
  readonly purgeExpiredMonitoringOnInit?: boolean;
  readonly eventBus?: PostCommitDomainEventBus;
  readonly transactionPort?: TransactionPort;
  readonly attachmentBlobStore?: AttachmentBlobStorePort;
  readonly repositories?: AppRepositoriesRegistry;
  readonly passwordVerifier?: PasswordVerifierPort;
  readonly ephemeralSessionPointer?: EphemeralSessionPointerPort;
  readonly services?: AppServicesRegistry;
  readonly simulationController?: SimulationScenarioController;
  readonly httpClient?: HttpClient;
  readonly httpClientOptions?: CreateHttpClientOptions;
  readonly now?: () => IsoDateTime;
  readonly generateUuid?: () => string;
}

function createDefaultEphemeralSessionPointer(): EphemeralSessionPointerPort {
  if (typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined') {
    return new BrowserEphemeralSessionPointer();
  }
  return new InMemoryEphemeralSessionPointer();
}

export function createAppContainer(
  options: CreateAppContainerOptions = {},
): AppCompositionContainer {
  const resolvedEnv = options.env ?? defaultEnv;
  const resolvedMonitoringDbOptions: CreateMonitoringDatabaseOptions | undefined =
    options.monitoringDbOptions ??
    (options.dbOptions?.indexedDB !== undefined
      ? {
          databaseName: `${MONITORING_DATABASE_NAME}_${options.dbOptions.databaseName ?? 'isolated'}`,
          indexedDB: options.dbOptions.indexedDB,
          ...(options.dbOptions.IDBKeyRange !== undefined
            ? { IDBKeyRange: options.dbOptions.IDBKeyRange }
            : {}),
        }
      : undefined);

  const resolvedMonitoringDb =
    options.monitoringDb ?? createMonitoringDatabase(resolvedMonitoringDbOptions);
  const resolvedMonitoringRepository =
    options.monitoringRepository ?? new DexieTechnicalLogRepository(resolvedMonitoringDb);

  const resolvedLogger =
    options.logger ??
    createLogger({
      minLevel: resolvedEnv.VITE_LOG_LEVEL,
      sink: createCompositeMonitoringLogSink({
        baseSink: options.logSink ?? createConsoleLogSink(),
        repository: resolvedMonitoringRepository,
        ...(options.resolveActiveOrganizationId !== undefined
          ? { resolveActiveOrganizationId: options.resolveActiveOrganizationId }
          : {}),
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
      }),
    });

  const resolvedDb = options.db ?? createPmsDatabase(options.dbOptions);
  const resolvedEventBus = options.eventBus ?? new PostCommitDomainEventBus();
  const resolvedTransactionPort =
    options.transactionPort ?? new DexieTransactionAdapter(resolvedDb, resolvedEventBus);
  const resolvedAttachmentBlobStore =
    options.attachmentBlobStore ?? new DexieAttachmentBlobStore(resolvedDb);
  const resolvedRepositories = options.repositories ?? createRepositoriesRegistry(resolvedDb);
  const resolvedPasswordVerifier =
    options.passwordVerifier ?? new WebCryptoSimulatedPasswordVerifier();
  const resolvedEphemeralSessionPointer =
    options.ephemeralSessionPointer ?? createDefaultEphemeralSessionPointer();
  const resolvedSimulationController =
    options.simulationController ?? new SimulationScenarioController();
  const resolvedHttpClient = options.httpClient ?? createHttpClient(options.httpClientOptions);

  const seedDemoOrganization = (now?: IsoDateTime): Promise<DemoOrganizationSeedResult> =>
    ensureDemoOrganizationSeeded(
      {
        repositories: resolvedRepositories,
        transactionPort: resolvedTransactionPort,
        eventBus: resolvedEventBus,
        passwordVerifier: resolvedPasswordVerifier,
      },
      now,
    );

  const isActiveOrganizationMember = async (
    organizationId: OrganizationId,
    userId: UserId,
  ): Promise<boolean> => {
    const member =
      await resolvedRepositories.organizations.organizationMembers.findByOrganizationAndUser(
        organizationId,
        userId,
      );
    return member !== null && member.status === MEMBERSHIP_STATUSES.ACTIVE;
  };

  const analyticsPortsAdapter = createAnalyticsPortsAdapter({
    repositories: resolvedRepositories,
    ...(options.now !== undefined ? { now: options.now } : {}),
    ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
  });

  const analyticsService = new AnalyticsService({
    dashboardPreferences: resolvedRepositories.analytics.dashboardPreferences,
    workContext: analyticsPortsAdapter,
    governance: analyticsPortsAdapter,
    permissionGrants: resolvedRepositories.authorization.permissionGrants,
    explicitDenyRules: resolvedRepositories.authorization.explicitDenyRules,
    transactionPort: resolvedTransactionPort,
    eventBus: resolvedEventBus,
    logger: resolvedLogger,
    ...(options.now !== undefined ? { now: options.now } : {}),
    ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
  });

  const reportService = new ReportService({
    reportsContext: analyticsPortsAdapter,
    analyticsService,
    analyticsWorkContext: analyticsPortsAdapter,
    analyticsGovernance: analyticsPortsAdapter,
    permissionGrants: resolvedRepositories.authorization.permissionGrants,
    explicitDenyRules: resolvedRepositories.authorization.explicitDenyRules,
    transactionPort: resolvedTransactionPort,
    eventBus: resolvedEventBus,
    logger: resolvedLogger,
    ...(options.now !== undefined ? { now: options.now } : {}),
    ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
  });

  const taskService = new TaskService({
    tasks: resolvedRepositories.tasks.tasks,
    taskParticipants: resolvedRepositories.tasks.taskParticipants,
    subtasks: resolvedRepositories.tasks.subtasks,
    taskPauses: resolvedRepositories.tasks.taskPauses,
    taskExecutionCycles: resolvedRepositories.tasks.taskExecutionCycles,
    taskComments: resolvedRepositories.tasks.taskComments,
    taskAttachments: resolvedRepositories.tasks.taskAttachments,
    tags: resolvedRepositories.tasks.tags,
    taskDeadlineHistory: resolvedRepositories.tasks.taskDeadlineHistory,
    taskDependencies: resolvedRepositories.dependencies.taskDependencies,
    impediments: resolvedRepositories.impediments.impediments,
    attachmentBlobStore: resolvedAttachmentBlobStore,
    projectContext: createTaskProjectContextAdapter(resolvedRepositories),
    organizationMembers: resolvedRepositories.organizations.organizationMembers,
    organizationSettings: resolvedRepositories.settings.organizationSettings,
    permissionGrants: resolvedRepositories.authorization.permissionGrants,
    explicitDenyRules: resolvedRepositories.authorization.explicitDenyRules,
    auditEvents: resolvedRepositories.audit.auditEvents,
    transactionPort: resolvedTransactionPort,
    eventBus: resolvedEventBus,
    logger: resolvedLogger,
    ...(options.now !== undefined ? { now: options.now } : {}),
    ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
  });

  const resolvedServices: AppServicesRegistry =
    options.services ??
    Object.freeze({
      auth: new AuthService({
        users: resolvedRepositories.users.users,
        localCredentials: resolvedRepositories.authentication.localCredentials,
        userSessions: resolvedRepositories.authentication.userSessions,
        auditEvents: resolvedRepositories.audit.auditEvents,
        transactionPort: resolvedTransactionPort,
        eventBus: resolvedEventBus,
        passwordVerifier: resolvedPasswordVerifier,
        ephemeralSessionPointer: resolvedEphemeralSessionPointer,
        seedDemoOrganization,
        isActiveOrganizationMember,
        logger: resolvedLogger,
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
      }),
      users: new UserService({
        users: resolvedRepositories.users.users,
        auditEvents: resolvedRepositories.audit.auditEvents,
        transactionPort: resolvedTransactionPort,
        eventBus: resolvedEventBus,
        isActiveOrganizationMember,
        logger: resolvedLogger,
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
      }),
      organizations: new OrganizationService({
        organizations: resolvedRepositories.organizations.organizations,
        organizationMembers: resolvedRepositories.organizations.organizationMembers,
        organizationSettings: resolvedRepositories.settings.organizationSettings,
        users: resolvedRepositories.users.users,
        permissionGrants: resolvedRepositories.authorization.permissionGrants,
        explicitDenyRules: resolvedRepositories.authorization.explicitDenyRules,
        auditEvents: resolvedRepositories.audit.auditEvents,
        transactionPort: resolvedTransactionPort,
        eventBus: resolvedEventBus,
        logger: resolvedLogger,
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
      }),
      invitations: new InvitationService({
        invitations: resolvedRepositories.invitations.invitations,
        organizations: resolvedRepositories.organizations.organizations,
        organizationMembers: resolvedRepositories.organizations.organizationMembers,
        users: resolvedRepositories.users.users,
        permissionGrants: resolvedRepositories.authorization.permissionGrants,
        explicitDenyRules: resolvedRepositories.authorization.explicitDenyRules,
        auditEvents: resolvedRepositories.audit.auditEvents,
        transactionPort: resolvedTransactionPort,
        eventBus: resolvedEventBus,
        logger: resolvedLogger,
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
      }),
      teams: new TeamService({
        teams: resolvedRepositories.teams.teams,
        teamMembers: resolvedRepositories.teams.teamMembers,
        projects: resolvedRepositories.projects.projects,
        organizationMembers: resolvedRepositories.organizations.organizationMembers,
        users: resolvedRepositories.users.users,
        permissionGrants: resolvedRepositories.authorization.permissionGrants,
        explicitDenyRules: resolvedRepositories.authorization.explicitDenyRules,
        auditEvents: resolvedRepositories.audit.auditEvents,
        transactionPort: resolvedTransactionPort,
        eventBus: resolvedEventBus,
        logger: resolvedLogger,
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
      }),
      projects: new ProjectService({
        projects: resolvedRepositories.projects.projects,
        projectMembers: resolvedRepositories.projects.projectMembers,
        tasks: resolvedRepositories.tasks.tasks,
        taskParticipants: resolvedRepositories.tasks.taskParticipants,
        organizationMembers: resolvedRepositories.organizations.organizationMembers,
        users: resolvedRepositories.users.users,
        permissionGrants: resolvedRepositories.authorization.permissionGrants,
        explicitDenyRules: resolvedRepositories.authorization.explicitDenyRules,
        auditEvents: resolvedRepositories.audit.auditEvents,
        teamLookup: createProjectTeamLookupAdapter(resolvedRepositories),
        boardInitializer: createProjectBoardInitializerAdapter(resolvedRepositories),
        transactionPort: resolvedTransactionPort,
        eventBus: resolvedEventBus,
        logger: resolvedLogger,
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
      }),
      kanban: new KanbanService({
        projects: resolvedRepositories.projects.projects,
        projectMembers: resolvedRepositories.projects.projectMembers,
        projectBoards: resolvedRepositories.kanban.projectBoards,
        boardColumns: resolvedRepositories.kanban.boardColumns,
        tasks: resolvedRepositories.tasks.tasks,
        taskParticipants: resolvedRepositories.tasks.taskParticipants,
        subtasks: resolvedRepositories.tasks.subtasks,
        taskDependencies: resolvedRepositories.dependencies.taskDependencies,
        impediments: resolvedRepositories.impediments.impediments,
        taskPauses: resolvedRepositories.tasks.taskPauses,
        taskExecutionCycles: resolvedRepositories.tasks.taskExecutionCycles,
        organizationMembers: resolvedRepositories.organizations.organizationMembers,
        organizationSettings: resolvedRepositories.settings.organizationSettings,
        permissionGrants: resolvedRepositories.authorization.permissionGrants,
        explicitDenyRules: resolvedRepositories.authorization.explicitDenyRules,
        auditEvents: resolvedRepositories.audit.auditEvents,
        transactionPort: resolvedTransactionPort,
        eventBus: resolvedEventBus,
        logger: resolvedLogger,
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
      }),
      tasks: taskService,
      dependencies: new DependencyService({
        taskDependencies: resolvedRepositories.dependencies.taskDependencies,
        workContext: createDependencyWorkContextAdapter(resolvedRepositories),
        organizationMembers: resolvedRepositories.organizations.organizationMembers,
        organizationSettings: resolvedRepositories.settings.organizationSettings,
        permissionGrants: resolvedRepositories.authorization.permissionGrants,
        explicitDenyRules: resolvedRepositories.authorization.explicitDenyRules,
        auditEvents: resolvedRepositories.audit.auditEvents,
        transactionPort: resolvedTransactionPort,
        eventBus: resolvedEventBus,
        logger: resolvedLogger,
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
      }),
      impediments: new ImpedimentService({
        impediments: resolvedRepositories.impediments.impediments,
        workContext: createImpedimentWorkContextAdapter(resolvedRepositories),
        organizationMembers: resolvedRepositories.organizations.organizationMembers,
        organizationSettings: resolvedRepositories.settings.organizationSettings,
        permissionGrants: resolvedRepositories.authorization.permissionGrants,
        explicitDenyRules: resolvedRepositories.authorization.explicitDenyRules,
        auditEvents: resolvedRepositories.audit.auditEvents,
        transactionPort: resolvedTransactionPort,
        eventBus: resolvedEventBus,
        logger: resolvedLogger,
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
      }),
      focus: new FocusService({
        focusPreferences: resolvedRepositories.focus.focusPreferences,
        workContext: createFocusWorkContextAdapter(resolvedRepositories),
        organizations: resolvedRepositories.organizations.organizations,
        organizationMembers: resolvedRepositories.organizations.organizationMembers,
        organizationSettings: resolvedRepositories.settings.organizationSettings,
        permissionGrants: resolvedRepositories.authorization.permissionGrants,
        explicitDenyRules: resolvedRepositories.authorization.explicitDenyRules,
        transactionPort: resolvedTransactionPort,
        eventBus: resolvedEventBus,
        logger: resolvedLogger,
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
      }),
      bottlenecks: new BottleneckService({
        bottleneckAlerts: resolvedRepositories.bottlenecks.bottleneckAlerts,
        workContext: createBottleneckWorkContextAdapter(resolvedRepositories),
        organizations: resolvedRepositories.organizations.organizations,
        organizationMembers: resolvedRepositories.organizations.organizationMembers,
        organizationSettings: resolvedRepositories.settings.organizationSettings,
        permissionGrants: resolvedRepositories.authorization.permissionGrants,
        explicitDenyRules: resolvedRepositories.authorization.explicitDenyRules,
        auditEvents: resolvedRepositories.audit.auditEvents,
        transactionPort: resolvedTransactionPort,
        eventBus: resolvedEventBus,
        logger: resolvedLogger,
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
      }),
      feedback: new FeedbackService({
        feedbacks: resolvedRepositories.feedback.feedbacks,
        feedbackCycles: resolvedRepositories.feedback.feedbackCycles,
        feedbackCategories: resolvedRepositories.feedback.feedbackCategories,
        feedbackMessages: resolvedRepositories.feedback.feedbackMessages,
        feedbackInternalNotes: resolvedRepositories.feedback.feedbackInternalNotes,
        feedbackAttachments: resolvedRepositories.feedback.feedbackAttachments,
        feedbackContests: resolvedRepositories.feedback.feedbackContests,
        feedbackContestReasons: resolvedRepositories.feedback.feedbackContestReasons,
        feedbackSlaSnapshots: resolvedRepositories.feedback.feedbackSlaSnapshots,
        feedbackReopenRequests: resolvedRepositories.feedback.feedbackReopenRequests,
        attachmentBlobStore: resolvedAttachmentBlobStore,
        feedbackContext: createFeedbackContextAdapter(resolvedRepositories),
        organizations: resolvedRepositories.organizations.organizations,
        organizationMembers: resolvedRepositories.organizations.organizationMembers,
        organizationSettings: resolvedRepositories.settings.organizationSettings,
        permissionGrants: resolvedRepositories.authorization.permissionGrants,
        explicitDenyRules: resolvedRepositories.authorization.explicitDenyRules,
        auditEvents: resolvedRepositories.audit.auditEvents,
        transactionPort: resolvedTransactionPort,
        eventBus: resolvedEventBus,
        logger: resolvedLogger,
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
      }),
      analytics: analyticsService,
      reports: reportService,
      notifications: new NotificationService({
        notifications: resolvedRepositories.notifications.notifications,
        preferences: resolvedRepositories.notifications.notificationPreferences,
        context: createNotificationsContextAdapter({
          repositories: resolvedRepositories,
          ...(options.now !== undefined ? { now: options.now } : {}),
        }),
        logger: resolvedLogger,
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
      }),
      audit: new AuditService({
        auditEvents: resolvedRepositories.audit.auditEvents,
        context: createAuditContextAdapter({
          repositories: resolvedRepositories,
          ...(options.now !== undefined ? { now: options.now } : {}),
        }),
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
      }),
      search: new SearchService({
        context: createSearchContextAdapter({
          repositories: resolvedRepositories,
          ...(options.now !== undefined ? { now: options.now } : {}),
        }),
        ...(options.now !== undefined ? { now: options.now } : {}),
      }),
      backups: new BackupService({
        backups: resolvedRepositories.backups.backups,
        context: createBackupsPortsAdapter({
          db: resolvedDb,
          repositories: resolvedRepositories,
          transactionPort: resolvedTransactionPort,
          eventBus: resolvedEventBus,
          passwordVerifier: resolvedPasswordVerifier,
          attachmentBlobStore: resolvedAttachmentBlobStore,
          ...(options.now !== undefined ? { now: options.now } : {}),
          ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
        }),
        transactionPort: resolvedTransactionPort,
        eventBus: resolvedEventBus,
        logger: resolvedLogger,
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
      }),
      trash: new TrashService({
        context: createTrashPortsAdapter({
          repositories: resolvedRepositories,
          transactionPort: resolvedTransactionPort,
          attachmentBlobStore: resolvedAttachmentBlobStore,
          getTaskService: () => taskService,
          ...(options.now !== undefined ? { now: options.now } : {}),
          ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
        }),
        transactionPort: resolvedTransactionPort,
        eventBus: resolvedEventBus,
        logger: resolvedLogger,
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
      }),
      settings: new SettingsService({
        organizationSettings: resolvedRepositories.settings.organizationSettings,
        context: createSettingsPortsAdapter({
          repositories: resolvedRepositories,
          ...(options.now !== undefined ? { now: options.now } : {}),
          ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
        }),
        transactionPort: resolvedTransactionPort,
        eventBus: resolvedEventBus,
        logger: resolvedLogger,
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
      }),
      onboarding: new OnboardingService({
        onboardingProgress: resolvedRepositories.onboarding.onboardingProgress,
        context: createOnboardingPortsAdapter({
          repositories: resolvedRepositories,
          ...(options.now !== undefined ? { now: options.now } : {}),
        }),
        transactionPort: resolvedTransactionPort,
        eventBus: resolvedEventBus,
        logger: resolvedLogger,
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
      }),
      help: new HelpService({
        context: createHelpPortsAdapter(resolvedRepositories),
        ...(options.now !== undefined ? { now: options.now } : {}),
      }),
      monitoring: new MonitoringService({
        technicalLogs: resolvedMonitoringRepository,
        context: createMonitoringPortsAdapter({
          repositories: resolvedRepositories,
          env: resolvedEnv,
          ...(options.isMswActive !== undefined ? { isMswActive: options.isMswActive } : {}),
          ...(options.getServiceWorkerStatus !== undefined
            ? { getServiceWorkerStatus: options.getServiceWorkerStatus }
            : {}),
          ...(options.now !== undefined ? { now: options.now } : {}),
          ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
        }),
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
      }),
      authorization: new AuthorizationManagementService({
        permissionGrants: resolvedRepositories.authorization.permissionGrants,
        explicitDenyRules: resolvedRepositories.authorization.explicitDenyRules,
        contextLookup: createAuthorizationContextLookupAdapter(resolvedRepositories),
        auditWriter: createAuthorizationAuditWriterAdapter(
          resolvedRepositories,
          options.generateUuid,
        ),
        transactionPort: resolvedTransactionPort,
        eventBus: resolvedEventBus,
        logger: resolvedLogger,
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(options.generateUuid !== undefined ? { generateUuid: options.generateUuid } : {}),
      }),
    });

  // Subscribe post-commit domain events to NotificationService with isolated best-effort handling (ADR-0015 §5.1)
  resolvedEventBus.subscribe(async (event) => {
    try {
      await resolvedServices.notifications.processDomainEvent(event);
    } catch (error: unknown) {
      resolvedLogger.error('notifications.post_commit_dispatch_failed', {
        eventId: event.eventId,
        eventType: event.eventType,
        organizationId: event.organizationId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  const shouldPurgeExpiredOnInit =
    options.purgeExpiredMonitoringOnInit ??
    (options.now === undefined && typeof globalThis.indexedDB !== 'undefined');
  if (shouldPurgeExpiredOnInit) {
    const initNow = asIsoDateTime(new Date().toISOString());
    void resolvedMonitoringRepository.purgeExpired(initNow).catch(() => {
      // Non-blocking best-effort retention cleanup (> 30 days) on startup.
    });
  }

  return Object.freeze({
    env: resolvedEnv,
    logger: resolvedLogger,
    db: resolvedDb,
    monitoringDb: resolvedMonitoringDb,
    monitoringRepository: resolvedMonitoringRepository,
    eventBus: resolvedEventBus,
    transactionPort: resolvedTransactionPort,
    attachmentBlobStore: resolvedAttachmentBlobStore,
    repositories: resolvedRepositories,
    passwordVerifier: resolvedPasswordVerifier,
    ephemeralSessionPointer: resolvedEphemeralSessionPointer,
    services: resolvedServices,
    simulationController: resolvedSimulationController,
    httpClient: resolvedHttpClient,
    seedDemoOrganization,
  });
}
