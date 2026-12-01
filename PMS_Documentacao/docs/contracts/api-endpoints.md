# Contrato de Endpoints Simulados (HTTP Client + MSW v2)

- **Fase:** 03–09 — Dexie, IndexedDB, Repositórios, MSW, Autenticação, Usuários, Organizações, Convites, Equipes, Permissões, Projetos, Quadro Kanban, Tarefas, Subtarefas, Dependências, Impedimentos, Modo Foco, Carga de Trabalho, Gargalos, Feedbacks, SLA e Contestações
- **Referências normativas:** `API-SIMULATION.md`, `DATA-PERSISTENCE.md`, `ARCHITECTURE.md`, `PERMISSIONS.md`, `SECURITY.md`, `ADR-0002`, `ADR-0003`, `ADR-0007`, `ADR-0008`, `ADR-0009`, `ADR-0010`, `ADR-0011`, `ADR-0012`, `ADR-0013`, `docs/contracts/event-envelope.md`, `docs/contracts/permission-matrix.md`.

## 1. Visão Geral e Princípios Invioláveis

1. **Propósito:** simular transporte HTTP realista (`/api/v1/*`), cabeçalhos de correlação, latência e falhas controladas por cenário sem deslocar regras de negócio para os handlers MSW.
2. **Persistência Confirmada antes da Resposta (`API-SIMULATION.md`):** nenhum handler de mutação (`POST`, `PUT`, `PATCH`, `DELETE`) pode emitir resposta HTTP de sucesso antes que a transação Dexie (`TransactionPort.run`) seja confirmada (`await`) e os eventos pós-commit (`PostCommitDomainEventBus`) sejam despachados.
3. **Autorização Real:** handlers autenticados resolvem o ator (`x-actor-user-id`) e a organização (`x-organization-id` / `:organizationId`) diretamente nos repositórios Dexie e invocam `assertAuthorized` / `evaluateAuthorization` (`@/modules/authorization`).
4. **Sem Segredos Reais:** nenhum token criptográfico de backend real ou senha em texto puro transita nos payloads ou cabeçalhos.

---

## 2. Cabeçalhos HTTP Canônicos (`HTTP_HEADERS`)

| Cabeçalho | Obrigatório | Descrição |
|---|---|---|
| `x-correlation-id` | Sim (gerado automaticamente pelo `HttpClient` se omitido) | UUID v4 propagado na resposta HTTP, em `meta.correlationId`, em `error.correlationId`, em `AuditEvent.correlationId` e em `DomainEventEnvelope.correlationId`. |
| `x-organization-id` | Em rotas organizacionais | UUID v4 da organização ativa no contexto da requisição. |
| `x-actor-user-id` | Em rotas autenticadas | UUID v4 do usuário autenticado na sessão simulada. |

---

## 3. Envelopes Canônicos de Resposta

### 3.1 Sucesso (`ApiSuccessEnvelope<TData>`)

```json
{
  "data": {},
  "meta": {
    "correlationId": "11111111-1111-4111-8111-111111111999",
    "timestamp": "2026-01-15T12:00:00.000Z"
  }
}
```

### 3.2 Erro (`ApiErrorEnvelope`)

```json
{
  "error": {
    "code": "AUTHORIZATION_ERROR",
    "message": "Actor is not authorized for action \"project.create\" (DENIED_INSUFFICIENT_ROLE).",
    "correlationId": "11111111-1111-4111-8111-111111111999",
    "details": {
      "action": "project.create",
      "reasonCode": "DENIED_INSUFFICIENT_ROLE",
      "requiresAudit": true
    }
  }
}
```

---

## 4. Mapeamento Bidirecional `AppErrorCode <-> HTTP Status`

| `AppErrorCode` | Subclasse `AppError` | HTTP Status |
|---|---|---|
| `AUTHENTICATION_ERROR` | `AuthenticationError` | `401 Unauthorized` |
| `AUTHORIZATION_ERROR` | `AuthorizationError` | `403 Forbidden` |
| `NOT_FOUND` | `NotFoundError` | `404 Not Found` |
| `CONFLICT` | `ConflictError` | `409 Conflict` |
| `VALIDATION_ERROR` | `ValidationError` | `422 Unprocessable Entity` |
| `INFRASTRUCTURE_ERROR` | `InfrastructureError` | `500 Internal Server Error` / `503 Service Unavailable` |
| `UNEXPECTED_ERROR` | `AppError` | `500 Internal Server Error` |

---

## 5. Controle de Latência e Injeção Determinística de Falhas (`SimulationScenarioController`)

Todo handler registrado em `createMswHandlers` passa pelo `SimulationScenarioController` antes de executar a operação:

- **Latência global ou por rota:** `setDefaultLatencyMs(ms)` ou `setRule({ method, pathPattern, latencyMs })`.
- **Erro HTTP/Domínio forçado:** `setRule({ method, pathPattern, forceStatus, forceErrorCode, forceErrorMessage, remainingApplications })`.
- **Falha de rede (`HttpResponse.error()`):** `setRule({ method, pathPattern, networkError: true, remainingApplications })` — traduzida pelo `HttpClient` em `InfrastructureError` (`details.reason = 'NETWORK_ERROR'`).

---

## 6. Catálogo de Endpoints Base (Fase 03)

### 6.1 `GET /api/v1/health`
- **Propósito:** diagnóstico local do banco Dexie (`pms_local_db`), versão do schema (`2`), versão da seed demo (`1.0.0`) e indicador `demoOrganizationSeeded`.
- **Autorização:** público (diagnóstico local).
- **Response (`200 OK`):** `ApiSuccessEnvelope<HealthEndpointResponse>`.

### 6.2 `POST /api/v1/demo/seed`
- **Propósito:** dispara `ensureDemoOrganizationSeeded` dentro de transação Dexie de 17 stores (incluindo `localCredentials`, com verificadores calculados previamente fora da transação).
- **Comportamento idempotente:** retorna `201 Created` (`{ seeded: true, organizationId, seedVersion }`) na primeira execução e `200 OK` (`{ seeded: false, organizationId, seedVersion }`) nas chamadas subsequentes sem sobrescrever dados existentes (aplicando backfill idempotente de credenciais demo em upgrades `v1 -> v2`).
- **Eventos pós-commit:** emite `demo.organization.seeded` apenas quando `seeded === true` e somente após o commit da transação Dexie.

### 6.3 `GET /api/v1/organizations/:organizationId`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **Autorização:** `PERMISSION_CODES.ORGANIZATION_VIEW` via `assertAuthorized`.
- **Erros:** `401` (sem `x-actor-user-id`), `403` (sem vínculo ativo ou cross-organization), `404` (organização inexistente).
- **Response (`200 OK`):** `ApiSuccessEnvelope<Organization>`.

### 6.4 `GET /api/v1/organizations/:organizationId/projects`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **Query Params:** `includeArchived=true` (opcional; padrão `false`).
- **Autorização:** delega integralmente a `ProjectService.listProjects`, validando associação ativa e filtrando os projetos individuais via `PERMISSION_CODES.PROJECT_VIEW` (`ADMIN`, gestor/participante do projeto ou portador de `PermissionGrant` ativo).
- **Response (`200 OK`):** `ApiSuccessEnvelope<readonly ProjectListItem[]>` (estende `Project` com `teamName?`, `ownerName`, `participantCount` e `myProjectRole?`). Ver catálogo completo da Fase 06 em §9.

### 6.5 `POST /api/v1/organizations/:organizationId/projects`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **Autorização:** delega integralmente a `ProjectService.createProject` (`PERMISSION_CODES.PROJECT_CREATE`, validando equipe ativa/gerida quando `teamId` é informado e autoridade de atribuição de `ownerUserId`).
- **Request Body:** `{ id?: string, name: string, description?: string, teamId?: string, ownerUserId?: string, inactivityThresholdDays?: number }`.
- **Persistência Transacional:** grava atomicamente `Project`, `ProjectMember` (`MANAGER`), `ProjectBoard` primário (`Quadro Principal`), as 4 `BoardColumn`s padrão e `AuditEvent` (`category: 'PROJECT'`, `eventType: 'project.created'`, `result: 'SUCCESS'`), publicando `project.created` pós-commit.
- **Response (`201 Created`):** `ApiSuccessEnvelope<Project>`.
- **Erros:** `401`, `403`, `404` (`teamId` ou `ownerUserId` inexistente), `409` (equipe arquivada ou ID duplicado), `422` (`name` inválido ou `inactivityThresholdDays < 1`), `500` (erro simulado ou quota excedida).

### 6.6 `GET /api/v1/organizations/:organizationId/projects/:projectId/tasks`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **Autorização:** delega a `KanbanService.getProjectBoard` (`PERMISSION_CODES.BOARD_VIEW` + filtragem individual de cada tarefa via `PERMISSION_CODES.TASK_VIEW`).
- **Response (`200 OK`):** `ApiSuccessEnvelope<readonly Task[]>` (tarefas visíveis e não excluídas logicamente, ordenadas por `order ASC`).

### 6.7 `GET /api/v1/organizations/:organizationId/audit-events`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **Query Params:** `page` (default `1`), `pageSize` (default `20`), além dos filtros combináveis da Fase 11 (`category`, `result`, `projectId`, `actorId`, `resourceType`, `eventType`, `searchText`, `start`, `end`).
- **Autorização:** migrado em `F11-T02` para delegar integralmente a `AuditService.listAuditEvents` (`ADMIN` via `AUDIT_ORGANIZATION_VIEW`, `MANAGER` restrito aos projetos administrados via `AUDIT_PROJECT_VIEW`, e `MEMBER` sempre bloqueado com `403` — ver §14.2).
- **Response (`200 OK`):** `ApiSuccessEnvelope<PaginatedResult<AuditEventView>>`.

---

## 7. Catálogo de Endpoints da Fase 04 (Autenticação, Usuários e Organizações)

Todos os endpoints abaixo delegam estritamente aos casos de uso em `container.services` (`AuthService`, `UserService`, `OrganizationService`), sem duplicar regras de negócio nos handlers MSW (`ADR-0008`).

### 7.1 `POST /api/v1/auth/register`
- **Propósito:** cria conta local (`User`, `LocalCredential` com verificador SHA-256 + salt calculado fora da transação e `UserSession` inicial) e emite `accessToken` simulado (`pms_sim_<uuid>`) apenas em memória.
- **Autorização:** público.
- **Request Body:** `{ email: string, password: string, displayName: string, acceptTerms: true, persistent?: boolean, deviceLabel?: string }`.
- **Response (`201 Created`):** `ApiSuccessEnvelope<AuthSessionResult>`.
- **Erros:** `409 Conflict` (e-mail já cadastrado), `422 Unprocessable Entity` (payload inválido ou termos não aceitos).

### 7.2 `POST /api/v1/auth/login`
- **Propósito:** autentica usuário local via `LocalCredential` (verificação fora da transação Dexie) e persiste nova `UserSession`.
- **Autorização:** público.
- **Request Body:** `{ email: string, password: string, persistent?: boolean, deviceLabel?: string }`.
- **Response (`200 OK`):** `ApiSuccessEnvelope<AuthSessionResult>`.
- **Erros:** `401 Unauthorized` (credenciais inválidas ou usuário excluído), `422 Unprocessable Entity`.

### 7.3 `POST /api/v1/auth/demo`
- **Propósito:** garante seed idempotente da organização demonstrativa (`DEMO_ORG_ID`) e inicia sessão simulada no perfil `ADMIN`, `MANAGER` ou `MEMBER`, registrando `AuditEvent` na organização demo.
- **Autorização:** público.
- **Request Body:** `{ role: 'ADMIN' | 'MANAGER' | 'MEMBER', persistent?: boolean, deviceLabel?: string }`.
- **Response (`200 OK`):** `ApiSuccessEnvelope<EnterDemoProfileResult>`.

### 7.4 `POST /api/v1/auth/logout`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`, `x-organization-id` (opcional).
- **Request Body:** `{ sessionId: string }`.
- **Comportamento:** revoga a sessão própria (`revokedAt`) no IndexedDB, registra `AuditEvent` se `x-organization-id` for informado e limpa ponteiro efêmero quando aplicável.
- **Response (`200 OK`):** `ApiSuccessEnvelope<{ loggedOut: true }>`.

### 7.5 `GET /api/v1/auth/sessions`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **Propósito:** lista as sessões locais do próprio usuário autenticado ordenadas por `createdAt DESC`.
- **Response (`200 OK`):** `ApiSuccessEnvelope<readonly UserSession[]>`.

### 7.6 `POST /api/v1/auth/sessions/:sessionId/revoke`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`, `x-organization-id` (opcional).
- **Request Body (opcional):** `{ reason?: string }`.
- **Autorização:** apenas o próprio titular da sessão (`403 Forbidden` se tentar revogar sessão de terceiros).
- **Response (`200 OK`):** `ApiSuccessEnvelope<{ revoked: true, sessionId: SessionId }>`.

### 7.7 `GET /api/v1/users/me` e `PATCH /api/v1/users/me`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`, `x-organization-id` (opcional no `PATCH`).
- **Propósito:** consulta e atualiza o perfil do próprio usuário (`displayName` e `avatarUrl?`), sem alterar papéis ou associações organizacionais e sem jamais expor credenciais.
- **Response (`200 OK`):** `ApiSuccessEnvelope<User>`.

### 7.8 `GET /api/v1/organizations` e `POST /api/v1/organizations`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **`GET`:** retorna projeção mínima (`MyOrganizationSummary[]`: `{ id, name, slug, isDemo, role, status }`) das organizações com associação `ACTIVE` do ator (`PRD.md` §5, `ADR-0008` §4.4).
- **`POST`:** cria atomicamente `Organization`, `OrganizationMember` (`ADMIN`), `OrganizationSettings` padrão e `AuditEvent`, retornando `201 Created` (`CreateOrganizationResult`). Erro `409 Conflict` se `slug` já existir.

### 7.9 `PATCH /api/v1/organizations/:organizationId`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **Autorização:** `PERMISSION_CODES.ORGANIZATION_UPDATE`.
- **Request Body:** `{ name?: string, description?: string | null }`.
- **Response (`200 OK`):** `ApiSuccessEnvelope<Organization>`.

