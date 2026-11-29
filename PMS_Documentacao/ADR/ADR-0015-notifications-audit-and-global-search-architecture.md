# ADR-0015 --- Arquitetura de Notificações, Auditoria e Busca Global

- **Status:** Aceita
- **Data:** 2026-11-29
- **Fase:** 11 — Notificações, auditoria e busca
- **Responsáveis:** Arquiteto de Software (redação) / PMS Orchestrator (aprovação)
- **Referências normativas:** `PRD.md` (§16, §17, §21, §22–§24), `PERMISSIONS.md`, `SECURITY.md`, `ARCHITECTURE.md`, `DOMAIN.md`, `MODULES.md`, `DATA-PERSISTENCE.md`, `API-SIMULATION.md`, `ACCESSIBILITY.md`, `CODING-STANDARDS.md`, `ADR-0001..0014`, `docs/contracts/permission-matrix.md` (§5.8, §6–§12, Cenários 14–16), `docs/contracts/api-endpoints.md` (§14), `docs/contracts/event-envelope.md`, `reports/fase-10-evidencias.md` (§6).

## Contexto

Com a consolidação de Analytics, Dashboards e Relatórios na Fase 10 (`ADR-0014`), a Fase 11 (`F11-T00`..`F11-T07`) entrega as três capacidades transversais de acompanhamento, rastreabilidade e descoberta do PMS:

1. **Notificações In-App (`src/modules/notifications/`, `PRD.md` §16, Cenário 16):** central interna com preferências individuais, deduplicação idempotente pós-commit, leitura individual/em massa, simulação local de e-mail, polling híbrido leve e revalidação de autorização ao abrir o recurso destino.
2. **Trilha e Exportação de Auditoria (`src/modules/audit/`, `PRD.md` §17, Cenário 14):** serviço autorizado de consulta organizacional (`ADMIN`) e por projetos administrados (`MANAGER`), filtros combináveis, visualização detalhada sanitizada (`before`/`after`, `justification`, `correlationId`), auditoria das consultas/exportações, migração do handler legado `GET /api/v1/organizations/:organizationId/audit-events` e exportação em `CSV`, `PDF 1.4` e `JSON`.
3. **Busca Global Cross-Entity (`src/modules/search/`, `PRD.md` §21, Cenário 15):** módulo dedicado `search` com normalização, relevância determinística, agrupamento por tipo, filtragem item-a-item por autorização antes de contar/exibir, exclusão de itens `deletedAt` e segregação absoluta de notas internas.

Esta arquitetura preserva estritamente três invariantes estruturais do projeto:

1. **Preservação integral do Schema Dexie `v2` (`51` tabelas)** em `src/shared/persistence/pms-database.ts` (zero migração `v2 -> v3`, operando exclusivamente sobre índices já existentes).
2. **Preservação integral de `src/modules/authorization/**`** como módulo-folha absoluto (`ADR-0006`), aplicando na camada de aplicação as mitigações obrigatórias de `SEARCH_EXECUTE`, `AUDIT_PROJECT_VIEW` e `AUDIT_EXPORT`.
3. **Zero novas dependências NPM na Fase 11**, reutilizando um núcleo tabular `PDF 1.4` e sanitização de planilhas compartilhados em `@/shared/kernel`, sob blindagem mecânica de DAG no `eslint.config.js` e em `src/test/architecture-boundaries.test.ts`.

---

## Decisão

### 1. Decisões Normativas Aprovadas (`DN-01`..`DN-08` — Plano `F11-T00`)

1. **`DN-01` — Topologia do Módulo `search` e DAG:**
   - Cria-se o módulo próprio **`src/modules/search/`** seguindo a arquitetura em camadas (`domain/`, `application/ports/`, `application/services/`, `presentation/`, `index.ts`), alimentado por **`SearchContextPort`** anti-ciclo implementado exclusivamente em `src/app/composition/search-ports-adapter.ts`.
   - `search`, `notifications` e `audit` dependem exclusivamente de `@/modules/authorization` e `@/shared/*`, com bloqueio bidirecional de DAG aplicado em `eslint.config.js`.

