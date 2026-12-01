import { createContext, useContext } from 'react';
import type {
  AuthorizationDecision,
  AuthorizationPolicyConfig,
  AuthorizationResource,
  AuthorizationScopeSummary,
  ExplicitDenyRule,
  PermissionCode,
  PermissionGrant,
} from '@/modules/authorization';

export type PermissionResourceOverrides = Partial<AuthorizationResource>;

/**
 * Contexto auxiliar de UX para visibilidade/habilitação de controles na interface.
 *
 * IMPORTANTE (ADR-0008 / ADR-0009 / PERMISSIONS.md): ocultar ou desabilitar controles na UI
 * nunca substitui a autorização real; todos os casos de uso de aplicação aplicam
 * `assertAuthorized(...)` antes de executar qualquer leitura protegida ou mutação.
 */
export interface PermissionContextValue {
  readonly can: (
    permission: PermissionCode,
    resourceOverrides?: PermissionResourceOverrides,
    policyConfig?: Partial<AuthorizationPolicyConfig>,
  ) => boolean;
  readonly evaluate: (
    permission: PermissionCode,
    resourceOverrides?: PermissionResourceOverrides,
    policyConfig?: Partial<AuthorizationPolicyConfig>,
  ) => AuthorizationDecision;
  readonly refreshPermissions: () => Promise<void>;
  readonly isLoadingPermissions: boolean;
  readonly activeGrants: readonly PermissionGrant[];
  readonly activeDenyRules: readonly ExplicitDenyRule[];
  readonly scopeSummary: AuthorizationScopeSummary;
  readonly policyConfig: AuthorizationPolicyConfig;
}

export const PermissionContext = createContext<PermissionContextValue | null>(null);

export function usePermission(): PermissionContextValue {
  const context = useContext(PermissionContext);
  if (context === null) {
    throw new Error('usePermission deve ser utilizado dentro de um PermissionProvider.');
  }
  return context;
}
