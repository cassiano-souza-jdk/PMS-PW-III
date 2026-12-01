# Relatório de Evidências e Homologação — Fase 12

- **Projeto:** Project Management System (PMS) — Protótipo Frontend Local
- **Fase:** `12 — Backups, lixeira, configurações e onboarding`
- **Orquestrador responsável:** PMS Orchestrator
- **Branch base e de entrega:** `main` (integrações via `--no-ff` a partir de `1f99481`)
- **HEAD técnico homologado pelos 3 gates:** `973fe94` (`merge: integrate F12-T08 Phase 12 gate fixes`)
- **Data de homologação:** 2026-11-30 / 2026-12-01
- **Status final da Fase 12:** **APROVADA** (`APROVADO` unânime nos 3 gates independentes sobre `d7d0514` / `973fe94`, com `0` achados `BLOQUEANTE`, `0` `ALTO`, `0` `MÉDIO` e `2` observações `[BAIXO]` não bloqueantes + `manualChunks` Fase 13 em backlog)

---

## 1. Resumo Executivo

A Fase 12 operacionalizou os módulos **`backups`**, **`settings`**, **`onboarding`**, **`trash`** e **`help`** (mais a manutenção/reset da organização demo) sobre o Schema Dexie `v2` (`51` tabelas preservadas, zero novas dependências NPM, `src/modules/authorization/**` e `vite.config.ts` intocados), entregando: snapshots `MANUAL`, `AUTO_DAILY` (retenção máxima de `7` automáticos preservando manuais e `PRE_RESTORE`) e backup preventivo `PRE_RESTORE`, exportação JSON versionada (`BackupExportEnvelope`, `schemaVersion: 2`, `integrityHash` `SHA-256` compartilhado via `computeSha256Hex`, excluindo estritamente `localCredentials`, `userSessions` e segredos), pré-visualização prévia + confirmação explícita reforçada (inclusive em `DATA_IMPORT`) + validação cross-org + rollback atômico sem `table.clear()`, manutenção demo (`DEMO_MAINTENANCE_VIEW` / `DEMO_MAINTENANCE_RESTORE` — **Cenário 17**), Lixeira (`TrashService` com escopos `ADMIN`/`MANAGER` projetos geridos/`MEMBER` condicionado a `allowMemberTrashAccess`, restauração com integridade referencial/pai ativo e delegação Kanban/WIP via `TaskService.restoreTask` — **Cenário 19**, e `TRASH_DELETE_PERMANENTLY` exclusivo `ADMIN` sem expurgo automático), `SettingsService` unificado com migração de `PermissionProvider` e das 10 páginas existentes (`0` acessos diretos residuais a `repositories.settings`), checklists de `OnboardingService` por perfil (`ADMIN`, `MANAGER`, `MEMBER`) sincronizados no `AppShell`, Central de Ajuda local (`HelpService`), além da incorporação integral dos itens `[BAIXO]` #1, #2 e #3 herdados da Fase 11.

Na primeira passagem de `F12-T06` sobre `d7d0514`, os gates **Arquitetura** (`9aa817c6`, `0/0/0/0`) e **Segurança** (`a6a4a1f4`, `0/0/0/1`) aprovaram a entrega, enquanto o **Revisor Independente** (`61eb2cf8`) apontou `1 BLOQUEANTE` (race assíncrona em `phase12.presentation.test.tsx:407`), `1 MÉDIO` (uso de `PERMISSION_CODES.SEARCH_EXECUTE` como guarda de membership ativo em `TrashService`, `SettingsService`, `OnboardingService` e `HelpService`) e `2 BAIXO` (`createReason` limpo em erro em `BackupsManagementPanel` e `<div>`/`<p>` dentro de `<button>` em `HelpCenterPanel`). A onda cirúrgica **`F12-T08`** (`4dab92b` → `973fe94`) corrigiu todos esses pontos introduzindo `assertActiveOrganizationMembership` em `@/shared/kernel` e testes de regressão, obtendo em seguida aprovação unânime **`APROVADO`** de Segurança (`d2f61411`) e Revisor (`ba62e355`) sobre `973fe94` com **0 bloqueantes, 0 altos e 0 médios**, e todos os **8 checks obrigatórios** concluídos com `exit code 0`.

---

## 2. Rastreabilidade de Subtarefas, Branches e Commits Integrados (`--no-ff`)

