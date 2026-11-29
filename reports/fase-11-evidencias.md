# Relatório de Evidências e Homologação — Fase 11

- **Projeto:** Project Management System (PMS) — Protótipo Frontend Local
- **Fase:** `11 — Notificações, auditoria e busca`
- **Orquestrador responsável:** PMS Orchestrator
- **Branch base e de entrega:** `main` (integrações via `--no-ff` a partir de `f97ee64`)
- **HEAD técnico homologado pelos 3 gates:** `c595213` (`merge: integrate F11-T05 Phase 11 Notifications, Audit and Search test suites`)
- **Data de homologação:** 2026-11-29
- **Status final da Fase 11:** **APROVADA** (`APROVADO` unânime nos 3 gates independentes sobre `c595213`, com `0` achados `BLOQUEANTE`, `0` `ALTO`, `0` `MÉDIO` e `6` observações `[BAIXO]` não bloqueantes registradas em backlog)

---

## 1. Resumo Executivo

A Fase 11 operacionalizou os módulos **`notifications`**, **`audit`** e o novo módulo **`search`** sobre o Schema Dexie `v2` (`51` tabelas preservadas, zero novas dependências NPM, `src/modules/authorization/**` e `vite.config.ts` intocados), entregando: centro de notificações in-app e preferências individuais (`NotificationService`, consumo resiliente pós-commit do `PostCommitDomainEventBus` com deduplicação idempotente em `[organizationId+deduplicationKey]`, simulação local de e-mail registrada sem entrega externa, `NotificationProvider` com polling híbrido de `30_000 ms` e pausa com aba oculta, privacidade estrita `ownResourceRule` inclusive para `ADMIN` e revalidação de acesso no destino — **Cenário 16**), trilha e exportação segura de auditoria (`AuditService`, migração do endpoint legado `GET .../audit-events`, consulta organizacional `ADMIN` e por projetos administrados `MANAGER` com bloqueio explícito de `MEMBER` — **Cenário 14**, redação defensiva de campos sensíveis em `before`/`after`, auditoria anti-loop de consultas/exportações e exportadores zero-dep `CSV`/`PDF 1.4`/`JSON` reutilizando `pdf-tabular.ts` e `toCsvRow` de `@/shared/kernel` com proteção contra Formula Injection), busca global cross-entity (`SearchService` cobrindo as 10 entidades de `DN-06`, filtragem item-a-item por permissão real antes de pontuar/contar/agrupar — **Cenário 15**, exclusão estrita de `deletedAt`, `FeedbackInternalNote` e anexos `internalNoteId`, modal `Ctrl+K`/`Cmd+K` e página `/search`), além da incorporação dos itens `[BAIXO]` #1, #2 e #4 herdados da Fase 10.

Sobre o consolidado `c595213`, os 3 gates independentes (**Segurança**, **Arquitetura** e **Revisor Independente**) emitiram parecer **`APROVADO`** com **0 bloqueantes, 0 altos e 0 médios**, e todos os **8 checks obrigatórios** concluíram com `exit code 0`.

---

## 2. Rastreabilidade de Subtarefas, Branches e Commits Integrados (`--no-ff`)