### 7.10 `GET /api/v1/organizations/:organizationId/members` e `PATCH /api/v1/organizations/:organizationId/members/:userId`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **`GET`:** exige `PERMISSION_CODES.ORGANIZATION_MEMBERS_VIEW`; retorna membros enriquecidos com `displayName`, `email` e `avatarUrl?`.
- **`PATCH`:** exige `ORGANIZATION_ROLES_MANAGE` (quando altera `role`) e/ou `ORGANIZATION_MEMBERS_MANAGE` (quando altera `status` entre `ACTIVE` e `SUSPENDED`), protegido por `assertCanChangeOrRemoveAdmin` (`409 Conflict` ao tentar rebaixar ou suspender o último `ADMIN` ativo) com gravação de `AuditEvent`.

### 7.11 `POST /api/v1/organizations/:organizationId/leave`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **Comportamento:** permite que o próprio ator saia da organização (`status: 'REMOVED'`), revoga grants ativos do usuário naquela organização, registra `AuditEvent`, bloqueia saída do último `ADMIN` ativo (`409 Conflict`) e **nunca** revoga a sessão global `UserSession`.
- **Response (`200 OK`):** `ApiSuccessEnvelope<OrganizationMember>`.

---

## 8. Catálogo de Endpoints da Fase 05 (Convites, Equipes e Permissões RBAC + ABAC)

Todos os endpoints abaixo delegam estritamente aos casos de uso em `container.services` (`InvitationService`, `TeamService`, `AuthorizationManagementService`), sem duplicar regras de negócio nos handlers MSW (`ADR-0009`).

### 8.1 `GET /api/v1/organizations/:organizationId/invitations` e `POST /api/v1/organizations/:organizationId/invitations`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **Autorização:** `PERMISSION_CODES.INVITATION_CREATE` (exclusivo `ADMIN`).
- **`GET`:** lista convites da organização com `derivedStatus` (`PENDING` | `ACCEPTED` | `EXPIRED` | `REVOKED`) e `inviteLink`.
- **`POST`:** cria convite nominal (`{ email, expiresInDays?: 1..90, initialRole?: 'MEMBER' | 'MANAGER' | 'ADMIN' }`), grava `AuditEvent` (`invitation.created`) em transação `[INVITATIONS, AUDIT_EVENTS]` e retorna `201 Created` (`CreateInvitationResult`).

### 8.2 `POST /api/v1/organizations/:organizationId/invitations/:invitationId/revoke`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **Autorização:** `PERMISSION_CODES.INVITATION_REVOKE` (exclusivo `ADMIN`).
- **Comportamento:** revoga convite `PENDING` (`409 Conflict` para convites já aceitos, expirados ou revogados), gravando `AuditEvent` (`invitation.revoked`).

### 8.3 `GET /api/v1/invitations/preview?code=...` e `POST /api/v1/invitations/accept`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **`GET /preview`:** projeção mínima segura (`organizationName`, `organizationSlug`, `status`, `initialRole`, `expiresAt`, `emailMatchesActor`), sem expor membros da organização.
- **`POST /accept`:** body `{ code }`; exige correspondência estrita `normalizeEmail(actor.email) === normalizeEmail(invitation.email)` (`403 Forbidden` se divergir — `ADR-0009` §2), bloqueia membro já `ACTIVE` (`409 Conflict`) e membro `SUSPENDED` (`403 Forbidden`); em transação `[INVITATIONS, ORGANIZATION_MEMBERS, AUDIT_EVENTS]` marca convite `ACCEPTED` e cria associação `OrganizationMember` `ACTIVE`.

### 8.4 `GET /api/v1/organizations/:organizationId/teams` e `POST /api/v1/organizations/:organizationId/teams`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **`GET`:** query param opcional `includeArchived=true`; filtra equipes visíveis conforme papel/escopo (`ADMIN`: todas não excluídas; `MANAGER`: equipes administradas; `MEMBER`: equipes das quais participa).
- **`POST`:** exige `PERMISSION_CODES.TEAM_CREATE`; cria equipe, membros gestores iniciais e `AuditEvent` (`team.created`) em transação atômica (`201 Created`).

### 8.5 `GET/PATCH/DELETE /api/v1/organizations/:organizationId/teams/:teamId`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **`GET`:** exige `PERMISSION_CODES.TEAM_VIEW`; retorna equipe e membros ativos enriquecidos com `displayName`, `email` e `isManager`.
- **`PATCH`:** exige `PERMISSION_CODES.TEAM_UPDATE`; atualiza `name`, `description` e/ou `managerUserIds` (bloqueado se arquivada/excluída com `409 Conflict`).
- **`DELETE`:** exige `PERMISSION_CODES.TEAM_DELETE` (exclusivo `ADMIN`); bloqueia com `409 Conflict` se houver projeto não-excluído vinculado; executa soft-delete + `revokeAllByScope` de todos os grants da equipe + `AuditEvent` (`team.deleted`) atomicamente (`ADR-0009` §3.1).

### 8.6 `POST /api/v1/organizations/:organizationId/teams/:teamId/archive` e `/restore`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **Autorização:** `PERMISSION_CODES.TEAM_ARCHIVE`.
- **Comportamento:** arquiva ou restaura a equipe sem excluir projetos vinculados; equipes arquivadas rejeitam novas associações de membros (`409 Conflict`).

### 8.7 `POST /api/v1/organizations/:organizationId/teams/:teamId/members` e `DELETE .../members/:userId`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **Autorização:** `PERMISSION_CODES.TEAM_MEMBERS_MANAGE`.
- **`POST`:** associa membro `ACTIVE` da mesma organização à equipe (`201 Created`, bloqueando cross-org e equipes arquivadas/excluídas).
- **`DELETE`:** marca `removedAt`, remove de `managerUserIds` se presente e revoga imediatamente todos os `PermissionGrant` do usuário no escopo da equipe via `revokeByScope` na mesma transação, sem alterar `OrganizationMember` nem autoria histórica (`ADR-0009` §3.2).

### 8.8 `GET /api/v1/organizations/:organizationId/permissions/me`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **Propósito:** retorna `{ grants, explicitDenies, managedTeamIds, memberTeamIds, managedProjectIds, participatedProjectIds }` ativos do próprio ator na organização para sincronização do `PermissionProvider` (`ADR-0009` §4.1).

### 8.9 `GET/POST /api/v1/organizations/:organizationId/permissions/grants` e `POST .../grants/:grantId/revoke`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **`GET`:** `ADMIN` lista todos os grants da organização com `derivedStatus`; `MANAGER` lista apenas grants de equipes/projetos sob sua administração; `MEMBER` recebe `403 Forbidden`.
- **`POST`:** cria `PermissionGrant` validando `canGrantorDelegatePermission`, exigindo `reason` obrigatória, membro ativo e escopo existente na organização, com `AuditEvent` atômico (`201 Created`).
- **`POST .../revoke`:** revoga grant imediatamente dentro da autoridade de escopo do revogador com `AuditEvent`.

### 8.10 `GET/POST /api/v1/organizations/:organizationId/permissions/denies` e `POST .../denies/:denyRuleId/revoke`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **`GET`:** `ADMIN` vê todas as regras de negação explícita da organização; `MANAGER` vê apenas regras em seus escopos administrados; `MEMBER` recebe `403 Forbidden`.
- **`POST` e `POST .../revoke`:** exclusivos de `ADMIN` ativo; exigem `reason` obrigatória na criação; aplicam *Deny Overrides* imediato com `AuditEvent` atômico.

---

## 9. Catálogo de Endpoints da Fase 06 (Projetos, Participantes e Quadro Kanban)

Todos os endpoints abaixo delegam estritamente aos casos de uso em `container.services` (`ProjectService` e `KanbanService`), sem regras de negócio nos handlers MSW e sem acesso direto a repositórios Dexie (`ADR-0010` §6). Toda avaliação ABAC sobre quadros e tarefas propaga obrigatoriamente `projectArchivedAt` e `deletedAt` para que projetos arquivados (`DENIED_PROJECT_ARCHIVED`) e recursos excluídos (`DENIED_RESOURCE_DELETED`) retornem `409 Conflict`.

### 9.1 `GET /api/v1/organizations/:organizationId/projects` e `POST .../projects`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **`GET`:** query param opcional `includeArchived=true`; delega a `ProjectService.listProjects`, exigindo associação ativa na organização (`403 Forbidden` se cross-org ou suspenso) e filtrando projetos individualmente com `PERMISSION_CODES.PROJECT_VIEW`. Retorna `200 OK` com `ApiSuccessEnvelope<readonly ProjectListItem[]>`.
- **`POST`:** delega a `ProjectService.createProject` (`PERMISSION_CODES.PROJECT_CREATE`). Quando `teamId` é informado, valida equipe ativa (não excluída e não arquivada) na mesma organização e dentro do escopo de `MANAGER`; valida `ownerUserId` (padrão ator) como membro `ACTIVE`; cria atomicamente `Project`, `ProjectMember` (`MANAGER`), `ProjectBoard` (`Quadro Principal`, `isPrimary: true`), 4 `BoardColumn`s padrão (`A Fazer`, `Em Execução` [WIP 3], `Em Revisão` [WIP 2], `Concluído`) e `AuditEvent` (`project.created`), retornando `201 Created`.

### 9.2 `GET/PATCH/DELETE /api/v1/organizations/:organizationId/projects/:projectId`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **`GET`:** exige `PERMISSION_CODES.PROJECT_VIEW`; retorna `ProjectDetails` (`project`, `teamName?`, `owner`, `members`, `activeParticipantCount`). Erros: `401`, `403`, `404`, `409` (se excluído logicamente).
- **`PATCH`:** exige `PERMISSION_CODES.PROJECT_UPDATE` em projeto operacional (não arquivado/excluído). Aceita apenas `{ name?, description?, inactivityThresholdDays?, ownerUserId? }` e rejeita qualquer tentativa de enviar `teamId` com `422 Unprocessable Entity` (transferência é exclusiva de `POST .../transfer`). Se `ownerUserId` mudar, valida membro `ACTIVE`, bloqueia `MANAGER` transferir propriedade para `ADMIN` (`403`) e promove/reativa o novo responsável como `ProjectMember` `MANAGER` reutilizando eventual registro removido anterior.
- **`DELETE`:** exclusivo `ADMIN` (`PERMISSION_CODES.PROJECT_DELETE`); body ou query opcional `{ reason? }`. Marca `deletedAt`/`deletedBy`/`deletionReason`, encerra todos os `ProjectMember` ativos em lote, revoga todas as concessões vinculadas ao projeto via `revokeAllByScope`, grava `AuditEvent` (`project.deleted`) e publica evento pós-commit.

### 9.3 `POST /api/v1/organizations/:organizationId/projects/:projectId/transfer`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **Autorização:** `PERMISSION_CODES.PROJECT_TRANSFER`.
- **Request Body:** `{ targetTeamId: string | null, reason?: string }`.
- **Comportamento:** `MANAGER` só pode transferir entre equipes sob sua administração (`managedTeamIds`) e é impedido de desvincular (`targetTeamId: null`). Valida equipe destino ativa (não excluída com `404`, não arquivada com `409`) e projeto operacional (`409` se arquivado). Grava `AuditEvent` (`project.team_transferred`).
- **Response (`200 OK`):** `ApiSuccessEnvelope<Project>`.

### 9.4 `POST /api/v1/organizations/:organizationId/projects/:projectId/archive` e `/restore`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **Autorização:** `PERMISSION_CODES.PROJECT_ARCHIVE` (`/archive`) e `PERMISSION_CODES.PROJECT_RESTORE` (`/restore`).
- **Comportamento:** transicionam `status` entre `'ACTIVE'` e `'ARCHIVED'` (`409 Conflict` se já estiver no estado alvo), preservam quadro, colunas e histórico e gravam `AuditEvent` (`project.archived` / `project.restored`).
- **Response (`200 OK`):** `ApiSuccessEnvelope<Project>`.

### 9.5 `POST/PATCH/DELETE /api/v1/organizations/:organizationId/projects/:projectId/participants`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **Autorização:** `PERMISSION_CODES.PROJECT_MEMBERS_MANAGE` (bloqueada com `409 Conflict` em projeto arquivado ou excluído).
- **`POST .../participants`:** body `{ userId: string, role?: 'MANAGER' | 'PARTICIPANT' }` (padrão `'PARTICIPANT'`). Exige membro `ACTIVE` da mesma organização (`404` se inexistente/inativo), bloqueia duplicidade ativa (`409`), reutiliza `existing.id` ao reativar ex-participante (`removedAt !== undefined`) e retorna `201 Created` (`ProjectMember`).
- **`PATCH .../participants/:userId`:** body `{ role: 'MANAGER' | 'PARTICIPANT' }`. Protege o `ownerUserId` contra rebaixamento e impede deixar o projeto sem nenhum `ProjectMember` `MANAGER` ativo (`409 Conflict`), além de impedir `MANAGER` de alterar o papel de um `ADMIN` da organização ou rebaixar a si próprio (`403 Forbidden`).
- **`DELETE .../participants/:userId`:** protege `ownerUserId` e último `MANAGER` ativo (`409 Conflict`); verifica tarefas pendentes (`status !== 'DONE' && status !== 'CANCELLED'`) onde o usuário seja responsável principal (`assigneeId`) ou `TaskParticipant` ativo via `assertParticipantRemovalHandled` (`409 Conflict` se `> 0`); na mesma transação preenche `removedAt`, invoca `revokeByScope` para o escopo `PROJECT` e grava `AuditEvent` (`project.member.removed`), preservando `OrganizationMember`.

### 9.6 `GET /api/v1/organizations/:organizationId/projects/:projectId/export`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **Autorização:** `PERMISSION_CODES.PROJECT_VIEW` (e verificação de `BOARD_VIEW` para incluir metadados do quadro/colunas), filtrando tarefas individualmente com `PERMISSION_CODES.TASK_VIEW` (nunca exige `DATA_EXPORT`).
- **Response (`200 OK`):** `ApiSuccessEnvelope<ProjectExportData>` contendo `{ exportedAt, organizationId, project, teamName?, participants, board?, columns, tasks }` sanitizados (zero hashes, credenciais ou tokens) e registrando `AuditEvent` (`category: 'EXPORT'`, `eventType: 'project.exported'`).

