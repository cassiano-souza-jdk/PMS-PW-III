import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createNativeRegisterSw,
  createPwaController,
  type PwaRegisterSwFn,
  type PwaRegisterSwOptions,
} from './pwa-controller';

class MockWorkerEventTarget extends EventTarget {
  state: ServiceWorkerState = 'installing';
  readonly postMessage = vi.fn();
}

class MockRegistrationEventTarget extends EventTarget {
  installing: ServiceWorker | null = null;
  waiting: ServiceWorker | null = null;
  active: ServiceWorker | null = null;
}

class MockServiceWorkerContainer extends EventTarget {
  controller: ServiceWorker | null = null;
  register =
    vi.fn<
      (scriptURL: string | URL, options?: RegistrationOptions) => Promise<ServiceWorkerRegistration>
    >();
}

describe('createPwaController', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('marca status como UNSUPPORTED quando Service Worker não é suportado', async () => {
    const registerSW = vi.fn<PwaRegisterSwFn>();
    const controller = createPwaController({
      isServiceWorkerSupported: () => false,
      registerSW,
    });

    await controller.start();

    expect(controller.getState()).toMatchObject({
      isSupported: false,
      swStatus: 'UNSUPPORTED',
      needRefresh: false,
    });
    expect(registerSW).not.toHaveBeenCalled();

    controller.dispose();
  });

  it('bloqueia registro de PWA quando MSW browser estiver ativo (BYPASSED_MSW)', async () => {
    const registerSW = vi.fn<PwaRegisterSwFn>();
    const onEvent = vi.fn();
    const controller = createPwaController({
      isServiceWorkerSupported: () => true,
      isMswActive: async () => true,
      registerSW,
      onEvent,
    });

    await controller.start();

    expect(controller.getState().swStatus).toBe('BYPASSED_MSW');
    expect(registerSW).not.toHaveBeenCalled();
    expect(onEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'INFO',
        context: { swStatus: 'BYPASSED_MSW' },
      }),
    );

    controller.dispose();
  });

  it('não tenta registrar em modo test sem injeção explícita', async () => {
    const controller = createPwaController({
      isServiceWorkerSupported: () => true,
      isMswActive: () => false,
      isTestEnvironment: true,
    });

    await controller.start();

    expect(controller.getState()).toMatchObject({
      isSupported: true,
      swStatus: 'IDLE',
      registrationError: false,
    });

    controller.dispose();
  });

  it('registra com immediate: false, suporta "Mais tarde" sem reload e executa updateServiceWorker(true) apenas em applyUpdate', async () => {
    let capturedOptions: PwaRegisterSwOptions | undefined;
    const updateServiceWorker = vi.fn(async (_reloadPage?: boolean) => {});
    const registerSW = vi.fn<PwaRegisterSwFn>((options) => {
      capturedOptions = options;
      return updateServiceWorker;
    });

    const controller = createPwaController({
      isServiceWorkerSupported: () => true,
      isMswActive: () => false,
      registerSW,
    });

    await controller.start();

    expect(registerSW).toHaveBeenCalledTimes(1);
    expect(capturedOptions?.immediate).toBe(false);
    expect(controller.getState().swStatus).toBe('REGISTERED');

    capturedOptions?.onOfflineReady?.();
    expect(controller.getState().offlineReady).toBe(true);

    capturedOptions?.onNeedRefresh?.();
    expect(controller.getState()).toMatchObject({
      needRefresh: true,
      swStatus: 'UPDATE_READY',
    });
    expect(updateServiceWorker).not.toHaveBeenCalled();

    // "Mais tarde": oculta prompt sem recarregar nem chamar updateServiceWorker
    controller.dismissUpdate();
    expect(controller.getState().needRefresh).toBe(false);
    expect(updateServiceWorker).not.toHaveBeenCalled();

    // Nova notificação e confirmação explícita ("Atualizar agora")
    capturedOptions?.onNeedRefresh?.();
    expect(controller.getState().needRefresh).toBe(true);

    await controller.applyUpdate();
    expect(updateServiceWorker).toHaveBeenCalledTimes(1);
    expect(updateServiceWorker).toHaveBeenCalledWith(true);
    expect(controller.getState()).toMatchObject({
      needRefresh: false,
      isApplyingUpdate: false,
    });

    controller.dispose();
  });

  it('monitora eventos window offline/online, sinaliza reconexão e limpa listeners no dispose', async () => {
    let online = true;
    const controller = createPwaController({
      isServiceWorkerSupported: () => false,
      isOnline: () => online,
    });

    const listener = vi.fn();
    const unsubscribe = controller.subscribe(listener);

    await controller.start();
    expect(controller.getState()).toMatchObject({
      isOffline: false,
      reconnectedNoticeVisible: false,
    });

    online = false;
    window.dispatchEvent(new Event('offline'));
    expect(controller.getState()).toMatchObject({
      isOffline: true,
      reconnectedNoticeVisible: false,
    });

    online = true;
    window.dispatchEvent(new Event('online'));
    expect(controller.getState()).toMatchObject({
      isOffline: false,
      reconnectedNoticeVisible: true,
    });

    controller.dismissReconnectedNotice();
    expect(controller.getState().reconnectedNoticeVisible).toBe(false);

    unsubscribe();
    controller.dispose();

    const callCountBeforeDisposeEvents = listener.mock.calls.length;
    window.dispatchEvent(new Event('offline'));
    expect(listener).toHaveBeenCalledTimes(callCountBeforeDisposeEvents);
  });

  it('registra erro de registro PWA sem lançar exceção', async () => {
    let capturedOptions: PwaRegisterSwOptions | undefined;
    const onEvent = vi.fn();
    const registerSW = vi.fn<PwaRegisterSwFn>((options) => {
      capturedOptions = options;
      return async () => {};
    });

    const controller = createPwaController({
      isServiceWorkerSupported: () => true,
      isMswActive: () => false,
      registerSW,
      onEvent,
    });

    await controller.start();
    capturedOptions?.onRegisterError?.(new Error('SW registration blocked'));

    expect(controller.getState()).toMatchObject({
      registrationError: true,
      swStatus: 'IDLE',
    });
    expect(onEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'ERROR',
      }),
    );

    controller.dispose();
  });
});

