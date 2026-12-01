import type { MonitoringServiceWorkerStatus } from '@/modules/monitoring';

export interface PwaRegisterSwOptions {
  readonly immediate?: boolean;
  readonly onNeedRefresh?: () => void;
  readonly onOfflineReady?: () => void;
  readonly onRegisteredSW?: (
    swUrl: string,
    registration: ServiceWorkerRegistration | undefined,
  ) => void;
  readonly onRegisterError?: (error: unknown) => void;
}

export type PwaUpdateServiceWorkerFn = (reloadPage?: boolean) => Promise<void>;

export type PwaRegisterSwFn = (options?: PwaRegisterSwOptions) => PwaUpdateServiceWorkerFn;

export interface CreateNativeRegisterSwOptions {
  readonly swUrl?: string;
  readonly scope?: string;
  readonly reloadPage?: () => void;
}

export interface PwaRuntimeState {
  readonly isSupported: boolean;
  readonly isOffline: boolean;
  readonly reconnectedNoticeVisible: boolean;
  readonly needRefresh: boolean;
  readonly offlineReady: boolean;
  readonly isApplyingUpdate: boolean;
  readonly swStatus: MonitoringServiceWorkerStatus;
  readonly registrationError: boolean;
}

export interface PwaControllerTelemetryEvent {
  readonly level: 'INFO' | 'WARN' | 'ERROR';
  readonly message: string;
  readonly error?: unknown;
  readonly context?: Readonly<Record<string, unknown>>;
}

export interface CreatePwaControllerOptions {
  readonly registerSW?: PwaRegisterSwFn;
  readonly loadRegisterSw?: () => Promise<PwaRegisterSwFn>;
  readonly isTestEnvironment?: boolean;
  readonly isDevEnvironment?: boolean;
  readonly enableInDev?: boolean;
  readonly isServiceWorkerSupported?: () => boolean;
  readonly isMswActive?: () => boolean | Promise<boolean>;
  readonly isOnline?: () => boolean;
  readonly onEvent?: (event: PwaControllerTelemetryEvent) => void;
}

export interface PwaController {
  getState(): PwaRuntimeState;
  subscribe(listener: (state: PwaRuntimeState) => void): () => void;
  start(): Promise<void>;
  applyUpdate(): Promise<void>;
  dismissUpdate(): void;
  dismissReconnectedNotice(): void;
  dispose(): void;
}

function defaultIsServiceWorkerSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
}

function defaultIsOnline(): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    return navigator.onLine;
  }
  return true;
}

function defaultReloadPage(): void {
  if (typeof window !== 'undefined' && typeof window.location?.reload === 'function') {
    window.location.reload();
  }
}

async function defaultIsMswActive(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return false;
  }

  try {
    const sw = navigator.serviceWorker;
    const controllerScriptUrl = sw.controller?.scriptURL;
    if (
      typeof controllerScriptUrl === 'string' &&
      controllerScriptUrl.includes('mockServiceWorker')
    ) {
      return true;
    }

    if (typeof sw.getRegistrations === 'function') {
      const registrations = await sw.getRegistrations();
      return registrations.some((registration) => {
        const scriptUrls = [
          registration.active?.scriptURL,
          registration.installing?.scriptURL,
          registration.waiting?.scriptURL,
        ];
        return scriptUrls.some(
          (url) => typeof url === 'string' && url.includes('mockServiceWorker'),
        );
      });
    }
  } catch {
    return false;
  }

  return false;
}

/**
 * Native self-hosted Service Worker registrar (`ADR-0017` `DN-01`) compatible with Workbox `sw.js`
 * (`SKIP_WAITING`) and strict `'self'` CSP without external runtime dependencies.
 */
