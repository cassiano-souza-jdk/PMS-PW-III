import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test.describe('PMS Phase 12 — Backups, Trash, Unified Settings, Onboarding & Help E2E', () => {
  test('ADMIN, MANAGER and MEMBER exercise /backups (create + real JSON download + preview), /projects -> /trash restore, /settings, /onboarding (steps + banner sync), /help search, and MEMBER Default Deny restrictions with zero console/page errors or native dialogs', async ({
    page,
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

    async function switchDemoRole(
      buttonName: 'Entrar como Membro' | 'Entrar como Administrador' | 'Entrar como Gestor',
    ): Promise<void> {
      await page.getByRole('button', { name: 'Sair' }).click();
      await expect(page).toHaveURL(/\/login$/);
      await page.goto('/demo');
      await expect(
        page.getByRole('heading', { level: 1, name: 'Acesso rápido — Ambiente Demonstrativo' }),
      ).toBeVisible();
      await page.getByRole('button', { name: buttonName }).click();
      await expect(page).toHaveURL(/\/organizations$/);
    }

    const primaryNav = page.getByRole('navigation', { name: 'Navegação principal' });

    // -------------------------------------------------------------------------
    // 1. ADMIN — /backups, /projects -> /trash restore, /settings, /onboarding, /help
    // -------------------------------------------------------------------------
    await page.goto('/demo');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Acesso rápido — Ambiente Demonstrativo' }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Entrar como Administrador' }).click();
    await expect(page).toHaveURL(/\/organizations$/);

    // /backups: create manual backup, download real JSON, preview import
    await primaryNav.getByRole('link', { name: 'Backups' }).click();
    await expect(page).toHaveURL(/\/backups$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Backups, exportação e restauração' }),
    ).toBeVisible();

    await page.getByLabel('Justificativa do backup (opcional)').fill('Snapshot E2E Fase 12');
    await page.getByRole('button', { name: 'Criar backup manual' }).click();
    await expect(page.getByText(/Backup Manual criado com sucesso/).first()).toBeVisible();

    const [backupDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Exportar organização (JSON SHA-256)' }).click(),
    ]);
    expect(backupDownload.suggestedFilename()).toMatch(/\.json$/);

    const downloadPath = await backupDownload.path();
    expect(downloadPath).toBeTruthy();
    const downloadedJson = await readFile(downloadPath!, 'utf8');
    const parsedEnvelope = JSON.parse(downloadedJson) as {
      readonly schemaVersion: number;
      readonly integrityHash: string;
      readonly collections: Record<string, unknown>;
    };
    expect(parsedEnvelope.schemaVersion).toBe(2);
    expect(parsedEnvelope.integrityHash).toMatch(/^[a-f0-9]{64}$/);
    expect(parsedEnvelope.collections.localCredentials).toBeUndefined();
    expect(parsedEnvelope.collections.userSessions).toBeUndefined();

    await page.getByRole('textbox', { name: 'Pré-visualizar importação' }).fill(downloadedJson);
    await page.getByRole('button', { name: 'Pré-visualizar importação' }).click();
    await expect(page.getByText('SHA-256 verificado', { exact: true })).toBeVisible();

    // /projects -> create project, delete project -> restore via /trash
    await primaryNav.getByRole('link', { name: 'Projetos' }).click();
    await expect(page).toHaveURL(/\/projects$/);
    await page.locator('#create-project-name').fill('Projeto Lixeira E2E');
    await page.getByRole('button', { name: 'Criar projeto' }).click();
    await expect(page.getByText('Projeto "Projeto Lixeira E2E" criado com sucesso.')).toBeVisible();

    await page
      .getByRole('button', { name: /Projeto Lixeira E2E/ })
      .first()
      .click();
    await page.getByRole('button', { name: 'Excluir projeto' }).first().click();
    await page.locator('#delete-project-reason').fill('Teste exclusão lógica E2E');
    await page.getByRole('button', { name: 'Excluir projeto' }).last().click();
    await expect(
      page.getByText('Projeto "Projeto Lixeira E2E" excluído com sucesso.').first(),
    ).toBeVisible();

    await primaryNav.getByRole('link', { name: 'Lixeira' }).click();
    await expect(page).toHaveURL(/\/trash$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Lixeira' })).toBeVisible();
    await expect(page.getByText('Projeto Lixeira E2E')).toBeVisible();

    const deletedProjectCard = page.locator('li').filter({ hasText: 'Projeto Lixeira E2E' });
    await deletedProjectCard.getByRole('button', { name: 'Restaurar' }).click();
    await expect(
      page.getByText('Item "Projeto Lixeira E2E" restaurado com sucesso.').first(),
    ).toBeVisible();

    await primaryNav.getByRole('link', { name: 'Projetos' }).click();
    await expect(page.getByRole('button', { name: /Projeto Lixeira E2E/ }).first()).toBeVisible();

    // /settings -> update §12 settings
    await primaryNav.getByRole('link', { name: 'Configurações' }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(
      page.getByRole('heading', {
        level: 2,
        name: 'Políticas organizacionais, calendário e padrões de acesso',
      }),
    ).toBeVisible();

    await page.getByLabel('Validade padrão dos convites (dias)').fill('21');
    await page.getByLabel('Janela para edição de comentários (minutos; 0 = bloqueado)').fill('10');
    await page.getByLabel('Justificativa da alteração (opcional)').fill('Ajuste E2E §12');
    await page.getByRole('button', { name: 'Salvar configurações organizacionais' }).click();
    await expect(
      page.getByText(
        'Configurações organizacionais salvas com sucesso e registradas na auditoria.',
      ),
    ).toBeVisible();

    // /onboarding -> banner synced, complete mandatory, skip optional, dismiss & reopen
    const adminBanner = page.getByRole('region', {
      name: 'Guia contextual de primeiros passos (Onboarding)',
    });
    await expect(adminBanner).toBeVisible();
    await adminBanner.getByRole('link', { name: 'Continuar onboarding' }).click();
    await expect(page).toHaveURL(/\/onboarding$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Onboarding — Primeiros passos' }),
    ).toBeVisible();

    const adminMandatoryItem = page
      .locator('li')
      .filter({ hasText: 'Revisar configurações e políticas da organização' });
    await expect(
      adminMandatoryItem.getByRole('button', { name: 'Pular etapa opcional' }),
    ).toHaveCount(0);
    await adminMandatoryItem.getByRole('button', { name: 'Concluir etapa' }).click();
    await expect(page.getByText('Etapa marcada como concluída.').first()).toBeVisible();

    const adminOptionalItem = page
      .locator('li')
      .filter({ hasText: 'Criar primeiro backup de segurança' });
    await adminOptionalItem.getByRole('button', { name: 'Pular etapa opcional' }).click();
    await expect(page.getByText('Etapa opcional marcada como pulada.').first()).toBeVisible();

    await page.getByRole('button', { name: 'Dispensar onboarding' }).click();
    await expect(adminBanner).toBeHidden();

    await page.getByRole('button', { name: 'Reabrir guia de onboarding' }).click();
    await expect(adminBanner).toBeVisible();

    // /help -> search & filter
    await primaryNav.getByRole('link', { name: 'Ajuda' }).click();
    await expect(page).toHaveURL(/\/help$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Central de ajuda contextual' }),
    ).toBeVisible();
    await page.getByLabel('Pesquisar na ajuda').fill('kanban');
    await expect(page.getByText('Quadro Kanban, colunas e limites WIP')).toBeVisible();
    await page.getByRole('button', { name: 'Limpar filtros' }).click();

    // -------------------------------------------------------------------------
    // 2. MANAGER — /trash scope, /onboarding, /help; /backups & /settings hidden
    // -------------------------------------------------------------------------
    await switchDemoRole('Entrar como Gestor');

    await expect(primaryNav.getByRole('link', { name: 'Backups' })).toHaveCount(0);
    await expect(primaryNav.getByRole('link', { name: 'Configurações' })).toHaveCount(0);
    await expect(primaryNav.getByRole('link', { name: 'Lixeira' })).toBeVisible();

    await primaryNav.getByRole('link', { name: 'Lixeira' }).click();
    await expect(page).toHaveURL(/\/trash$/);
    await expect(
      page.getByText(
        'Escopo Gestor (MANAGER): são exibidos apenas itens excluídos vinculados aos projetos que você gerencia (sem entidades globais da organização).',
      ),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Excluir definitivamente' })).toHaveCount(0);

    await primaryNav.getByRole('link', { name: 'Onboarding' }).click();
    await expect(page).toHaveURL(/\/onboarding$/);
    const managerOptionalItem = page
      .locator('li')
      .filter({ hasText: 'Inspecionar colunas e limites WIP no Kanban' });
    await managerOptionalItem.getByRole('button', { name: 'Pular etapa opcional' }).click();
    await expect(page.getByText('Etapa opcional marcada como pulada.').first()).toBeVisible();

    // -------------------------------------------------------------------------
    // 3. MEMBER — /backups & /trash hidden in header (Default Deny), direct access restricted, /onboarding & /help
    // -------------------------------------------------------------------------
    await switchDemoRole('Entrar como Membro');

    await expect(primaryNav.getByRole('link', { name: 'Backups' })).toHaveCount(0);
    await expect(primaryNav.getByRole('link', { name: 'Lixeira' })).toHaveCount(0);
    await expect(primaryNav.getByRole('link', { name: 'Configurações' })).toHaveCount(0);
    await expect(primaryNav.getByRole('link', { name: 'Onboarding' })).toBeVisible();
    await expect(primaryNav.getByRole('link', { name: 'Ajuda' })).toBeVisible();

    await page.goto('/backups');
    await expect(
      page.getByText(
        /não possui permissão para visualizar ou gerenciar backups desta organização/i,
      ),
    ).toBeVisible();

    await page.goto('/trash');
    await expect(page.getByText(/Acesso restrito à Lixeira/i)).toBeVisible();

    await primaryNav.getByRole('link', { name: 'Onboarding' }).click();
    await expect(page).toHaveURL(/\/onboarding$/);
    const memberBanner = page.getByRole('region', {
      name: 'Guia contextual de primeiros passos (Onboarding)',
    });
    await expect(memberBanner).toBeVisible();

    const memberMandatoryItem = page
      .locator('li')
      .filter({ hasText: 'Conferir seu perfil e sessões ativas' });
    await memberMandatoryItem.getByRole('button', { name: 'Concluir etapa' }).click();
    await expect(page.getByText('Etapa marcada como concluída.').first()).toBeVisible();

    await page.getByRole('button', { name: 'Dispensar onboarding' }).click();
    await expect(memberBanner).toBeHidden();

    await primaryNav.getByRole('link', { name: 'Ajuda' }).click();
    await expect(page).toHaveURL(/\/help$/);
    await page.getByLabel('Pesquisar na ajuda').fill('lixeira');
    await expect(
      page.getByText('Regras de restauração e exclusão definitiva na Lixeira'),
    ).toBeVisible();
    await expect(
      page.getByText('Backups, exportação JSON com SHA-256 e restauração segura'),
    ).toHaveCount(0);

    // Final invariants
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