| Tarefa | Papel Responsável | Branch Isolada | Commit da Entrega | Commit Merge (`main`) | Escopo Principal |
| --- | --- | --- | --- | --- | --- |
| `F11-T00` | Arquiteto de Software | *(leitura em `f97ee64`)* | — | — | Estudo de viabilidade (`APROVADO COM RESSALVAS`), validação `v2` / `authorization/**`, catálogo `DN-01`..`DN-08` |
| `F11-T01` | Arquiteto de Software | `docs/F11-T01-adr0015-eslint-dag-and-phase11-contracts` | `98abfe7` | `23762e2` | `ADR-0015`, `INDEX.md` (`43` docs), extração compartilhada `pdf-tabular.ts` em `@/shared/kernel` + reuso em `reports`, criação de `src/modules/search/`, portas/repositórios Dexie `v2` (`notifications`, `audit`, `tasks`, `feedback`) e blindagem DAG em `eslint.config.js` + `architecture-boundaries.test.ts` |
| `F11-T02` | Engenheiro Persistência | `feature/F11-T02-notifications-audit-search-services-and-msw` | `cc23b5a` | `79b8c4a` | Adaptadores anti-ciclo em `composition/`, `NotificationService` + assinatura resiliente no `PostCommitDomainEventBus`, `AuditService` (`CSV`/`PDF`/`JSON`), `SearchService`, migração do endpoint legado `audit-events` + MSW §14 + `api-endpoints.md` §14, e correções `[BAIXO]` #1/#2 da Fase 10 |
| `F11-T03` | Engenheiro Frontend | `feature/F11-T03-phase11-i18n-providers-and-nav` | `cdd17e6` | `17a75f8` | Contratos `contracts.ts` para `notifications`/`audit`/`search`, expansão tipada de `pt-BR.ts`, fix `[BAIXO]` #4 (`'Sim'`/`'Não'` via `common.yes`/`common.no` em `reports-ui-helpers.ts`), `NotificationProvider` (`30s`), sininho + gatilho `Ctrl+K` + link condicional `/audit` no `AppShell` e atalho `/projects/:projectId/audit` em Projetos |
| `F11-T04` | Engenheiro Frontend | `feature/F11-T04-notifications-audit-search-ui` | `4b928b1` | `33bd1cd` | Painéis modulares WCAG 2.2 AA (`notifications/presentation/`, `audit/presentation/`, `search/presentation/`), `GlobalSearchModal` (`Ctrl+K`) no `AppShell`, páginas lazy e rotas protegidas `/notifications`, `/notifications/preferences`, `/audit`, `/projects/:projectId/audit` e `/search` |
| `F11-T05` | Engenheiro de QA | `test/F11-T05-notifications-audit-search-tests` | `c96ccff` | `c595213` | Suítes de integração `notification-service.integration.test.ts`, `audit-service.integration.test.ts`, `search-service.integration.test.ts`, expansão `phase11-notifications-audit-search-msw.integration.test.ts`, `notifications-audit-search.presentation.test.tsx` (`vitest-axe` `0` violações) e `e2e/notifications-audit-search.spec.ts` |
| `F11-T06` | Segurança, Arquiteto, Revisor | *(auditoria read-only sobre `c595213`)* | — | — | Gate final dos 3 revisores independentes e execução completa dos 8 checks obrigatórios |
| `F11-T07` | PMS Orchestrator | `docs/F11-T07-phase-11-evidence-report` | *(esta entrega)* | *(merge `--no-ff` em `main`)* | Relatório formal de evidências e homologação da Fase 11 em `reports/fase-11-evidencias.md` |

---

## 3. Rastreabilidade das Decisões Normativas (`DN-01`..`DN-08`)

| Decisão | Tema | Implementação Verificada na Fase 11 |
| --- | --- | --- |
| **`DN-01`** | Topologia `search` e DAG | Módulo `src/modules/search/` criado com `SearchContextPort` anti-ciclo; `search`, `notifications` e `audit` blindados em `eslint.config.js` e `architecture-boundaries.test.ts` |
| **`DN-02`** | Catálogo notificável | `NOTIFIABLE_DOMAIN_EVENT_CATALOG` em `notification-service.ts`, exclusão padrão de `actorId` e segregação de `feedback.internal_note.created` sem expor texto em `summaryMetadata` |
| **`DN-03`** | `NotificationProvider` híbrido | `src/app/providers/notification-provider.tsx` (`30_000 ms`, pausa com `document.hidden`, atualização em `visibilitychange`/`focus` e eventos pós-commit), e-mail simulado registrado via logger sem envio externo |
| **`DN-04`** | Privacidade e revalidação | Metadados sanitizados via `sanitizeSummaryMetadata`; `openNotification` e `toNotificationOpenOutcome` revalidam acesso no destino sem vazar `targetRoute` quando revogado (Cenário 16) |
| **`DN-05`** | Auditoria e PDF compartilhado | `ADMIN` org (`AUDIT_ORGANIZATION_VIEW`), `MANAGER` por projetos geridos (`AUDIT_PROJECT_VIEW`), `MEMBER` bloqueado (`403` — Cenário 14), `audit.queried` (`page === 1` + guarda anti-loop) / `audit.exported`, e exportação `CSV`/`PDF`/`JSON` reutilizando `pdf-tabular.ts` + `toCsvRow` |
| **`DN-06`** | Escopo da Busca Global | Pesquisa as 10 entidades (`PROJECT`, `TEAM`, `TASK`, `SUBTASK`, `IMPEDIMENT`, `FEEDBACK`, `TAG`, `USER`, `TASK_COMMENT`, `FEEDBACK_MESSAGE`), filtra item-a-item antes de contar, exclui `deletedAt` e exclui estritamente `FeedbackInternalNote` e anexos `internalNoteId` |
| **`DN-07`** | Controles `AppShell` e rotas | Sininho (`aria-live="polite"`), modal `Ctrl+K`/`Cmd+K`, link condicional `/audit`, atalho `/projects/:projectId/audit` e rotas lazy `/notifications`, `/notifications/preferences`, `/audit`, `/projects/:projectId/audit` e `/search` sob `<RequireAuth />` |
| **`DN-08`** | Backlog `[BAIXO]` Fase 10 | Corrigidos #1 (`isDemoOrganization` em `analytics-ports-adapter.ts`), #2 (`ExplicitDenyRule` em `ReportService.listReportCatalog` e guarda `visibleTaskIds` em `AnalyticsService`) e #4 (`common.yes`/`common.no` em `reports-ui-helpers.ts`); `manualChunks` (#5) mantido na Fase 13 |