### 9.7 `GET /api/v1/organizations/:organizationId/projects/:projectId/board`
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **Autorização:** `PERMISSION_CODES.BOARD_VIEW`.
- **Comportamento:** calcula `occupyingTaskCount` por coluna com `doesTaskStatusOccupyWip(task.status)` sobre todas as tarefas ativas (incluindo `BLOCKED` e `PAUSED`, mesmo quando o ator não visualiza todas as tarefas), filtra os cartões retornados individualmente por `PERMISSION_CODES.TASK_VIEW` e retorna flags de capacidade (`canConfigureBoard`, `canManageColumns`, `canManageWip`, `canCreateQuickCard`, `canMoveWithWipOverride`, `canMove`, `canComplete`, `canReopen`) considerando `projectArchivedAt`.
- **Response (`200 OK`):** `ApiSuccessEnvelope<ProjectBoardView>`.

### 9.8 Colunas do Quadro Kanban (`.../projects/:projectId/board/columns*`)
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **`POST .../board/columns`:** exige `BOARD_COLUMNS_MANAGE` (e `BOARD_WIP_MANAGE` quando `wipLimit !== null`); body `{ name, columnRole, wipLimit, order? }`; valida `assertValidBoardColumns` e retorna `201 Created` (`BoardColumn`).
- **`PATCH .../board/columns/:columnId`:** exige `BOARD_COLUMNS_MANAGE` e, quando `wipLimit !== undefined`, exige também `BOARD_WIP_MANAGE`; valida `assertValidBoardColumns` e retorna `200 OK` (`BoardColumn`).
- **`POST .../board/columns/reorder`:** exige `BOARD_COLUMNS_MANAGE`; body `{ orderedColumnIds: string[] }` exigindo permutação exata (`422` se faltar, sobrar ou duplicar ID); persiste via `saveMany` e retorna `200 OK` (`readonly BoardColumn[]`).
- **`POST .../board/columns/:columnId/archive` e `/restore`:** exigem `BOARD_COLUMNS_MANAGE`; `archive` bloqueia com `409 Conflict` se houver tarefas ativas na coluna e valida `assertValidBoardColumns`; retornam `200 OK` (`BoardColumn`).
- **`DELETE .../board/columns/:columnId`:** exige `BOARD_COLUMNS_MANAGE`; query ou body opcional `migrationTargetColumnId`. Consulta todas as tarefas da coluna com `includeDeleted: true`, valida `assertColumnCanBeDeleted`, migra atomicamente tarefas ativas e soft-deleted para a coluna destino antes de excluir a coluna e retorna `200 OK` (`{ deletedColumnId, migratedTaskCount }`).
- **Invariante comum:** todas as mutações de coluna rejeitam projetos arquivados ou excluídos com `409 Conflict` e gravam `AuditEvent` (`category: 'KANBAN'`).

### 9.9 Cartões Rápidos e Movimentação (`.../projects/:projectId/cards*`)
- **Cabeçalhos:** `x-actor-user-id`, `x-correlation-id`.
- **`POST .../cards`:** delega a `KanbanService.createQuickCard` (`PERMISSION_CODES.TASK_CREATE` parametrizado com `OrganizationSettings.pendingPermissionDefaults.allowMemberCreateTaskWithoutGrant`). Body `{ title, description?, columnId?, assigneeId?, priority? }`. Valida projeto operacional, coluna ativa não-`FINAL`, participante ativo para `assigneeId` (se informado) e WIP (`assertWipAllowsCardMove`); cria `Task`, `TaskExecutionCycle` inicial e `AuditEvent` (`task.created`), retornando `201 Created`.
- **`POST .../cards/:taskId/move`:** delega a `KanbanService.moveCard` (`PERMISSION_CODES.BOARD_CARD_MOVE` + `PERMISSION_CODES.TASK_MOVE`). Body `{ targetColumnId, targetOrder?, wipOverrideJustification?, dependencyOverrideJustification?, pausedOverrideJustification?, reopenReason? }`.
  - Bloqueia tarefas `CANCELLED` (`409 Conflict`), projetos/colunas arquivadas (`409`), tarefas pausadas sem retomada/exceção autorizada (`409`/`403`/`422`) e excesso de WIP sem `BOARD_WIP_MANAGE` + justificativa não vazia (`409`/`403`/`422`).
  - Ao entrar em coluna `FINAL`: exige `TASK_COMPLETE` + `assertTaskCanBeCompleted` (subtarefas obrigatórias, impedimentos bloqueantes, dependências obrigatórias pendentes), transita para `DONE`, preenche `completedAt` e encerra o ciclo de execução.
  - Ao sair de coluna `FINAL`: exige `TASK_REOPEN` + `assertTaskReopenCreatesNewCycle`, transita para `IN_PROGRESS` (ou `TODO` em coluna `INITIAL`), limpa `completedAt` e cria novo ciclo imutável.
  - Preserva `lastMovedAt` original na reordenação dentro da mesma coluna e atualiza `lastMovedAt` + `lastActivityAt` na troca de coluna (`PRD.md` §12.1), gravando `AuditEvent` (`kanban.card.moved`) e retornando `200 OK` (`Task`).

---

## 10. Catálogo de Endpoints da Fase 07 (Tarefas, Subtarefas, Comentários, Anexos, Etiquetas, Dependências e Impedimentos)

Todos os endpoints abaixo delegam estritamente aos casos de uso em `container.services` (`TaskService`, `DependencyService` e `ImpedimentService`), preservando o DAG acíclico (`ADR-0011` §3), propagando atributos ABAC completos (`organizationId`, `projectId`, `teamId`, `ownerUserId`, `projectArchivedAt`, `deletedAt`, `taskId`, `createdBy`, `assigneeId`, `participantIds`, `subtaskId`, `subtaskAssigneeId`, `requestedFields`, `relatedTasksAccessible`) e `policyConfig` integral de `OrganizationSettings` (`ADR-0011` §6–§7). Nenhuma regra de domínio reside nos handlers MSW; toda conversão `contentBase64` ↔ `Uint8Array` permanece restrita exclusivamente à borda HTTP/MSW (`ADR-0011` §2.5).

### 10.1 Tarefas e Ciclo de Vida (`TaskService`)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **`GET /api/v1/organizations/:organizationId/projects/:projectId/tasks`:** suporta query opcional `?includeDeleted=true` (quando `true`, delega a `TaskService.listProjectTasks` filtrando tarefas excluídas com `TRASH_VIEW` e ativas com `TASK_VIEW`; por padrão delega a `KanbanService.getProjectBoard` filtrando por `TASK_VIEW`). Retorna `200 OK` (`readonly Task[]`).
- **`POST /api/v1/organizations/:organizationId/projects/:projectId/tasks`:** delega a `TaskService.createTask` (`PERMISSION_CODES.TASK_CREATE` com `allowMemberCreateTaskInProject` e `PERMISSION_CODES.TASK_ASSIGN` obrigatório quando `assigneeId !== actorUserId`). Body `{ id?, title, description?, columnId?, priority?, assigneeId?, dueDate?, tagIds?, deadlineJustification? }`. Valida projeto operacional, coluna ativa não-`FINAL`, WIP (`assertWipAllowsCardMove`), tags organizacionais, cria `Task`, `TaskExecutionCycle` #1, `TaskDeadlineHistoryEntry` inicial (se `dueDate` informado) e `AuditEvent` (`task.created`), retornando `201 Created` (`Task`).
- **`GET /api/v1/organizations/:organizationId/tasks/:taskId`:** delega a `TaskService.getTaskDetail`, avaliando `PERMISSION_CODES.TASK_VIEW` (e `PERMISSION_CODES.TASK_HISTORY_VIEW` para `deadlineHistory`) em tarefas ativas, ou `PERMISSION_CODES.TRASH_VIEW` para ambos quando a tarefa está excluída logicamente (`deletedAt`) em projeto ativo (falhando fechado com `409 Conflict` se o projeto também estiver excluído). Retorna `200 OK` (`TaskDetail` com `task`, `project`, `column?`, `participants`, `subtasks`, `comments`, `attachments`, `pauses`, `executionCycles`, `deadlineHistory`, `tags`).
- **`PATCH /api/v1/organizations/:organizationId/tasks/:taskId`:** delega a `TaskService.updateTask` (`PERMISSION_CODES.TASK_UPDATE` propagando `requestedFields` estritos dentre `'title' | 'description' | 'priority' | 'dueDate' | 'tags'`). Body `{ title?, description?, priority?, dueDate?, tagIds?, deadlineJustification? }`. Atualiza `lastActivityAt` preservando `lastMovedAt` intacto e grava `TaskDeadlineHistoryEntry` append-only em qualquer mudança de `dueDate`. Retorna `200 OK` (`Task`).
- **`DELETE /api/v1/organizations/:organizationId/tasks/:taskId`:** delega a `TaskService.deleteTask` (`PERMISSION_CODES.TASK_CANCEL`, Decisão Normativa A — `ADR-0011` §4). Aceita `{ reason? }` ou query `?reason=`. Marca `deletedAt`/`deletedBy`/`deletionReason?`, revoga imediatamente todos os `PermissionGrant`s de escopo `RESOURCE` vinculados à tarefa via `revokeAllByScope` na mesma transação e grava `AuditEvent` (`task.deleted`). Retorna `200 OK` (`Task`).
- **`POST /api/v1/organizations/:organizationId/tasks/:taskId/restore`:** delega a `TaskService.restoreTask` (`PERMISSION_CODES.TRASH_RESTORE`). Revalida projeto operacional, coluna ativa elegível (realocando para coluna ativa se a original foi arquivada/excluída), WIP e integridade, limpando campos de soft-delete atomicamente com `AuditEvent` (`task.restored`). Retorna `200 OK` (`Task`).
- **`POST /api/v1/organizations/:organizationId/tasks/:taskId/assign`:** delega a `TaskService.assignTask` (`PERMISSION_CODES.TASK_ASSIGN`). Body `{ assigneeId: string | null }`. Valida membro `ACTIVE` participante do projeto; preserva `lastMovedAt`. Retorna `200 OK` (`Task`).
- **`POST /api/v1/organizations/:organizationId/tasks/:taskId/participants` e `DELETE .../participants/:userId`:** delegam a `TaskService.addTaskParticipant` (`201 Created`) e `removeTaskParticipant` (`200 OK`), protegidos por `PERMISSION_CODES.TASK_PARTICIPANTS_MANAGE`. Na readmissão de ex-participante com `removedAt`, reutiliza `existing.id` (`ADR-0011` §1.2). Preservam `lastMovedAt`.
- **`POST /api/v1/organizations/:organizationId/tasks/:taskId/start`:** delega a `TaskService.startTask` (`PERMISSION_CODES.TASK_START`). Transita `TODO -> IN_PROGRESS`, preenche `startedAt` e `effectiveStartedAt` no ciclo ativo; se estiver em coluna `INITIAL`, move para primeira coluna `OPERATIONAL` ativa elegível respeitando WIP e atualizando `lastMovedAt`. Retorna `200 OK` (`Task`).
- **`POST /api/v1/organizations/:organizationId/tasks/:taskId/pause` e `/resume`:** delegam a `TaskService.pauseTask` (body `{ reason }`, exige justificativa não vazia, cria `TaskPause` aberto, retorna `200 OK` `{ task, pause }`) e `resumeTask` (encerra `TaskPause` aberto, restaura `BLOCKED` se houver impedimento bloqueante ou `IN_PROGRESS`/`TODO`, retorna `200 OK` `Task`), protegidos por `PERMISSION_CODES.TASK_PAUSE` e preservando `lastMovedAt`.
- **`POST /api/v1/organizations/:organizationId/tasks/:taskId/complete`:** delega a `TaskService.completeTask` (`PERMISSION_CODES.TASK_COMPLETE`). Body opcional `{ dependencyOverrideJustification? }`. Valida `assertTaskCanBeCompleted` (exceção de dependência exige `DEPENDENCY_MANAGE` + justificativa não vazia auditada), move para coluna `FINAL` ativa atualizando `lastMovedAt` se necessário, fecha ciclo e pausas abertas. Retorna `200 OK` (`Task`).
- **`POST /api/v1/organizations/:organizationId/tasks/:taskId/cancel`:** delega a `TaskService.cancelTask` (`PERMISSION_CODES.TASK_CANCEL`). Body `{ justification }` obrigatório. Define `CANCELLED` liberando WIP, fecha ciclo/pausas abertas, preserva `lastMovedAt` e grava `AuditEvent` (`task.cancelled`). Retorna `200 OK` (`Task`).
- **`POST /api/v1/organizations/:organizationId/tasks/:taskId/cancellation-requests`:** delega a `TaskService.requestTaskCancellation` (`PERMISSION_CODES.TASK_COMMENT`). Body `{ justification }` obrigatório. Permite a `MEMBER` responsável/participante registrar solicitação auditável (`isSystem: true` + `AuditEvent` `task.cancellation_requested`) sem cancelar a tarefa diretamente. Retorna `201 Created` (`TaskComment`).
- **`POST /api/v1/organizations/:organizationId/tasks/:taskId/reopen`:** delega a `TaskService.reopenTask` (`PERMISSION_CODES.TASK_REOPEN`). Body opcional `{ reason?, targetColumnId? }`. Cria obrigatoriamente novo `TaskExecutionCycle` (`assertTaskReopenCreatesNewCycle`) preservando ciclos anteriores, move para coluna `OPERATIONAL`/`INITIAL` ativa respeitando WIP e grava `AuditEvent` (`task.reopened`). Retorna `200 OK` (`Task`).
- **`GET /api/v1/organizations/:organizationId/tasks/:taskId/deadline-history`:** delega a `TaskService.listTaskDeadlineHistory`, avaliando `PERMISSION_CODES.TASK_HISTORY_VIEW` em tarefas ativas e `PERMISSION_CODES.TRASH_VIEW` quando a tarefa está excluída logicamente em projeto ativo (falhando fechado com `409 Conflict` se o projeto também estiver excluído). Retorna `200 OK` (`readonly TaskDeadlineHistoryEntry[]`).

