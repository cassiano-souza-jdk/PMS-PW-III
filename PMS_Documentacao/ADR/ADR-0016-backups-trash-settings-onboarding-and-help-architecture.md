# ADR-0016 --- Arquitetura de Backups, Lixeira, Configurações Unificadas, Onboarding, Ajuda Contextual e Manutenção Demo

- **Status:** Aceita
- **Data:** 2026-11-30
- **Fase:** 12 — Backups, lixeira, configurações e onboarding
- **Responsáveis:** Arquiteto de Software (redação) / PMS Orchestrator (aprovação)
- **Referências normativas:** `PRD.md` (§18, §20, §21, §22), `PERMISSIONS.md`, `SECURITY.md`, `ARCHITECTURE.md`, `DOMAIN.md`, `MODULES.md`, `DATA-PERSISTENCE.md`, `API-SIMULATION.md`, `ACCESSIBILITY.md`, `CODING-STANDARDS.md`, `ADR-0001..0015`, `docs/contracts/permission-matrix.md` (§5.9, §11 Cenários 17 e 19, §12), `docs/contracts/api-endpoints.md` (§15), `reports/fase-11-evidencias.md` (§6).

## Contexto

Com a entrega de Notificações, Auditoria e Busca Global na Fase 11 (`ADR-0015`), a Fase 12 (`F12-T00`..`F12-T07`) consolida os cinco pilares de continuidade operacional, governança configurável e autoatendimento do PMS:

1. **Backups, Exportação/Importação JSON e Manutenção Demo (`src/modules/backups/`, `PRD.md` §18, §20, Cenário 17):** snapshots `MANUAL`, `AUTO_DAILY` (retenção máxima das últimas `7` versões automáticas) e `PRE_RESTORE`, exportação JSON versionada com integridade `SHA-256`, preview prévio, substituição transacional escopada por organização com rollback, tratamento não-destrutivo de `QuotaExceededError` e manutenção/reset da organização demonstrativa.
2. **Lixeira Organizacional e por Projeto (`src/modules/trash/`, `PRD.md` §20, Cenário 19):** gestão de itens `SoftDeletable` (`deletedAt !== undefined`), restauração com validação referencial de entidade-pai e regras Kanban/WIP, e exclusão definitiva (`TRASH_DELETE_PERMANENTLY`) estritamente administrativa, sem expurgo automático em background.
3. **Configurações Unificadas (`src/modules/settings/`, `PRD.md` §22, `permission-matrix.md` §12):** `SettingsService` unificado sobre `OrganizationSettings` para políticas efetivas (`PermissionProvider` e páginas) e parametrização administrativa de calendário, janelas e `PendingPermissionDefaults`.
4. **Onboarding por Perfil (`src/modules/onboarding/`, `PRD.md` §21):** checklists curados por papel (`ADMIN`, `MANAGER`, `MEMBER`) com etapas obrigatórias e etapas opcionais puláveis, persistência por `(organizationId, userId)` em `onboardingProgress`, retomada e dispensa (`dismissed`).
5. **Central de Ajuda Contextual (`src/modules/help/`, `PRD.md` §21):** catálogo local estático estruturado por chaves de i18n com artigos, tutoriais, FAQs e dicas contextuais por rota/módulo, sem backend nem dependências externas.

A revisão arquitetural prévia (`F12-T00`, parecer `APROVADO COM RESSALVAS`) determinou a preservação integral de quatro invariantes estruturais e o endereçamento explícito de mitigações na camada de aplicação e no DAG de módulos:

1. **Preservação integral do Schema Dexie `v2` (`51` tabelas)** em `src/shared/persistence/pms-database.ts` (zero migração `v2 -> v3`, operando exclusivamente sobre os índices existentes).
2. **Preservação integral de `src/modules/authorization/**`** como módulo-folha absoluto (`ADR-0006`).
3. **Zero novas dependências NPM na Fase 12** (`package.json`, `pnpm-lock.yaml` e `vite.config.ts` intocados), extraindo `computeSha256Hex` para `@/shared/kernel` para reuso entre `authentication` e `backups`.
4. **Isolamento estrito de DAG** entre `backups`, `trash`, `settings`, `onboarding` e `help`, blindado mecanicamente em `eslint.config.js` e `src/test/architecture-boundaries.test.ts`.

---

## Decisão