---

## 4. Evidências Objetivas dos 8 Checks Obrigatórios (Revisor Independente em `c595213`)

Executados integralmente pelo subagente Revisor Independente (`a13dc2d1`) em modo somente leitura sobre o `HEAD` consolidado da branch `main` (`c595213`):

| # | Verificação / Comando | Exit Code | Resultado Observado |
| ---: | --- | :---: | --- |
| 1 | `pnpm.cmd typecheck` | `0` | `tsc -b --noEmit` — `0` erros |
| 2 | `pnpm.cmd lint` | `0` | `eslint .` — `0` erros, `0` warnings |
| 3 | `pnpm.cmd format:check` | `0` | `prettier --check .` — `All matched files use Prettier code style!` |
| 4 | `pnpm.cmd test` | `0` | Vitest (`v3.2.7`): **`Test Files 53 passed (53)` \| `Tests 330 passed (330)`** (`Duration 116.54s`, `0` falhas, `0` skipped) |
| 5 | `pnpm.cmd test:coverage` | `0` | **`Test Files 53 passed (53)` \| `Tests 330 passed (330)`** (`Duration 149.91s`); cobertura global (`All files`): **`83.79%` Statements \| `76.15%` Branches \| `81.92%` Functions \| `83.79%` Lines** |
| 6 | `pnpm.cmd build` | `0` | `tsc -b && vite build` (`7601 modules transformed`, `built in 22.57s`): chunks `index-BQBDOzzF.js` (`1,350.27 kB`, gzip `341.04 kB`), `analytics-page-h33FQjAe.js` (`461.51 kB`, gzip `122.64 kB`), `project-board-page-qqFPM9iU.js` (`93.32 kB`), `task-detail-panel-B_e7ymMi.js` (`91.84 kB`), e chunks lazy da Fase 11 (`audit-page-DmIUq-q1.js` `28.04 kB`, `search-page-DxSgKe8K.js` `14.04 kB`, `notifications-page-DOBKfhBK.js` `12.56 kB`, `notification-preferences-page-CSydAbeu.js` `8.65 kB`) |
| 7 | `pnpm.cmd test:e2e` | `0` | Playwright Chromium (`6 workers`): **`11 passed (21.9s)`** (inclui `e2e\notifications-audit-search.spec.ts` `9.2s` + demais E2E das Fases 01–10) |
| 8 | `git status --short --branch` | `0` | `c595213` \| `## main...origin/main [ahead 10]` (working tree limpa antes e após todos os checks) |

---

## 5. Pareceres dos 3 Gates Independentes (`F11-T06` em `c595213`)