### 10.2 Subtarefas de 1 Nível (`.../tasks/:taskId/subtasks*`)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **`POST .../subtasks`:** delega a `TaskService.createSubtask` (`SUBTASK_MANAGE`, mais `SUBTASK_ASSIGN` se `assigneeId` informado); body `{ title, required?, assigneeId? }`; retorna `201 Created` (`Subtask`).
- **`PATCH .../subtasks/:subtaskId`:** delega a `TaskService.updateSubtask` (`SUBTASK_MANAGE`); body `{ title?, required?, status? }`; retorna `200 OK` (`Subtask`).
- **`POST .../subtasks/:subtaskId/assign`:** delega a `TaskService.assignSubtask` (`SUBTASK_ASSIGN`); body `{ assigneeId: string | null }`; retorna `200 OK` (`Subtask`).
- **`POST .../subtasks/:subtaskId/complete`:** delega a `TaskService.completeSubtask` (`SUBTASK_COMPLETE`, preservando integralmente o Cenário 6 — responsável apenas por subtarefa não adquire autoridade sobre a tarefa-pai); retorna `200 OK` (`Subtask`).
- **`POST .../subtasks/reorder`:** delega a `TaskService.reorderSubtasks` (`SUBTASK_MANAGE`); body `{ orderedSubtaskIds: string[] }` exigindo permutação exata (`422` se inválida) e persistência em lote via `saveMany`; retorna `200 OK` (`readonly Subtask[]`).
- **`DELETE .../subtasks/:subtaskId`:** delega a `TaskService.deleteSubtask` (`SUBTASK_MANAGE`); retorna `200 OK` (`{ deletedSubtaskId }`).
- **Invariante comum:** nenhuma ação de subtarefa altera `task.lastMovedAt`.

### 10.3 Comentários (`.../tasks/:taskId/comments*`)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **`GET .../comments`:** delega a `TaskService.listTaskComments`, avaliando `PERMISSION_CODES.TASK_VIEW` em tarefas ativas e `PERMISSION_CODES.TRASH_VIEW` quando a tarefa está excluída logicamente em projeto ativo (falhando fechado com `409 Conflict` se o projeto também estiver excluído). Retorna `200 OK` (`readonly TaskComment[]`).
- **`POST .../comments`:** delega a `TaskService.addTaskComment` (`PERMISSION_CODES.TASK_COMMENT`). Body `{ body }`. Cria comentário com `isSystem: false` e retorna `201 Created` (`TaskComment`).
- **`PATCH .../comments/:commentId`:** delega a `TaskService.updateTaskComment` (`PERMISSION_CODES.TASK_COMMENT`). Body `{ body }`. Impõe autoria estrita (`authorUserId === actorUserId`), imutabilidade de `isSystem: true` (`409 Conflict`) e janela configurável `commentEditWindowMinutes` (`<= 0` ou expirada retorna `403 Forbidden`). Retorna `200 OK` (`TaskComment`).
- **`DELETE .../comments/:commentId`:** delega a `TaskService.deleteTaskComment` (`PERMISSION_CODES.TASK_COMMENT`). Aceita `{ reason? }` ou query `?reason=`. Permite autoria estrita ou moderação por `ADMIN`/`MANAGER` administrando o projeto; protege `isSystem: true` (`409 Conflict`); executa soft-delete com `AuditEvent` (`task.comment.deleted`). Retorna `200 OK` (`TaskComment`).

### 10.4 Anexos Binários (`.../tasks/:taskId/attachments*`)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **`GET .../attachments`:** delega a `TaskService.listTaskAttachments`, avaliando `PERMISSION_CODES.TASK_VIEW` em tarefas ativas e `PERMISSION_CODES.TRASH_VIEW` quando a tarefa está excluída logicamente em projeto ativo (falhando fechado com `409 Conflict` se o projeto também estiver excluído). Retorna `200 OK` (`readonly TaskAttachment[]`).
- **`POST .../attachments`:** body JSON `{ fileName, mimeType, contentBase64 }`. A borda MSW decodifica `contentBase64` → `Uint8Array` (`422` se Base64 inválido) e delega a `TaskService.uploadTaskAttachment` (`PERMISSION_CODES.TASK_ATTACHMENT_MANAGE`), que valida a denylist canônica de MIME (`DISALLOWED_ATTACHMENT_MIME_TYPES`, normalizando parâmetros como `; charset=utf-8` e rejeitando executáveis/ativos web com `422 ValidationError`, `details.field: 'mimeType'`, `reason: 'DISALLOWED_MIME_TYPE'`), valida limites (`maxAttachmentSizeBytes`, `maxContextAttachmentsSizeBytes`, `maxAttachmentsPerContext`), calcula `checksumSha256` **antes** de `TransactionPort.run` (prevenindo `PrematureCommitError`) e persiste metadados + blob atomicamente; `QuotaExceededError` retorna `500` (`InfrastructureError` `STORAGE_QUOTA_EXCEEDED`) sem jamais apagar dados existentes. Retorna `201 Created` (`TaskAttachment`).
- **`GET .../attachments/:attachmentId/content`:** delega a `TaskService.getTaskAttachmentContent`, que **revalida estritamente a permissão de leitura na tarefa proprietária** (`PERMISSION_CODES.TASK_VIEW` em tarefas ativas e `PERMISSION_CODES.TRASH_VIEW` quando a tarefa está excluída logicamente em projeto ativo, falhando fechado com `409 Conflict` se o projeto também estiver excluído) antes de ler `AttachmentBlobStorePort.getBlob`. A borda MSW codifica `Uint8Array` → `contentBase64` e retorna `200 OK` (`{ attachment, mimeType, contentBase64 }`).
- **`DELETE .../attachments/:attachmentId`:** delega a `TaskService.deleteTaskAttachment` (`PERMISSION_CODES.TASK_ATTACHMENT_MANAGE`), removendo metadados e blob binário na mesma transação com `AuditEvent` (`task.attachment.deleted`). Retorna `200 OK` (`{ deletedAttachmentId }`).

### 10.5 Etiquetas Organizacionais (`.../organizations/:organizationId/tags*`)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **`GET /api/v1/organizations/:organizationId/tags`:** delega a `TaskService.listTags` (qualquer membro `ACTIVE` da organização). Retorna `200 OK` (`readonly Tag[]`).
- **`POST /api/v1/organizations/:organizationId/tags`:** delega a `TaskService.createTag` (`PERMISSION_CODES.ORGANIZATION_SETTINGS_MANAGE`, exclusivo `ADMIN` — Decisão Normativa B). Body `{ name, colorToken? }`. Impõe unicidade case-insensitive normalizada (`409 Conflict` em colisão). Retorna `201 Created` (`Tag`).
- **`PATCH /api/v1/organizations/:organizationId/tags/:tagId`:** delega a `TaskService.updateTag` (`ORGANIZATION_SETTINGS_MANAGE`). Body `{ name?, colorToken? }`. Impõe unicidade normalizada (`409 Conflict`). Retorna `200 OK` (`Tag`).
- **`DELETE /api/v1/organizations/:organizationId/tags/:tagId`:** delega a `TaskService.deleteTag` (`ORGANIZATION_SETTINGS_MANAGE`). Remove atomicamente o `tagId` de todas as tarefas afetadas na organização com `AuditEvent` (`tag.deleted`). Retorna `200 OK` (`{ deletedTagId, updatedTaskCount }`).
- *Nota:* Associação/remoção de etiquetas em tarefa específica ocorre via `PATCH .../tasks/:taskId` com `tagIds` (`PERMISSION_CODES.TASK_UPDATE`, `requestedFields: ['tags']`).

### 10.6 Dependências Acíclicas (`.../tasks/:taskId/dependencies*`)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **`GET .../dependencies`:** delega a `DependencyService.listTaskDependencies` (`PERMISSION_CODES.DEPENDENCY_VIEW`). Avalia `TASK_VIEW` de cada tarefa relacionada para preencher `relatedTasksAccessible`; arestas envolvendo tarefas fora do escopo do ator são negadas por `DENIED_OUT_OF_SCOPE` e omitidas sem vazar título ou estado. Retorna `200 OK` (`readonly TaskDependencyListItem[]`).
- **`POST .../dependencies`:** delega a `DependencyService.addDependency` (`PERMISSION_CODES.DEPENDENCY_MANAGE`). Body `{ dependsOnTaskId, required? }`. Bloqueia auto-dependência, ciclos diretos/indiretos (`assertNoDependencyCycle`), duplicidade (`findByPair`), tarefas canceladas e relações entre projetos/organizações distintas (`409`/`404`/`403`); atualiza `lastActivityAt` preservando `lastMovedAt`. Retorna `201 Created` (`TaskDependency`).
- **`DELETE .../dependencies/:dependencyId`:** delega a `DependencyService.removeDependency` (`PERMISSION_CODES.DEPENDENCY_MANAGE`). Remove dependência, atualiza `lastActivityAt` preservando `lastMovedAt` e registra `AuditEvent`. Retorna `200 OK` (`{ deletedDependencyId }`).

### 10.7 Impedimentos (`.../tasks/:taskId/impediments*`)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **`GET .../impediments`:** delega a `ImpedimentService.listTaskImpediments` (`PERMISSION_CODES.IMPEDIMENT_VIEW`). Retorna `200 OK` (`readonly Impediment[]`).
- **`POST .../impediments`:** delega a `ImpedimentService.createImpediment` (`PERMISSION_CODES.IMPEDIMENT_CREATE`). Body `{ category, severity, description, ownerUserId? }` (7 categorias de `IMPEDIMENT_CATEGORIES`, severidades `LOW | MEDIUM | HIGH | CRITICAL`). Cria impedimento `OPEN`, transita tarefa para `BLOCKED` (preservando `lastMovedAt`) e registra `AuditEvent`. Retorna `201 Created` (`Impediment`).
- **`PATCH .../impediments/:impedimentId`:** delega a `ImpedimentService.updateImpediment` (`PERMISSION_CODES.IMPEDIMENT_CREATE`). Body `{ category?, severity?, description?, ownerUserId? }`. Atualiza metadados de impedimento ativo mantendo `lastMovedAt` intacto. Retorna `200 OK` (`Impediment`).
- **`POST .../impediments/:impedimentId/transition`:** delega a `ImpedimentService.transitionImpediment` (`IMPEDIMENT_RESOLVE` para `RESOLVED`/`CANCELLED`, respeitando simetria de `MANAGER` participante e `allowMemberResolveOthersImpediment`; `IMPEDIMENT_CREATE` para `OPEN`/`IN_RESOLUTION`). Body `{ targetStatus, resolutionNote? }`. Valida `assertImpedimentTransitionAllowed` (`autoCompletesTask: false`); ao encerrar o último impedimento bloqueante, restaura o status operacional elegível (`PAUSED` se pausa aberta, senão `IN_PROGRESS` se iniciada ou `TODO`), nunca concluindo automaticamente a tarefa e preservando `lastMovedAt`. Retorna `200 OK` (`Impediment`).

---

## 11. Catálogo de Endpoints da Fase 08 (Modo Foco, Carga de Trabalho 0–100 e Gargalos)

Todos os endpoints abaixo delegam estritamente aos casos de uso em `container.services` (`FocusService` e `BottleneckService`), preservando o Schema Dexie `v2` (`51` tabelas), o DAG acíclico (`ADR-0012` §3), a regra de disparo explícito sem escrita implícita em mutações de Kanban/Tarefas (`DN-04`), a privacidade *Default Deny* para alertas `OVERLOAD` de terceiros (`DN-02`), o bloqueio `409 Conflict` em projetos arquivados/excluídos (`DN-05`) e a propagação ABAC integral com `toAuthorizationPolicyConfig(settings)`. Nenhuma métrica histórica reservada à Fase 10 (`Lead Time`, `Cycle Time`, `Throughput`, séries temporais) é exposta nesta seção (`DN-01`).

### 11.1 Modo Foco Individual (`FocusService`)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **`GET /api/v1/organizations/:organizationId/focus`:** query params opcionais `projectId` e `onlyMyTasks=true`. Delega a `FocusService.getMyFocusView`, avaliando `PERMISSION_CODES.FOCUS_PREFERENCES_MANAGE` e `PERMISSION_CODES.ANALYTICS_PERSONAL_VIEW` (`ownerUserId === actorUserId`), filtrando todas as tarefas candidatas item-a-item por `PERMISSION_CODES.TASK_VIEW`, calculando `workload` próprio (`calculateWorkloadScore`, `representsHours: false`), ranqueando tarefas ativas acionáveis via `rankFocusTasks` com `calibratableWeights`, separando `blockedTasks` com motivo explicável (`OPEN_IMPEDIMENT`, `PENDING_DEPENDENCY`, `PAUSED`, `OTHER`) e condição de desbloqueio (sem vazar títulos de predecessoras fora do escopo) e retornando contadores pessoais instantâneos (`counters`) + `hiddenTasks`. Retorna `200 OK` (`MyFocusView`).
- **`PUT /api/v1/organizations/:organizationId/focus/preferences`:** delega a `FocusService.updateFocusPreferences` (`PERMISSION_CODES.FOCUS_PREFERENCES_MANAGE` com `ownerUserId === actorUserId`). Body `{ mode?: 'AUTO' | 'MANUAL', pinnedTaskIds?: string[], hiddenTaskIds?: string[], manualOrderTaskIds?: string[] }`. Revalida `TASK_VIEW` para cada tarefa referenciada, reutiliza `existing.id` no índice único `&[organizationId+userId]`, nunca altera Kanban nem `Task.priority` e publica `focus.preferences.updated` pós-commit. Retorna `200 OK` (`FocusPreference`).
- **`POST /api/v1/organizations/:organizationId/focus/preferences/reset`:** delega a `FocusService.resetFocusPreferences` (`PERMISSION_CODES.FOCUS_PREFERENCES_MANAGE` com `ownerUserId === actorUserId`). Restaura preferências individuais para `{ mode: 'AUTO', pinnedTaskIds: [], hiddenTaskIds: [], manualOrderTaskIds: [] }` reutilizando `existing.id` e publica `focus.preferences.updated` pós-commit. Retorna `200 OK` (`FocusPreference`).