describe('createNativeRegisterSw', () => {
  const originalServiceWorkerDescriptor = Object.getOwnPropertyDescriptor(
    navigator,
    'serviceWorker',
  );

  function installMockServiceWorker(container: MockServiceWorkerContainer): void {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: container,
    });
  }

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalServiceWorkerDescriptor !== undefined) {
      Object.defineProperty(navigator, 'serviceWorker', originalServiceWorkerDescriptor);
    } else {
      delete (navigator as unknown as { serviceWorker?: unknown }).serviceWorker;
    }
  });

  it('dispara onRegisteredSW e onNeedRefresh quando registration.waiting já existe', async () => {
    const swContainer = new MockServiceWorkerContainer();
    const waitingWorker = new MockWorkerEventTarget();
    const registration = new MockRegistrationEventTarget();
    registration.waiting = waitingWorker as unknown as ServiceWorker;
    swContainer.register.mockResolvedValue(registration as unknown as ServiceWorkerRegistration);
    installMockServiceWorker(swContainer);

    const onRegisteredSW = vi.fn();
    const onNeedRefresh = vi.fn();
    const registerSW = createNativeRegisterSw();
    registerSW({
      immediate: true,
      onRegisteredSW,
      onNeedRefresh,
    });

    await vi.waitFor(() => {
      expect(swContainer.register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
      expect(onRegisteredSW).toHaveBeenCalledWith('/sw.js', registration);
      expect(onNeedRefresh).toHaveBeenCalledTimes(1);
    });
  });

  it('observa updatefound -> installed e diferencia onNeedRefresh (com controller) vs onOfflineReady (sem controller)', async () => {
    // Caso 1: sem controller ativo -> onOfflineReady
    const firstContainer = new MockServiceWorkerContainer();
    const firstRegistration = new MockRegistrationEventTarget();
    firstContainer.register.mockResolvedValue(
      firstRegistration as unknown as ServiceWorkerRegistration,
    );
    installMockServiceWorker(firstContainer);

    const onOfflineReady = vi.fn();
    const onNeedRefreshFirst = vi.fn();
    createNativeRegisterSw()({
      immediate: true,
      onOfflineReady,
      onNeedRefresh: onNeedRefreshFirst,
    });

    await vi.waitFor(() => {
      expect(firstContainer.register).toHaveBeenCalledTimes(1);
    });

    const firstInstalling = new MockWorkerEventTarget();
    firstRegistration.installing = firstInstalling as unknown as ServiceWorker;
    firstRegistration.dispatchEvent(new Event('updatefound'));
    firstInstalling.state = 'installed';
    firstInstalling.dispatchEvent(new Event('statechange'));

    expect(onOfflineReady).toHaveBeenCalledTimes(1);
    expect(onNeedRefreshFirst).not.toHaveBeenCalled();

    // Caso 2: com controller ativo -> onNeedRefresh
    const secondContainer = new MockServiceWorkerContainer();
    secondContainer.controller = new MockWorkerEventTarget() as unknown as ServiceWorker;
    const secondRegistration = new MockRegistrationEventTarget();
    secondContainer.register.mockResolvedValue(
      secondRegistration as unknown as ServiceWorkerRegistration,
    );
    installMockServiceWorker(secondContainer);

    const onNeedRefreshSecond = vi.fn();
    const onOfflineReadySecond = vi.fn();
    createNativeRegisterSw()({
      immediate: true,
      onNeedRefresh: onNeedRefreshSecond,
      onOfflineReady: onOfflineReadySecond,
    });

    await vi.waitFor(() => {
      expect(secondContainer.register).toHaveBeenCalledTimes(1);
    });

    const secondInstalling = new MockWorkerEventTarget();
    secondRegistration.installing = secondInstalling as unknown as ServiceWorker;
    secondRegistration.dispatchEvent(new Event('updatefound'));
    secondInstalling.state = 'installed';
    secondInstalling.dispatchEvent(new Event('statechange'));

    expect(onNeedRefreshSecond).toHaveBeenCalledTimes(1);
    expect(onOfflineReadySecond).not.toHaveBeenCalled();
  });

  it('updateServiceWorker(true) envia SKIP_WAITING ao waiting worker e recarrega uma única vez em controllerchange', async () => {
    const swContainer = new MockServiceWorkerContainer();
    const waitingWorker = new MockWorkerEventTarget();
    const registration = new MockRegistrationEventTarget();
    registration.waiting = waitingWorker as unknown as ServiceWorker;
    swContainer.register.mockResolvedValue(registration as unknown as ServiceWorkerRegistration);
    installMockServiceWorker(swContainer);

    const reloadPage = vi.fn();
    const registerSW = createNativeRegisterSw({ reloadPage });
    const updateServiceWorker = registerSW({ immediate: true });

    // Não recarrega nem envia SKIP_WAITING antes de updateServiceWorker
    swContainer.dispatchEvent(new Event('controllerchange'));
    expect(waitingWorker.postMessage).not.toHaveBeenCalled();
    expect(reloadPage).not.toHaveBeenCalled();

    await updateServiceWorker(true);
    expect(waitingWorker.postMessage).toHaveBeenCalledTimes(1);
    expect(waitingWorker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });

    swContainer.dispatchEvent(new Event('controllerchange'));
    swContainer.dispatchEvent(new Event('controllerchange'));
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it('rejeição em navigator.serviceWorker.register aciona onRegisterError sem lançar rejeição não tratada', async () => {
    const swContainer = new MockServiceWorkerContainer();
    const failure = new Error('Register failed');
    swContainer.register.mockRejectedValue(failure);
    installMockServiceWorker(swContainer);

    const onRegisterError = vi.fn();
    const updateServiceWorker = createNativeRegisterSw()({
      immediate: true,
      onRegisterError,
    });

    await vi.waitFor(() => {
      expect(onRegisterError).toHaveBeenCalledWith(failure);
    });

    // Chamar updateServiceWorker após falha também retorna com segurança
    await expect(updateServiceWorker(true)).resolves.toBeUndefined();
  });
});