| Gate | Subagente | Parecer | `BLOQUEANTE` | `ALTO` | `MÉDIO` | `BAIXO` | Principais Evidências Auditadas |
| --- | --- | --- | :---: | :---: | :---: | :---: | --- |
| Segurança | `01bd8817` | **`APROVADO`** | `0` | `0` | `0` | `2` | Invariantes intactas; Cenário 16 (`ownerUserId: actorUserId`, `summaryMetadata` sanitizado, `openNotification` revalida destino sem vazar rota); Cenário 14 (`ADMIN` org, `MANAGER` restrito a `managedProjectIds`, `MEMBER` `403`, `sanitizeAuditEvent` redige campos sensíveis, endpoint legado `audit-events` migrado, anti-loop `audit.queried`, CSV Formula Injection via `toCsvRow`); Cenário 15 (filtragem item-a-item antes de pontuar/contar, exclusão absoluta de `deletedAt`, `FeedbackInternalNote` e `internalNoteId`); isolamento do `PostCommitDomainEventBus`; zero XSS/`window.confirm`/segredos |
| Arquitetura | `e862e3f6` | **`APROVADO`** | `0` | `0` | `0` | `3` | Zero novas deps NPM, `pms-database.ts` (`v2`, `51` stores), `authorization/**` e `vite.config.ts` intocados; `INDEX.md` (`43` docs) + `ADR-0015`; `DN-01`..`DN-08` conformes; DAG acíclico em `eslint.config.js` e `architecture-boundaries.test.ts`; reuso limpo de `pdf-tabular.ts` em `reports` e `audit`; fronteira estrita vs Fases 12–13 |
| Revisor Independente | `a13dc2d1` | **`APROVADO`** | `0` | `0` | `0` | `1` | `0 any`, `0 @ts-ignore`/`eslint-disable`/`console.log`/`window.confirm`/`.skip`/`MISSING_TRANSLATION`; `common.yes`/`common.no` aplicados em `reports-ui-helpers.ts`; WCAG 2.2 AA (`aria-live="polite"`, `Escape` + restauração de foco no popover, `ModalDialog` com foco preso no `Ctrl+K` e detalhe de auditoria, `h1 -> h2 -> h3`, `min-h-[44px]`, estado explícito `RESTRICTED` em Auditoria); suítes `F11-T05` e todos os 8 checks com `exit 0` |

---

## 6. Invariantes e Registros Não-Bloqueantes para Fases Futuras (Backlog)

- **Invariantes preservados durante toda a Fase 11:** zero alteração em `package.json`, `pnpm-lock.yaml`, `vite.config.ts`, `src/shared/persistence/pms-database.ts` (Schema Dexie `v2`, `51` stores) ou `src/modules/authorization/**`, e zero implementação antecipada de Fases 12–13 (`backups`, `trash`, `SettingsService` unificado, `onboarding`/`help`, `PWA`, `monitoring` ou `manualChunks`).
- **Observações `[BAIXO]` registradas para melhoria futura (não bloqueantes):**
  1. **Defesa em profundidade em `openNotification` (`notification-service.ts:738-756` / `notifications-ports-adapter.ts:611-617,676-718`):** replicar guarda explícita de não-autor para `FeedbackInternalNote`, exigir também `TASK_VIEW` ao revalidar `Impediment` e propagar `comment?.deletedAt` no fallback defensivo de `TaskComment`.
  2. **Simplificação de tipo em `SearchService.canViewSubtask` (`search-service.ts:246-253`):** remover campo excedente `taskParticipantIds` e o cast estrutural correspondente no objeto passado a `evaluateAuthorization`.
  3. **Migração para `SettingsService` unificado (`audit-page.tsx:79,125-127` — Fase 12):** substituir a leitura direta de `repositories.settings.organizationSettings` na camada de páginas (assim como nas páginas das Fases 07–10) pelo futuro `SettingsService` da Fase 12.
  4. **Otimização de bundle Vite (`manualChunks` — Fase 13):** particionar o chunk principal (`dist/assets/index-BQBDOzzF.js`, `1,350.27 kB`), preservando os chunks lazy por rota já isolados (`audit-page`, `search-page`, `notifications-page`, `notification-preferences-page`, `analytics-page`, `reports-page`).

---

## 7. Limites Explícitos do Protótipo Local

Conforme `PMS_Documentacao/SECURITY.md` e `PMS_Documentacao/PERMISSIONS.md`, o PMS opera como **protótipo frontend local** apoiado em `IndexedDB` (Dexie) e simulação HTTP via **MSW v2** no navegador. Todos os controles RBAC + ABAC (`NOTIFICATION_*`, `AUDIT_*`, `SEARCH_EXECUTE`), simulação local de e-mail sem envio externo, filtragem item-a-item na busca, redação defensiva em auditoria e proteção contra Formula Injection previnem regressões lógicas na camada de cliente, porém **não substituem** autenticação, entrega assíncrona de e-mail, busca indexada nem auditoria/controle de acesso em servidor de produção.