2. **`DN-02` — Catálogo de Eventos Notificáveis e Destinatários:**
   - Define-se catálogo explícito de eventos notificáveis (atribuições/comentários/conclusão/reabertura de tarefas, impedimentos, gargalos, criação/atribuição/transições/mensagens/contestações/reaberturas de feedback, convites e vínculo em equipe/projeto, e alerta de nota interna restrito a `ADMIN`/gestor atribuído **sem vazar texto da nota**).
   - O próprio `actorId` não é notificado pelos próprios eventos operacionais (salvo alertas de sistema), e as preferências individuais (`NotificationPreference.enabledCategories`, `inAppEnabled`) filtram os envios configuráveis.

3. **`DN-03` — `NotificationProvider`, Polling Híbrido e E-mail Simulado:**
   - Cria-se `src/app/providers/notification-provider.tsx` (`F11-T03`) com polling híbrido leve (`30s` ativo apenas quando autenticado com organização ativa, pausando quando a aba estiver oculta e atualizando após foco ou mutação) e registro local de simulação de e-mail (`simulatedEmailEnabled`) sem envio externo nem criação de nova store Dexie.

4. **`DN-04` — Privacidade em Notificações e Revalidação de Destino:**
   - Persistem-se em `Notification` apenas chaves, `titleKey` e metadados mínimos não sensíveis (`summaryMetadata`), nunca conteúdo confidencial de tarefas, notas internas ou anexos.
   - Ao abrir uma notificação (`Cenário 16`), `NotificationService` revalida a autorização atual do ator no recurso destino (`resourceType` + `resourceId`), retornando decisão segura/mensagem clara de acesso indisponível ou revogado sem vazar conteúdo.

5. **`DN-05` — Escopo de Auditoria, Auditoria de Consultas e PDF Compartilhado:**
   - `ADMIN` consulta trilha organizacional (`AUDIT_ORGANIZATION_VIEW`); `MANAGER` consulta exclusivamente eventos vinculados a projetos que administra (`AUDIT_PROJECT_VIEW`, `projectId` obrigatório no evento); `MEMBER` é sempre bloqueado (`403` / `AuthorizationError`).
   - Exportação em **`CSV`** (via `toCsvRow`/`sanitizeSpreadsheetCell` contra Formula Injection), **`PDF 1.4`** (via núcleo tabular compartilhado `src/shared/kernel/pdf-tabular.ts`, reutilizado por `reports` e `audit` sem duplicação) e **`JSON`**.
   - Exportações (`AUDIT_CATEGORIES.EXPORT`) e consultas iniciais/filtradas gravam `AuditEvent`, evitando auto-poluição recursiva em trocas de página de paginação.

6. **`DN-06` — Entidades Pesquisáveis, `deletedAt` e Notas Internas na Busca:**
   - O domínio de busca cobre estritamente **`SEARCH_ENTITY_TYPES`**: `'PROJECT' | 'TEAM' | 'TASK' | 'SUBTASK' | 'IMPEDIMENT' | 'FEEDBACK' | 'TAG' | 'USER' | 'TASK_COMMENT' | 'FEEDBACK_MESSAGE'` (apenas comentários e mensagens públicos).
   - Itens logicamente excluídos (`deletedAt !== undefined`) são excluídos incondicionalmente da busca, e **`FeedbackInternalNote` e anexos vinculados a `internalNoteId` ficam estritamente fora do escopo pesquisável**, eliminando qualquer risco de inferência acidental em snippets ou contagens.

7. **`DN-07` — Rotas, Sininho e Atalho `Ctrl+K` no `AppShell`:**
   - O `AppShell` passa a exibir sininho de Notificações (badge de não lidas com `aria-live="polite"` + popover rápido), gatilho/atalho global `Ctrl+K` / `Cmd+K` (modal acessível WCAG 2.2 AA) e link `/audit` (oculto para `MEMBER`).
   - O roteador expõe sob `<RequireAuth />` as rotas lazy `/notifications`, `/notifications/preferences`, `/audit`, `/projects/:projectId/audit` (com atalho em Projetos) e `/search` (`F11-T03`/`F11-T04`).

