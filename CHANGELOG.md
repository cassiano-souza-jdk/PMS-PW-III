# Changelog

Todas as alterações notáveis deste projeto são documentadas neste arquivo.

O formato é baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/), e este projeto adere ao [Versionamento Semântico (SemVer)](https://semver.org/lang/pt-BR/).

## [1.0.0] - 2026-12-02

### Adicionado

- **Fundação Modular em Camadas e Governança DAG (`Fases 01–02`, `ADR-0001`–`ADR-0006`):**
  - Arquitetura modular em camadas (`Presentation -> Application -> Domain`; `Infrastructure` implementando portas por composição em `src/app/composition/`) abrangendo **26 módulos** em `src/modules/`: `analytics`, `audit`, `authentication`, `authorization`, `backups`, `bottlenecks`, `demo`, `dependencies`, `feedback`, `focus`, `help`, `impediments`, `invitations`, `kanban`, `monitoring`, `notifications`, `onboarding`, `organizations`, `projects`, `reports`, `search`, `settings`, `tasks`, `teams`, `trash` e `users`.
  - Fronteiras e grafo acíclico (DAG) blindados por `eslint-plugin-boundaries` (`eslint.config.js`) e testes automatizados de fronteiras arquiteturais (`Domain` 100% livre de React, Dexie e MSW; camada de UI sem acesso direto a Dexie).
  - Núcleo compartilhado (`src/shared/`) segmentado por pureza (`kernel/`, `errors/`, `config/`, `logging/`, `i18n/`, `persistence/`, `ui/`) com internacionalização `pt-BR` via `react-intl`, validação estrita de variáveis públicas `VITE_*` (`src/shared/config/env.ts`) e zero segredos no cliente.
- **Motor de Autorização RBAC + ABAC (`authorization`, `ADR-0006`–`ADR-0009`):**
  - Módulo `authorization` isolado como folha absoluta do DAG, combinando papéis organizacionais (`ADMIN`, `MANAGER`, `MEMBER`), escopos (`ORGANIZATION`, `TEAM`, `PROJECT`, `RESOURCE`), regras baseadas em atributos (ABAC), concessões temporárias (`PermissionGrant`) e negações explícitas (_Deny Overrides_) com auditoria de decisões negadas.
- **Persistência IndexedDB (Dexie `4`) e Simulação HTTP (MSW `2`) (`Fases 03–13`, `ADR-0002`, `ADR-0003`, `ADR-0007`, `ADR-0017`):**
  - Banco principal `pms_local_db` (Schema `v2` com **51 stores**) e banco técnico isolado `pms_monitoring_db` com retenção TTL de **30 dias**, limite de **2.000 registros** e fallback não destrutivo (`MEMORY_FALLBACK`) em `QuotaExceededError`.
  - Contratos HTTP simulados completos com MSW v2 (`/api/v1/*`, catálogos **§1–§16** em `PMS_Documentacao/docs/contracts/api-endpoints.md`), garantindo persistência transacional confirmada antes da resposta HTTP, propagação de `x-correlation-id` e autorização real em todos os casos de uso.
- **Fluxos Operacionais, Colaborativos e Analíticos (`Fases 04–12`, `ADR-0008`–`ADR-0016`):**
  - **Identidade e Multi-Organização:** registro/login local (`LocalCredential` com SHA-256 + salt), sessões locais (`UserSession`), modo demonstração (`ADMIN`, `MANAGER`, `MEMBER`), troca de organização ativa, convites nominais com expiração/revogação e gestão de equipes.
  - **Projetos, Kanban e Execução:** gestão de projetos (criação, arquivamento, transferência entre equipes, exportação sanitizada), quadro Kanban com arrastar e soltar (`@dnd-kit`), limites de WIP configuráveis com justificativa de exceção, tarefas, subtarefas de 1 nível, comentários, anexos binários com validação de MIME e cota, etiquetas, dependências acíclicas e impedimentos.
  - **Modo Foco, Carga e Gargalos:** ranqueamento individual no Modo Foco (`AUTO`/`MANUAL`), score ponderado de carga de trabalho (0–100), detecção dos 5 indicadores de gargalo (`WIP`, `INACTIVITY`, `OVERDUE`, `IMPEDIMENTS`, `OVERLOAD`) e proteção _Default Deny_ para produtividade individual de terceiros.
  - **Feedbacks, SLA e Contestações:** ciclos imutáveis, snapshots de SLA por prioridade e calendário (`CONTINUOUS`/`BUSINESS_HOURS`), pausas em `WAITING_INFO`, notas e anexos internos segregados, contestações com delegação de parecer, decisão administrativa e reabertura excepcional.
  - **Analytics, Relatórios e Governança:** dashboards personalizáveis (`PERSONAL`/`PROJECT`/`ORGANIZATION`), calibração de pesos, catálogo de relatórios com paridade prévia/exportação (`JSON`, `CSV`, `PDF` 1.4 e `XLSX` com sanitização contra Formula Injection), notificações in-app com revalidação de acesso ao abrir, trilha e exportação de auditoria e busca global cross-entity com carregamento _lazy_.
  - **Continuidade e Autoatendimento:** backups organizacionais com integridade `SHA-256`, importação/restauração com backup preventivo `PRE_RESTORE` e rollback atômico, restauração da organização demo, lixeira com integridade referencial e confirmação reforçada (`'EXCLUIR'`), configurações unificadas da organização, onboarding por perfil e central de ajuda contextual local.
- **PWA, Monitoramento, Acessibilidade e Otimização (`Fase 13`, `ADR-0017`):**
  - PWA instalável com `vite-plugin-pwa` (`sw.js`, `manifest.webmanifest`, ícones `192x192`, `512x512` e SVG), registro `'self'` compatível com CSP, fluxo de atualização por confirmação (_prompt_) sem descartar rascunhos ou Modo Foco e exclusão mútua com MSW v2 (`BYPASSED_MSW`).
  - Módulo `/monitoring` restrito a `ADMIN` (`ORGANIZATION_SETTINGS_MANAGE`) com captura de erros globais (`RuntimeErrorListener`, `ErrorBoundary`), scrubbing de segredos em runtime e exportação JSON redigida.
  - Conformidade WCAG 2.2 AA auditada com `vitest-axe`, alvos táteis `min-h-[44px]` e suporte a `prefers-reduced-motion`.
  - Particionamento de bundle (`manualChunks`) mantendo o entrypoint `index-*.js` abaixo de **115 kB** (`109.24 kB` na homologação da Fase 13, `0` avisos `> 500 kB` e `0` chunks circulares) e _lazy loading_ de rotas e modais pesados.
- **Homologação e Preparação para Publicação `1.0.0` (`Fase 14`, `ADR-0018`):**
  - Versionamento SemVer `1.0.0` sincronizado em `package.json`, `.env.example` e `src/shared/config/env.ts`.
  - Endurecimento residual no módulo `monitoring` com centralização de `sanitizeInlineSecrets` no domínio e aplicação em `MonitoringService`.
  - Hardening de `vercel.json` com `Content-Security-Policy` `'self'`, `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, políticas explícitas de `Cache-Control` (`/sw.js`, `/manifest.webmanifest`, `/index.html` com `max-age=0, must-revalidate`; `/assets/*` com `immutable`) e rewrite SPA `"/(.*)" -> "/index.html"`.
  - Verificação automatizada no CI (`.github/workflows/ci.yml`) garantindo emissão não vazia de `dist/index.html`, `dist/sw.js`, `dist/manifest.webmanifest` e ícones PWA obrigatórios.
  - Runbook de publicação na Vercel e checklist de smoke test pós-deploy documentados no `README.md`.
