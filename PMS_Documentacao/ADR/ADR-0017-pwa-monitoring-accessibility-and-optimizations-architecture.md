# ADR-0017 --- Arquitetura de PWA, Monitoramento Local, Acessibilidade Global e Otimizações de Build

- **Status:** Aceita
- **Data:** 2026-12-01
- **Fase:** 13 — PWA, monitoramento, acessibilidade e otimizações
- **Responsáveis:** Arquiteto de Software (redação) / PMS Orchestrator (aprovação)
- **Referências normativas:** `PRD.md` (§3, §22, §23, §24), `PERMISSIONS.md`, `SECURITY.md`, `ARCHITECTURE.md`, `DOMAIN.md`, `MODULES.md`, `DATA-PERSISTENCE.md`, `API-SIMULATION.md`, `ACCESSIBILITY.md`, `CODING-STANDARDS.md`, `TESTING.md`, `ADR-0001..0016`, `docs/contracts/permission-matrix.md`, `docs/testing/critical-scenarios.md` (Cenário 16), `reports/fase-12-evidencias.md` (§6).

---

## Contexto

Com a homologação da Fase 12 (`ADR-0016`, `reports/fase-12-evidencias.md`), todas as capacidades funcionais de negócio do PMS estão operacionais sobre o Schema Dexie `v2` (`51` stores). A Fase 13 (`F13-T00`..`F13-T07`) consolida os requisitos transversais de resiliência offline/instalabilidade, observabilidade local, conformidade WCAG 2.2 AA e otimização de entrega do protótipo frontend local:

1. **PWA, Offline e Atualização Segura (`PRD.md` §3, §24, Cenário 16):** Web App Manifest (`manifest.webmanifest`), ícones estáticos em `public/icons/`, Service Worker `sw.js` via `vite-plugin-pwa` (Workbox `generateSW`, `registerType: 'prompt'`, `injectRegister: null`, `devOptions: { enabled: false }`), convivência segura e mutuamente exclusiva com MSW v2 (`/mockServiceWorker.js`) e banners acessíveis de conectividade e atualização segura sem descartar rascunhos ou sessões de Foco.
2. **Monitoramento Local e Diagnóstico (`src/modules/monitoring/`, `PRD.md` §22–§23):** captura sanitizada de erros e eventos técnicos (`LOGGER`, `ERROR_BOUNDARY`, `WINDOW_ERROR`, `UNHANDLED_REJECTION`, `PERSISTENCE`, `NETWORK`, `PWA`) com retenção TTL de **30 dias**, teto de **2.000 registros**, diagnóstico de armazenamento (`estimateStorageDiagnostic()`), exportação JSON sanitizada e painel `/monitoring` restrito a `ADMIN`.
3. **Otimizações de Build e Runtime (`vite.config.ts`, `reports/fase-12-evidencias.md` §6 #3):** particionamento acíclico `build.rollupOptions.output.manualChunks` mantendo `chunkSizeWarningLimit: 500` para eliminar o chunk principal de `1,472.46 kB`, além de `React.lazy` para `GlobalSearchModal` no `AppShell`.
4. **Auditoria Transversal WCAG 2.2 AA & Backlog `[BAIXO]` da Fase 12 (`reports/fase-12-evidencias.md` §6 #1 e #2):** correção de alvos touch (`min-h-[44px]`) no `AppShell`, suporte a `prefers-reduced-motion`, revisão global de foco/landmarks/`aria-live`, paridade de confirmação digitada em `TrashManagementPanel` e obrigatoriedade de `membershipStatus` em `assertActiveOrganizationMembership`.

O planejamento arquitetural (`F13-T00`, parecer `APROVADO COM RESSALVAS`) estabeleceu duas invariantes estruturais e oito decisões normativas (`DN-01`..`DN-08`) aprovadas explicitamente antes do início de `F13-T01`:

1. **Preservação integral de `PmsDatabase` Schema `v2` (`51` stores)** em `src/shared/persistence/pms-database.ts` (zero migração `v2 -> v3`).
2. **Preservação integral de `src/modules/authorization/**`** como módulo-folha absoluto (`ADR-0006`).

---

## Decisão

### 1. Decisões Normativas Aprovadas (`DN-01`..`DN-08` — Plano `F13-T00`)

1. **`DN-01` — Tooling PWA (`vite-plugin-pwa` em `package.json`):**
   - Instala-se **`vite-plugin-pwa`** como `devDependency` compatível com `vite@^6.4.6` e `pnpm@9.15.4` (`ADR-0004` §3), configurando Workbox `generateSW` com `filename: 'sw.js'`, `registerType: 'prompt'`, `injectRegister: null` e `devOptions: { enabled: false }`.
   - O registro em produção (`F13-T03`) ocorre via módulo TypeScript próprio (`'self'`), 100% compatível com a Content Security Policy de `vercel.json` (`script-src 'self'; worker-src 'self'; manifest-src 'self'`), garantindo precache automático com hash de todos os chunks `manualChunks` e lazy routes sem risco de `ChunkLoadError` offline após atualizações.

2. **`DN-02` — Banco Dexie Isolado `pms_monitoring_db` (TTL 30 dias):**
   - Os registros `TechnicalLogEntry` são persistidos no banco Dexie dedicado **`pms_monitoring_db`** (`technicalLogs`), mantendo `PmsDatabase` (`pms_local_db`, Schema `v2` de `51` stores), snapshots e backups organizacionais (`ADR-0016`) 100% intocados.
   - Define-se retenção automática de **30 dias** (`TECHNICAL_LOG_RETENTION_DAYS = 30`), teto máximo de **2.000 registros** (`MAX_TECHNICAL_LOG_RECORDS = 2000`) e chave de índice obrigatória não opcional `organizationScopeKey` (`organizationId` ou `GLOBAL_MONITORING_SCOPE_KEY = '__GLOBAL__'`), evitando propriedades opcionais em índices IndexedDB.
   - Em caso de `QuotaExceededError` durante gravação de telemetria, a camada de persistência (`F13-T02`) degrada graciosamente para fallback em memória (`MEMORY_FALLBACK`) ou expurgo exclusivo de logs técnicos mais antigos, **jamais** apagando ou sobrescrevendo dados de negócio em `pms_local_db`.

3. **`DN-03` — RBAC de `monitoring` sem Alterar `authorization/**`:**
   - O acesso ao painel `/monitoring`, consulta de logs, expurgo administrativo e exportação diagnóstica é governado estritamente por **`PERMISSION_CODES.ORGANIZATION_SETTINGS_MANAGE`** (`adminExclusiveRule` em `src/modules/authorization/domain/policy-engine.ts`), seguindo o princípio do *Menor Privilégio* sem adicionar novos códigos nem editar `src/modules/authorization/**`.

4. **`DN-04` — Isolamento Multi-Organização e Escopo Pré-Login (`__GLOBAL__`):**
   - Logs organizacionais são estritamente filtrados por `organizationId` ativo, mantendo isolamento total entre organizações reais e a organização demonstrativa.
   - Logs capturados antes da seleção/autenticação organizacional usam `organizationScopeKey = '__GLOBAL__'`, permanecendo restritos ao diagnóstico local administrativo sem vazar metadados de outras organizações.

5. **`DN-05` — Convivência Segura PWA vs MSW v2:**
   - O Service Worker PWA é emitido como **`dist/sw.js`**, distinto de **`public/mockServiceWorker.js`** (`dist/mockServiceWorker.js`).
   - A configuração Workbox fixa `globIgnores: ['**/mockServiceWorker.js']`, `navigateFallback: '/index.html'`, `navigateFallbackDenylist: [/^\/api\//]` e `cleanupOutdatedCaches: true`, com **zero** `runtimeCaching` para `/api/v1/*`, credenciais ou payloads sensíveis.
   - No runtime cliente (`F13-T03`), quando o worker MSW de navegador estiver ativo, o registro do `sw.js` PWA é explicitamente bloqueado (`serviceWorkerStatus: 'BYPASSED_MSW'`) para impedir disputa de escopo `/`.

6. **`DN-06` — Topologia de `src/modules/monitoring/`, DAG e `LogSink` Composto:**
   - Cria-se `src/modules/monitoring/` seguindo estritamente a arquitetura em camadas (`domain/`, `application/ports/`, `application/services/`, `infrastructure/`, `presentation/`, `index.ts`).
   - `src/shared/logging/**` (`logger.ts`, `redact.ts`) permanece 100% puro e livre de Dexie; a persistência automática de logs é conectada via `LogSink` composto exclusivamente em `src/app/composition/container.ts` (`F13-T02`), com redação obrigatória via `redactSensitiveData` e contexto via `MonitoringContextPort` + `TechnicalLogRepositoryPort`.

7. **`DN-07` — Estratégia `manualChunks` em `vite.config.ts` e Lazy-Loading no `AppShell`:**
   - Configura-se `build.rollupOptions.output.manualChunks` mantendo `chunkSizeWarningLimit: 500` com particionamento estritamente acíclico:
     - Vendors folha em `node_modules`: `vendor-react` (`react`, `react-dom`, `react-router`, `scheduler`), `vendor-intl` (`react-intl`, `@formatjs/*`), `vendor-dexie` (`dexie`), `vendor-zod` (`zod`), `vendor-icons` (`@tabler/icons-react`), `vendor-forms` (`react-hook-form`, `@hookform/*`), `vendor-dnd` (`@dnd-kit/*`), `vendor-charts` (`recharts`, `d3-*`, `victory-vendor`) e `vendor-msw` (`msw`, `@mswjs/*`).
     - Dicionário estático: `pms-i18n-pt-br` (`src/shared/i18n/messages/pt-BR.ts`).
     - Camadas internas acíclicas: `pms-domain` (`src/modules/*/domain/**`, `src/shared/kernel/**`, `src/shared/errors/**`), `pms-repositories` (`src/modules/*/infrastructure/**`, `src/shared/persistence/**`), `pms-services` (`src/modules/*/application/**`, `src/modules/*/index.ts`) e `pms-msw-handlers` (`src/app/composition/*msw-handlers*`).
   - Em `F13-T03`, `GlobalSearchModal` passa a ser carregado sob demanda via `React.lazy` no `AppShell`.

8. **`DN-08` — Backlog `[BAIXO]` da Fase 12 e Refinamentos WCAG 2.2 AA:**
   - **#2 (executado em `F13-T01`):** `membershipStatus: MembershipStatus` torna-se obrigatório em `OrganizationMembershipCheckInput` (`src/shared/kernel/entity-traits.ts`) e nas interfaces `*ActorProfileSnapshot` dos serviços que consomem `assertActiveOrganizationMembership` (`help`, `onboarding`, `settings`, `trash`), removendo o fallback `?? MEMBERSHIP_STATUSES.ACTIVE` e falhando fechado se `membershipStatus !== 'ACTIVE'`.
   - **#1 (executado em `F13-T04`):** `TrashManagementPanel` passa a exigir frase de confirmação digitada no `ModalDialog` de `TRASH_DELETE_PERMANENTLY` quando `requiresReinforcedConfirmation === true`, em paridade com `BackupsManagementPanel` e `DemoMaintenancePanel`.
   - **WCAG 2.2 AA (`F13-T03` / `F13-T04`):** alvos interativos `min-h-[44px]` em controles do `AppShell` (Logout e seletor de tema), suporte a `prefers-reduced-motion`, foco acessível pós-navegação, landmarks e regiões `aria-live`.

---

### 2. Blindagem Mecânica do DAG Acíclico (`eslint.config.js` e `architecture-boundaries.test.ts`)

1. **`authorization` permanece módulo-folha absoluto.**
2. **Isolamento total de `monitoring`:**
   - `monitoring` recebe regra explícita `createModuleDagDisallowPolicy` proibindo importar todos os outros **24 módulos** operacionais, analíticos e transversais (`projects`, `kanban`, `tasks`, `dependencies`, `impediments`, `focus`, `bottlenecks`, `feedback`, `teams`, `users`, `organizations`, `invitations`, `authentication`, `analytics`, `reports`, `search`, `notifications`, `audit`, `backups`, `trash`, `settings`, `onboarding`, `help`, `demo`), permitindo exclusivamente `@/modules/authorization` e `@/shared/*`.
3. **Proibição reversa completa:**
   - Todos os módulos com políticas explícitas (`tasks`, `projects`, `dependencies`, `impediments`, `bottlenecks`, `focus`, `feedback`, `analytics`, `reports`, `search`, `notifications`, `audit`, `backups`, `trash`, `settings`, `onboarding`, `help`) bloqueiam expressamente importar `'monitoring'`.
4. **Verificação automatizada:**
   - `src/test/architecture-boundaries.test.ts` executa asserções negativas (bloqueio bidirecional de DAG envolvendo `monitoring` e `authorization`) e positivas (permissão de `@/modules/authorization`, `@/shared/kernel`, `@/shared/errors` e `@/shared/logging`, preservando `*.test.ts`).

---

## Alternativas Consideradas

1. **Manifest + Service Worker manual em `public/sw.js` sem `vite-plugin-pwa`:** descartada (`DN-01`), pois exigiria manutenção manual de lista de precache e hashes de chunks gerados pelo `manualChunks` / lazy routes, criando risco real de `ChunkLoadError` offline após novas publicações.
2. **Migrar `PmsDatabase` para Schema `v3` (`52` stores) adicionando `technicalLogs` em `pms_local_db`:** descartada (`DN-02`), pois misturaria telemetria descartável de 30 dias com dados organizacionais de negócio e exigiria alterações de backups/exportações e regressões de migração sem necessidade funcional.
3. **Aumentar `build.chunkSizeWarningLimit` acima de `500` kB:** descartada (`DN-07`), pois apenas ocultaria o tamanho do bundle inicial sem reduzir o custo de carregamento nem isolar vendors pesados (`recharts`, `dexie`, `react`, `pt-BR`).
4. **Gravar IndexedDB diretamente dentro de `src/shared/logging/logger.ts`:** descartada (`DN-06`), pois violaria a pureza de `shared-infra` e acoplaria toda a suíte de domínio/aplicação ao ciclo de vida do banco de monitoramento.

---

## Consequências

- **Positivas:** PWA instalável com precache automatizado compatível com CSP `'self'` e convivência segura com MSW v2; zero avisos Rollup `> 500 kB` e zero chunks circulares no build; `PmsDatabase` `v2` (`51` stores) e `src/modules/authorization/**` 100% preservados; `assertActiveOrganizationMembership` endurecido fail-closed; DAG de `src/modules/monitoring/` blindado mecanicamente antes da implementação de `F13-T02..F13-T04`.
- **Trade-offs:** a instalação de `vite-plugin-pwa` adiciona Workbox ao pipeline de build de desenvolvimento (`devDependency` sem impacto no bundle de runtime); alterações futuras no mapa de `manualChunks` devem manter a ordem acíclica entre camadas (`domain` <- `repositories`/`services` <- `msw-handlers`/`app`) para evitar ciclos no Rollup.