### 11.2 Carga de Trabalho Pessoal e Gargalos (`BottleneckService`)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **`GET /api/v1/organizations/:organizationId/workload/me`:** delega a `BottleneckService.getMyWorkloadSummary` (`PERMISSION_CODES.ANALYTICS_PERSONAL_VIEW` com `ownerUserId === actorUserId`). Retorna score ponderado próprio `0–100` (`calculateWorkloadScore`, `representsHours: false`), faixa (`LOW` | `MODERATE` | `HIGH` | `CRITICAL`) e breakdown operacional instantâneo (`todoCount`, `inProgressCount`, `pausedCount`, `blockedCount`, `overdueCount`, `sharedTaskCount`, `openSubtaskCount`). Retorna `200 OK` (`MyWorkloadSummary`).
- **`GET /api/v1/organizations/:organizationId/bottlenecks`:** query params opcionais `projectId`, `indicator` (`WIP` | `INACTIVITY` | `OVERDUE` | `IMPEDIMENTS` | `OVERLOAD`), `status` (`OPEN` | `ACKNOWLEDGED` | `RESOLVED`) e `includeResolved=true`. Delega a `BottleneckService.listOrganizationAlerts`. Avalia `PERMISSION_CODES.BOTTLENECK_VIEW` projeto a projeto (ocultando projetos não autorizados e alertas sem `projectId` para não-`ADMIN` **antes** de contagens e agregações) e aplica `DN-02` ocultando alertas individuais `OVERLOAD` de terceiros (`targetEntityType === 'USER' && targetEntityId !== actorUserId`) para `MEMBER` e para `MANAGER` com `allowManagerViewIndividualProductivity === false`, expondo apenas `overloadedMemberCount` anonimizado. Retorna `200 OK` (`OrganizationBottleneckAlertsResult`).
- **`GET /api/v1/organizations/:organizationId/projects/:projectId/bottlenecks`:** delega a `BottleneckService.getProjectBottlenecksOverview` (`PERMISSION_CODES.BOTTLENECK_VIEW`). Calcula ao vivo os 5 indicadores (`WIP` via `doesTaskStatusOccupyWip`, `INACTIVITY` via `lastMovedAt`, `OVERDUE`, `IMPEDIMENTS` e `OVERLOAD`) sem gravar em `bottleneckAlerts` (`DN-04`), filtra detalhes de tarefas item-a-item por `PERMISSION_CODES.TASK_VIEW`, aplica `DN-02` sobre `activeAlerts` e `overloadedMemberCount`, e expõe `memberWorkloads` de terceiros **somente** quando `ANALYTICS_PROJECT_VIEW` com `includesThirdPartyIndividualMetrics: true` autorizar. Retorna `200 OK` (`ProjectBottlenecksOverview`).
- **`POST /api/v1/organizations/:organizationId/projects/:projectId/bottlenecks/evaluate`:** delega a `BottleneckService.evaluateProjectBottlenecks` (`PERMISSION_CODES.BOTTLENECK_RULES_MANAGE` — bloqueia projeto arquivado/excluído com `409 Conflict`). Avalia os 5 indicadores com `normalizeProjectBottleneckThresholds`, deduplica contra alertas ativos (`OPEN` / `ACKNOWLEDGED`) via `upsertBottleneckAlert`, persiste em lote via `saveMany` + `AuditEvent` (`category: 'PROJECT'`, `eventType: 'bottleneck.project.evaluated'`), publica `bottleneck.project.evaluated` pós-commit e aplica `DN-02` na projeção retornada. Retorna `200 OK` (`EvaluateProjectBottlenecksResult`).
- **`PATCH /api/v1/organizations/:organizationId/projects/:projectId/bottlenecks/thresholds`:** delega a `BottleneckService.updateProjectBottleneckRules` (`PERMISSION_CODES.BOTTLENECK_RULES_MANAGE` — bloqueia projeto arquivado/excluído com `409 Conflict`). Body `{ inactivityThresholdDays?: number, thresholds?: ProjectBottleneckThresholds }`. Valida via `assertValidProjectBottleneckThresholds` e `normalizeProjectBottleneckThresholds` (`422` em valores inválidos ou pares invertidos), persiste em `Project` + `AuditEvent` (`category: 'PROJECT'`, `eventType: 'bottleneck.rules.updated'`) e publica `bottleneck.rules.updated` pós-commit. Retorna `200 OK` (`ProjectBottleneckRulesResult`).
- **`POST /api/v1/organizations/:organizationId/bottlenecks/:alertId/acknowledge` e `.../resolve`:** delegam a `BottleneckService.acknowledgeAlert` e `resolveAlert` (`PERMISSION_CODES.BOTTLENECK_RULES_MANAGE` — bloqueia projeto arquivado/excluído com `409 Conflict` e protege sigilo `DN-02`). Impõem transição `OPEN -> ACKNOWLEDGED -> RESOLVED` (`ACKNOWLEDGED !== RESOLVED`, `409 Conflict` em transição inválida), gravam `AuditEvent` (`category: 'PROJECT' | 'ORGANIZATION'`) e publicam `bottleneck.alert.acknowledged` / `bottleneck.alert.resolved` pós-commit. Retornam `200 OK` (`BottleneckAlert`).
- **`GET /api/v1/organizations/:organizationId/settings/productivity-visibility` e `PATCH .../settings/productivity-visibility`:** delegam a `BottleneckService.getIndividualProductivityVisibility` e `updateIndividualProductivityVisibility` (`PERMISSION_CODES.ORGANIZATION_SETTINGS_MANAGE`, **exclusivo `ADMIN`** via `adminExclusiveRule` — `DN-06`). O `PATCH` recebe `{ allowManagerViewIndividualProductivity: boolean, justification?: string }`, atualiza `OrganizationSettings.pendingPermissionDefaults.allowManagerViewIndividualProductivity` com `AuditEvent` (`category: 'ORGANIZATION'`, `eventType: 'organization.productivity_visibility.updated'`) e publica evento pós-commit. Retornam `200 OK` (`IndividualProductivityVisibilityResult`).

---

## 12. Catálogo de Endpoints da Fase 09 (Feedbacks, SLA, Contestações e Reabertura Excepcional)

Todos os endpoints abaixo delegam estritamente aos casos de uso em `container.services.feedback` (`FeedbackService`), preservando o Schema Dexie `v2` (`51` tabelas), o DAG acíclico via `FeedbackContextPort` (`ADR-0013` §3–§4), a imutabilidade `append-only` pós-envio (`DN-02`), a segregação estrita de notas e anexos internos contra autores não-`ADMIN` (`DN-04`), leituras puras em `GET` vs avaliação persistente explícita (`DN-05`) e conversão `contentBase64` ↔ `Uint8Array` restrita exclusivamente à borda HTTP/MSW (`ADR-0013` §2.3).

### 12.1 Consultas, Listagens e Cadastro (`FeedbackService`)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **`GET /api/v1/organizations/:organizationId/feedbacks`:** query params opcionais `status`, `assigneeId`, `authorUserId`, `moduleKey`, `categoryId`, `priority`, `search`, `page` (padrão `1`), `pageSize` (padrão `20`, máximo `100`). Delega a `FeedbackService.listFeedbacks`, filtrando **item-a-item por `PERMISSION_CODES.FEEDBACK_VIEW`** com `toAuthorizationPolicyConfig(settings)` **antes** de calcular `countsByStatus`, `totalCount` e paginação (`ADR-0013` §2.2), e calculando `slaStatus` ao vivo em memória sem mutar o IndexedDB (`DN-05`). Retorna `200 OK` (`FeedbackListResult`).
- **`POST /api/v1/organizations/:organizationId/feedbacks`:** delega a `FeedbackService.createFeedback` (`PERMISSION_CODES.FEEDBACK_CREATE`). Body `{ id?, moduleKey, categoryId, title, description, priority? }`, validando `moduleKey` contra `FEEDBACK_MODULE_KEYS` e categoria/versão ativa. Cria atomicamente `Feedback` (`RECEIVED`), `FeedbackCycle` #1 (`INITIAL`), `FeedbackSlaSnapshot` imutável capturado de `OrganizationSettings`, marca `category.hasBeenUsed = true`, grava `AuditEvent` (`feedback.created`) e publica evento pós-commit. Retorna `201 Created` (`Feedback`).
- **`GET /api/v1/organizations/:organizationId/feedbacks/assignable-handlers`:** delega a `FeedbackService.listAssignableHandlers` (`PERMISSION_CODES.FEEDBACK_ASSIGN`, exclusivo `ADMIN`). Retorna membros `ACTIVE` com papel `ADMIN` ou `MANAGER` (`readonly FeedbackActorProfile[]`, `200 OK`).
- **`GET /api/v1/organizations/:organizationId/feedbacks/:feedbackId`:** delega a `FeedbackService.getFeedbackDetail` (`PERMISSION_CODES.FEEDBACK_VIEW`). Retorna ciclos, snapshots SLA, `slaStatus` ao vivo, mensagens públicas, anexos públicos (`internalNoteId === undefined`), contestações com pareceres/decisões, pedidos de reabertura e capacidades (`capabilities`), **segregando `internalNotes` e `internalAttachments` (`internalNoteId !== undefined`)** para exigir `PERMISSION_CODES.FEEDBACK_INTERNAL_NOTE_VIEW` **e** `!(isFeedbackAuthor && actor.role !== 'ADMIN')` (`DN-04`). Retorna `200 OK` (`FeedbackDetail`).

### 12.2 Atribuição, Triagem, Transições de Estado e Confirmação (`DN-03`, `DN-04`, `DN-06`)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **`POST /api/v1/organizations/:organizationId/feedbacks/:feedbackId/assign`:** delega a `FeedbackService.assignFeedback` (`PERMISSION_CODES.FEEDBACK_ASSIGN`, exclusivo `ADMIN`). Body `{ assigneeId }`. Exige membro `ACTIVE` (`ADMIN`/`MANAGER`) e **proíbe atribuir ao próprio autor quando `targetRole !== 'ADMIN'`** (`409 Conflict` — `DN-04`). Transiciona `RECEIVED`/`IN_ANALYSIS` → `ASSIGNED` e grava `AuditEvent` (`feedback.assigned`). Retorna `200 OK` (`Feedback`).
- **`PATCH /api/v1/organizations/:organizationId/feedbacks/:feedbackId/triage`:** delega a `FeedbackService.updateFeedbackTriage` (`DN-03`). Body `{ priority?, categoryId? }`. Restrito a `ADMIN` ou portador de `PermissionGrant` ativo para `PERMISSION_CODES.FEEDBACK_STATUS_MANAGE` (`403 Forbidden` para `MANAGER` apenas atribuído sem concessão explícita), atualizando `Feedback.priority` / `Feedback.categoryId` + `categoryVersionId` **preservando o `FeedbackSlaSnapshot` e `prioritySnapshot` do ciclo em andamento 100% imutáveis**. Retorna `200 OK` (`Feedback`).
- **`PATCH /api/v1/organizations/:organizationId/feedbacks/:feedbackId/status`:** delega a `FeedbackService.transitionFeedbackStatus` (`PERMISSION_CODES.FEEDBACK_STATUS_MANAGE`). Body `{ targetStatus, resolutionDescription? }`. Valida transições entre os 7 estados canônicos (`RECEIVED`, `IN_ANALYSIS`, `ASSIGNED`, `IN_PROGRESS`, `WAITING_INFO`, `RESOLVED`, `CLOSED`), registra/fecha intervalos em `waitingInfoPauses` ao entrar/sair de `WAITING_INFO` (`DN-06`), exige `resolutionDescription` não vazia ao transitar para `RESOLVED` preenchendo `manifestationDeadlineAt` e `contestDeadlineAt` a partir do `FeedbackSlaSnapshot`, e restringe fechamento direto `RESOLVED -> CLOSED` (`ADMIN_CLOSED`) a `ADMIN` sem contestação pendente. Retorna `200 OK` (`Feedback`).
- **`POST /api/v1/organizations/:organizationId/feedbacks/:feedbackId/confirm-resolution`:** delega a `FeedbackService.confirmFeedbackResolution` (`PERMISSION_CODES.FEEDBACK_VIEW` + autoria estrita `feedback.authorUserId === actorUserId`). Bloqueia se houver contestação pendente (`409 Conflict`); transiciona `RESOLVED -> CLOSED` com `closureReason: 'CONFIRMED_BY_AUTHOR'` e `authorConfirmedResolution: true`. Retorna `200 OK` (`Feedback`).

### 12.3 Mensagens Públicas, Notas Internas e Anexos Binários (`append-only` — `DN-02`, `DN-04`, `DN-06`)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **`POST /api/v1/organizations/:organizationId/feedbacks/:feedbackId/messages`:** delega a `FeedbackService.addFeedbackMessage` (`PERMISSION_CODES.FEEDBACK_MESSAGE_CREATE`, `append-only`). Body `{ body }`. Se enviada pelo autor enquanto `status === 'WAITING_INFO'`, retoma automaticamente o feedback e ciclo para `IN_PROGRESS` fechando a pausa aberta em `waitingInfoPauses` (`DN-06`); se enviada por responsável/atendente antes da primeira resposta, grava `firstRespondedAt`. Retorna `201 Created` (`AddFeedbackMessageResult`).
- **`POST /api/v1/organizations/:organizationId/feedbacks/:feedbackId/internal-notes`:** delega a `FeedbackService.addFeedbackInternalNote` (`PERMISSION_CODES.FEEDBACK_INTERNAL_NOTE_CREATE`, `append-only`). Body `{ body, mentionedUserIds? }`. Bloqueia `MEMBER` e qualquer autor não-`ADMIN` (`DN-04`); menções `@` jamais concedem acesso ao feedback. Retorna `201 Created` (`FeedbackInternalNote`).
- **`POST /api/v1/organizations/:organizationId/feedbacks/:feedbackId/attachments`:** body JSON `{ fileName, mimeType, contentBase64, messageId?, internalNoteId? }`. A borda MSW decodifica `contentBase64` → `Uint8Array` (`422` se Base64 inválido) e delega a `FeedbackService.uploadFeedbackAttachment`, que exige `FEEDBACK_INTERNAL_NOTE_CREATE` (+ guarda não-autor `DN-04`) quando `internalNoteId` é informado ou `FEEDBACK_MESSAGE_CREATE` caso contrário, valida `validateAttachmentQuota` (`DISALLOWED_ATTACHMENT_MIME_TYPES`, `15 MB` / `50 MB` / `maxAttachmentsPerContext`), calcula `checksumSha256` **antes** de `TransactionPort.run` e persiste metadados + `putBlob` atomicamente (`QuotaExceededError` → `500 InfrastructureError` `STORAGE_QUOTA_EXCEEDED` sem apagar dados existentes). Retorna `201 Created` (`FeedbackAttachment`).
- **`GET /api/v1/organizations/:organizationId/feedbacks/:feedbackId/attachments/:attachmentId/download`:** delega a `FeedbackService.getFeedbackAttachmentContent`, que **revalida estritamente** `FEEDBACK_VIEW` — ou **`FEEDBACK_INTERNAL_NOTE_VIEW` + `!(isFeedbackAuthor && actor.role !== 'ADMIN')`** quando `attachment.internalNoteId !== undefined` — e verifica `isDisallowedAttachmentMimeType` **antes** de ler `AttachmentBlobStorePort.getBlob`. A borda MSW codifica `Uint8Array` → `contentBase64` e retorna `200 OK` (`{ attachment, mimeType, contentBase64 }`).