| Tarefa | Papel Responsável | Branch Isolada | Commit da Entrega | Commit Merge (`main`) | Escopo Principal |
| --- | --- | --- | --- | --- | --- |
| `F12-T00` | Arquiteto de Software | *(leitura em `1f99481`)* | — | — | Estudo de viabilidade (`APROVADO COM RESSALVAS`), validação `v2` / `authorization/**`, decisões `DN-01`..`DN-08` |
| `F12-T01` | Arquiteto de Software | `docs/F12-T01-adr0016-eslint-dag-and-phase12-contracts` | `99d1135` | `b7f8d97` | `ADR-0016`, `INDEX.md` (`44` docs), extração compartilhada `computeSha256Hex` em `@/shared/kernel` (reutilizada em `authentication`), criação de `src/modules/trash/` e `src/modules/help/`, portas anti-ciclo, `delete` escopado em repositórios `v2` e blindagem DAG em `eslint.config.js` + `architecture-boundaries.test.ts` |
| `F12-T02` | Engenheiro Persistência | `feature/F12-T02-backups-trash-settings-onboarding-services-msw` | `42c2a64` | `f6d35bc` | Adaptadores anti-ciclo em `composition/`, `BackupService` (+ manutenção demo), `TrashService`, `SettingsService`, `OnboardingService`, `HelpService`, wiring `container.ts`, MSW §15 + `api-endpoints.md` §15, e correções `[BAIXO]` #1/#2 da Fase 11 |
| `F12-T03` | Engenheiro Frontend | `feature/F12-T03-phase12-i18n-settings-migration-and-nav` | `cc1ece5` | `92a5715` | Contratos `contracts.ts` de `backups`/`trash`/`settings`/`onboarding`/`help`, expansão tipada de `pt-BR.ts`, migração `DN-08` #3 do `PermissionProvider` e das 10 páginas para `SettingsService` (`0` acessos diretos residuais), navegação condicional + banner dispensável de Onboarding no `AppShell` |
| `F12-T04` | Engenheiro Frontend | `feature/F12-T04-backups-trash-settings-onboarding-ui` | `fbd1fee` | `4f883c0` | Painéis modulares WCAG 2.2 AA (`BackupsManagementPanel`, `DemoMaintenancePanel`, `TrashManagementPanel`, `UnifiedOrganizationSettingsPanel`, `OnboardingChecklistPanel`, `HelpCenterPanel`), integração `/settings` & `/demo`, modais acessíveis `ModalDialog` e rotas lazy `/backups`, `/trash`, `/onboarding`, `/help` |
| `F12-T05` | Engenheiro de QA | `test/F12-T05-phase12-tests` | `27a43de` | `d7d0514` | Suítes `backup-service.integration.test.ts`, `trash-service.integration.test.ts`, `settings-onboarding-help.integration.test.ts`, expansão `phase12-services-msw.integration.test.ts`, `phase12.presentation.test.tsx` (`vitest-axe` `0` violações) e `e2e/phase12-backups-trash-settings-onboarding.spec.ts` |
| `F12-T08` | PMS Orchestrator (Fix) | `fix/F12-T08-phase12-test-race-and-membership-guard` | `4dab92b` | `973fe94` | Correção pós-gate `F12-T06`: remoção da race assíncrona em `phase12.presentation.test.tsx:407`, `assertActiveOrganizationMembership` em `@/shared/kernel` substituindo `SEARCH_EXECUTE` nos 4 serviços + regressão `ExplicitDenyRule(SEARCH_EXECUTE)`, fix `createReason` em `BackupsManagementPanel`/`BackupsPage` e phrasing `<span>` em `HelpCenterPanel` |
| `F12-T06` | Segurança, Arquiteto, Revisor | *(auditorias read-only sobre `d7d0514` e `973fe94`)* | — | — | Aprovação arquitetural (`9aa817c6`), revalidação de segurança (`d2f61411`) e aprovação final do revisor (`ba62e355`) com todos os 8 checks em `exit 0` |
| `F12-T07` | PMS Orchestrator | `docs/F12-T07-phase-12-evidence-report` | *(esta entrega)* | *(merge `--no-ff` em `main`)* | Relatório formal de evidências e homologação da Fase 12 em `reports/fase-12-evidencias.md` |

---

## 3. Rastreabilidade das Decisões Normativas (`DN-01`..`DN-08`)