8. **`DN-08` — Incorporação dos Achados `[BAIXO]` da Fase 10 (`reports/fase-10-evidencias.md` §6):**
   - Incorporam-se na Fase 11 os itens `#1` (`isDemoOrganization` real no snapshot pós-gravação de calibração em `analytics-ports-adapter.ts`), `#2` (`ExplicitDenyRule` em `listReportCatalog` e guarda `visibleTaskIds.has(alert.targetEntityId)` em `analytics-service.ts`) em `F11-T02`, e `#4` (literais `'Sim'`/`'Não'` em `pt-BR.ts`) em `F11-T03`.
   - O item `#5` (`manualChunks` no `vite.config.ts`) permanece estritamente reservado à Fase 13.

---

### 2. Blindagem Mecânica do DAG Acíclico (`eslint.config.js` e `architecture-boundaries.test.ts`)

1. **Módulo-folha absoluto:** `src/modules/authorization/**` permanece 100% isolado de qualquer outro módulo em `src/modules/*`.
2. **Isolamento transversal de `search`, `notifications` e `audit`:**
   - `search`, `notifications` e `audit` são **PROIBIDOS** via `createModuleDagDisallowPolicy` de importar quaisquer módulos operacionais ou transversais (`projects`, `kanban`, `tasks`, `dependencies`, `impediments`, `focus`, `bottlenecks`, `feedback`, `teams`, `users`, `organizations`, `invitations`, `authentication`, `analytics`, `reports`, `backups`, `trash`, `settings`, `onboarding`, `help`, `monitoring`, `demo`) e são **PROIBIDOS entre si**.
   - As únicas dependências permitidas fora do próprio módulo são **`@/modules/authorization`** e **`@/shared/*`**.
3. **Proibição reversa:** os módulos operacionais e analíticos (`tasks`, `projects`, `dependencies`, `impediments`, `bottlenecks`, `focus`, `feedback`, `analytics`, `reports`) passam a proibir explicitamente importar `'search'`.
4. **Adaptadores anti-ciclo em `src/app/composition/`:** `notifications-ports-adapter.ts`, `audit-ports-adapter.ts` e `search-ports-adapter.ts` (`F11-T02`) são o único ponto autorizado a conectar repositórios e dados cross-module às portas `NotificationContextPort`, `AuditContextPort` e `SearchContextPort`.
5. **Verificação automatizada:** `src/test/architecture-boundaries.test.ts` mantém asserções negativas e positivas garantindo o bloqueio de violações DAG para `search`, `notifications` e `audit` e a preservação da exceção para `*.test.ts(x)`.

---

### 3. Núcleo Compartilhado em `@/shared/kernel` (`pdf-tabular.ts` + `spreadsheet-sanitization.ts`)