### 12.4 Contestações e Reabertura Excepcional (`DN-04`, Sincronização `PermissionGrant`)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **`POST /api/v1/organizations/:organizationId/feedbacks/:feedbackId/contests`:** delega a `FeedbackService.openFeedbackContest` (`FEEDBACK_VIEW` + estritamente `feedback.authorUserId === actorUserId`). Body `{ reasonId, justification }`. Exige feedback `RESOLVED` aberto dentro de `contestDeadlineAt`, sem contestação pendente, motivo versionado ativo (`hasBeenUsed = true` na transação) e justificativa não vazia. Retorna `201 Created` (`FeedbackContest`).
- **`POST /api/v1/organizations/:organizationId/feedbacks/:feedbackId/contests/:contestId/delegate`:** delega a `FeedbackService.delegateFeedbackContestAnalysis` (`PERMISSION_CODES.FEEDBACK_CONTEST_DECIDE`, exclusivo `ADMIN`). Body `{ analystUserId, reason? }`. Exige membro `ACTIVE` (`ADMIN`/`MANAGER`) e proíbe delegar a autor não-`ADMIN` (`409 Conflict`); revoga eventuais grants anteriores e cria atomicamente `PermissionGrant` (`FEEDBACK_CONTEST_ANALYZE`, `RESOURCE`, `feedbackId`) na mesma transação (`ADR-0013` §2.1). Retorna `200 OK` (`FeedbackContest`).
- **`POST /api/v1/organizations/:organizationId/feedbacks/:feedbackId/contests/:contestId/analysis`:** delega a `FeedbackService.submitFeedbackContestAnalysis` (`PERMISSION_CODES.FEEDBACK_CONTEST_ANALYZE` + guarda não-autor `DN-04`). Body `{ recommendation: 'KEEP_RESOLUTION' | 'RESUME_SERVICE', summary }`. Grava parecer estruturado `append-only` imutável. Retorna `201 Created` (`FeedbackContestAnalysis`).
- **`POST /api/v1/organizations/:organizationId/feedbacks/:feedbackId/contests/:contestId/decision`:** delega a `FeedbackService.decideFeedbackContest` (`PERMISSION_CODES.FEEDBACK_CONTEST_DECIDE`, exclusivo `ADMIN`). Body `{ outcome: 'KEEP_RESOLUTION' | 'RESUME_SERVICE', justification }`. Exige justificativa obrigatória (inclusive ao divergir do parecer), revoga atomicamente o `PermissionGrant` de análise delegado, encerra a contestação (`CLOSED`), e se `RESUME_SERVICE` retorna o feedback para `IN_PROGRESS` criando novo `FeedbackCycle` (`CONTESTATION_REOPEN`) + novo `FeedbackSlaSnapshot`; se `KEEP_RESOLUTION`, mantém `RESOLVED`. Retorna `200 OK` (`DecideContestResult`).
- **`POST /api/v1/organizations/:organizationId/feedbacks/:feedbackId/reopen-requests`:** delega a `FeedbackService.requestExceptionalReopen` (`PERMISSION_CODES.FEEDBACK_REOPEN_REQUEST`). Body `{ justification }`. Exige ciclo encerrado por expiração (`EXPIRED_WITHOUT_CONTEST` ou `CONTEST_REJECTED_EXPIRED`) e nenhuma solicitação pendente, mantendo o feedback encerrado enquanto aguarda decisão. Retorna `201 Created` (`FeedbackReopenRequest`).
- **`POST /api/v1/organizations/:organizationId/feedbacks/:feedbackId/reopen-requests/:requestId/decision`:** delega a `FeedbackService.decideExceptionalReopen` (`PERMISSION_CODES.FEEDBACK_REOPEN_DECIDE`, exclusivo `ADMIN`). Body `{ decision: 'APPROVED' | 'REJECTED', justification, assigneeId?, priority? }`. Se `APPROVED`, cria novo `FeedbackCycle` (`EXCEPTIONAL_REOPEN`) preservando responsável e prioridade anteriores como iniciais (permitindo substituição por `ADMIN`) e captura novo `FeedbackSlaSnapshot`. Retorna `200 OK` (`DecideExceptionalReopenResult`).

### 12.5 Catálogos Versionados, Configurações SLA, Avaliação Sob Demanda e Exportação (`DN-01`, `DN-02`, `DN-05`, `DN-07`)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **`GET /api/v1/organizations/:organizationId/feedback-categories` e `GET .../feedback-contest-reasons`:** query opcional `?includeInactive=true` (exige `FEEDBACK_CATALOG_MANAGE`; por padrão retorna itens ativos e não excluídos para qualquer membro `ACTIVE`). Retornam `200 OK`.
- **`POST / PATCH / DELETE / POST .../reorder` em `.../feedback-categories*` e `.../feedback-contest-reasons*`:** delegam a `FeedbackService` sob `PERMISSION_CODES.FEEDBACK_CATALOG_MANAGE` (exclusivo `ADMIN`). `PATCH` cria nova versão imutável quando altera `name`, `description` ou `active`; `POST .../reorder` exige permutação exata (`422` se inválida); `DELETE` executa soft-delete (`SoftDeletable`) apenas quando `hasBeenUsed === false` (`409 Conflict` caso contrário — `DN-02`).
- **`GET /api/v1/organizations/:organizationId/settings/feedback-sla` e `PATCH .../settings/feedback-sla`:** delegam a `FeedbackService.getFeedbackSlaSettings` e `updateFeedbackSlaSettings` sob `PERMISSION_CODES.FEEDBACK_SLA_MANAGE` (exclusivo `ADMIN` — `DN-01`). O `PATCH` edita `{ calendar?, slaPoliciesByPriority?, feedbackManifestationWindowMs?, feedbackContestWindowMs? }` em `OrganizationSettings` sem alterar snapshots de ciclos em andamento, gerando `AuditEvent` (`category: 'ORGANIZATION'`). Retornam `200 OK` (`FeedbackSlaSettingsView`).
- **`POST /api/v1/organizations/:organizationId/feedbacks/evaluate-sla`:** delega a `FeedbackService.evaluateFeedbackSlas` (`PERMISSION_CODES.FEEDBACK_SLA_MANAGE`). Calcula SLA com `0.8` preventivo, calendário `CONTINUOUS` / `BUSINESS_HOURS` com feriados e pausas `WAITING_INFO` apenas em `RESOLUTION`, persiste marcos deduplicados (`firstResponseWarningAt`, `firstResponseBreachedAt`, `resolutionWarningAt`, `resolutionBreachedAt`, `escalatedAt` sem alterar `assigneeId`) e executa `autoCloseResolvedFeedback` quando expirado sem contestação pendente (`closedAt`, `closureReason: 'EXPIRED_WITHOUT_CONTEST'`, `authorConfirmedResolution: false`, preservando `status: 'RESOLVED'`). Retorna `200 OK` (`EvaluateFeedbackSlasResult`).
- **`GET /api/v1/organizations/:organizationId/feedbacks/export`:** query params opcionais `format` (`JSON` | `CSV`, padrão `JSON`), `status`, `assigneeId`, `authorUserId`, `feedbackId`. Delega a `FeedbackService.exportFeedbacks`, aplicando `FEEDBACK_VIEW` + `FEEDBACK_EXPORT` item-a-item e filtrando `internalNotes` e anexos internos por `FEEDBACK_INTERNAL_NOTE_VIEW` + guarda não-autor `DN-04`, com `AuditEvent` (`category: 'EXPORT'`). Retorna `200 OK` (`FeedbackExportResult`).

---

## 13. Catálogo de Endpoints da Fase 10 (Analytics, Dashboards Personalizáveis, Calibração e Relatórios)

Todos os endpoints abaixo delegam estritamente aos casos de uso em `container.services` (`AnalyticsService` e `ReportService`), preservando o Schema Dexie `v2` (`51` tabelas), o DAG acíclico (`reports -> analytics -> authorization`) via `AnalyticsWorkContextPort`, `AnalyticsGovernancePort` e `ReportsContextPort` (`ADR-0014` §4–§5), a filtragem item-a-item por `TASK_VIEW` e `FEEDBACK_VIEW` antes de agregar, a exclusão integral de notas/anexos internos, a dupla guarda para métricas nominais/individuais de terceiros (`ANALYTICS_PROJECT_VIEW` com `includesThirdPartyIndividualMetrics: true` + `allowManagerViewIndividualProductivity`), o contrato `MetricValue<T>` (`UNAVAILABLE` em dados insuficientes, nunca `0` implícito), e a paridade estrita pré-visualização ↔ exportação (`DN-05`) com sanitização `DN-08`.

### 13.1 Analytics Consolidado (`AnalyticsService`)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **`GET /api/v1/organizations/:organizationId/analytics`:** query params opcionais `scope` (`PERSONAL` | `PROJECT` | `ORGANIZATION`, padrão `PERSONAL` ou `PROJECT` quando `projectId` for informado), `projectId`, `preset` (`LAST_7_DAYS` | `LAST_30_DAYS` | `LAST_90_DAYS` | `CURRENT_YEAR` | `CUSTOM`, padrão `LAST_30_DAYS`), `start` e `end` (obrigatórios para `CUSTOM`), `compareWithPreviousPeriod` (`true` | `false`, padrão `true`). Delega a `AnalyticsService.getAnalyticsOverview`, avaliando `ANALYTICS_PERSONAL_VIEW` (`ownResourceRule`), `ANALYTICS_PROJECT_VIEW` ou `ANALYTICS_ORGANIZATION_VIEW` (exclusivo `ADMIN`), filtrando tarefas item-a-item por `TASK_VIEW` e feedbacks por `FEEDBACK_VIEW`, preservando `Cycle Time` `EFFECTIVE` vs `TOTAL` separados, preservando versões históricas de categorias/motivos (`categoryVersionId`/`reasonVersionId`) e origens de ciclo, e ocultando métricas individuais de terceiros + alertas `OVERLOAD` de terceiros quando `!includesThirdPartyIndividualMetrics`. Retorna `200 OK` (`AnalyticsOverview`).
- **`GET /api/v1/organizations/:organizationId/projects/:projectId/analytics`:** atalho REST de projeto equivalente a `scope=PROJECT` + `projectId` na rota anterior. Query params opcionais `preset`, `start`, `end`, `compareWithPreviousPeriod`. Delega a `AnalyticsService.getAnalyticsOverview`. Retorna `200 OK` (`AnalyticsOverview`).

### 13.2 Preferências de Dashboard (`DashboardPreference` — `DN-04`)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **`GET /api/v1/organizations/:organizationId/dashboard-preferences`:** query params opcionais `scope` (`PERSONAL` | `PROJECT` | `ORGANIZATION`, padrão `PERSONAL` ou `PROJECT` se `projectId` presente) e `projectId`. Delega a `AnalyticsService.getDashboardPreference` com isolamento `(organizationId, userId, scope, projectId?)` e `isDemoIsolated`, retornando layout padrão quando ainda não personalizado (sem escrita em `GET`). Retorna `200 OK` (`DashboardPreferenceResult`).
- **`PUT /api/v1/organizations/:organizationId/dashboard-preferences`:** body `{ scope, projectId?, widgets: DashboardWidgetConfig[] }`. Valida widgets com `Zod` (chaves únicas, `order >= 0`), revalida autorização do escopo, preserva `existing.id` no índice `[organizationId+userId+scope]` e publica `analytics.dashboard_preference.saved` pós-commit. Retorna `200 OK` (`DashboardPreference`).
- **`POST /api/v1/organizations/:organizationId/dashboard-preferences/reset`:** body `{ scope, projectId? }`. Restaura widgets padrão do escopo preservando `existing.id` e `isDemoIsolated`, publicando `analytics.dashboard_preference.reset` pós-commit. Retorna `200 OK` (`DashboardPreference`).

### 13.3 Calibração de Pesos e Limiares (`ANALYTICS_RULES_MANAGE` — `DN-06`)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **`GET /api/v1/organizations/:organizationId/settings/analytics-rules`:** delega a `AnalyticsService.getCalibrationSettings` (`PERMISSION_CODES.ANALYTICS_RULES_MANAGE`, exclusivo `ADMIN`). Retorna `200 OK` (`AnalyticsCalibrationSettingsView`).
- **`PATCH /api/v1/organizations/:organizationId/settings/analytics-rules`:** delega a `AnalyticsService.updateCalibrationSettings` (`PERMISSION_CODES.ANALYTICS_RULES_MANAGE`, exclusivo `ADMIN`). Body `{ calibratableWeights, justification? }`. Valida soma = `1.0` (`100%`) nos pesos de carga (`workloadPriorityWeight + workloadDelayWeight + workloadImpedimentsWeight + workloadOperationalStateWeight`) e nos pesos de foco (`focusPriorityWeight + focusDeadlineWeight + focusDependenciesWeight + focusInactivityWeight + focusWorkloadCompatibilityWeight`), `workloadPausedFactor` em `[0, 1]` e `defaultProjectInactivityThresholdDays` inteiro `[1, 365]`, persistindo em `OrganizationSettings` + `AuditEvent` (`category: 'ORGANIZATION'`, `eventType: 'analytics.calibration.updated'`) na mesma transação e publicando evento pós-commit. Retorna `200 OK` (`AnalyticsCalibrationSettingsView`).