| Decisão | Tema | Implementação Verificada na Fase 12 |
| --- | --- | --- |
| **`DN-01`** | Topologia `trash`/`help` + DAG | Módulos `src/modules/trash/` e `src/modules/help/` isolados sob `eslint.config.js` e `architecture-boundaries.test.ts`; adaptadores exclusivamente em `src/app/composition/` |
| **`DN-02`** | Escopo e integridade da Lixeira | 6 tipos `SoftDeletable`; bloqueio de restauração com pai excluído/arquivado e delegação de `TASK` para `TaskService.restoreTask` (Cenário 19); `Team`/`Project` não reativam grants revogados; `TRASH_DELETE_PERMANENTLY` `ADMIN`-only com `confirmedExplicitly`, bloqueio por dependentes/histórico e zero expurgo automático |
| **`DN-03`** | Backups `SHA-256` e cross-org | `BackupExportEnvelope` (`schemaVersion: 2`) sem `localCredentials`/`userSessions`; `computeSha256Hex` compartilhado em `@/shared/kernel`; retenção `7` `AUTO_DAILY` preservando `MANUAL`/`PRE_RESTORE`; preview + `confirmedExplicitly` (inclusive `DATA_IMPORT`) + `PRE_RESTORE` + validação estrita `organizationId` + rollback sem `table.clear()` |
| **`DN-04`** | `SettingsService` unificado | `getEffectivePolicyConfig`/`getEffectiveAttachmentLimits` para membros `ACTIVE`; `getOrganizationSettings`/`updateOrganizationSettings` (`ADMIN`) com `PendingPermissionDefaults` §12, calendário e janelas; `AnalyticsService`, `FeedbackService` e `BottleneckService` preservados |
| **`DN-05`** | Onboarding e Ajuda local | `OnboardingService` por `(organizationId, userId)` e papel com `canSkipOnboardingStep`; `HelpService` com artigos, tutoriais, FAQs e dicas contextuais locais |
| **`DN-06`** | Manutenção Demo (Cenário 17) | `DemoMaintenancePanel` protegido por `DEMO_MAINTENANCE_VIEW` / `DEMO_MAINTENANCE_RESTORE` explícito, `PRE_RESTORE` prévio e `maintenanceEvents` |
| **`DN-07`** | Rotas e navegação `AppShell` | Rotas lazy `/backups`, `/trash`, `/onboarding`, `/help` sob `<RequireAuth />`; expansão de `/settings` e `/demo`; navegação condicional e banner dispensável de Onboarding sincronizado no `AppShell` |
| **`DN-08`** | Backlog `[BAIXO]` Fase 11 | Corrigidos #1 (`openNotification` defesa em profundidade), #2 (cast removido em `SearchService.canViewSubtask`) e #3 (`SettingsService` unificado em `PermissionProvider` e 10 páginas); `manualChunks` (#4) mantido na Fase 13 |

---

## 4. Evidências Objetivas dos 8 Checks Obrigatórios (Revisor Independente em `973fe94`)

Executados integralmente pelo subagente Revisor Independente (`ba62e355`) em modo somente leitura sobre o `HEAD` consolidado da branch `main` (`973fe94`):

| # | Verificação / Comando | Exit Code | Resultado Observado |
| ---: | --- | :---: | --- |
| 1 | `pnpm.cmd typecheck` | `0` | `tsc -b --noEmit` — `0` erros |
| 2 | `pnpm.cmd lint` | `0` | `eslint .` — `0` erros, `0` warnings |
| 3 | `pnpm.cmd format:check` | `0` | `prettier --check .` — `All matched files use Prettier code style!` |
| 4 | `pnpm.cmd test` | `0` | Vitest (`v3.2.7`): **`Test Files 64 passed (64)` \| `Tests 374 passed (374)`** (`Duration 149.54s`, `0` falhas, zero flakiness) |
| 5 | `pnpm.cmd test:coverage` | `0` | **`Test Files 64 passed (64)` \| `Tests 374 passed (374)`** (`Duration 201.43s`); cobertura global (`All files`): **`84.07%` Statements \| `76.25%` Branches \| `81.94%` Functions \| `84.07%` Lines** |
| 6 | `pnpm.cmd build` | `0` | `tsc -b && vite build` (`7643 modules transformed`, `built in 24.84s`): chunks `index-C22LxEYg.js` (`1,472.46 kB`, gzip `366.25 kB`), `analytics-page-DJd0p4ML.js` (`461.46 kB`), `project-board-page-D6wyMzpd.js` (`93.03 kB`), `task-detail-panel-Bo7XDPeb.js` (`91.84 kB`), `feedback-detail-page-C-2E_XFU.js` (`59.50 kB`), `organization-settings-page-BJ7ufHRv.js` (`32.48 kB`), `backups-page-C-hROkNQ.js` (`22.15 kB`), `trash-page-BGe9olgV.js` (`19.03 kB`), `demo-page-B6EK7nMx.js` (`11.90 kB`), `help-page-DHOnzyTV.js` (`10.87 kB`), `onboarding-page-CT0_BhXC.js` (`9.12 kB`) |
| 7 | `pnpm.cmd test:e2e` | `0` | Playwright Chromium (`6 workers`): **`12 passed (28.6s)`** (inclui `e2e\phase12-backups-trash-settings-onboarding.spec.ts` + demais E2E das Fases 01–11) |
| 8 | `git status --short --branch` | `0` | `973fe94` \| `## main...origin/main [ahead 12]` (working tree limpa antes e após todos os checks) |

---

## 5. Pareceres dos 3 Gates Independentes (`F12-T06`)

