# Project Management System (PMS)

Protótipo funcional frontend multi-organização para gestão de projetos, equipes e tarefas orientado a Kanban, com Modo Foco, identificação de gargalos, Analytics, feedbacks com SLA/contestações, relatórios, notificações, auditoria, busca global, lixeira, backups locais com SHA-256, PWA instalável e diagnóstico técnico (`/monitoring`).

- **Versão atual:** `1.0.0` ([`CHANGELOG.md`](CHANGELOG.md))
- **Repositório:** [https://github.com/cassiano-souza-jdk/PMS-PW-III](https://github.com/cassiano-souza-jdk/PMS-PW-III)
- **Idioma inicial:** Português brasileiro (`pt-BR`)
- **Licença:** MIT (`LICENSE`)
- **Documentação normativa completa:** [`PMS_Documentacao/INDEX.md`](PMS_Documentacao/INDEX.md) e [`PMS_Documentacao/README.md`](PMS_Documentacao/README.md)

---

## Limitações Explícitas do Protótipo

O PMS é um **protótipo funcional frontend local** que executa persistência no navegador via IndexedDB (Dexie) e simulação de transporte HTTP com MSW v2:

- **Não** possui backend real, banco de dados remoto ou autenticação/autorização validada em servidor.
- **Não** oferece sincronização entre dispositivos, envio real de e-mails ou armazenamento remoto de anexos/arquivos.
- **Não** protege os bancos locais (`pms_local_db` e `pms_monitoring_db`) contra inspeção ou alteração direta via DevTools do navegador pelo próprio usuário local.
- **Não** armazena segredos em código cliente nem em variáveis públicas `VITE_*` (`src/shared/config/env.ts` rejeita chaves sensíveis na inicialização).
- **Evolução futura para produção real:** exige backend dedicado para identidade e autorização server-side, controle organizacional de acesso, sessões seguras (cookies `HttpOnly`/`Secure`/`SameSite`), persistência remota, rate limiting, validação de arquivos e ingestão centralizada de logs.

Detalhes completos em [`PMS_Documentacao/SECURITY.md`](PMS_Documentacao/SECURITY.md), [`PMS_Documentacao/PRD.md`](PMS_Documentacao/PRD.md) e [`PMS_Documentacao/ADR/ADR-0018-release-homologation-and-deployment-architecture.md`](PMS_Documentacao/ADR/ADR-0018-release-homologation-and-deployment-architecture.md).

---

## Visão Geral e Módulos (`26` módulos em `src/modules/`)

Toda a lógica de domínio e aplicação está organizada em **26 módulos isolados** em `src/modules/` com dependências acíclicas (DAG):

| Módulo | Responsabilidade Principal |
|---|---|
| `analytics` | Métricas de entrega (`Lead Time`, `Cycle Time`, `Throughput`), dashboards personalizáveis e calibração de pesos |
| `audit` | Trilha de auditoria organizacional/por projeto e exportação (`JSON`, `CSV`, `PDF`) com redação defensiva |
| `authentication` | Registro, login local, sessões locais (`UserSession`), recuperação simulada e logout |
| `authorization` | Motor RBAC + ABAC folha absoluta do DAG (`PermissionGrant`, `ExplicitDenyRule`, escopos e políticas) |
| `backups` | Snapshots escopados por organização com integridade `SHA-256`, importação com rollback atômico e reset demo |
| `bottlenecks` | Carga de trabalho (0–100), detecção dos 5 indicadores de gargalo e visibilidade *Default Deny* |
| `demo` | Seed idempotente da organização demonstrativa e perfis `ADMIN`, `MANAGER` e `MEMBER` |
| `dependencies` | Grafo acíclico de dependências entre tarefas com bloqueio de ciclos e isolamento de escopo |
| `feedback` | Feedbacks, SLA (`CONTINUOUS`/`BUSINESS_HOURS`), notas internas, contestações e reabertura excepcional |
| `focus` | Modo Foco individual (`AUTO`/`MANUAL`), pinagem/ocultação de tarefas e cálculo de compatibilidade |
| `help` | Central de ajuda contextual local por rota, módulo e papel do usuário |
| `impediments` | Registro, severidade, categorização e resolução de impedimentos com impacto no estado da tarefa |
| `invitations` | Convites nominais por e-mail com expiração configurável, pré-visualização segura, aceite e revogação |
| `kanban` | Quadros, colunas com papel (`INITIAL`/`OPERATIONAL`/`FINAL`), limites WIP e movimentação de cartões |
| `monitoring` | Banco técnico isolado `pms_monitoring_db` (TTL 30 dias), captura de falhas, scrubbing de segredos e painel `/monitoring` |
| `notifications` | Notificações in-app por titularidade estrita, preferências e revalidação de acesso ao abrir |
| `onboarding` | Checklist interativo de integração adaptado ao perfil (`ADMIN`, `MANAGER`, `MEMBER`) |
| `organizations` | Criação, atualização, associação de membros, papéis organizacionais e saída de organização |
| `projects` | Ciclo de vida de projetos, participantes, transferência entre equipes, arquivamento e exportação |
| `reports` | Catálogo fechado de 4 relatórios com paridade prévia ↔ exportação (`JSON`, `CSV`, `PDF`, `XLSX`) |
| `search` | Busca global cross-entity lazy com filtragem item-a-item por permissão real antes de pontuar |
| `settings` | Configurações unificadas da organização, calendário de trabalho e políticas padrão de permissão |
| `tasks` | Tarefas, subtarefas de 1 nível, comentários, anexos binários, etiquetas e histórico de prazos |
| `teams` | Equipes organizacionais, gestores, associação de membros e arquivamento/exclusão |
| `trash` | Lixeira organizacional/por projeto com restauração validada e expurgo físico com integridade referencial |
| `users` | Perfil de usuário local, atualização cadastral e projeção sanitizada de identidade |

---

## Stack e Arquitetura

- **Arquitetura:** Modular híbrida em camadas (`Presentation -> Application -> Domain`; `Infrastructure` implementa portas via composição em `src/app/composition/`) com grafo acíclico (DAG) validado por `eslint-plugin-boundaries` e testes de fronteira — [`ADR-0001`](PMS_Documentacao/ADR/ADR-0001-modular-layered-architecture.md) e [`ADR-0005`](PMS_Documentacao/ADR/ADR-0005-workspace-layout-governance-and-boundaries.md).
- **Frontend & UI:** React `18.3.1`, TypeScript `5.7`, Vite `6.4`, Tailwind CSS `3.4`, `shadcn/ui`, Tabler Icons (`@tabler/icons-react`), React Router `7`, `react-intl`, React Hook Form + Zod, `@dnd-kit` e Recharts.
- **Persistência e API Simulada:** Dexie `4` sobre IndexedDB (`pms_local_db` Schema `v2` com `51` stores + banco isolado `pms_monitoring_db` para logs técnicos de 30 dias) e MSW `2` (`mockServiceWorker.js` com catálogos `§1–§16` em [`api-endpoints.md`](PMS_Documentacao/docs/contracts/api-endpoints.md)) — [`ADR-0002`](PMS_Documentacao/ADR/ADR-0002-indexeddb-dexie.md), [`ADR-0003`](PMS_Documentacao/ADR/ADR-0003-msw-api-simulation.md) e [`ADR-0017`](PMS_Documentacao/ADR/ADR-0017-pwa-monitoring-accessibility-and-optimizations-architecture.md).
- **PWA e Otimização:** `vite-plugin-pwa` (Workbox `generateSW`, `registerType: 'prompt'`, exclusão mútua com MSW v2 via `BYPASSED_MSW` e `globIgnores: ['**/mockServiceWorker.js']`), `manualChunks` acíclico em [`vite.config.ts`](vite.config.ts) (`index-*.js < 115 kB`) e *lazy loading* de rotas e modais.
- **Qualidade, Acessibilidade e Testes:** ESLint `9` (flat config + `eslint-plugin-boundaries` + `eslint-plugin-jsx-a11y`), Prettier, Vitest + React Testing Library + `vitest-axe` (WCAG 2.2 AA) + `fake-indexeddb`, e Playwright Chromium para E2E — [`ADR-0004`](PMS_Documentacao/ADR/ADR-0004-frontend-stack-versions-and-tooling.md).

---

## Requisitos de Ambiente e Scripts

- **Node.js:** `>=20.19.0` (pipeline CI configurado em Node `22.x`)
- **Gerenciador único:** `pnpm` `>=9.0.0` (`pnpm@9.15.4`, com `pnpm-lock.yaml` versionado)

> **Nota para Windows PowerShell:** caso a `ExecutionPolicy` bloqueie o script `pnpm.ps1`, execute sempre `pnpm.cmd` no lugar de `pnpm` sem alterar políticas de segurança do sistema operacional.

### Instalação e Scripts de `package.json` (`12` scripts)

Instale as dependências de forma determinística com `pnpm install --frozen-lockfile` (ou `pnpm.cmd install --frozen-lockfile` no Windows).

| Comando (`pnpm` / `pnpm.cmd`) | Finalidade |
|---|---|
| `pnpm dev` | Inicia o servidor de desenvolvimento Vite |
| `pnpm build` | Executa checagem TypeScript (`tsc -b`) e gera o bundle de produção + PWA em `dist/` |
| `pnpm preview` | Serve localmente o build de produção `dist/` para validação |
| `pnpm typecheck` | Verificação TypeScript estrita (`tsc -b --noEmit`) sem emitir arquivos |
| `pnpm lint` | Executa ESLint (`eslint .`) incluindo `jsx-a11y`, fronteiras e detecção de ciclos |
| `pnpm lint:fix` | Executa ESLint com correção automática (`eslint . --fix`) |
| `pnpm format` | Formata o repositório com Prettier (`prettier --write .`) |
| `pnpm format:check` | Verifica formatação Prettier sem alterar arquivos (`prettier --check .`) |
| `pnpm test` | Executa toda a suíte Vitest (`vitest run`: domínio, integração, MSW, apresentação e a11y) |
| `pnpm test:watch` | Executa Vitest em modo interativo (`vitest`) |
| `pnpm test:coverage` | Executa Vitest com relatório de cobertura v8 (`vitest run --coverage`) |
| `pnpm test:e2e` | Executa testes ponta a ponta em Playwright Chromium (`playwright test`) |

---

## Variáveis de Ambiente Públicas (`VITE_*`)

Consulte o template oficial em [`.env.example`](.env.example). Todas as variáveis são validadas em runtime por Zod em [`src/shared/config/env.ts`](src/shared/config/env.ts).

| Variável | Valores Aceitos | Padrão (`.env.example`) | Finalidade |
|---|---|---|---|
| `VITE_APP_NAME` | String não vazia | `"PMS — Project Management System"` | Nome de exibição da aplicação |
| `VITE_APP_ENV` | `development` \| `test` \| `staging` \| `production` | `development` | Ambiente de execução exibido em diagnósticos |
| `VITE_APP_VERSION` | SemVer (string não vazia) | `1.0.0` | Versão da release exibida na interface e logs técnicos |
| `VITE_LOG_LEVEL` | `debug` \| `info` \| `warn` \| `error` | `info` | Nível mínimo de emissão de logs estruturados |
| `VITE_ENABLE_DEMO_MODE` | `true` \| `false` | `true` | Habilita/oculta os fluxos de organização e perfis demo |

> **Alerta de Segurança (`SECURITY.md`):** toda variável `VITE_*` é embutida estaticamente no bundle JavaScript público enviado ao navegador. **É estritamente proibido** colocar senhas, tokens, chaves de API, chaves privadas ou credenciais em variáveis `VITE_*`. O validador `parseEnv` (`src/shared/config/env.ts`) bloqueia a inicialização caso detecte padrões proibidos (`SECRET`, `PASSWORD`, `PASSWD`, `TOKEN`, `PRIVATE_KEY`, `API_KEY`, `CREDENTIAL`, `AUTH_KEY`, `ACCESS_KEY`).

---

## Runbook de Publicação na Vercel

A publicação remota na Vercel é executada manualmente pelo operador com credenciais da conta/projeto na plataforma, complementando a homologação local e de CI (`ADR-0018`, `DN-06`).

### 1. Configuração do Projeto na Vercel

- **Framework Preset:** `Vite`
- **Node.js Version:** `22.x` (`>=20.19.0`)
- **Install Command:** `pnpm install --frozen-lockfile`
- **Build Command:** `pnpm build`
- **Output Directory:** `dist`

### 2. Variáveis de Ambiente Recomendadas na Vercel (Production / Preview)

| Variável | Valor Recomendado | Observação |
|---|---|---|
| `VITE_APP_NAME` | `PMS — Project Management System` | Nome público da aplicação |
| `VITE_APP_ENV` | `production` (ou `staging` em Preview) | Identificação de ambiente em `/monitoring` |
| `VITE_APP_VERSION` | `1.0.0` | Alinhado a `package.json` e `CHANGELOG.md` |
| `VITE_LOG_LEVEL` | `warn` | Reduz verbosidade de console/telemetria em produção |
| `VITE_ENABLE_DEMO_MODE` | `true` (se protótipo público) | Defina `false` caso deseje desabilitar o acesso demo |

### 3. Comportamento de Segurança, Cache e Roteamento (`vercel.json`)

O arquivo [`vercel.json`](vercel.json) já está configurado para hospedagem estática segura de SPA + PWA:

- **Cabeçalhos globais (`/(.*)`):**
  - `Content-Security-Policy`: política restritiva `'self'` (`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`).
  - `Strict-Transport-Security`: `max-age=31536000; includeSubDomains`.
  - `X-Frame-Options`: `DENY`.
  - `X-Content-Type-Options`: `nosniff`.
  - `Referrer-Policy`: `strict-origin-when-cross-origin`.
  - `Permissions-Policy`: `camera=(), microphone=(), geolocation=()`.
- **Política de `Cache-Control`:**
  - `/sw.js`, `/manifest.webmanifest` e `/index.html`: `public, max-age=0, must-revalidate` (garante detecção imediata de atualizações do Service Worker e novos chunks sem cache obsoleto).
  - `/assets/(.*)`: `public, max-age=31536000, immutable` (cache de longo prazo para arquivos versionados por hash do Vite/Rollup).
- **Rewrite SPA (`"rewrites"`):**
  - `"/(.*)" -> "/index.html"`, respeitando a precedência automática da fase *filesystem* da Vercel para servir arquivos estáticos reais (`/sw.js`, `/manifest.webmanifest`, `/icons/*`, `/assets/*`) antes do fallback para `index.html`.

---

## Checklist de Smoke Test Pós-Deploy (Execução Manual na URL Publicada)

Após concluir o deploy na Vercel, execute as verificações abaixo diretamente contra a URL publicada (`https://<seu-dominio-vercel>`):

1. **Verificação HTTP, `Content-Type` e Cabeçalhos:**
   - Confirme status `200 OK` e cabeçalhos `Content-Security-Policy`, `Strict-Transport-Security` e `Cache-Control` nos endpoints:
     - `/` (`text/html`)
     - `/sw.js` (`application/javascript`, `Cache-Control: public, max-age=0, must-revalidate`)
     - `/manifest.webmanifest` (`application/manifest+json`, `Cache-Control: public, max-age=0, must-revalidate`)
     - `/icons/pms-icon-192.png` (`image/png`)
     - `/assets/<chunk>.js` (`application/javascript`, `Cache-Control: public, max-age=31536000, immutable`)
2. **Service Worker e Ausência de MSW no Browser:**
   - Em *DevTools -> Application -> Service Workers*, confirme o registro ativo de `/sw.js` e certifique-se de que `mockServiceWorker.js` **não** está registrado no navegador publicado.
   - Verifique que o manifesto PWA é reconhecido sem erros de ícone ou CSP no console.
3. **Navegação Direta em Rotas Profundas (Rewrite SPA):**
   - Abra diretamente no navegador (ou recarregue com `F5`) rotas profundas como `/projects` e `/monitoring` e confirme resposta HTTP `200` com renderização correta da aplicação (sem 404 da Vercel).
4. **Fluxos Demo, Segregação de `/monitoring` e Persistência Local:**
   - Acesse `/demo` e autentique-se nos perfis `ADMIN`, `MANAGER` e `MEMBER`.
   - Confirme que `/monitoring` é acessível ao perfil `ADMIN` e bloqueado para `MEMBER` (`Acesso negado`).
   - Simule modo offline em *DevTools -> Network -> Offline*, confirme a exibição do banner offline sem perda de estado em `pms_local_db` / `pms_monitoring_db` após recarregar a página.
5. **Exportação Redigida e Console Limpo:**
   - Em `/monitoring` (perfil `ADMIN`), execute a exportação JSON de diagnóstico e confirme que eventuais strings com tokens/credenciais aparecem redigidas (`[REDACTED]`), sem `console.error`, violações de CSP ou falhas não tratadas.

---

## Estrutura do Repositório

- `PMS_Documentacao/` — fonte normativa canônica (PRD, Arquitetura, Domínio, Permissões, Contratos, Fases e ADRs em `PMS_Documentacao/ADR/`).
- `reports/` — relatórios operacionais de fase, evidências de testes e homologação.
- `src/app/` — bootstrap, raiz de composição, layout, PWA controller, providers, rotas e estilos globais.
- `src/modules/` — **26** módulos de negócio isolados em camadas (`domain/`, `application/`, `infrastructure/`, `presentation/`).
- `src/shared/` — abstrações transversais segmentadas por pureza (`kernel/`, `errors/`, `config/`, `logging/`, `i18n/`, `persistence/`, `ui/`).
- `e2e/` — testes ponta a ponta Playwright Chromium.
- `.agents/agents/` — definições dos agentes especializados.
