# Relatório de Evidências e Homologação — Fase 13

- **Projeto:** Project Management System (PMS) — Protótipo Frontend Local
- **Fase:** `13 — PWA, monitoramento, acessibilidade e otimizações`
- **Orquestrador responsável:** PMS Orchestrator
- **Branch base e de entrega:** `main` (integrações via `--no-ff` a partir de `4f447b8`)
- **HEAD técnico homologado pelos 3 gates:** `81e4882` (`chore(F13-T05): merge test/F13-T05-phase13-pwa-monitoring-a11y-tests into main`)
- **Data de homologação:** 2026-12-01
- **Status final da Fase 13:** **APROVADA** (`APROVADO` unânime nos 3 gates independentes em paralelo sobre `81e4882`, com `0` achados `BLOQUEANTE`, `0` `ALTO`, `0` `MÉDIO` e `4` observações `[BAIXO]` não bloqueantes para backlog/hardening contínuo)

---

## 1. Resumo Executivo

A Fase 13 consolidou os requisitos transversais de instalabilidade/resiliência **PWA**, **monitoramento local e diagnóstico técnico (`src/modules/monitoring/`)**, **auditoria global WCAG 2.2 AA** e **otimizações de bundle/runtime**, preservando integralmente **`PmsDatabase` Schema `v2` (`51` stores)** e **`src/modules/authorization/**`** e adicionando exclusivamente **`vite-plugin-pwa` (`^2.0.0`)** em `devDependencies` (aprovado explicitamente via `DN-01`).

Na entrega de PWA, o plugin `vite-plugin-pwa` (Workbox `generateSW`, `filename: 'sw.js'`, `registerType: 'prompt'`, `injectRegister: null`, `devOptions: { enabled: false }`, `globIgnores: ['**/mockServiceWorker.js']`, `navigateFallbackDenylist: [/^\/api\//]`, zero `runtimeCaching` para `/api/v1/*`) foi combinado ao módulo cliente `'self'` `createNativeRegisterSw` em `src/app/pwa/pwa-controller.ts` (decisão técnica Opção C adotada após bloqueio de resolução de `workbox-window` no Rollup sob isolamento estrito `pnpm@9.15.4`), garantindo compatibilidade integral com `vercel.json` CSP (`script-src 'self'; worker-src 'self'; manifest-src 'self'`), exclusão mútua com MSW v2 (`swStatus: 'BYPASSED_MSW'`) e atualização segura com escolha explícita (*"Atualizar agora"* / *"Mais tarde"*) sem descartar rascunhos nem sessões de Modo Foco.

Em observabilidade local, foi criado o módulo isolado `src/modules/monitoring/` apoiado no banco Dexie dedicado **`pms_monitoring_db`** (`MonitoringDatabase` + `DexieTechnicalLogRepository`, retenção automática TTL de **30 dias**, teto de **2.000 registros**, índice obrigatório não opcional `organizationScopeKey`, degradação não destrutiva `MEMORY_FALLBACK` em `QuotaExceededError`), conectado ao logger via sink composto apenas em `src/app/composition/` (`src/shared/logging/**` 100% puro e livre de Dexie), captura automática `RuntimeErrorListener` + `ErrorBoundary.onCapturedError`, contratos MSW §16 e painel `/monitoring` restrito a **`ADMIN` (`PERMISSION_CODES.ORGANIZATION_SETTINGS_MANAGE`)**.