export function createNativeRegisterSw(
  nativeOptions: CreateNativeRegisterSwOptions = {},
): PwaRegisterSwFn {
  const swUrl = nativeOptions.swUrl ?? '/sw.js';
  const scope = nativeOptions.scope ?? '/';
  const reloadPageFn = nativeOptions.reloadPage ?? defaultReloadPage;

  return (options?: PwaRegisterSwOptions): PwaUpdateServiceWorkerFn => {
    let activeRegistration: ServiceWorkerRegistration | undefined;
    let reloadTriggered = false;

    const observeInstallingWorker = (worker: ServiceWorker | null): void => {
      if (worker === null) {
        return;
      }

      let handledInstalled = false;
      const notifyIfInstalled = (): void => {
        if (handledInstalled || worker.state !== 'installed') {
          return;
        }
        handledInstalled = true;
        if (typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
          options?.onNeedRefresh?.();
        } else {
          options?.onOfflineReady?.();
        }
      };

      if (worker.state === 'installed') {
        notifyIfInstalled();
        return;
      }

      worker.addEventListener('statechange', notifyIfInstalled);
    };

    const startRegistration = async (): Promise<ServiceWorkerRegistration | undefined> => {
      if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
        return undefined;
      }

      try {
        const registration = await navigator.serviceWorker.register(swUrl, { scope });
        activeRegistration = registration;
        options?.onRegisteredSW?.(swUrl, registration);

        if (registration.waiting) {
          options?.onNeedRefresh?.();
        }

        if (registration.installing) {
          observeInstallingWorker(registration.installing);
        }

        if (typeof registration.addEventListener === 'function') {
          registration.addEventListener('updatefound', () => {
            observeInstallingWorker(registration.installing);
          });
        }

        return registration;
      } catch (error: unknown) {
        options?.onRegisterError?.(error);
        return undefined;
      }
    };

    const shouldDeferUntilLoad =
      options?.immediate !== true &&
      typeof window !== 'undefined' &&
      typeof document !== 'undefined' &&
      document.readyState !== 'complete';

    const registrationPromise: Promise<ServiceWorkerRegistration | undefined> = shouldDeferUntilLoad
      ? new Promise((resolve) => {
          window.addEventListener(
            'load',
            () => {
              void startRegistration().then(resolve);
            },
            { once: true },
          );
        })
      : startRegistration();

    return async (reloadPage = true): Promise<void> => {
      const registration = activeRegistration ?? (await registrationPromise);
      const waitingWorker = registration?.waiting;
      if (!waitingWorker) {
        return;
      }

      if (
        reloadPage &&
        typeof navigator !== 'undefined' &&
        'serviceWorker' in navigator &&
        typeof navigator.serviceWorker.addEventListener === 'function'
      ) {
        const handleControllerChange = (): void => {
          if (reloadTriggered) {
            return;
          }
          reloadTriggered = true;
          if (typeof navigator.serviceWorker.removeEventListener === 'function') {
            navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
          }
          reloadPageFn();
        };

        navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange, {
          once: true,
        });
      }

      waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    };
  };
}

/**
 * Runtime PWA controller (`ADR-0017` `DN-01` & `DN-05`):
 * - Uses safe feature detection (`'serviceWorker' in navigator`).
 * - Blocks PWA Service Worker registration whenever MSW browser (`mockServiceWorker.js`)
 *   controls scope `/` (`swStatus: 'BYPASSED_MSW'`).
 * - Skips automatic registration under Vitest/jsdom (`MODE === 'test'`) unless a test injects
 *   `registerSW` or `loadRegisterSw`.
 * - Enforces prompt-based updates (`immediate: false`) so drafts and Focus sessions are never
 *   discarded without explicit user confirmation.
 */
