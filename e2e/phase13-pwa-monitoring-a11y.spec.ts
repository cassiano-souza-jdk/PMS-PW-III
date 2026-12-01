import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

const DEMO_ORG_ID = '11111111-1111-4111-8111-111111111101';

test.describe('PMS Phase 13 — PWA Manifest/SW, Offline/Reconnection, /monitoring & WCAG 2.2 AA E2E', () => {
  test('verifies manifest.webmanifest & sw.js, PWA SW registration, offline/reconnection banners, ADMIN /monitoring (diagnostics, filters, redacted JSON download), keyboard/landmarks a11y, and MEMBER restriction with zero console/page errors', async ({
    page,
    context,
    request,
  }) => {
    const consoleErrors: string[] = [];
    const consoleWarnings: string[] = [];
    const pageErrors: string[] = [];
    const nativeDialogs: string[] = [];

    page.on('console', (message) => {
      if (message.type() === 'error') {
        consoleErrors.push(message.text());
      } else if (message.type() === 'warning') {
        consoleWarnings.push(message.text());
      }
    });
    page.on('pageerror', (error) => {
      pageErrors.push(error.message);
    });
    page.on('dialog', async (dialog) => {
      nativeDialogs.push(`${dialog.type()}:${dialog.message()}`);
      await dialog.dismiss();
    });

    await page.addInitScript(() => {
      Reflect.set(window, '__pmsNativeConfirmCount', 0);
      Reflect.set(window, '__pmsNativeAlertCount', 0);
      window.confirm = () => {
        const current = Number(Reflect.get(window, '__pmsNativeConfirmCount') ?? 0);
        Reflect.set(window, '__pmsNativeConfirmCount', current + 1);
        return false;
      };
      window.alert = () => {
        const current = Number(Reflect.get(window, '__pmsNativeAlertCount') ?? 0);
        Reflect.set(window, '__pmsNativeAlertCount', current + 1);
      };
    });

    // -------------------------------------------------------------------------
    // 1. PWA Manifest & Service Worker endpoints (vite preview serving dist/)
    // -------------------------------------------------------------------------
    const manifestResponse = await request.get('/manifest.webmanifest');
    expect(manifestResponse.status()).toBe(200);
    const manifestJson = (await manifestResponse.json()) as {
      readonly name?: string;
      readonly short_name?: string;
      readonly display?: string;
      readonly icons?: ReadonlyArray<{ readonly src?: string; readonly sizes?: string }>;
    };
    expect(manifestJson.short_name).toBe('PMS');
    expect(manifestJson.display).toBe('standalone');
    expect(Array.isArray(manifestJson.icons)).toBe(true);
    expect(manifestJson.icons!.length).toBeGreaterThanOrEqual(2);

    const swResponse = await request.get('/sw.js');
    expect(swResponse.status()).toBe(200);
    const swBody = await swResponse.text();
    expect(swBody.length).toBeGreaterThan(0);

    // -------------------------------------------------------------------------
    // 2. Load app on /demo, verify PWA SW registration (no MSW controlling /)
    // -------------------------------------------------------------------------
    await page.goto('/demo');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Acesso rápido — Ambiente Demonstrativo' }),
    ).toBeVisible();

    await expect
      .poll(async () => {
        return page.evaluate(async () => {
          if (!('serviceWorker' in navigator)) {
            return { supported: false, hasPwaSw: false, hasMswSw: false };
          }
          const regs = await navigator.serviceWorker.getRegistrations();
          const urls = regs.flatMap((reg) =>
            [reg.active?.scriptURL, reg.installing?.scriptURL, reg.waiting?.scriptURL].filter(
              (url): url is string => typeof url === 'string',
            ),
          );
          return {
            supported: true,
            hasPwaSw: urls.some((url) => url.endsWith('/sw.js')),
            hasMswSw: urls.some((url) => url.includes('mockServiceWorker')),
          };
        });
      })
      .toEqual({ supported: true, hasPwaSw: true, hasMswSw: false });

    // Login as ADMIN
    await page.getByRole('button', { name: 'Entrar como Administrador' }).click();
    await expect(page).toHaveURL(/\/organizations$/);

    // -------------------------------------------------------------------------
    // 3. Offline / Reconnection simulation preserving UI operation
    // -------------------------------------------------------------------------
    const primaryNav = page.getByRole('navigation', { name: 'Navegação principal' });
    await primaryNav.getByRole('link', { name: 'Projetos' }).click();
    await expect(page).toHaveURL(/\/projects$/);

    const projectNameInput = page.locator('#create-project-name');
    await projectNameInput.fill('Rascunho Offline E2E');

    await context.setOffline(true);
    const offlineBanner = page.getByRole('region', {
      name: 'Estado de conectividade do aplicativo',
    });
    await expect(offlineBanner).toBeVisible();
    const offlineStatus = offlineBanner.getByRole('status');
    await expect(offlineStatus).toHaveAttribute('aria-live', 'polite');
    await expect(
      offlineBanner.getByText('Sem conexão com a internet — operando localmente'),
    ).toBeVisible();
    await expect(projectNameInput).toHaveValue('Rascunho Offline E2E');

    await context.setOffline(false);
    const reconnectedBanner = page.getByRole('region', {
      name: 'Estado de conectividade do aplicativo',
    });
    await expect(reconnectedBanner.getByRole('status')).toHaveAttribute('aria-live', 'polite');
    await expect(reconnectedBanner.getByText('Conexão restabelecida')).toBeVisible();
    await reconnectedBanner.getByRole('button', { name: 'Dispensar aviso' }).click();
    await expect(reconnectedBanner).toBeHidden();
    await expect(projectNameInput).toHaveValue('Rascunho Offline E2E');

    // -------------------------------------------------------------------------
    // 4. Seed technical logs in pms_monitoring_db & exercise /monitoring as ADMIN
    // -------------------------------------------------------------------------
    const nowIso = new Date().toISOString();
    const expiresIso = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    await page.evaluate(
      async ({ orgId, occurredAt, expiresAt }) => {
        await new Promise<void>((resolve, reject) => {
          const requestDb = indexedDB.open('pms_monitoring_db');
          requestDb.onerror = () =>
            reject(requestDb.error ?? new Error('Failed to open monitoring db'));
          requestDb.onsuccess = () => {
            const db = requestDb.result;
            const tx = db.transaction('technicalLogs', 'readwrite');
            const store = tx.objectStore('technicalLogs');
            store.put({
              id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01',
              organizationScopeKey: orgId,
              organizationId: orgId,
              level: 'ERROR',
              source: 'PERSISTENCE',
              message: 'Erro técnico E2E persistência',
              occurredAt,
              expiresAt,
              routePath: '/projects',
              context: {
                password: 'e2e-plain-password',
                token: 'e2e-plain-token',
                cookie: 'e2e-plain-cookie',
                authorization: 'Bearer e2e-plain-jwt',
                safeDetail: 'e2e-visible-detail',
              },
            });
            store.put({
              id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02',
              organizationScopeKey: orgId,
              organizationId: orgId,
              level: 'WARN',
              source: 'NETWORK',
              message: 'Alerta técnico E2E rede',
              occurredAt,
              expiresAt,
              routePath: '/organizations',
            });
            store.put({
              id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa03',
              organizationScopeKey: '__GLOBAL__',
              level: 'INFO',
              source: 'PWA',
              message: 'Evento global PWA E2E',
              occurredAt,
              expiresAt,
              routePath: '/demo',
            });
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error ?? new Error('Transaction failed'));
          };
        });
      },
      { orgId: DEMO_ORG_ID, occurredAt: nowIso, expiresAt: expiresIso },
    );

    await primaryNav.getByRole('link', { name: 'Monitoramento e Diagnóstico' }).click();
    await expect(page).toHaveURL(/\/monitoring$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Monitoramento e Diagnóstico' }),
    ).toBeVisible();

    // Diagnostics summary
    await expect(page.getByText('pms_monitoring_db', { exact: true })).toBeVisible();
    await expect(page.getByText('v2', { exact: true })).toBeVisible();
    await expect(page.getByText('Online', { exact: true })).toBeVisible();
    await expect(page.getByText(/Registrado e ativo|Atualização pendente/)).toBeVisible();

    // Seeded logs visible
    await expect(page.getByText('Erro técnico E2E persistência')).toBeVisible();
    await expect(page.getByText('Alerta técnico E2E rede')).toBeVisible();

    // Filter by ERROR -> WARN hidden
    await page.getByLabel('Nível').selectOption('ERROR');
    await page.getByRole('button', { name: 'Aplicar filtros' }).click();
    await expect(page.getByText('Erro técnico E2E persistência')).toBeVisible();
    await expect(page.getByText('Alerta técnico E2E rede')).toHaveCount(0);

    // Clear filters and include __GLOBAL__ scope
    await page.getByRole('button', { name: 'Limpar filtros' }).click();
    await page.getByLabel('Incluir logs globais pré-login (__GLOBAL__)').check();
    await page.getByRole('button', { name: 'Aplicar filtros' }).click();
    await expect(page.getByText('Global (__GLOBAL__)')).toBeVisible();
    await expect(page.getByText('Evento global PWA E2E')).toBeVisible();

    // Export redacted JSON via Playwright download event and inspect file content
    const [monitoringDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Exportar diagnóstico (JSON redigido)' }).click(),
    ]);
    expect(monitoringDownload.suggestedFilename()).toMatch(/\.json$/);
    const downloadPath = await monitoringDownload.path();
    expect(downloadPath).toBeTruthy();
    const exportedJsonText = await readFile(downloadPath!, 'utf8');

    expect(exportedJsonText).not.toContain('e2e-plain-password');
    expect(exportedJsonText).not.toContain('e2e-plain-token');
    expect(exportedJsonText).not.toContain('e2e-plain-cookie');
    expect(exportedJsonText).not.toContain('e2e-plain-jwt');
    expect(exportedJsonText).toContain('e2e-visible-detail');

    const exportedEnvelope = JSON.parse(exportedJsonText) as {
      readonly formatVersion: string;
      readonly logs: ReadonlyArray<{ readonly context?: Readonly<Record<string, unknown>> }>;
    };
    expect(exportedEnvelope.formatVersion).toBe('1.0.0');
    const redactedEntry = exportedEnvelope.logs.find(
      (item) => item.context?.password !== undefined,
    );
    expect(redactedEntry?.context).toEqual({
      password: '[REDACTED]',
      token: '[REDACTED]',
      cookie: '[REDACTED]',
      authorization: '[REDACTED]',
      safeDetail: 'e2e-visible-detail',
    });

    // Landmarks & keyboard accessibility (skip link + Tab navigation)
    await expect(page.getByRole('banner')).toBeVisible();
    await expect(primaryNav).toBeVisible();
    await expect(page.locator('main#main-content')).toBeVisible();
    await expect(page.getByRole('contentinfo')).toBeVisible();

    const skipLink = page.getByRole('link', { name: 'Pular para o conteúdo principal' });
    await skipLink.focus();
    await expect(skipLink).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('main#main-content')).toBeFocused();

    // Verify Tab moves focus across interactive controls on /monitoring
    const refreshButton = page.getByRole('button', { name: 'Atualizar diagnóstico' });
    await refreshButton.focus();
    await expect(refreshButton).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(
      page.getByRole('button', { name: 'Exportar diagnóstico (JSON redigido)' }),
    ).toBeFocused();

    // -------------------------------------------------------------------------
    // 5. Switch to MEMBER -> /monitoring blocked without log leakage
    // -------------------------------------------------------------------------
    await page.getByRole('button', { name: 'Sair' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto('/demo');
    await page.getByRole('button', { name: 'Entrar como Membro' }).click();
    await expect(page).toHaveURL(/\/organizations$/);

    await expect(primaryNav.getByRole('link', { name: 'Monitoramento e Diagnóstico' })).toHaveCount(
      0,
    );

    await page.goto('/monitoring');
    await expect(page.getByText(/Acesso restrito: apenas Administradores \(ADMIN\)/)).toBeVisible();
    await expect(page.getByText('pms_monitoring_db', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Erro técnico E2E persistência')).toHaveCount(0);
    await expect(page.getByText('Evento global PWA E2E')).toHaveCount(0);

    // -------------------------------------------------------------------------
    // Final invariants
    // -------------------------------------------------------------------------
    const nativeDialogCounters = await page.evaluate(() => ({
      confirmCalls: Number(Reflect.get(window, '__pmsNativeConfirmCount') ?? 0),
      alertCalls: Number(Reflect.get(window, '__pmsNativeAlertCount') ?? 0),
    }));
    expect(nativeDialogCounters.confirmCalls).toBe(0);
    expect(nativeDialogCounters.alertCalls).toBe(0);
    expect(nativeDialogs).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect([...consoleErrors, ...consoleWarnings].join('\n')).not.toContain('MISSING_TRANSLATION');
    expect(pageErrors).toEqual([]);
  });
});
