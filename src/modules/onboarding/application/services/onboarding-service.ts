import { z } from 'zod';
import {
  PERMISSION_CODES,
  assertAuthorized,
  type AuthorizationActor,
} from '@/modules/authorization';
import { ValidationError } from '@/shared/errors';
import {
  MEMBERSHIP_STATUSES,
  TRANSACTION_RESOURCES,
  asCorrelationId,
  asEntityId,
  asEventId,
  asIsoDateTime,
  asOrganizationId,
  asUserId,
  createDomainEvent,
  isUuid,
  type CorrelationId,
  type DomainEventPublisherPort,
  type IsoDateTime,
  type OrganizationId,
  type OrganizationRole,
  type TransactionPort,
  type UserId,
} from '@/shared/kernel';
import { createLogger, type Logger } from '@/shared/logging';
import {
  asOnboardingProgressId,
  assertCanSkipOnboardingStep,
  assertValidOnboardingStepForRole,
  computeOnboardingCompletionSummary,
  getOnboardingStepsForRole,
  type OnboardingCompletionSummary,
  type OnboardingProgress,
  type OnboardingStepDefinition,
} from '../../domain/onboarding';
import type {
  OnboardingActorProfileSnapshot,
  OnboardingContextPort,
} from '../ports/onboarding-context.port';
import type { OnboardingProgressRepositoryPort } from '../ports/onboarding-repository.port';

export interface OnboardingStepInput {
  readonly stepId: string;
  readonly correlationId?: CorrelationId;
}

export interface OnboardingStateView {
  readonly organizationId: OrganizationId;
  readonly userId: UserId;
  readonly role: OrganizationRole;
  readonly steps: readonly OnboardingStepDefinition[];
  readonly completedStepIds: readonly string[];
  readonly skippedStepIds: readonly string[];
  readonly dismissed: boolean;
  readonly updatedAt: IsoDateTime;
  readonly summary: OnboardingCompletionSummary;
}

export interface OnboardingServiceDependencies {
  readonly onboardingProgress: OnboardingProgressRepositoryPort;
  readonly context: OnboardingContextPort;
  readonly transactionPort: TransactionPort;
  readonly eventBus: DomainEventPublisherPort;
  readonly logger?: Logger;
  readonly now?: () => IsoDateTime;
  readonly generateUuid?: () => string;
}

const onboardingStepInputSchema = z
  .object({
    stepId: z.string().trim().min(1).max(120),
    correlationId: z.string().uuid().optional(),
  })
  .strict();

function defaultNow(): IsoDateTime {
  return asIsoDateTime(new Date().toISOString());
}

function defaultGenerateUuid(): string {
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.randomUUID === 'function'
  ) {
    return globalThis.crypto.randomUUID();
  }
  return '00000000-0000-4000-8000-000000000001';
}

function parseWithZod<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  input: unknown,
  message: string,
): z.infer<TSchema> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ValidationError(message, {
      details: {
        issues: result.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    });
  }
  return result.data;
}

function toAuthorizationActor(
  actorUserId: UserId,
  profile: OnboardingActorProfileSnapshot | null,
): AuthorizationActor {
  if (!profile) {
    return {
      isAuthenticated: true,
      userId: actorUserId,
    };
  }

  return {
    isAuthenticated: true,
    userId: actorUserId,
    organizationMembership: {
      organizationId: profile.organizationId,
      role: profile.role,
      status: profile.membershipStatus ?? MEMBERSHIP_STATUSES.ACTIVE,
    },
    managedProjectIds: profile.managedProjectIds,
    participatedProjectIds: profile.participatedProjectIds,
    managedTeamIds: profile.managedTeamIds,
    memberTeamIds: profile.memberTeamIds,
    grants: profile.grants,
    explicitDenies: profile.explicitDenies,
  };
}

function buildOnboardingStateView(
  organizationId: OrganizationId,
  userId: UserId,
  role: OrganizationRole,
  progress: OnboardingProgress | null,
  fallbackNow: IsoDateTime,
): OnboardingStateView {
  const steps = getOnboardingStepsForRole(role);
  const validStepIds = new Set(steps.map((step) => step.stepId));
  const completedStepIds = Object.freeze(
    (progress?.completedStepIds ?? []).filter((stepId) => validStepIds.has(stepId)),
  );
  const skippedStepIds = Object.freeze(
    (progress?.skippedStepIds ?? []).filter(
      (stepId) => validStepIds.has(stepId) && !completedStepIds.includes(stepId),
    ),
  );

  return Object.freeze({
    organizationId,
    userId,
    role,
    steps,
    completedStepIds,
    skippedStepIds,
    dismissed: progress?.dismissed ?? false,
    updatedAt: progress?.updatedAt ?? fallbackNow,
    summary: computeOnboardingCompletionSummary(steps, {
      completedStepIds,
      skippedStepIds,
    }),
  });
}