1. **`src/shared/kernel/pdf-tabular.ts`:**
   - Extraído a partir de `src/modules/reports/application/exporters/pdf-exporter.ts` em TypeScript 100% puro (zero dependências externas, compatível com a Camada 2 do `eslint.config.js`).
   - Gera documento determinístico **`PDF 1.4`** em A4 Landscape (`842 x 595 pt`) com fontes padrão Type1 `/Helvetica` e `/Helvetica-Bold` (`WinAnsiEncoding`), escaping seguro de literais PDF (`(`, `)`, `\`, caracteres de controle e mapeamento WinAnsi), seções pré-tabela opcionais, cabeçalho tabular repetido automaticamente em novas páginas, tabela `xref` válida e rodapé `%%EOF`.
   - `exportReportToPdf` em `reports` passa a delegar para `generateTabularPdf`, mantendo 100% de compatibilidade com `exporters.test.ts` e `report-service.integration.test.ts`, e permitindo reuso direto pelo exportador PDF de `audit` em `F11-T02`.
2. **`src/shared/kernel/spreadsheet-sanitization.ts`:**
   - Mantido como sanitizador único contra CSV/XLSX Formula Injection (`toCsvCell`, `toCsvRow`, `sanitizeSpreadsheetCell`) para uso obrigatório na exportação CSV de Auditoria (`DN-05`).

---

### 4. Schema Dexie `v2` Preservado e Extensões de Portas/Repositórios

1. **Schema Dexie `v2` (`51` tabelas) intocado:** `src/shared/persistence/pms-database.ts` não é alterado. Todas as consultas novas e estendidas operam exclusivamente sobre índices `v2` já existentes:
   - `notifications`: `'id, &[organizationId+deduplicationKey], [organizationId+recipientUserId], [organizationId+recipientUserId+createdAt]'`;
   - `notificationPreferences`: `'id, &[organizationId+userId], organizationId'`;
   - `auditEvents`: `'id, organizationId, [organizationId+occurredAt], [organizationId+category+occurredAt], [organizationId+result+occurredAt], [organizationId+projectId+occurredAt]'`;
   - `taskComments`: `'id, organizationId, [organizationId+taskId], [organizationId+taskId+createdAt]'`;
   - `feedbackMessages`: `'id, organizationId, [organizationId+feedbackId], [organizationId+feedbackId+createdAt]'`.
2. **Extensões de contratos e repositórios:**
   - **`NotificationRepositoryPort` / `DexieNotificationRepository`:** `findById(organizationId, notificationId)`, `countUnread(organizationId, recipientUserId)`, filtros opcionais `{ readonly unreadOnly?: boolean; readonly category?: NotificationCategory; readonly priority?: NotificationPriority }` em `listByRecipient`, e `saveIfNotExists(notification): Promise<boolean>` garantindo idempotência no índice `[organizationId+deduplicationKey]`.
   - **`NotificationContextPort`:** contrato anti-ciclo para resolução de perfil do ator/membros, resolução de destinatários de `DomainEventEnvelope` e obtenção de metadados de recurso destino para revalidação de autorização (`DN-04`).
   - **`AuditEventRepositoryPort` / `DexieAuditEventRepository`:** `findById(organizationId, auditEventId)`, `listByProjects(organizationId, projectIds, pagination, filters?)`, `listAllForExport(organizationId, scope, filters?, maxRows?)`, e expansão de `AuditQueryFilters` (`projectId?`, `actorId?`, `resourceType?`, `eventType?`, `searchText?`).
   - **`AuditContextPort`:** contrato anti-ciclo para perfil e projetos geridos do ator, grants/denies, metadados da organização, projetos e usuários.
   - **`TaskCommentRepositoryPort` e `FeedbackMessageRepositoryPort`:** `listByOrganization(organizationId)` sobre índice `organizationId` já existente em `v2` para viabilizar busca global sem N+1.
   - **`SearchContextPort`:** contrato anti-ciclo read-only entregando perfil completo do ator (papéis, projetos/equipes, grants e explicitDenies) e snapshots das 10 entidades elegíveis (`DN-06`).

---

### 5. Segurança RBAC + ABAC, Resiliência Pós-Commit e Migração Legada (`F11-T02`)

1. **Encapsulamento resiliente de `PostCommitDomainEventBus`:**
   - O assinante de notificações registrado no `AppContainer` sobre `PostCommitDomainEventBus` é encapsulado em `try/catch` + logger estruturado. Falhas eventuais de geração/persistência de notificação após commit Dexie confirmado **nunca abortam nem revertem** a operação de origem já persistida, mantendo o comportamento best-effort pós-commit com deduplicação idempotente (`saveIfNotExists`).
2. **Mitigação obrigatória de `SEARCH_EXECUTE`:**
   - `evaluateAuthorization` para `PERMISSION_CODES.SEARCH_EXECUTE` apenas verifica papel ativo (`allowByRole`). Portanto, `SearchService` impõe filtragem **item-a-item antes de contar, agrupar ou gerar snippets**:
     - `PROJECT` -> `PROJECT_VIEW`;
     - `TEAM` -> `TEAM_VIEW`;
     - `TASK` -> `TASK_VIEW`;
     - `SUBTASK` -> `TASK_VIEW` na tarefa-pai (`PRD.md` / `permission-matrix.md` §5.5);
     - `TASK_COMMENT` -> `TASK_VIEW` na tarefa-pai;
     - `IMPEDIMENT` -> `IMPEDIMENT_VIEW` e `TASK_VIEW` na tarefa vinculada;
     - `FEEDBACK` e `FEEDBACK_MESSAGE` -> `FEEDBACK_VIEW` no feedback proprietário;
     - `TAG` -> `PROJECT_VIEW` em ao menos um projeto ativo ou `TASK_VIEW` associado;
     - `USER` -> `ORGANIZATION_MEMBERS_VIEW` ou compartilhamento de equipe/projeto visível.
   - Itens com `deletedAt !== undefined` são descartados antes da autorização/exibição; `FeedbackInternalNote` e anexos `internalNoteId` nunca são indexados ou pesquisados.
3. **Mitigação obrigatória de `AUDIT_PROJECT_VIEW` / `AUDIT_EXPORT` para `MANAGER`:**
   - Em `policy-engine.ts`, `AUDIT_PROJECT_VIEW` e `AUDIT_EXPORT` avaliam `adminOrManagedProjectRule(ctx, false)`, que exige `ctx.resource.projectId`. Para consultas multi-projeto sem `projectId` único selecionado, `AuditService` valida permissão em cada projeto de `managedProjectIds` (negando quando vazio ou sem projeto elegível) e restringe a consulta/exportação exclusivamente a `event.projectId !== undefined && authorizedProjectIds.has(event.projectId)`, aplicando redação defensiva em `before`/`after` para nunca expor senhas, tokens ou conteúdo de notas internas.
4. **Migração do handler legado `GET /api/v1/organizations/:organizationId/audit-events`:**
   - Em `F11-T02`, o endpoint legado em `src/app/composition/msw-handlers.ts` deixa de consultar `auditEvents` diretamente e passa a delegar integralmente ao `AuditService`, alinhando-se aos novos endpoints `/api/v1/organizations/:organizationId/notifications*`, `/audit-events*` e `/search` (`api-endpoints.md` §14).

---

### 6. Escopo Estritamente Postergado (Fases 12–13)

- **Fase 12:** `backups` (`DATA_EXPORT`/`DATA_IMPORT`/snapshot/restauração global), `trash` (lixeira global e restauração de `deletedAt`), `SettingsService` unificado e `onboarding`/`help`.
- **Fase 13:** `PWA` (`vite-plugin-pwa`, Web Push, background sync), `monitoring` (logs técnicos 30 dias) e `manualChunks` no `vite.config.ts`.

---

## Alternativas Consideradas

1. **Acoplar a busca global em `src/app/composition/` sem módulo próprio:** descartada (`DN-01`), pois violaria `MODULES.md` e `ADR-0006` §3.1 ao misturar lógica pura de normalização, relevância e filtragem item-a-item com infraestrutura de composição.
2. **Duplicar o gerador `PDF 1.4` dentro de `src/modules/audit/`:** descartada (`DN-05`), pois duplicaria lógica crítica de encoding WinAnsi e tabelas `xref`; a extração para `src/shared/kernel/pdf-tabular.ts` mantém zero dependências externas e reuso imediato entre `reports` e `audit`.
3. **Alterar `src/modules/authorization/domain/policy-engine.ts` ou migrar Schema Dexie `v2 -> v3`:** descartadas para preservar as invariantes estruturais de folha absoluta e zero migração destrutiva/desnecessária; os índices `v2` e as mitigações na camada de aplicação suprem integralmente os requisitos da Fase 11.
4. **Indexar `FeedbackInternalNote` na busca para `ADMIN`/gestores atribuídos:** descartada (`DN-06`), por ampliar o risco de vazamento ou inferência via snippets/contagens em busca global.

## Consequências

- **Positivas:** Schema Dexie `v2` (`51` tabelas), `src/modules/authorization/**` e `package.json` 100% preservados; DAG de `search`, `notifications` e `audit` blindado mecanicamente via ESLint e testes negativos; núcleo `PDF 1.4` e sanitização tabular compartilhados em `@/shared/kernel`; segregação garantida contra vazamento de notas internas, itens excluídos (`deletedAt`) e dados cross-org/cross-project.
- **Trade-offs:** exige adaptadores anti-ciclo dedicados em `src/app/composition/` (`F11-T02`) e disciplina rigorosa de filtragem item-a-item na camada de aplicação (`SearchService` e `AuditService`) sobre leituras por `organizationId`.
