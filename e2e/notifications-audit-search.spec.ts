import { expect, test } from '@playwright/test';

test.describe('PMS Phase 11 — Notifications, Audit Trail & Global Search E2E', () => {
  test('ADMIN, MANAGER and MEMBER exercise bell popover, /notifications, /notifications/preferences, Ctrl+K & /search (zero internal notes), /audit (filters, detail modal, CSV/PDF/JSON downloads), /projects/:projectId/audit shortcut and MEMBER audit block with zero console/page errors or native dialogs', async ({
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

    // -------------------------------------------------------------------------
    // 1. ADMIN — Gera comentário real em tarefa do Membro, testa Ctrl+K, /search, /audit e /projects/:id/audit
    // -------------------------------------------------------------------------
    await page.goto('/demo');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Acesso rápido — Ambiente Demonstrativo' }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Entrar como Administrador' }).click();
    await expect(page).toHaveURL(/\/organizations$/);

    const primaryNav = page.getByRole('navigation', { name: 'Navegação principal' });

    // Navega até tarefa atribuída ao MEMBER para gerar evento real de notificação e auditoria
    await primaryNav.getByRole('link', { name: 'Projetos' }).click();
    await expect(page).toHaveURL(/\/projects$/);

    await page.getByRole('button', { name: 'Abrir quadro Kanban' }).last().click();
    await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+\/board$/);

    await page.getByRole('link', { name: 'Lista de tarefas' }).click();
    await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+\/tasks$/);

    await page
      .getByRole('link', {
        name: 'Abrir detalhes de Validar persistencia local Dexie e isolamento multi-organizacao',
      })
      .click();
    await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+\/tasks\/[0-9a-f-]+$/);

    await page.getByRole('tab', { name: /Comentários/ }).click();
    await page.getByLabel('Novo comentário').fill('Comentario E2E Fase 11 rastreavel');
    await page.getByRole('button', { name: 'Publicar comentário' }).click();
    await expect(page.getByText('Comentário publicado com sucesso.')).toBeVisible();

    // Atalho global Ctrl+K -> modal de busca
    await page.keyboard.press('Control+k');
    const searchDialog = page.getByRole('dialog', { name: 'Busca global rápida' });
    await expect(searchDialog).toBeVisible();
    await searchDialog.getByLabel('Termo de pesquisa').fill('Kanban');
    await expect(
      searchDialog.getByText(/resultado\(s\) autorizado\(s\) encontrado\(s\)/).first(),
    ).toBeVisible();
    await expect(searchDialog.locator('mark').first()).toBeVisible();

    await searchDialog.getByRole('link', { name: 'Ver resultados completos' }).click();
    await expect(page).toHaveURL(/\/search\?q=Kanban/);
    await expect(page.getByRole('heading', { level: 1, name: 'Busca global' })).toBeVisible();

    // Filtro por tipo Tarefas + verificação de que Nota Interna seeded não aparece na busca
    await page.getByRole('checkbox', { name: 'Tarefas', exact: true }).check();
    await page.getByRole('button', { name: 'Pesquisar' }).click();
    await expect(
      page.getByText(/resultado\(s\) autorizado\(s\) encontrado\(s\)/).first(),
    ).toBeVisible();

    await page.getByRole('checkbox', { name: 'Tarefas', exact: true }).uncheck();
    await page.getByLabel('Termo de pesquisa').fill('Nota interna de triagem');
    await page.getByRole('button', { name: 'Pesquisar' }).click();
    await expect(
      page.getByRole('heading', { level: 2, name: 'Nenhum resultado autorizado encontrado' }),
    ).toBeVisible();

    // Auditoria organizacional (/audit) como ADMIN: filtros, modal de detalhe e downloads CSV/PDF/JSON
    await primaryNav.getByRole('link', { name: 'Auditoria' }).click();
    await expect(page).toHaveURL(/\/audit$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Trilha de auditoria' }),
    ).toBeVisible();
    await expect(page.getByText('Escopo organizacional completo (ADMIN)')).toBeVisible();

    await page.getByLabel('Categoria').selectOption('TASK');
    await page.getByRole('button', { name: 'Aplicar filtros' }).click();
    await expect(page.getByRole('table')).toBeVisible();

    await page
      .getByRole('button', { name: /Inspecionar:/ })
      .first()
      .click();
    const auditDetailDialog = page.getByRole('dialog', { name: 'Detalhe do evento de auditoria' });
    await expect(auditDetailDialog).toBeVisible();
    await expect(
      auditDetailDialog.getByText(
        'Segurança ativa: credenciais, tokens e conteúdos de notas internas são automaticamente redigidos.',
      ),
    ).toBeVisible();
    await auditDetailDialog.getByRole('button', { name: 'Fechar detalhe de auditoria' }).click();
    await expect(auditDetailDialog).toBeHidden();

    await page.getByRole('button', { name: 'Limpar filtros' }).click();

    const [csvDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Exportar CSV' }).click(),
    ]);
    expect(csvDownload.suggestedFilename()).toMatch(/^audit-trail-\d{4}-\d{2}-\d{2}\.csv$/);

    const [pdfDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Exportar PDF' }).click(),
    ]);
    expect(pdfDownload.suggestedFilename()).toMatch(/^audit-trail-\d{4}-\d{2}-\d{2}\.pdf$/);

    const [jsonDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Exportar JSON' }).click(),
    ]);
    expect(jsonDownload.suggestedFilename()).toMatch(/^audit-trail-\d{4}-\d{2}-\d{2}\.json$/);

    // Atalho /projects/:projectId/audit na página de Projetos
    await primaryNav.getByRole('link', { name: 'Projetos' }).click();
    await expect(page).toHaveURL(/\/projects$/);
    await page.getByRole('link', { name: 'Auditoria do projeto' }).last().click();
    await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+\/audit$/);
    await expect(
      page.getByRole('heading', { level: 1, name: /Auditoria do projeto —/ }),
    ).toBeVisible();

    // -------------------------------------------------------------------------
    // 2. MANAGER — Escopo por projeto em /audit e /projects/:projectId/audit
    // -------------------------------------------------------------------------
    await switchDemoRole('Entrar como Gestor');

    await expect(primaryNav.getByRole('link', { name: 'Auditoria' })).toBeVisible();
    await primaryNav.getByRole('link', { name: 'Auditoria' }).click();
    await expect(page).toHaveURL(/\/audit$/);
    await expect(
      page.getByText('Escopo restrito a projetos administrados (MANAGER)'),
    ).toBeVisible();

    await primaryNav.getByRole('link', { name: 'Projetos' }).click();
    await expect(page).toHaveURL(/\/projects$/);
    await page.getByRole('link', { name: 'Auditoria do projeto' }).last().click();
    await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+\/audit$/);
    await expect(
      page.getByText('Escopo restrito a projetos administrados (MANAGER)'),
    ).toBeVisible();

    // -------------------------------------------------------------------------
    // 3. MEMBER — Link /audit ausente, bloqueio direto em /audit, Sininho, /notifications e /notifications/preferences
    // -------------------------------------------------------------------------
    await switchDemoRole('Entrar como Membro');

    await expect(primaryNav.getByRole('link', { name: 'Auditoria' })).toHaveCount(0);

    // Navegação direta para /audit exibe bloqueio explícito (Cenário 14)
    await page.goto('/audit');
    await expect(page.getByText('Acesso restrito à trilha de auditoria')).toBeVisible();
    await expect(page.getByRole('table')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Exportar CSV' })).toHaveCount(0);

    // Sininho de notificações mostra notificação gerada pelo comentário do ADMIN
    const bellButton = page.getByRole('button', { name: /Notificações/i });
    await expect(bellButton).toBeVisible();
    await bellButton.click();

    const notificationsPopover = page.getByRole('dialog', { name: 'Notificações recentes' });
    await expect(notificationsPopover).toBeVisible();
    await expect(notificationsPopover.getByText('Novo comentário em tarefa')).toBeVisible();

    // Navega pelo popover para /notifications e testa marcação e preferências
    await notificationsPopover.getByRole('link', { name: 'Ver todas as notificações' }).click();
    await expect(page).toHaveURL(/\/notifications$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Central de notificações' }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Marcar todas como lidas' }).click();
    await expect(
      page.getByText('Todas as notificações foram marcadas como lidas.').first(),
    ).toBeVisible();

    await page.getByRole('link', { name: 'Preferências de notificação' }).click();
    await expect(page).toHaveURL(/\/notifications\/preferences$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Preferências de notificações' }),
    ).toBeVisible();

    await page.getByLabel('E-mail simulado localmente').check();
    await page.getByRole('button', { name: 'Salvar preferências' }).click();
    await expect(
      page.getByText('Preferências de notificação atualizadas com sucesso.').first(),
    ).toBeVisible();

    // Busca como MEMBER também funciona via Ctrl+K e exclui nota interna
    await page.keyboard.press('Control+k');
    const memberSearchModal = page.getByRole('dialog', { name: 'Busca global rápida' });
    await expect(memberSearchModal).toBeVisible();
    await memberSearchModal.getByLabel('Termo de pesquisa').fill('Comentario E2E Fase 11');
    await expect(
      memberSearchModal.getByText(/resultado\(s\) autorizado\(s\) encontrado\(s\)/).first(),
    ).toBeVisible();
    await memberSearchModal.getByRole('button', { name: 'Fechar busca global' }).click();

    // Invariantes finais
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