export class OnboardingService {
  private readonly deps: OnboardingServiceDependencies;
  private readonly logger: Logger;
  private readonly now: () => IsoDateTime;
  private readonly nextUuid: () => string;

  constructor(deps: OnboardingServiceDependencies) {
    this.deps = deps;
    this.logger = deps.logger ?? createLogger();
    this.now = deps.now ?? defaultNow;
    this.nextUuid = deps.generateUuid ?? defaultGenerateUuid;
  }

  private resolveCorrelationId(candidate?: string): CorrelationId {
    if (candidate !== undefined && isUuid(candidate)) {
      return asCorrelationId(candidate);
    }
    return asCorrelationId(this.nextUuid());
  }

  private async loadAndAuthorizeActor(
    actorUserId: UserId,
    organizationId: OrganizationId,
    now: IsoDateTime,
  ): Promise<{
    readonly profile: OnboardingActorProfileSnapshot;
    readonly existing: OnboardingProgress | null;
  }> {
    const [profile, orgMetadata, existing] = await Promise.all([
      this.deps.context.getActorProfile(organizationId, actorUserId),
      this.deps.context.getOrganizationMetadata(organizationId),
      this.deps.onboardingProgress.findByUser(organizationId, actorUserId),
    ]);

    assertAuthorized({
      actor: toAuthorizationActor(actorUserId, profile),
      action: PERMISSION_CODES.SEARCH_EXECUTE,
      resource: {
        kind: 'ORGANIZATION',
        id: asEntityId(organizationId),
        exists: orgMetadata !== null,
        organizationId,
      },
      context: { now },
    });

    return {
      profile: profile!,
      existing,
    };
  }

  async getOnboardingState(
    actorUserId: UserId,
    organizationId: OrganizationId,
  ): Promise<OnboardingStateView> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const now = this.now();

    const { profile, existing } = await this.loadAndAuthorizeActor(
      validatedActorId,
      validatedOrgId,
      now,
    );