### 13.4 Catálogo, Pré-Visualização e Exportação de Relatórios (`ReportService` — `DN-02`, `DN-05`, `DN-08`)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **`GET /api/v1/organizations/:organizationId/reports/catalog`:** delega a `ReportService.listReportCatalog` para membro `ACTIVE`, retornando os 4 relatórios canônicos fechados (`PROJECT_DELIVERY_FLOW`, `PRODUCTIVITY_WORKLOAD`, `FEEDBACK_SLA_CONTESTS`, `ORGANIZATION_EXECUTIVE_SUMMARY`) com escopos permitidos e sinalizadores de guarda. Retorna `200 OK` (`readonly ReportCatalogEntryView[]`).
- **`POST /api/v1/organizations/:organizationId/reports/preview`:** body `{ kind, scope, projectId?, period: { start, end }, compareWithPreviousPeriod? }`. Delega a `ReportService.previewReport`, avaliando `REPORT_VIEW` e aplicando a dupla guarda explícita de mitigação de `reportAccessRule` (`ANALYTICS_PROJECT_VIEW` com `includesThirdPartyIndividualMetrics: true` + `allowManagerViewIndividualProductivity === true`, negando sempre para `MEMBER`). Retorna `200 OK` (`ReportSnapshot`).
- **`POST /api/v1/organizations/:organizationId/reports/export`:** body `{ kind, scope, projectId?, period: { start, end }, compareWithPreviousPeriod?, format: 'JSON' | 'CSV' | 'PDF' | 'XLSX' }`. Delega a `ReportService.exportReport`, avaliando `REPORT_VIEW` + `REPORT_EXPORT` + `ANALYTICS_EXPORT` + dupla guarda de terceiros, construindo exatamente o mesmo `ReportSnapshot` da prévia (`DN-05`), serializando em `JSON`, `CSV` (RFC 4180 + `DN-08`), `PDF` 1.4 zero-dep (`%PDF-1.4` com Helvetica/WinAnsi) ou `XLSX` zero-dep (`PKZIP` Store + `t="inlineStr"` sem `<f>` + `DN-08`), e aguardando commit do `AuditEvent` (`category: 'EXPORT'`, `eventType: 'report.exported'`) antes de responder. Retorna `200 OK` binário via `HttpResponse.arrayBuffer(...)` com `Content-Type` (`application/json`, `text/csv`, `application/pdf` ou `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`) e `Content-Disposition: attachment`.

---

## 14. Catálogo de Endpoints da Fase 11 (Notificações, Auditoria e Busca Global)

Todos os endpoints abaixo delegam estritamente aos casos de uso em `container.services` (`NotificationService`, `AuditService` e `SearchService`), preservando o Schema Dexie `v2` (`51` tabelas), o DAG acíclico (`notifications`, `audit` e `search` isolados via `NotificationContextPort`, `AuditContextPort` e `SearchContextPort` em `src/app/composition/`, `ADR-0015`), e todas as regras de privacidade e autorização RBAC + ABAC (`Cenários 14, 15, 16`).

### 14.1 Notificações In-App e Preferências (`NotificationService` — `DN-02`, `DN-04`, Cenário 16)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **Invariante de titularidade:** todas as rotas avaliam `PERMISSION_CODES.NOTIFICATION_VIEW` ou `NOTIFICATION_PREFERENCES_MANAGE` com `ownerUserId: actorUserId`; mesmo `ADMIN` nunca consulta, lê ou altera notificações ou preferências de terceiros.
- **`GET /api/v1/organizations/:organizationId/notifications`:** query params opcionais `page` (padrão `1`), `pageSize` (padrão `20`), `unreadOnly` (`true` | `false`), `category` (`TASK` | `KANBAN` | `IMPEDIMENT` | `BOTTLENECK` | `FEEDBACK` | `ORGANIZATION` | `SYSTEM`), `priority` (`LOW` | `MEDIUM` | `HIGH` | `CRITICAL`). Delega a `NotificationService.listNotifications`, retornando `PaginatedResult<Notification>` com `titleKey` e `summaryMetadata` não sensível. Retorna `200 OK`.
- **`GET /api/v1/organizations/:organizationId/notifications/unread-count`:** delega a `NotificationService.getUnreadCount`, retornando `{ unreadCount: number }` (`200 OK`).
- **`POST /api/v1/organizations/:organizationId/notifications/:notificationId/read`:** delega a `NotificationService.markAsRead`, validando titularidade e persistindo `readAt`. Retorna `200 OK` (`Notification`).
- **`POST /api/v1/organizations/:organizationId/notifications/read-all`:** delega a `NotificationService.markAllAsRead`, marcando todas as notificações não lidas do próprio ator na organização. Retorna `200 OK` (`{ markedAt }`).
- **`POST /api/v1/organizations/:organizationId/notifications/:notificationId/open`:** delega a `NotificationService.openNotification` (`Cenário 16` / `DN-04`), marcando como lida e **revalidando autorização atual no recurso destino** via `NotificationContextPort.resolveTargetResource` + `evaluateAuthorization`. Retorna `200 OK` (`OpenNotificationResult`: `{ notificationId, allowed, reason, resourceType, resourceId, targetRoute?, readAt? }`), omitindo `targetRoute` e qualquer conteúdo privado quando `allowed === false`.
- **`GET /api/v1/organizations/:organizationId/notifications/preferences`:** delega a `NotificationService.getPreferences`, retornando preferências persistidas ou padrão (`inAppEnabled: true`, `simulatedEmailEnabled: false`, todas categorias habilitadas). Retorna `200 OK` (`NotificationPreferenceView`).
- **`PUT /api/v1/organizations/:organizationId/notifications/preferences`** (e alias `PATCH`): body `{ inAppEnabled: boolean, simulatedEmailEnabled: boolean, enabledCategories: NotificationCategory[] }`. Delega a `NotificationService.updatePreferences`, reutilizando `existing.id` no índice único `[organizationId+userId]`. Retorna `200 OK` (`NotificationPreference`).

### 14.2 Trilha e Exportação de Auditoria (`AuditService` — `DN-05`, Cenário 14)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **Autorização e escopo:** `ADMIN` consulta toda a organização via `AUDIT_ORGANIZATION_VIEW`; `MANAGER` consulta estritamente eventos com `projectId` pertencente a `managedProjectIds` validados por projeto via `AUDIT_PROJECT_VIEW` (nunca eventos sem `projectId`); `MEMBER` é sempre bloqueado com `403 Forbidden` (`AuthorizationError`). Campos sensíveis (`passwordHash`, `salt`, `token`, `secret`, `internalNote*`) em `before`/`after` são redigidos defensivamente.
- **`GET /api/v1/organizations/:organizationId/audit-events`:** query params opcionais `page` (padrão `1`), `pageSize` (padrão `20`), `category`, `result` (`SUCCESS` | `DENIED` | `FAILURE`), `projectId`, `actorId`, `resourceType`, `eventType`, `searchText`, `start` e `end` (ambos obrigatórios quando usados para `dateRange`). Delega a `AuditService.listAuditEvents`, registrando `AuditEvent` `audit.queried` pós-consulta apenas em `page === 1` com guarda anti-loop (não registra ao filtrar `eventType=audit.queried` nem em `page > 1`). Retorna `200 OK` (`PaginatedResult<AuditEventView>`).
- **`GET /api/v1/organizations/:organizationId/audit-events/:auditEventId`:** delega a `AuditService.getAuditEventDetail`, revalidando escopo de projeto para `MANAGER` (`403` se fora dos projetos administrados, `404` se inexistente) e retornando snapshot sanitizado + rótulos resolvidos (`actorDisplayName`, `projectName`, `organizationName`). Retorna `200 OK` (`AuditEventDetailView`).
- **`POST /api/v1/organizations/:organizationId/audit-events/export`:** body `{ format: 'JSON' | 'CSV' | 'PDF', filters?, maxRows? }`. Delega a `AuditService.exportAuditEvents`, validando `AUDIT_EXPORT` (`ADMIN` ou `MANAGER` per-project), aplicando sanitização `DN-08` (`toCsvRow` contra Formula Injection no `CSV`) ou gerador compartilhado `PDF 1.4` (`generateTabularPdf`), registrando `AuditEvent` (`category: 'EXPORT'`, `eventType: 'audit.exported'`) antes de responder. Retorna `200 OK` binário via `HttpResponse.arrayBuffer(...)` com `Content-Type` (`application/json`, `text/csv; charset=utf-8` ou `application/pdf`) e `Content-Disposition: attachment`.

### 14.3 Busca Global Cross-Entity (`SearchService` — `DN-06`, Cenário 15)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **Autorização e segregação (`DN-06`):** avalia `SEARCH_EXECUTE` e filtra **item-a-item antes de pontuar, contar ou agrupar** usando as permissões reais de cada entidade (`PROJECT_VIEW`, `TEAM_VIEW`, `TASK_VIEW` inclusive para `SUBTASK` e `TASK_COMMENT`, `IMPEDIMENT_VIEW` + `TASK_VIEW`, `FEEDBACK_VIEW` inclusive para `FEEDBACK_MESSAGE`, `PROJECT_VIEW` em projeto vinculado para `TAG`, `ORGANIZATION_MEMBERS_VIEW` ou escopo compartilhado para `USER`). Exclui incondicionalmente itens `deletedAt` e **nunca** pesquisa `FeedbackInternalNote` nem anexos `internalNoteId`.
- **`GET /api/v1/organizations/:organizationId/search`:** query params `term` (ou `q`, mínimo 2 caracteres normalizados, máximo 120), `entityTypes?` (lista separada por vírgula ou repetida dentre `PROJECT`, `TEAM`, `TASK`, `SUBTASK`, `IMPEDIMENT`, `FEEDBACK`, `TAG`, `USER`, `TASK_COMMENT`, `FEEDBACK_MESSAGE`), `projectId?`, `includeArchived?` (`true` | `false`, padrão `false`), `limitPerType?` (`1..50`, padrão `10`). Delega a `SearchService.search`. Retorna `200 OK` (`GlobalSearchResult`).
- **`POST /api/v1/organizations/:organizationId/search/resolve`:** body `{ entityType, entityId }`. Delega a `SearchService.resolveSearchResultAccess`, revalidando a autorização no recurso destino antes da navegação. Retorna `200 OK` (`SearchResultAccessResolution`: `{ entityType, entityId, allowed, reason, targetRoute? }`).

---

## 15. Catálogo de Endpoints da Fase 12 (Backups, Lixeira, Configurações Unificadas, Onboarding, Ajuda Contextual e Manutenção Demo)

Todos os endpoints abaixo delegam estritamente aos casos de uso em `container.services` (`BackupService`, `TrashService`, `SettingsService`, `OnboardingService` e `HelpService`), preservando o Schema Dexie `v2` (`51` tabelas), o DAG acíclico (`backups`, `trash`, `settings`, `onboarding` e `help` isolados via adaptadores anti-ciclo em `src/app/composition/`, `ADR-0016`), o isolamento rigoroso por `organizationId` (jamais chamando `table.clear()` global nem exportando `localCredentials`, `userSessions` ou segredos), e os cenários de aceite 17 e 19 (`permission-matrix.md` §5.9, §11, §12).