No bundle Vite, a configuração de `build.rollupOptions.output.manualChunks` reduziu `dist/assets/index-*.js` de **`1,472.46 kB`** (Fase 12) para **`109.24 kB`** (`gzip: 29.05 kB`), mantendo `chunkSizeWarningLimit: 500` com **`0` avisos `> 500 kB`** e **`0` chunks circulares**, somado ao carregamento `React.lazy` de `GlobalSearchModal` no `AppShell` e `LazyMonitoringPage` em `/monitoring`. Os dois itens `[BAIXO]` do backlog da Fase 12 (`DN-08` #1 frase `'EXCLUIR'` em `TrashManagementPanel` e `DN-08` #2 `membershipStatus` obrigatório em `assertActiveOrganizationMembership`) e o hardening `min-h-[44px]` no `AppShell` foram integralmente concluídos.

Durante `F13-T05`, a suíte do QA identificou um bug real de produção em `MonitoringDiagnosticsPanel` / `MonitoringPage` ao limpar e reaplicar filtros (`INITIAL_FILTERS` singleton vs comparação por referência). A onda cirúrgica **`fix/F13-T04-monitoring-filter-reset`** (`7b2f232` → `db10f94`) corrigiu a causa raiz com teste de regressão dedicado, permitindo concluir `F13-T05` (`469e43e` → `81e4882`) e obter aprovação unânime dos 3 gates em `F13-T06`.

---

## 2. Rastreabilidade de Subtarefas, Branches e Commits Integrados (`--no-ff`)

| Tarefa | Papel Responsável | Branch Isolada | Commit da Entrega | Commit Merge (`main`) | Escopo Principal |
| --- | --- | --- | --- | --- | --- |
| `F13-T00` | Arquiteto de Software | *(leitura em `4f447b8`)* | — | — | Estudo de viabilidade (`APROVADO COM RESSALVAS`, `a037bcb0`), validação `v2` / `authorization/**`, decisões `DN-01`..`DN-08` |
| `F13-T01` | Arquiteto de Software | `docs/F13-T01-adr0017-pwa-vite-chunks-and-monitoring-contracts` | `33fa6be` | `b6198ce` | `ADR-0017`, `INDEX.md` (`45` docs), `vite-plugin-pwa` `^2.0.0`, ícones PWA + `index.html`, `manualChunks` em `vite.config.ts`, base de `src/modules/monitoring/`, `DN-08` #2 em `assertActiveOrganizationMembership`, DAG `eslint.config.js` + `architecture-boundaries.test.ts` |
| `F13-T02` | Engenheiro Persistência | `feature/F13-T02-monitoring-dexie-service-and-log-sink` | `d9109b2` | `8c51399` | `MonitoringDatabase` (`pms_monitoring_db`), `DexieTechnicalLogRepository` (TTL 30d + `MEMORY_FALLBACK`), `MonitoringService`, `monitoring-ports-adapter.ts` + sink composto em `container.ts`, MSW §16 + `api-endpoints.md` §16 |
| `F13-T03` | Engenheiro Frontend | `feature/F13-T03-pwa-runtime-banners-and-i18n` | `ecbb96c` | `26f26fc` | Contratos `monitoring/application/contracts.ts`, `pt-BR.ts` (PWA/Monitoring/`trash.purgeModal.phrase*`), `createNativeRegisterSw` + `createPwaController` (Opção C), `PwaProvider`, `RuntimeErrorListener`, `ErrorBoundary.onCapturedError`, banners offline/update + `LazyGlobalSearchModal` + `nav.monitoring` no `AppShell`, fix timing em `search-page.tsx` |
| `F13-T04` | Engenheiro Frontend | `feature/F13-T04-monitoring-ui-and-global-a11y-hardening` | `4ec9c75` | `ad570aa` | `MonitoringDiagnosticsPanel`, `/monitoring` (`MonitoringPage` + `LazyMonitoringPage`), `DN-08` #1 frase `'EXCLUIR'` em `TrashManagementPanel`, `min-h-[44px]` em Logout/Tema/Demo no `AppShell` |
| `fix/F13-T04` | Engenheiro Frontend | `fix/F13-T04-monitoring-filter-reset` | `7b2f232` | `db10f94` | Correção do reset de filtros em `MonitoringDiagnosticsPanel` (`draft`/`syncedFilters` + `handleResetFilters`) e `MonitoringPage` (`{ ...INITIAL_FILTERS }`) após bug detectado em `F13-T05`, com teste de regressão |
| `F13-T05` | Engenheiro de QA | `test/F13-T05-phase13-pwa-monitoring-a11y-tests` | `469e43e` | `81e4882` | Expansão `monitoring-service.integration.test.ts` e `phase13-monitoring-msw.integration.test.ts` (TTL 30d, redação, `ORGANIZATION_SETTINGS_MANAGE`, cross-org/demo/`__GLOBAL__`, `QuotaExceededError`, `401`/`403`/`422`, `DN-08` #2), `src/test/phase13-pwa-monitoring.presentation.test.tsx` (`vitest-axe` `0` violações), `e2e/phase13-pwa-monitoring-a11y.spec.ts` |
| `F13-T06` | Segurança, Arquiteto, Revisor | *(3 gates read-only paralelos sobre `81e4882`)* | — | — | Aprovação unânime: Segurança (`00ba6458`), Arquitetura (`dee15503`) e Revisor (`211a2b48`) com `0 BLOQUEANTE / 0 ALTO / 0 MÉDIO` e todos os 8 checks `exit 0` |
| `F13-T07` | PMS Orchestrator | `docs/F13-T07-phase-13-evidence-report` | *(esta entrega)* | *(merge `--no-ff` em `main`)* | Relatório formal de evidências e homologação da Fase 13 em `reports/fase-13-evidencias.md` |

---

## 3. Rastreabilidade das Decisões Normativas (`DN-01`..`DN-08` — `ADR-0017`)

| Decisão | Tema | Implementação Verificada na Fase 13 |
| --- | --- | --- |
| **`DN-01`** | Tooling PWA (`vite-plugin-pwa`) e registro `'self'` | `vite-plugin-pwa` `^2.0.0` em `devDependencies`; Workbox `generateSW` (`filename: 'sw.js'`, `registerType: 'prompt'`, `injectRegister: null`, `devOptions: { enabled: false }`); módulo nativo `'self'` `createNativeRegisterSw` em `src/app/pwa/pwa-controller.ts` compatível com CSP `vercel.json` (`worker-src 'self'`) |
| **`DN-02`** | Banco Dexie isolado `pms_monitoring_db` | `MonitoringDatabase` (`technicalLogs`, índice obrigatório `organizationScopeKey`, retenção TTL `30` dias, teto `2.000` registros) e fallback não destrutivo `MEMORY_FALLBACK` em `QuotaExceededError`, preservando `PmsDatabase` Schema `v2` (`51` stores) 100% intacto |
| **`DN-03`** | RBAC de `monitoring` sem tocar `authorization/**` | `PERMISSION_CODES.ORGANIZATION_SETTINGS_MANAGE` + `assertActiveOrganizationMembership` em `MonitoringService`, MSW §16 e `/monitoring`; `src/modules/authorization/**` intacto |
| **`DN-04`** | Isolamento multi-org e `__GLOBAL__` | Consultas, exportações e expurgos isolados por `organizationId` ativo; eventos pré-login em `__GLOBAL__` exibidos ou expurgados somente quando `ADMIN` opta explicitamente |
| **`DN-05`** | Convivência PWA vs MSW v2 | `dist/sw.js` distinto de `dist/mockServiceWorker.js`, `globIgnores: ['**/mockServiceWorker.js']`, `navigateFallbackDenylist: [/^\/api\//]`, zero cache de `/api/v1/*`, bloqueio no cliente com `swStatus: 'BYPASSED_MSW'` quando MSW browser está ativo |
| **`DN-06`** | Topologia `monitoring`, DAG e sink composto | `src/shared/logging/**` mantido livre de Dexie; `createCompositeMonitoringLogSink` conectado em `container.ts` com `redactSensitiveData`; isolamento DAG em `eslint.config.js` e `architecture-boundaries.test.ts` |
| **`DN-07`** | `manualChunks` e lazy-loading | Particionamento acíclico em `vite.config.ts` (`index-*.js` de `1,472.46 kB` → `109.24 kB`; maior chunk `480.06 kB < 500 kB`; `0` avisos Rollup; `0` ciclos); `LazyGlobalSearchModal` e `LazyMonitoringPage` |
| **`DN-08`** | Backlog `[BAIXO]` Fase 12 + WCAG 2.2 AA | #1 `TrashManagementPanel` exigindo `'EXCLUIR'` no modal de purge quando `requiresReinforcedConfirmation === true`; #2 `membershipStatus` obrigatório em `assertActiveOrganizationMembership`; `min-h-[44px]` em todos os controles do `AppShell` e `prefers-reduced-motion` |

---

## 4. Evidências Objetivas dos 8 Checks Obrigatórios (Revisor Independente em `81e4882`)

Executados integralmente pelo subagente Revisor Independente (`211a2b48`) em modo somente leitura sobre `main` (`81e4882`):

| # | Verificação / Comando | Exit Code | Resultado Observado |
| ---: | --- | :---: | --- |
| 1 | `pnpm.cmd typecheck` | `0` | `tsc -b --noEmit` — `0` erros |
| 2 | `pnpm.cmd lint` | `0` | `eslint .` — `0` erros, `0` warnings |
| 3 | `pnpm.cmd format:check` | `0` | `prettier --check .` — `All matched files use Prettier code style!` |
| 4 | `pnpm.cmd test` | `0` | Vitest (`v3.2.7`): **`Test Files 73 passed (73)` \| `Tests 417 passed (417)`** (`Duration 119.92s`, `0` falhas) |
| 5 | `pnpm.cmd test:coverage` | `0` | **`Test Files 73 passed (73)` \| `Tests 417 passed (417)`** (`Duration 157.62s`); cobertura global (`All files`): **`84.02%` Statements \| `76.22%` Branches \| `82.28%` Functions \| `84.02%` Lines** |
| 6 | `pnpm.cmd build` | `0` | `tsc -b && vite build` (`7659 modules transformed`, `built in 16.58s`): **`0` avisos `> 500 kB`**, **`0` chunks circulares**; entry `dist/assets/index-C8palsWk.js` **`109.24 kB`** (`gzip: 29.05 kB`), maior chunk `dist/assets/pms-services-a_DvI-c6.js` **`480.06 kB`** (`gzip: 93.74 kB`); PWA `precache 68 entries (2785.96 KiB)` + `dist/sw.js` (`4887` B), `dist/workbox-2fbc6a65.js`, `dist/manifest.webmanifest` (`554` B) e `dist/mockServiceWorker.js` (`9655` B) |
| 7 | `pnpm.cmd test:e2e` | `0` | Playwright Chromium (`6 workers`): **`13 passed (21.3s)`** (inclui `e2e/phase13-pwa-monitoring-a11y.spec.ts` + suítes E2E das Fases 01–12, zero `console.error`/`pageerror`/dialogs/`MISSING_TRANSLATION`) |
| 8 | `git status --short --branch` | `0` | `81e4882` \| `## main...origin/main [ahead 26]` (working tree limpa antes e após todos os checks) |

### Comparativo de Otimização de Bundle (`vite build`)

| Métrica | Fase 12 (`973fe94`) | Fase 13 (`81e4882`) | Variação |
| --- | --- | --- | --- |
| Chunk de entrada `index-*.js` | `1,472.46 kB` (`gzip: 366.25 kB`) | `109.24 kB` (`gzip: 29.05 kB`) | **`-92.58%`** |
| Maior chunk do build | `1,472.46 kB` (`index-*`) | `480.06 kB` (`pms-services-*`) | **`< 500 kB`** |
| Avisos Rollup `> 500 kB` | `1` aviso (`index-*`) | **`0` avisos** | Resolvido (`DN-07`) |
| Chunks circulares | `0` | **`0`** | Mantido |

Principais chunks em `dist/assets/` (`81e4882`): `pms-services-a_DvI-c6.js` (`480.06 kB`), `vendor-charts-VEKHzPwR.js` (`395.56 kB`), `vendor-react-CLlFJSPM.js` (`238.50 kB`), `pms-i18n-pt-br-FD4lnLy7.js` (`168.59 kB`), `index-C8palsWk.js` (`109.24 kB`), `pms-domain-Bi0Uaidx.js` (`108.53 kB`), `pms-msw-handlers-DShJkXkH.js` (`105.79 kB`), `vendor-dexie-C8X-Yj9l.js` (`99.69 kB`), `pms-repositories-BH-NbqPT.js` (`69.04 kB`), `monitoring-page-BZ0Hbf9g.js` (`25.80 kB`), `global-search-modal-hPaYQdW0.js` (`8.35 kB`).

---

## 5. Pareceres dos 3 Gates Independentes (`F13-T06`)

| Gate | Subagente | Commit Auditado | Parecer | `BLOQUEANTE` | `ALTO` | `MÉDIO` | `BAIXO` | Principais Evidências Auditadas |
| --- | --- | --- | --- | :---: | :---: | :---: | :---: | --- |
| Segurança | `00ba6458` | `81e4882` | **`APROVADO`** | `0` | `0` | `0` | `2` | CSP `vercel.json` vs `createNativeRegisterSw` `'self'` e `dist/sw.js`; zero cache de `/api/v1/*`/credenciais; bypass `BYPASSED_MSW`; `redactSensitiveData` + scrubbing em runtime; `ORGANIZATION_SETTINGS_MANAGE` + `assertActiveOrganizationMembership` fail-closed + isolamento org/`__GLOBAL__`; `DN-08` #1/#2; `pms-database.ts` e `authorization/**` `0` diffs |
| Arquitetura | `dee15503` | `81e4882` | **`APROVADO`** | `0` | `0` | `0` | `0` | `ADR-0017` (`DN-01`..`DN-08`) e `INDEX.md` (`45` docs); `PmsDatabase` `v2` (`51` stores) e `authorization/**` `0` diffs; `vitest.config.ts` `0` diffs; apenas `vite-plugin-pwa` em `package.json`; DAG bidirecional de `monitoring` e pureza de `shared/logging`; aciclicidade dos `manualChunks`; coerência contrato §16 vs `phase13-msw-handlers.ts` |
| Revisor Independente | `211a2b48` | `81e4882` | **`APROVADO`** | `0` | `0` | `0` | `2` | `0 any`/`eslint-disable`/dialogs nativos/`MISSING_TRANSLATION`; WCAG 2.2 AA (`min-h-[44px]`, `prefers-reduced-motion`, landmarks, `aria-live`, `vitest-axe` `0` violações); execução completa dos 8 checks em `exit 0` (`73/73` arquivos, `417/417` testes, `84.02%` stmts, `13/13` E2E, `0` avisos `> 500 kB`) |

---

## 6. Invariantes e Observações `[BAIXO]` para Backlog Contínuo

- **Invariantes preservados durante toda a Fase 13:** zero alteração em `src/shared/persistence/pms-database.ts` (Schema Dexie `v2`, `51` stores), zero alteração em `src/modules/authorization/**`, zero alteração em `src/shared/logging/**`, e zero dependência NPM além de `vite-plugin-pwa` (`^2.0.0`, `devDependency`) aprovada em `DN-01`.
- **Observações `[BAIXO]` registradas (não bloqueantes):**
  1. **Sanitização inline centralizada em `MonitoringService` (`monitoring-service.ts`):** os emissores (`RuntimeErrorListener` e `createCompositeMonitoringLogSink`) já aplicam scrubbing regex (`Bearer ...`, `chave=valor`) em `message` e `stackSummary` antes da persistência; recomenda-se aplicar também o mesmo helper em `MonitoringService.recordTechnicalLog` / `sanitizeEntryForOutput` como defesa em profundidade para chamadas diretas ao endpoint simulado `POST /api/v1/monitoring/client-logs`.
  2. **Autenticação server-side de ingestão (`phase13-msw-handlers.ts`):** no protótipo local, `POST /api/v1/monitoring/client-logs` aceita gravação pré-login sem exigir `x-actor-user-id` (validando coerência `x-organization-id` quando presente). Na migração para backend real, exigir sessão autenticada para logs organizacionais e rate limiting para pré-login.
  3. **Simplificação futura do estado controlado de filtros em `MonitoringDiagnosticsPanel` (`monitoring-diagnostics-panel.tsx:145-150`):** manter o formulário resetado via `key` ou callback controlado em eventual refatoração visual.
  4. **Consistência de `membershipStatus` obrigatório em módulos legados pré-Fase 12:** os 5 serviços consumidores de `assertActiveOrganizationMembership` (`help`, `onboarding`, `settings`, `trash`, `monitoring`) já exigem `membershipStatus: MembershipStatus` obrigatório; módulos anteriores que usam `AuthorizationActor` próprio mantêm assinatura legada até refatoração futura.

---

## 7. Limites Explícitos do Protótipo Local (`SECURITY.md` / `PERMISSIONS.md`)

O PMS continua operando como **protótipo frontend local** apoiado em `IndexedDB` (`pms_local_db` para domínio/negócio e `pms_monitoring_db` isolado para telemetria técnica de 30 dias) e simulação HTTP via **MSW v2**. O manifest Web App (`manifest.webmanifest`), Service Worker `sw.js` (em produção/preview sem MSW), banners offline/atualização segura, redação de logs, controle `ORGANIZATION_SETTINGS_MANAGE` e CSP `'self'` em `vercel.json` garantem robustez local, mas **não substituem** autenticação/autorização server-side, proteção contra manipulação local de `IndexedDB` via DevTools, ingestão centralizada de telemetria nem validação pós-deploy em ambiente Vercel publicado (escopo da **Fase 14**).