    return buildOnboardingStateView(validatedOrgId, validatedActorId, profile.role, existing, now);
  }

  async completeStep(
    actorUserId: UserId,
    organizationId: OrganizationId,
    input: OnboardingStepInput,
  ): Promise<OnboardingStateView> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const parsed = parseWithZod(
      onboardingStepInputSchema,
      input,
      'Invalid onboarding step completion payload.',
    );
    const now = this.now();
    const correlationId = this.resolveCorrelationId(parsed.correlationId);

    const { profile, existing } = await this.loadAndAuthorizeActor(
      validatedActorId,
      validatedOrgId,
      now,
    );

    const step = assertValidOnboardingStepForRole(parsed.stepId, profile.role);
    const validStepIds = new Set(getOnboardingStepsForRole(profile.role).map((s) => s.stepId));
    const nextCompleted = Object.freeze(
      [...new Set([...(existing?.completedStepIds ?? []), step.stepId]).values()].filter((id) =>
        validStepIds.has(id),
      ),
    );
    const nextSkipped = Object.freeze(
      (existing?.skippedStepIds ?? []).filter((id) => id !== step.stepId && validStepIds.has(id)),
    );

    const nextProgress: OnboardingProgress = Object.freeze({
      id: existing?.id ?? asOnboardingProgressId(this.nextUuid()),
      organizationId: validatedOrgId,
      userId: validatedActorId,
      role: profile.role,
      completedStepIds: nextCompleted,
      skippedStepIds: nextSkipped,
      dismissed: existing?.dismissed ?? false,
      updatedAt: now,
    });

    await this.deps.transactionPort.run([TRANSACTION_RESOURCES.ONBOARDING_PROGRESS], async () => {
      await this.deps.onboardingProgress.save(nextProgress);

      await this.deps.eventBus.publish(
        createDomainEvent({
          eventId: asEventId(this.nextUuid()),
          eventType: 'onboarding.step.completed',
          occurredAt: now,
          organizationId: validatedOrgId,
          actorId: validatedActorId,
          correlationId,
          aggregateType: 'OnboardingProgress',
          aggregateId: nextProgress.id,
          payload: {
            stepId: step.stepId,
            role: profile.role,
          },
        }),
      );
    });

    this.logger.info('onboarding.step.completed', {
      organizationId: validatedOrgId,
      userId: validatedActorId,
      stepId: step.stepId,
    });

    return buildOnboardingStateView(
      validatedOrgId,
      validatedActorId,
      profile.role,
      nextProgress,
      now,
    );
  }

  async skipStep(
    actorUserId: UserId,
    organizationId: OrganizationId,
    input: OnboardingStepInput,
  ): Promise<OnboardingStateView> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const parsed = parseWithZod(
      onboardingStepInputSchema,
      input,
      'Invalid onboarding step skip payload.',
    );
    const now = this.now();
    const correlationId = this.resolveCorrelationId(parsed.correlationId);

    const { profile, existing } = await this.loadAndAuthorizeActor(
      validatedActorId,
      validatedOrgId,
      now,
    );

    const step = assertValidOnboardingStepForRole(parsed.stepId, profile.role);
    assertCanSkipOnboardingStep(step);

    const validStepIds = new Set(getOnboardingStepsForRole(profile.role).map((s) => s.stepId));
    const currentCompleted = Object.freeze(
      (existing?.completedStepIds ?? []).filter((id) => validStepIds.has(id)),
    );
    const isAlreadyCompleted = currentCompleted.includes(step.stepId);
    const nextSkipped = isAlreadyCompleted
      ? Object.freeze(
          (existing?.skippedStepIds ?? []).filter(
            (id) => id !== step.stepId && validStepIds.has(id),
          ),
        )
      : Object.freeze(
          [...new Set([...(existing?.skippedStepIds ?? []), step.stepId]).values()].filter(
            (id) => validStepIds.has(id) && !currentCompleted.includes(id),
          ),
        );

    const nextProgress: OnboardingProgress = Object.freeze({
      id: existing?.id ?? asOnboardingProgressId(this.nextUuid()),
      organizationId: validatedOrgId,
      userId: validatedActorId,
      role: profile.role,
      completedStepIds: currentCompleted,
      skippedStepIds: nextSkipped,
      dismissed: existing?.dismissed ?? false,
      updatedAt: now,
    });

    await this.deps.transactionPort.run([TRANSACTION_RESOURCES.ONBOARDING_PROGRESS], async () => {
      await this.deps.onboardingProgress.save(nextProgress);

      await this.deps.eventBus.publish(
        createDomainEvent({
          eventId: asEventId(this.nextUuid()),
          eventType: 'onboarding.step.skipped',
          occurredAt: now,
          organizationId: validatedOrgId,
          actorId: validatedActorId,
          correlationId,
          aggregateType: 'OnboardingProgress',
          aggregateId: nextProgress.id,
          payload: {
            stepId: step.stepId,
            role: profile.role,
          },
        }),
      );
    });

    return buildOnboardingStateView(
      validatedOrgId,
      validatedActorId,
      profile.role,
      nextProgress,
      now,
    );
  }

  async dismissOnboarding(
    actorUserId: UserId,
    organizationId: OrganizationId,
    options: { readonly correlationId?: CorrelationId } = {},
  ): Promise<OnboardingStateView> {
    return this.setDismissedState(actorUserId, organizationId, true, options.correlationId);
  }

  async reopenOnboarding(
    actorUserId: UserId,
    organizationId: OrganizationId,
    options: { readonly correlationId?: CorrelationId } = {},
  ): Promise<OnboardingStateView> {
    return this.setDismissedState(actorUserId, organizationId, false, options.correlationId);
  }

  private async setDismissedState(
    actorUserId: UserId,
    organizationId: OrganizationId,
    dismissed: boolean,
    rawCorrelationId?: CorrelationId,
  ): Promise<OnboardingStateView> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const now = this.now();
    const correlationId = this.resolveCorrelationId(rawCorrelationId);

    const { profile, existing } = await this.loadAndAuthorizeActor(
      validatedActorId,
      validatedOrgId,
      now,
    );

    const nextProgress: OnboardingProgress = Object.freeze({
      id: existing?.id ?? asOnboardingProgressId(this.nextUuid()),
      organizationId: validatedOrgId,
      userId: validatedActorId,
      role: profile.role,
      completedStepIds: existing?.completedStepIds ?? Object.freeze([]),
      skippedStepIds: existing?.skippedStepIds ?? Object.freeze([]),
      dismissed,
      updatedAt: now,
    });

    await this.deps.transactionPort.run([TRANSACTION_RESOURCES.ONBOARDING_PROGRESS], async () => {
      await this.deps.onboardingProgress.save(nextProgress);

      await this.deps.eventBus.publish(
        createDomainEvent({
          eventId: asEventId(this.nextUuid()),
          eventType: dismissed ? 'onboarding.dismissed' : 'onboarding.reopened',
          occurredAt: now,
          organizationId: validatedOrgId,
          actorId: validatedActorId,
          correlationId,
          aggregateType: 'OnboardingProgress',
          aggregateId: nextProgress.id,
          payload: {
            dismissed,
            role: profile.role,
          },
        }),
      );
    });

    return buildOnboardingStateView(
      validatedOrgId,
      validatedActorId,
      profile.role,
      nextProgress,
      now,
    );
  }
}
