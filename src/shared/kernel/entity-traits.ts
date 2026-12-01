import { AuthorizationError, NotFoundError, ValidationError } from '@/shared/errors';
import type { MembershipStatus } from './enums';
import { MEMBERSHIP_STATUSES } from './enums';
import type { OrganizationId, UserId } from './identifiers';
import type { IsoDateTime } from './temporal';

export interface OrganizationScoped {
  readonly organizationId: OrganizationId;
}

export interface AuditableTimestamps {
  readonly createdAt: IsoDateTime;
  readonly updatedAt: IsoDateTime;
}

export interface SoftDeletable {
  readonly deletedAt?: IsoDateTime;
  readonly deletedBy?: UserId;
  readonly deletionReason?: string;
}

export interface PaginationParams {
  readonly page: number;
  readonly pageSize: number;
}

export interface PaginatedResult<TItem> {
  readonly items: readonly TItem[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly totalPages: number;
}

export function isSoftDeleted(entity: SoftDeletable): boolean {
  return entity.deletedAt !== undefined;
}

export function assertValidPaginationParams(params: PaginationParams): void {
  if (!Number.isInteger(params.page) || params.page < 1) {
    throw new ValidationError('Pagination "page" must be an integer >= 1.', {
      details: { field: 'page' },
    });
  }

  if (!Number.isInteger(params.pageSize) || params.pageSize < 1) {
    throw new ValidationError('Pagination "pageSize" must be an integer >= 1.', {
      details: { field: 'pageSize' },
    });
  }
}

export function createPaginatedResult<TItem>(
  items: readonly TItem[],
  total: number,
  params: PaginationParams,
): PaginatedResult<TItem> {
  assertValidPaginationParams(params);

  if (!Number.isInteger(total) || total < 0) {
    throw new ValidationError('Pagination "total" must be an integer >= 0.', {
      details: { field: 'total' },
    });
  }

  return Object.freeze({
    items: Object.freeze([...items]),
    total,
    page: params.page,
    pageSize: params.pageSize,
    totalPages: total === 0 ? 0 : Math.ceil(total / params.pageSize),
  });
}

/**
 * Enforces strict multi-organization isolation (DOMAIN.md / permission-matrix.md §8).
 * Throws AuthorizationError when a resource belongs to a different organization.
 */
export function assertSameOrganization(
  expectedOrganizationId: OrganizationId,
  actualOrganizationId: OrganizationId,
  resourceLabel = 'resource',
): void {
  if (expectedOrganizationId !== actualOrganizationId) {
    throw new AuthorizationError(
      `Cross-organization access or relation is forbidden for "${resourceLabel}".`,
      {
        details: { resource: resourceLabel },
      },
    );
  }
}

export interface OrganizationMembershipCheckInput<
  TProfile extends {
    readonly organizationId: OrganizationId;
    readonly membershipStatus?: MembershipStatus;
  },
> {
  readonly organizationExists: boolean;
  readonly organizationId: OrganizationId;
  readonly profile: TProfile | null;
}

/**
 * Verifies target organization existence and ACTIVE actor membership without overloading
 * an unrelated feature permission (e.g. SEARCH_EXECUTE).
 */
export function assertActiveOrganizationMembership<
  TProfile extends {
    readonly organizationId: OrganizationId;
    readonly membershipStatus?: MembershipStatus;
  },
>(input: OrganizationMembershipCheckInput<TProfile>): TProfile {
  if (!input.organizationExists) {
    throw new NotFoundError(`Organization "${input.organizationId}" was not found.`, {
      details: { reasonCode: 'DENIED_NOT_FOUND', organizationId: input.organizationId },
    });
  }

  if (input.profile === null) {
    throw new AuthorizationError('Actor is not a member of the target organization.', {
      details: { reasonCode: 'DENIED_NOT_MEMBER', organizationId: input.organizationId },
    });
  }

  if (input.profile.organizationId !== input.organizationId) {
    throw new AuthorizationError('Cross-organization access is denied.', {
      details: { reasonCode: 'DENIED_CROSS_ORGANIZATION', organizationId: input.organizationId },
    });
  }

  const status = input.profile.membershipStatus ?? MEMBERSHIP_STATUSES.ACTIVE;
  if (status !== MEMBERSHIP_STATUSES.ACTIVE) {
    throw new AuthorizationError('Actor membership is not active in the target organization.', {
      details: {
        reasonCode: 'DENIED_INACTIVE_MEMBER',
        organizationId: input.organizationId,
        status,
      },
    });
  }

  return input.profile;
}