### 15.1 Backups, Exportação/Importação JSON e Manutenção Demo (`BackupService` — `DN-03`, `DN-06`, Cenário 17)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **Invariante de integridade e isolamento:** todos os snapshots são escopados por `organizationId`, excluem estritamente `localCredentials`, `userSessions`, `backups` e `backupPayloads` (`BACKUP_EXCLUDED_TABLES`), serializam `attachmentBlobs` deterministicamente em Base64 dentro do snapshot e validam digest `SHA-256` via `computeSha256Hex`.
- **`GET /api/v1/organizations/:organizationId/backups`:** query param opcional `kind` (`MANUAL` | `AUTO_DAILY` | `PRE_RESTORE`). Delega a `BackupService.listBackups` (`PERMISSION_CODES.BACKUP_VIEW`, exclusivo `ADMIN`). Retorna `200 OK` (`readonly Backup[]`).
- **`POST /api/v1/organizations/:organizationId/backups`:** body opcional `{ kind?: 'MANUAL' | 'AUTO_DAILY', reason? }` (padrão `'MANUAL'`). Delega a `BackupService.createBackup` (`PERMISSION_CODES.BACKUP_CREATE`). Calcula `integrityHash` SHA-256 fora da transação Dexie, grava snapshot + `AuditEvent` (`backup.created`) e, somente após gravação confirmada no `AUTO_DAILY`, aplica retenção máxima das `7` versões automáticas mais recentes via `selectExpiredAutoBackupsForRetention` (preservando todos os `MANUAL` e `PRE_RESTORE`). Retorna `201 Created` (`Backup`).
- **`GET /api/v1/organizations/:organizationId/backups/export`:** delega a `BackupService.exportOrganizationBackup` (`PERMISSION_CODES.DATA_EXPORT`). Retorna `BackupExportEnvelope` JSON (`formatVersion: '2.0.0'`, `schemaVersion: 2`, `integrityHash`, `entityCounts`, `collections` sem segredos/credenciais) e registra `AuditEvent` (`category: 'EXPORT'`, `eventType: 'data.exported'`). Retorna `200 OK`.
- **`POST /api/v1/organizations/:organizationId/backups/import/preview`:** body `{ envelope }` (objeto `BackupExportEnvelope` ou JSON serializado). Delega a `BackupService.previewBackupImport` (`PERMISSION_CODES.DATA_IMPORT`). Valida estrutura, `schemaVersion`, `integrityHash` SHA-256 e correspondência `envelope.organizationId === organizationId` sem mutar dados. Retorna `200 OK` (`BackupPreviewResult`).
- **`POST /api/v1/organizations/:organizationId/backups/import`:** body `{ envelope, confirmedExplicitly?: boolean, reason? }`. Delega a `BackupService.importOrganizationData` (`PERMISSION_CODES.DATA_IMPORT`). Exige explicitamente `confirmedExplicitly === true` salvo `allowUnconfirmedIrreversibleActions` (`409 Conflict` `DENIED_CONFIRMATION_REQUIRED` caso omitido), valida estrutura + `SHA-256` + `organizationId`, gera backup preventivo `PRE_RESTORE`, substitui atomicamente os registros da organização dentro de `TransactionPort.run` (com rollback automático em falha e sem destruir dados em `QuotaExceededError`) e grava `AuditEvent` (`data.imported`). Retorna `200 OK` (`BackupImportResult`).
- **`GET /api/v1/organizations/:organizationId/backups/:backupId/preview`:** delega a `BackupService.previewBackupRestore` (`PERMISSION_CODES.BACKUP_VIEW`). Valida correspondência organizacional e integridade `SHA-256` do snapshot armazenado. Retorna `200 OK` (`BackupPreviewResult`).
- **`POST /api/v1/organizations/:organizationId/backups/:backupId/restore`:** body `{ confirmedExplicitly?: boolean, reason? }`. Delega a `BackupService.restoreBackup` (`PERMISSION_CODES.BACKUP_RESTORE` + confirmação reforçada `409 Conflict` se omitida). Gera backup preventivo `PRE_RESTORE`, valida `assertBackupMatchesTargetOrganization` e `SHA-256`, substitui atomicamente os dados da organização dentro de `TransactionPort.run` e grava `AuditEvent` (`backup.restored`). Retorna `200 OK` (`BackupRestoreResult`).
- **`GET /api/v1/organizations/:organizationId/demo/maintenance-events`:** delega a `BackupService.listDemoMaintenanceEvents` (`PERMISSION_CODES.DEMO_MAINTENANCE_VIEW`, permissão especial nunca herdada por `ADMIN`/`MANAGER` — Cenário 17; exige `isDemoOrganization === true`). Retorna `200 OK` (`readonly BackupMaintenanceEventSnapshot[]`).
- **`POST /api/v1/organizations/:organizationId/demo/restore`:** body `{ confirmedExplicitly?: boolean, reason? }`. Delega a `BackupService.restoreDemoOrganization` (`PERMISSION_CODES.DEMO_MAINTENANCE_RESTORE` + confirmação reforçada + `isDemoOrganization === true`). Gera backup preventivo `PRE_RESTORE`, restaura deterministicamente a baseline da organização demonstrativa em transação atômica preservando `maintenanceEvents` e grava novo `MaintenanceEvent` permanente (`RESET`) + `AuditEvent` (`demo.organization.restored`). Retorna `200 OK` (`BackupDemoRestoreResult`).

### 15.2 Lixeira Organizacional e por Projeto (`TrashService` — `DN-02`, Cenário 19)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **Escopo de entidades:** `PROJECT` | `TEAM` | `TASK` | `TASK_COMMENT` | `FEEDBACK_CATEGORY` | `FEEDBACK_CONTEST_REASON` (`deletedAt !== undefined`).
- **`GET /api/v1/organizations/:organizationId/trash`:** query params opcionais `entityTypes` (separados por vírgula ou repetidos), `projectId`, `searchText`. Delega a `TrashService.listTrashItems`, filtrando item-a-item por `PERMISSION_CODES.TRASH_VIEW` (`ADMIN` vê todos os itens da org; `MANAGER` vê somente itens vinculados a projetos em `managedProjectIds`; `MEMBER` avaliado item-a-item com `projectId`, `createdBy` e `policyConfig.allowMemberTrashAccess`) antes de filtrar/ordenar (`filterAndSortTrashItems`). Retorna `200 OK` (`readonly TrashItemSummary[]`).
- **`POST /api/v1/organizations/:organizationId/trash/:entityType/:entityId/restore`:** body opcional `{ reason? }`. Delega a `TrashService.restoreTrashItem` (`PERMISSION_CODES.TRASH_RESTORE`). Valida `assertCanRestoreTrashItem` (bloqueia com `409 Conflict` se não estiver excluído ou se pai `Team`/`Project`/`Task` estiver ausente, excluído ou arquivado — Cenário 19). Para `TASK`, delega integralmente a `TaskService.restoreTask` (realocação de coluna arquivada + regras WIP); para `TEAM`/`PROJECT`, restaura sem reativar `PermissionGrant`s previamente revogados; grava `AuditEvent` (`trash.item.restored`). Retorna `200 OK` (`RestoreTrashItemResult`).
- **`DELETE /api/v1/organizations/:organizationId/trash/:entityType/:entityId`:** body opcional `{ confirmedExplicitly?: boolean, reason? }` (ou query `?confirmedExplicitly=true&reason=...`). Delega a `TrashService.purgeTrashItem` (`PERMISSION_CODES.TRASH_DELETE_PERMANENTLY`, exclusivo `ADMIN` + confirmação reforçada). Bloqueia com `409 Conflict` via `assertCanPurgeTrashItem` se existirem dependentes ativos ou referências históricas (`Feedback`/`FeedbackContest`), executa exclusão física escopada por `organizationId` dentro de `TransactionPort.run` (limpando dependentes folha próprios e `attachmentBlobs`) e grava `AuditEvent` (`trash.item.purged`). Não existe expurgo automático em background. Retorna `200 OK` (`PurgeTrashItemResult`).

### 15.3 Configurações Unificadas da Organização (`SettingsService` — `DN-04`, `permission-matrix.md` §12)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **`GET /api/v1/organizations/:organizationId/settings/effective-policy`:** delega a `SettingsService.getEffectivePolicyConfig`, liberado para qualquer membro `ACTIVE` da organização (retorna `AuthorizationPolicyConfig` efetivo derivado via `toAuthorizationPolicyConfig` para `PermissionProvider` e páginas, sem escrita em `GET`). Retorna `200 OK` (`AuthorizationPolicyConfig`).
- **`GET /api/v1/organizations/:organizationId/settings`:** delega a `SettingsService.getOrganizationSettings` (`PERMISSION_CODES.ORGANIZATION_VIEW` ou `PERMISSION_CODES.ORGANIZATION_SETTINGS_MANAGE`). Retorna `200 OK` (`OrganizationSettings`).
- **`PATCH /api/v1/organizations/:organizationId/settings`:** body `{ calendar?, feedbackManifestationWindowMs?, feedbackContestWindowMs?, invitationExpiryDays?, pendingPermissionDefaults?, justification? }`. Delega a `SettingsService.updateOrganizationSettings` (`PERMISSION_CODES.ORGANIZATION_SETTINGS_MANAGE`, exclusivo `ADMIN`). Valida com `Zod` + `applyValidatedOrganizationSettingsUpdate` (preservando intactos `calibratableWeights` de `AnalyticsService` e `slaPoliciesByPriority` de `FeedbackService`), persiste com `AuditEvent` (`organization.settings.updated`) e publica evento pós-commit. Retorna `200 OK` (`OrganizationSettings`).

### 15.4 Onboarding por Perfil (`OnboardingService` — `DN-05`)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **Invariante de isolamento:** checklist adaptado ao papel organizacional atual (`ADMIN`, `MANAGER`, `MEMBER`) com estado persistido isoladamente por `(organizationId, actorUserId)` reutilizando `existing.id`.
- **`GET /api/v1/organizations/:organizationId/onboarding`:** delega a `OnboardingService.getOnboardingState` (membro `ACTIVE`). Retorna `200 OK` (`OnboardingStateView`).
- **`POST /api/v1/organizations/:organizationId/onboarding/steps/:stepId/complete`:** delega a `OnboardingService.completeStep`, validando aplicabilidade ao papel e publicando `onboarding.step.completed` pós-commit. Retorna `200 OK` (`OnboardingStateView`).
- **`POST /api/v1/organizations/:organizationId/onboarding/steps/:stepId/skip`:** delega a `OnboardingService.skipStep`, rejeitando com `409 Conflict` (`assertCanSkipOnboardingStep`) qualquer tentativa de pular etapa obrigatória (`required: true`). Retorna `200 OK` (`OnboardingStateView`).
- **`POST /api/v1/organizations/:organizationId/onboarding/dismiss`** e **`POST .../onboarding/reopen`:** delegam a `OnboardingService.dismissOnboarding` e `reopenOnboarding`. Retornam `200 OK` (`OnboardingStateView`).

### 15.5 Central de Ajuda Contextual Local (`HelpService` — `DN-05`)
- **Cabeçalhos comuns:** `x-actor-user-id`, `x-correlation-id`.
- **`GET /api/v1/organizations/:organizationId/help/catalog`:** query params opcionais `type` (`ARTICLE` | `TUTORIAL` | `FAQ`), `category`, `moduleKey`, `query` (ou `q`). Delega a `HelpService.searchCatalog` (membro `ACTIVE`), filtrando localmente o catálogo por chaves de i18n e pelo papel atual do ator na organização sem nenhuma chamada externa. Retorna `200 OK` (`readonly HelpEntry[]`).
- **`GET /api/v1/organizations/:organizationId/help/tips`:** query params `routePath` e opcional `moduleKey`. Delega a `HelpService.getContextualTips` (membro `ACTIVE`), retornando dicas contextuais aplicáveis ao papel e rota/módulo. Retorna `200 OK` (`readonly ContextualHelpTip[]`).

---

## 16. Catálogo de Endpoints da Fase 13 (Monitoramento Local, Logs Técnicos e Diagnóstico — `ADR-0017`)

Todos os endpoints abaixo delegam estritamente a `container.services.monitoring` (`MonitoringService`), persistindo exclusivamente no banco Dexie isolado **`pms_monitoring_db`** (`technicalLogs`, retenção TTL de **30 dias**, teto máximo de **2.000 registros** e degradação não-destrutiva para `MEMORY_FALLBACK` em `QuotaExceededError`, mantendo `PmsDatabase` `v2` de `51` stores 100% intocado — `DN-02`). Todas as rotas organizacionais exigem `assertActiveOrganizationMembership` e **`PERMISSION_CODES.ORGANIZATION_SETTINGS_MANAGE`** (exclusivo `ADMIN` — `DN-03`), com isolamento rigoroso por `organizationScopeKey` (`organizationId` ou `__GLOBAL__` pré-login — `DN-04`) e redação obrigatória de dados sensíveis via `redactSensitiveData` (`DN-06`).

### 16.1 Diagnóstico, Logs Técnicos, Expurgo e Exportação (`MonitoringService`)
- **Cabeçalhos comuns (rotas organizacionais):** `x-actor-user-id`, `x-correlation-id`.
- **`GET /api/v1/organizations/:organizationId/monitoring/diagnostics`:** delega a `MonitoringService.getDiagnosticsSnapshot` (`ORGANIZATION_SETTINGS_MANAGE`, `ADMIN` ativo). Retorna `200 OK` (`MonitoringDiagnosticsSnapshot` com `appVersion`, `environment`, `databaseName: 'pms_monitoring_db'`, `schemaVersion: 2`, `isOnline`, `pwaSupported`, `serviceWorkerStatus`, `mswActive`, `persistenceMode`, `storageEstimate`, `totalLogsInScope`, `globalLogsCount`, `retentionDays: 30`, `maxRecords: 2000`, `capturedAt`).
- **`GET /api/v1/organizations/:organizationId/monitoring/logs`:** query params opcionais `level` (`INFO` | `WARN` | `ERROR` | `FATAL`), `source` (`LOGGER` | `ERROR_BOUNDARY` | `WINDOW_ERROR` | `UNHANDLED_REJECTION` | `PERSISTENCE` | `NETWORK` | `PWA`), `searchText` (ou `search` / `q`), `includeGlobalScope` (`true` | `false`, padrão `false` — quando `true` inclui apenas registros pré-login `__GLOBAL__` sem nunca expor outras organizações), `fromOccurredAt` (ou `start`), `toOccurredAt` (ou `end`), `page` (padrão `1`) e `pageSize` (padrão `20`, máximo `100`). Delega a `MonitoringService.listTechnicalLogs`. Retorna `200 OK` (`PaginatedResult<TechnicalLogEntry>`).
- **`POST /api/v1/organizations/:organizationId/monitoring/logs/purge-expired`:** body opcional `{ purgeOrganizationScope?: boolean, includeGlobalScope?: boolean }`. Delega a `MonitoringService.purgeExpiredLogs` (`ORGANIZATION_SETTINGS_MANAGE`), removendo registros com `expiresAt <= now` (e opcionalmente o escopo da organização ou `__GLOBAL__`) e gravando `AuditEvent` administrativo (`category: 'SYSTEM'`, `eventType: 'monitoring.logs.purged'`). Retorna `200 OK` (`PurgeMonitoringLogsResult`).
- **`GET /api/v1/organizations/:organizationId/monitoring/export`:** query params opcionais `includeGlobalScope`, `level`, `source`, `searchText`, `fromOccurredAt`, `toOccurredAt`. Delega a `MonitoringService.exportDiagnosticsJson` (`ORGANIZATION_SETTINGS_MANAGE`), gerando `TechnicalLogExportEnvelope` determinístico (`formatVersion: '1.0.0'`) com todos os logs já redigidos do escopo + `MonitoringDiagnosticsSnapshot` e gravando `AuditEvent` (`category: 'EXPORT'`, `eventType: 'monitoring.diagnostics.exported'`) antes da resposta. Retorna `200 OK` (`TechnicalLogExportEnvelope`).
- **`POST /api/v1/monitoring/client-logs`:** cabeçalho obrigatório `x-correlation-id` (auto-gerado se omitido) e cabeçalho opcional `x-organization-id`. Body `{ organizationId?: string | null, level, source, message, occurredAt?, routePath?, errorName?, stackSummary?, context? }`. Delega a `MonitoringService.recordTechnicalLog`, aplicando validação Zod, redação (`redactSensitiveData`), truncamento seguro (`truncateSafeText`), TTL `+30 dias`, resolução de `organizationScopeKey` (`organizationId` ou `'__GLOBAL__'`), `trimOverflow(2000)` e degradação silenciosa para `MEMORY_FALLBACK` em `QuotaExceededError`. Retorna `201 Created` (`TechnicalLogEntry`).