| Gate | Subagente | Commit Auditado | Parecer | `BLOQUEANTE` | `ALTO` | `MÉDIO` | `BAIXO` | Principais Evidências Auditadas |
| --- | --- | --- | --- | :---: | :---: | :---: | :---: | --- |
| Arquitetura | `9aa817c6` | `d7d0514` | **`APROVADO`** | `0` | `0` | `0` | `0` | Invariantes intactas (`package.json`, `pnpm-lock.yaml`, `vite.config.ts`, `pms-database.ts` `v2`/`51` stores, `authorization/**`); `INDEX.md` (`44` docs) + `ADR-0016` + §15; DAG isolado dos 5 módulos; `computeSha256Hex` compartilhado; migração integral para `SettingsService` sem acessos diretos a `repositories.settings`; zero escopo Fase 13–14 |
| Segurança | `a6a4a1f4` → `d2f61411` | `973fe94` | **`APROVADO`** | `0` | `0` | `0` | `2` *(1 pré-fix + 1 revalidação)* | Exclusão de credenciais/sessões nos backups, validação `SHA-256` + `confirmedExplicitly` (inclusive `DATA_IMPORT`) + `PRE_RESTORE` + rollback sem `table.clear()`; Cenário 17 e Cenário 19; `TRASH_VIEW`/`TRASH_DELETE_PERMANENTLY`; `assertActiveOrganizationMembership` fail-closed sem sobrecarregar `SEARCH_EXECUTE`; defesa em profundidade `openNotification` e zero XSS/`window.confirm` |
| Revisor Independente | `ba62e355` *(pós-`F12-T08`)* | `973fe94` | **`APROVADO`** | `0` | `0` | `0` | `0` | Resolução verificada do bloqueante (`phase12.presentation.test.tsx:407`), médio (`assertActiveOrganizationMembership` + regressão `SEARCH_EXECUTE`) e baixos (`createReason` em `BackupsManagementPanel` + `<span>` em `HelpCenterPanel`); `0 any`/`eslint-disable`/`console.log`/`.skip`; WCAG 2.2 AA (`ModalDialog`, `vitest-axe` 0 violações); todos os 8 checks `exit 0` |

---

## 6. Invariantes e Registros Não-Bloqueantes para Fases Futuras (Backlog)

- **Invariantes preservados durante toda a Fase 12:** zero alteração em `package.json`, `pnpm-lock.yaml`, `vite.config.ts`, `src/shared/persistence/pms-database.ts` (Schema Dexie `v2`, `51` stores) ou `src/modules/authorization/**`, e zero implementação antecipada das Fases 13–14 (`PWA`/`vite-plugin-pwa`, `monitoring` 30d, `manualChunks` ou publicação final).
- **Observações `[BAIXO]` registradas para melhoria futura (não bloqueantes):**
  1. **Paridade visual de frase de confirmação no purge da Lixeira (`trash-management-panel.tsx:48,451-522`):** alinhar o modal de `TRASH_DELETE_PERMANENTLY` (hoje protegido por checkbox `confirmedExplicitly` no `ModalDialog`) à exigência de frase digitada quando `requiresReinforcedConfirmation === true`, em paridade com `BackupsManagementPanel` e `DemoMaintenancePanel`.
  2. **Endurecimento de `membershipStatus` obrigatório em `assertActiveOrganizationMembership` (`src/shared/kernel/entity-traits.ts:97,133`):** tornar `membershipStatus` obrigatório (eliminando fallback `?? MEMBERSHIP_STATUSES.ACTIVE`) em futura revisão de contratos, após adaptar eventuais mocks legados.
  3. **Otimização de bundle Vite (`manualChunks` — Fase 13):** particionar o chunk principal (`dist/assets/index-C22LxEYg.js`, `1,472.46 kB`, aviso informativo Rollup > 500 kB), mantendo os chunks lazy por rota já isolados (`analytics-page`, `organization-settings-page`, `backups-page`, `trash-page`, `demo-page`, `help-page`, `onboarding-page`, `audit-page`, `search-page`, `notifications-page`).

---

## 7. Limites Explícitos do Protótipo Local

Conforme `PMS_Documentacao/SECURITY.md` e `PMS_Documentacao/PERMISSIONS.md`, o PMS opera como **protótipo frontend local** apoiado em `IndexedDB` (Dexie) e simulação HTTP via **MSW v2** no navegador. Os controles RBAC + ABAC (`BACKUP_*`, `DATA_*`, `TRASH_*`, `ORGANIZATION_SETTINGS_MANAGE`, `DEMO_MAINTENANCE_*`), integridade `SHA-256` em `BackupExportEnvelope`, exclusão de `localCredentials`/`userSessions` na exportação e isolamento transacional por `organizationId` garantem conformidade funcional no cliente, mas **não substituem** backups criptografados em storage remoto, autenticação/autorização server-side nem proteção contra adulteração de `IndexedDB` pelo próprio usuário do navegador.
