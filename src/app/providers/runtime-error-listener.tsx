import { useEffect, useRef } from 'react';
import { useComposition } from '@/app/composition';
import {
  TECHNICAL_LOG_LEVELS,
  TECHNICAL_LOG_SOURCES,
  truncateSafeText,
} from '@/modules/monitoring';
import { isAppError } from '@/shared/errors';
import type { OrganizationId } from '@/shared/kernel';
import { REDACTED_VALUE } from '@/shared/logging';
import { useOrganization } from './organization-context';

export interface RuntimeErrorListenerProps {
  readonly onActiveOrganizationChange?: (organizationId: OrganizationId | null) => void;
}

const MAX_MESSAGE_LENGTH = 500;
const MAX_ROUTE_LENGTH = 300;
const MAX_ERROR_NAME_LENGTH = 160;
const BEARER_TOKEN_PATTERN = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi;
const INLINE_KEY_VALUE_SECRET_PATTERN =
  /\b(password|passwd|secret|token|accessToken|refreshToken|apiKey|privateKey|credential|authorization)\s*[:=]\s*(?!Bearer\b)([^\s,;]+)/gi;

function sanitizeText(raw: string, fallback = '[unexpected runtime error]'): string {
  const scrubbed = raw
    .trim()
    .replace(BEARER_TOKEN_PATTERN, (_match, prefix: string) => `${prefix}${REDACTED_VALUE}`)
    .replace(
      INLINE_KEY_VALUE_SECRET_PATTERN,
      (_match, keyName: string) => `${keyName}=${REDACTED_VALUE}`,
    );

  return truncateSafeText(scrubbed.length > 0 ? scrubbed : fallback, MAX_MESSAGE_LENGTH);
}

function resolveRoutePath(): string | undefined {
  if (typeof window === 'undefined' || !window.location) {
    return undefined;
  }
  const pathname = window.location.pathname?.trim();
  if (!pathname) {
    return undefined;
  }
  return pathname.slice(0, MAX_ROUTE_LENGTH);
}

function extractSanitizedErrorPayload(
  candidate: unknown,
  fallbackMessage: string,
): {
  readonly message: string;
  readonly errorName?: string;
  readonly stackSummary?: string;
  readonly errorCode?: string;
} {
  if (isAppError(candidate)) {
    return {
      message: sanitizeText(candidate.message, fallbackMessage),
      errorName: candidate.name.slice(0, MAX_ERROR_NAME_LENGTH),
      ...(typeof candidate.stack === 'string' && candidate.stack.trim().length > 0
        ? { stackSummary: sanitizeText(candidate.stack, '') }
        : {}),
      errorCode: candidate.code,
    };
  }

  if (candidate instanceof Error) {
    return {
      message: sanitizeText(candidate.message, fallbackMessage),
      errorName: (candidate.name || 'Error').slice(0, MAX_ERROR_NAME_LENGTH),
      ...(typeof candidate.stack === 'string' && candidate.stack.trim().length > 0
        ? { stackSummary: sanitizeText(candidate.stack, '') }
        : {}),
    };
  }

  if (typeof candidate === 'string') {
    return {
      message: sanitizeText(candidate, fallbackMessage),
      errorName: 'RuntimeError',
    };
  }

  return {
    message: sanitizeText(fallbackMessage, fallbackMessage),
    errorName: 'RuntimeError',
  };
}

/**
 * Captures uncaught browser runtime errors (`window.error`) and unhandled promise rejections
 * (`unhandledrejection`), sanitizing secrets before recording via `MonitoringService`.
 */
export function RuntimeErrorListener({ onActiveOrganizationChange }: RuntimeErrorListenerProps) {
  const { services } = useComposition();
  const { activeOrganizationId } = useOrganization();
  const activeOrgIdRef = useRef<OrganizationId | null>(activeOrganizationId);
  const isCapturingRef = useRef<boolean>(false);

  useEffect(() => {
    activeOrgIdRef.current = activeOrganizationId;
    onActiveOrganizationChange?.(activeOrganizationId);
  }, [activeOrganizationId, onActiveOrganizationChange]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const recordSafe = (
      source:
        | typeof TECHNICAL_LOG_SOURCES.WINDOW_ERROR
        | typeof TECHNICAL_LOG_SOURCES.UNHANDLED_REJECTION,
      payload: {
        readonly message: string;
        readonly errorName?: string;
        readonly stackSummary?: string;
        readonly errorCode?: string;
      },
      extraContext?: Readonly<Record<string, unknown>>,
    ) => {
      if (isCapturingRef.current) {
        return;
      }

      isCapturingRef.current = true;
      try {
        const routePath = resolveRoutePath();
        void services.monitoring
          .recordTechnicalLog({
            organizationId: activeOrgIdRef.current ?? null,
            level: TECHNICAL_LOG_LEVELS.ERROR,
            source,
            message: payload.message,
            ...(routePath !== undefined ? { routePath } : {}),
            ...(payload.errorName !== undefined ? { errorName: payload.errorName } : {}),
            ...(payload.stackSummary !== undefined && payload.stackSummary.length > 0
              ? { stackSummary: payload.stackSummary }
              : {}),
            context: {
              ...(payload.errorCode !== undefined ? { code: payload.errorCode } : {}),
              ...extraContext,
            },
          })
          .catch(() => {
            // Never allow monitoring persistence failures to trigger unhandledrejection loops.
          });
      } catch {
        // Non-blocking guard against synchronous capture errors.
      } finally {
        isCapturingRef.current = false;
      }
    };

    const handleWindowError = (event: ErrorEvent) => {
      const extracted = extractSanitizedErrorPayload(
        event.error ?? event.message,
        'Uncaught window error',
      );
      recordSafe(TECHNICAL_LOG_SOURCES.WINDOW_ERROR, extracted, {
        ...(typeof event.lineno === 'number' && event.lineno > 0 ? { lineno: event.lineno } : {}),
        ...(typeof event.colno === 'number' && event.colno > 0 ? { colno: event.colno } : {}),
      });
    };

    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      const extracted = extractSanitizedErrorPayload(event.reason, 'Unhandled promise rejection');
      recordSafe(TECHNICAL_LOG_SOURCES.UNHANDLED_REJECTION, extracted);
    };

    window.addEventListener('error', handleWindowError);
    window.addEventListener('unhandledrejection', handleUnhandledRejection);

    return () => {
      window.removeEventListener('error', handleWindowError);
      window.removeEventListener('unhandledrejection', handleUnhandledRejection);
    };
  }, [services.monitoring]);

  return null;
}