### 1. Decisões Normativas Aprovadas (`DN-01`..`DN-08` — Plano `F12-T00`)

1. **`DN-01` — Topologia de `trash` e `help` + Isolamento DAG:**
   - Criam-se os módulos dedicados **`src/modules/trash/`** e **`src/modules/help/`** seguindo a arquitetura em camadas (`domain/`, `application/ports/`, `application/services/`, `presentation/`, `index.ts`).
   - `backups`, `trash`, `settings`, `onboarding` e `help` são **mutuamente isolados** entre si e de todos os demais módulos operacionais, analíticos e transversais, dependendo exclusivamente de `@/modules/authorization` e `@/shared/*` sob regras `createModuleDagDisallowPolicy` em `eslint.config.js`.
   - Toda integração cross-module ocorre exclusivamente por portas anti-ciclo (`BackupContextPort`, `TrashContextPort`, `SettingsContextPort`, `OnboardingContextPort`) implementadas em `src/app/composition/`.

2. **`DN-02` — Escopo, Integridade Referencial e Purge da Lixeira (`Cenário 19`):**
   - A Lixeira cobre estritamente **`TRASH_ENTITY_TYPES`**: `'PROJECT' | 'TEAM' | 'TASK' | 'TASK_COMMENT' | 'FEEDBACK_CATEGORY' | 'FEEDBACK_CONTEST_REASON'` (`deletedAt !== undefined`).
   - **Restauração (`TRASH_RESTORE`):**
     - `assertCanRestoreTrashItem` bloqueia restauração (`ConflictError`) quando `deletedAt === undefined` ou quando a entidade-pai obrigatória estiver inexistente, excluída ou arquivada (`Team` para `Project` vinculado, `Project` para `Task`, `Task`/`Project` para `TaskComment`).
     - A restauração de `Task` é delegada via `TrashContextPort.restoreTask` à regra canônica de `TaskService.restoreTask` (realocação de coluna arquivada e validação de WIP), sem jamais duplicar regras Kanban/WIP em `trash`.
     - Restauração de `Team` ou `Project` **nunca** reativa automaticamente `PermissionGrant`s revogados durante a exclusão lógica.
   - **Exclusão definitiva (`TRASH_DELETE_PERMANENTLY`):**
     - Exclusiva de `ADMIN` com `confirmedExplicitly === true`, sem rotina automática de expurgo em background.
     - `assertCanPurgeTrashItem` bloqueia a exclusão definitiva (`ConflictError`) enquanto houver filhos ou referências históricas ativas (ex.: projetos vinculados a `Team`, tarefas/dependências/impedimentos/alertas vinculados a `Project`, comentários/dependências/impedimentos de `Task`, ou categorias/motivos já referenciados por feedbacks/contestações).
     - Os repositórios de `projects`, `teams`, `kanban`, `tasks`, `dependencies`, `impediments`, `bottlenecks`, `feedback` e `notifications` expõem métodos físicos `delete` / `deleteByIds` / `deleteByProject` / `deleteByTask` estritamente escopados por `organizationId` via `assertSameOrganization`.

3. **`DN-03` — Formato de Backup, `SHA-256` Compartilhado, Retenção `7` e Isolamento Cross-Org:**
   - Define-se `BackupExportEnvelope` (`formatVersion: '2.0.0'`, `schemaVersion: 2`, `organizationId`, `exportedAt`, `integrityHash`, `entityCounts`, `collections`), **excluindo estritamente** `localCredentials`, `userSessions`, `backups` e `backupPayloads` (`BACKUP_EXCLUDED_TABLES`).
   - `computeSha256Hex` (com fallback determinístico puro TypeScript `computeSha256PureHex` quando `crypto.subtle` não estiver disponível) é extraído para `src/shared/kernel/sha256.ts` e reutilizado por `authentication` (`WebCryptoSimulatedPasswordVerifier`) e `backups`.
   - Retenção máxima de `7` backups `AUTO_DAILY` via `selectExpiredAutoBackupsForRetention`, preservando integralmente backups `MANUAL` e `PRE_RESTORE`.
   - Restauração e importação exigem preview prévio, geração obrigatória de backup preventivo `PRE_RESTORE`, validação estrita `envelope.organizationId === targetOrganizationId` (`assertValidBackupExportEnvelopeStructure`), execução atômica em `TransactionPort.run` com rollback em falha, tratamento não-destrutivo de `QuotaExceededError` e auditoria (`BACKUP_CREATE`, `BACKUP_RESTORE`, `DATA_IMPORT`, `DATA_EXPORT`).