export function createPwaController(options: CreatePwaControllerOptions = {}): PwaController {
  const checkSupported = options.isServiceWorkerSupported ?? defaultIsServiceWorkerSupported;
  const checkOnline = options.isOnline ?? defaultIsOnline;
  const checkMswActive = options.isMswActive ?? defaultIsMswActive;

  const isSupported = checkSupported();
  const initialOffline = !checkOnline();

  let state: PwaRuntimeState = Object.freeze({
    isSupported,
    isOffline: initialOffline,
    reconnectedNoticeVisible: false,
    needRefresh: false,
    offlineReady: false,
    isApplyingUpdate: false,
    swStatus: isSupported ? 'IDLE' : 'UNSUPPORTED',
    registrationError: false,
  });

  const listeners = new Set<(nextState: PwaRuntimeState) => void>();
  let updateServiceWorkerFn: PwaUpdateServiceWorkerFn | null = null;
  let hasStarted = false;
  let isDisposed = false;
  let currentRunId = 0;
  let networkListenersAttached = false;

  const emitState = (patch: Partial<PwaRuntimeState>) => {
    if (isDisposed) {
      return;
    }
    const nextState: PwaRuntimeState = Object.freeze({
      ...state,
      ...patch,
    });
    const hasChanged = (Object.keys(nextState) as Array<keyof PwaRuntimeState>).some(
      (key) => state[key] !== nextState[key],
    );
    if (!hasChanged) {
      return;
    }
    state = nextState;
    for (const listener of listeners) {
      listener(state);
    }
  };

  const handleOnline = () => {
    const wasOffline = state.isOffline;
    emitState({
      isOffline: false,
      reconnectedNoticeVisible: wasOffline ? true : state.reconnectedNoticeVisible,
    });
  };

  const handleOffline = () => {
    emitState({
      isOffline: true,
      reconnectedNoticeVisible: false,
    });
  };

  const attachNetworkListeners = () => {
    if (networkListenersAttached || typeof window === 'undefined') {
      return;
    }
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    networkListenersAttached = true;
  };

  const detachNetworkListeners = () => {
    if (!networkListenersAttached || typeof window === 'undefined') {
      return;
    }
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('offline', handleOffline);
    networkListenersAttached = false;
  };

  const start = async (): Promise<void> => {
    if (hasStarted) {
      return;
    }
    isDisposed = false;
    hasStarted = true;
    const runId = ++currentRunId;
    attachNetworkListeners();
    emitState({ isOffline: !checkOnline() });

    if (!isSupported) {
      emitState({ swStatus: 'UNSUPPORTED' });
      return;
    }

    const mswActive = await checkMswActive();
    if (isDisposed || runId !== currentRunId) {
      return;
    }
    if (mswActive) {
      emitState({ swStatus: 'BYPASSED_MSW' });
      options.onEvent?.({
        level: 'INFO',
        message: 'PWA service worker registration bypassed because MSW browser worker is active.',
        context: { swStatus: 'BYPASSED_MSW' },
      });
      return;
    }

    const hasInjectedRegister =
      options.registerSW !== undefined || options.loadRegisterSw !== undefined;
    const isTestEnv =
      options.isTestEnvironment ??
      (typeof import.meta !== 'undefined' && import.meta.env?.MODE === 'test');
    const isDevEnv =
      options.isDevEnvironment ??
      (typeof import.meta !== 'undefined' && import.meta.env?.DEV === true);

    if (!hasInjectedRegister && (isTestEnv || (isDevEnv && options.enableInDev !== true))) {
      return;
    }

    if (updateServiceWorkerFn !== null) {
      return;
    }

    try {
      const registerSW =
        options.registerSW ??
        (options.loadRegisterSw ? await options.loadRegisterSw() : createNativeRegisterSw());
      if (isDisposed || runId !== currentRunId) {
        return;
      }

      const updateFn = registerSW({
        immediate: false,
        onNeedRefresh: () => {
          emitState({
            needRefresh: true,
            swStatus: 'UPDATE_READY',
          });
        },
        onOfflineReady: () => {
          emitState({
            offlineReady: true,
            swStatus: state.needRefresh ? 'UPDATE_READY' : 'REGISTERED',
          });
        },
        onRegisteredSW: (_swUrl, registration) => {
          const hasWaitingWorker = Boolean(registration?.waiting);
          emitState({
            swStatus: hasWaitingWorker || state.needRefresh ? 'UPDATE_READY' : 'REGISTERED',
            ...(hasWaitingWorker ? { needRefresh: true } : {}),
          });
        },
        onRegisterError: (error) => {
          emitState({
            registrationError: true,
            swStatus: 'IDLE',
          });
          options.onEvent?.({
            level: 'ERROR',
            message: 'PWA service worker registration failed.',
            error,
          });
        },
      });

      updateServiceWorkerFn = updateFn;
      if (state.swStatus === 'IDLE') {
        emitState({ swStatus: 'REGISTERED' });
      }
    } catch (error: unknown) {
      emitState({
        registrationError: true,
        swStatus: 'IDLE',
      });
      options.onEvent?.({
        level: 'ERROR',
        message: 'Failed to load PWA registration runtime.',
        error,
      });
    }
  };

  const applyUpdate = async (): Promise<void> => {
    if (isDisposed || state.isApplyingUpdate || updateServiceWorkerFn === null) {
      return;
    }

    emitState({ isApplyingUpdate: true });
    try {
      await updateServiceWorkerFn(true);
      emitState({
        needRefresh: false,
        isApplyingUpdate: false,
      });
    } catch (error: unknown) {
      emitState({ isApplyingUpdate: false });
      options.onEvent?.({
        level: 'ERROR',
        message: 'Failed to apply pending PWA service worker update.',
        error,
      });
    }
  };

  const dismissUpdate = (): void => {
    emitState({ needRefresh: false });
  };

  const dismissReconnectedNotice = (): void => {
    emitState({ reconnectedNoticeVisible: false });
  };

  const dispose = (): void => {
    isDisposed = true;
    hasStarted = false;
    currentRunId += 1;
    detachNetworkListeners();
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start,
    applyUpdate,
    dismissUpdate,
    dismissReconnectedNotice,
    dispose,
  };
}