4. **`DN-04` — `SettingsService` Unificado e Preservação de APIs Especializadas:**
   - `SettingsService` unifica leitura e atualização de `OrganizationSettings`: `getEffectivePolicyConfig` para membros `ACTIVE` e `getOrganizationSettings` / `updateOrganizationSettings` para `ADMIN` (`ORGANIZATION_SETTINGS_MANAGE`), validando calendário, janelas organizacionais e `PendingPermissionDefaults` (`permission-matrix.md` §12) via `applyValidatedOrganizationSettingsUpdate`.
   - Mantêm-se intactas as APIs especializadas de `AnalyticsService` (calibração de pesos), `FeedbackService` (SLA por prioridade) e `BottleneckService` (visibilidade individual), preservando fronteiras das Fases 08–10.
   - Migram-se todas as leituras diretas de `repositories.settings.organizationSettings` em `PermissionProvider` e nas 10 páginas existentes em `src/app/router/pages/` para `SettingsService` (`reports/fase-11-evidencias.md` §6 #3).

5. **`DN-05` — Onboarding por Perfil e Central de Ajuda Local:**
   - `OnboardingService` gerencia checklists curados por perfil (`ADMIN`, `MANAGER`, `MEMBER`) com persistência por `(organizationId, userId)` em `onboardingProgress`, retomada, conclusão, `dismissed` e bloqueio de salto em etapas obrigatórias (`canSkipOnboardingStep` / `assertCanSkipOnboardingStep`).
   - `HelpService` (`src/modules/help/`) expõe catálogo local (`HELP_CATALOG_ENTRIES`, tipos `ARTICLE`, `TUTORIAL`, `FAQ`, categorias `HELP_CATEGORIES`) e dicas contextuais (`CONTEXTUAL_HELP_TIPS`) por prefixo de rota/módulo/papel, estruturados exclusivamente por chaves de i18n sem acoplamento a `react-intl` no domínio.

6. **`DN-06` — Manutenção Demo Protegida por Permissão Especial (`Cenário 17`):**
   - Consulta de histórico `MaintenanceEvent` e reset determinístico da organização demonstrativa são protegidos estritamente por `DEMO_MAINTENANCE_VIEW` e `DEMO_MAINTENANCE_RESTORE` (concessões explícitas nunca herdadas por `ADMIN` ou `MANAGER` comum), com gravação de backup `PRE_RESTORE` prévio e registro permanente em `maintenanceEvents`.

7. **`DN-07` — Rotas e Navegação Condicional no `AppShell`:**
   - O roteador expõe sob `<RequireAuth />` as rotas lazy `/backups`, `/trash`, `/onboarding` e `/help` (além da expansão de `/settings` e `/demo`), condicionadas às permissões vigentes no `AppShell` (incluindo atalho/banner de Onboarding e Ajuda).

8. **`DN-08` — Incorporação dos Achados `[BAIXO]` da Fase 11 (`reports/fase-11-evidencias.md` §6):**
   - Incorporam-se na Fase 12 os itens `#1` (defesa em profundidade em `openNotification` para `FeedbackInternalNote`, `Impediment` + `TASK_VIEW` e `comment?.deletedAt`), `#2` (limpeza de cast em `SearchService.canViewSubtask`) e `#3` (`SettingsService` unificado nas páginas e `PermissionProvider`).
   - O item `#4` (`manualChunks` em `vite.config.ts`) e as entregas das Fases 13–14 (`PWA`, `monitoring`, homologação final) permanecem estritamente postergados.

---

### 2. Mitigações Obrigatórias de Segurança RBAC + ABAC (Camada de Aplicação)

1. **Confirmação explícita reforçada em `DATA_IMPORT`:**
   - Em `src/modules/authorization/domain/policy-engine.ts` (preservado sem alteração), `IRREVERSIBLE_CONFIRMATION_PERMISSIONS` contempla `TRASH_DELETE_PERMANENTLY`, `BACKUP_RESTORE` e `DEMO_MAINTENANCE_RESTORE`, mas não `DATA_IMPORT`.
   - Portanto, `BackupService.importOrganizationData` (`F12-T02`) deve exigir explicitamente `confirmedExplicitly === true` (salvo quando `policyConfig.allowUnconfirmedIrreversibleActions === true`), falhando fechado com `ConflictError`, além de exigir confirmação acessível via `ModalDialog` na UI (proibido `window.confirm`).
2. **Escopo `TRASH_VIEW` multi-projeto (`MANAGER`) e `MEMBER`:**
   - Como `TRASH_VIEW` em `policy-engine.ts` exige `resource.projectId` para `MANAGER`, `TrashService` (`F12-T02`) avalia cada item candidato por autorização individual:
     - `ADMIN`: acessa todos os itens `SoftDeletable` da organização.
     - `MANAGER`: acessa apenas itens vinculados a `projectId` gerido (ou grant explícito), ocultando entidades sem projeto (`TEAM`, `FEEDBACK_CATEGORY`, `FEEDBACK_CONTEST_REASON`) e projetos não geridos antes de contar/listar.
     - `MEMBER`: acessa somente itens em que `evaluateAuthorization` autorize (via `allowMemberTrashAccess` + autoria + participação em projeto elegível, ou grant explícito).
3. **Isolamento cross-org e ausência de segredos em Backups:**
   - `BackupExportEnvelope` nunca inclui `localCredentials`, `userSessions` ou segredos de sessão; a importação e a restauração validam estritamente `organizationId` antes de qualquer escrita transacional.

---

### 3. Blindagem Mecânica do DAG Acíclico (`eslint.config.js` e `architecture-boundaries.test.ts`)

1. **`authorization` permanece módulo-folha absoluto.**
2. **Isolamento mútuo de `backups`, `trash`, `settings`, `onboarding` e `help`:**
   - Cada um dos 5 módulos recebe política explícita `createModuleDagDisallowPolicy` proibindo importar todos os outros 24 módulos de negócio/transversais, permitindo exclusivamente `@/modules/authorization` e `@/shared/*`.
   - Módulos operacionais, analíticos e transversais (`tasks`, `projects`, `dependencies`, `impediments`, `bottlenecks`, `focus`, `feedback`, `analytics`, `reports`, `search`, `notifications`, `audit`) bloqueiam expressamente importar `'trash'` e `'help'` (além de `'backups'` e `'onboarding'`), mantendo `'settings'` acessível apenas onde `OrganizationSettingsRepositoryPort` / `toAuthorizationPolicyConfig` são legitimamente consumidos até eventual consolidação.
3. **Verificação automatizada:** `src/test/architecture-boundaries.test.ts` contém suítes negativas e positivas verificando as fronteiras DAG dos 5 módulos e preservando a exceção de `*.test.ts(x)`.

---

## Alternativas Consideradas

1. **Acoplar Lixeira dentro de `backups` ou `settings` e Ajuda dentro de `onboarding`:** descartada (`DN-01`), pois violaria `MODULES.md` (que define `trash`, `backups`, `settings`, `onboarding` e `help` como módulos distintos) e criaria acoplamento transversal indesejado.
2. **Alterar `src/modules/authorization/domain/policy-engine.ts` para incluir `DATA_IMPORT` ou migrar Dexie para `v3`:** descartada para preservar a invariante de folha absoluta em `authorization/**` e zero migração de schema (`v2` de 51 tabelas já contempla todas as stores e índices necessários).
3. **Duplicar cálculo SHA-256 em `backups` e `authentication`:** descartada (`DN-03`), substituída pela extração pura de `computeSha256Hex` para `src/shared/kernel/sha256.ts`.
4. **Expurgo automático em background de itens expirados na Lixeira:** descartada (`DN-02`, `permission-matrix.md` §5.9), exigindo exclusão definitiva explícita por `ADMIN` com confirmação reforçada e verificação de dependentes/referências históricas.

## Consequências

- **Positivas:** Schema Dexie `v2` (`51` tabelas), `src/modules/authorization/**`, `package.json` e `vite.config.ts` 100% preservados; `computeSha256Hex` único em `@/shared/kernel`; DAG blindado mecanicamente para `backups`, `trash`, `settings`, `onboarding` e `help`; contratos anti-ciclo e métodos físicos de deleção escopados prontos para `F12-T02`.
- **Trade-offs:** exige implementação dos adaptadores anti-ciclo em `src/app/composition/` (`F12-T02`) e migração gradual das leituras diretas de `OrganizationSettings` nas páginas e no `PermissionProvider` para `SettingsService` (`F12-T03`).
