# ADR-0018 --- Arquitetura de Homologação, Release e Publicação (v1.0.0)

- **Status:** Aceita
- **Data:** 2026-12-02
- **Fase:** 14 — Homologação e publicação
- **Responsáveis:** Arquiteto de Software (redação) / PMS Orchestrator (aprovação)
- **Referências normativas:** `PRD.md`, `SECURITY.md`, `PHASES.md`, `ARCHITECTURE.md`, `TESTING.md`, `DEFINITION-OF-DONE.md`, `ADR-0001..0017`, `docs/testing/critical-scenarios.md`, `reports/fase-13-evidencias.md` (§6).

---

## Contexto

Com a aprovação unânime da Fase 13 (`ADR-0017`, `reports/fase-13-evidencias.md`), o PMS concluiu todas as capacidades funcionais e transversais previstas no `PRD.md` e em `PHASES.md` (`Fases 01..13`), operando sobre o Schema Dexie `v2` (`51` stores em `pms_local_db`), banco de telemetria técnica isolado `pms_monitoring_db` (TTL de 30 dias), camada RBAC + ABAC em `src/modules/authorization/**`, PWA via `vite-plugin-pwa` (`sw.js`, `manifest.webmanifest`, ícones em `public/icons/`), build otimizado com `manualChunks` (`0` avisos `> 500 kB`, `0` ciclos) e pipeline CI no GitHub Actions.

A **Fase 14 — Homologação e publicação** consolida o pacote de entrega da versão **`1.0.0`** do protótipo frontend local e formaliza a preparação para publicação estática na Vercel, exigindo decisões arquiteturais explícitas para:

1. **Versionamento SemVer `1.0.0`:** sincronizar a versão de release entre manifesto de pacote, variáveis públicas de ambiente e validação em runtime (`src/shared/config/env.ts`).
2. **Hardening de cabeçalhos HTTP de segurança e política de cache estático em `vercel.json`:** adicionar HSTS (`Strict-Transport-Security`) e políticas explícitas de `Cache-Control` para entrypoints PWA/SPA não versionados (`/sw.js`, `/manifest.webmanifest`, `/index.html`) versus assets imutáveis com hash em `/assets/(.*)`, preservando integralmente a CSP `'self'` e o rewrite SPA `"/(.*)" -> "/index.html"`.
3. **Endurecimento residual de segurança (`[BAIXO]` #1 da Fase 13):** centralizar `sanitizeInlineSecrets` no domínio de `monitoring` e aplicá-lo diretamente em `MonitoringService` como defesa em profundidade.
4. **Automação de verificação dos artefatos PWA no CI e documentação de release:** validar no pipeline de CI a emissão não vazia dos artefatos PWA obrigatórios em `dist/` e consolidar `CHANGELOG.md`, `README.md`, runbook de deploy na Vercel e checklist de smoke test.
5. **Fronteira explícita entre homologação local automatizada e publicação remota manual:** delimitar com transparência o escopo verificável localmente (8 checks, matriz dos 16 cenários críticos + Cenários 17–19, 3 gates independentes) frente às etapas que dependem de credenciais/CLI da Vercel e URL pública remota.

As invariantes estruturais estabelecidas nas fases anteriores permanecem invioláveis: **nenhuma alteração** em `src/shared/persistence/pms-database.ts` (Schema Dexie `v2`, `51` stores), **nenhuma alteração** em `src/modules/authorization/**` e **nenhuma alteração** em `src/shared/logging/**`.

---

## Decisão

Ficam formalmente aprovadas as seis decisões normativas (`DN-01`..`DN-06`) da Fase 14:

1. **`DN-01` — Política SemVer `1.0.0` Sincronizada:**
   - Adota-se a versão **`1.0.0`** para o marco de homologação e publicação do PMS, mantendo consistência única entre:
     - `package.json` (`"version": "1.0.0"`, preservando integralmente dependências, scripts e `pnpm-lock.yaml`);
     - `.env.example` (`VITE_APP_VERSION=1.0.0`);
     - `src/shared/config/env.ts` (`VITE_APP_VERSION: z.string().trim().min(1).default('1.0.0')`);
     - `src/shared/config/env.test.ts` (asserção do valor padrão `VITE_APP_VERSION: '1.0.0'`).

2. **`DN-02` — Registro do `ADR-0018` e Indexação em `PMS_Documentacao/INDEX.md`:**
   - Este documento (`ADR/ADR-0018-release-homologation-and-deployment-architecture.md`) é registrado como decisão arquitetural aceita da Fase 14 e indexado em `PMS_Documentacao/INDEX.md`, atualizando a contagem canônica para **`46` arquivos Markdown**.

3. **`DN-03` — Hardening de Cabeçalhos de Segurança e Cache em `vercel.json`:**
   - Preserva-se integralmente o bloco global `"source": "/(.*)"` com `Content-Security-Policy` (`'self'`, `script-src 'self'`, `worker-src 'self'`, `manifest-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY` e `Permissions-Policy: camera=(), microphone=(), geolocation=()`.
   - Adiciona-se ao bloco `"source": "/(.*)"` o cabeçalho:
     - `Strict-Transport-Security: max-age=31536000; includeSubDomains`
   - Adicionam-se blocos específicos de `Cache-Control` em `"headers"`:
     - `"source": "/sw.js"` → `Cache-Control: public, max-age=0, must-revalidate` (garante detecção imediata de novas versões do Service Worker, evitando servir worker antigo em cache HTTP);
     - `"source": "/manifest.webmanifest"` → `Cache-Control: public, max-age=0, must-revalidate`;
     - `"source": "/index.html"` → `Cache-Control: public, max-age=0, must-revalidate` (evita referência obsoleta a chunks com hash após novo deploy);
     - `"source": "/assets/(.*)"` → `Cache-Control: public, max-age=31536000, immutable` (aproveita cache de longo prazo seguro pelos hashes de conteúdo gerados pelo Vite/Rollup).
   - Preserva-se `"rewrites": [{ "source": "/(.*)", "destination": "/index.html" }]`, apoiando-se na precedência automática da fase *filesystem* da plataforma Vercel para servir arquivos estáticos existentes (`/sw.js`, `/manifest.webmanifest`, `/icons/*`, `/assets/*`) antes do fallback SPA.

4. **`DN-04` — Inclusão do Item `[BAIXO]` #1 da Fase 13 (`sanitizeInlineSecrets`):**
   - Centraliza-se o helper `sanitizeInlineSecrets` na camada de domínio do módulo `monitoring` (`src/modules/monitoring/domain/`), eliminando duplicação entre emissores de runtime e aplicando-o diretamente em `MonitoringService` (`recordTechnicalLog` e sanitização de saída) como defesa em profundidade para chamadas diretas ao serviço e ao contrato `POST /api/v1/monitoring/client-logs`.
   - Mantém-se intacta a pureza de `src/shared/logging/**` e o isolamento DAG de `monitoring`.

5. **`DN-05` — Documentação Final de Release e Verificação de Artefatos PWA no CI:**
   - No workflow `.github/workflows/ci.yml` (job `quality`, imediatamente após `Build production bundle` e antes de `Upload build artifact`), adiciona-se o step `Verify PWA and release build artifacts` validando que `dist/index.html`, `dist/sw.js`, `dist/manifest.webmanifest`, `dist/icons/pms-icon-192.png` e `dist/icons/pms-icon-512.png` existem e não estão vazios (`test -s`).
   - A documentação final de release (`CHANGELOG.md`, `README.md` com runbook de deploy na Vercel e checklist de smoke test) consolida o pacote da versão `1.0.0` em onda dedicada (`F14-T03`), sem antecipar alterações fora de escopo nas ondas anteriores.

6. **`DN-06` — Fronteira Explícita entre Homologação Automatizada Local e Deploy Manual na Vercel:**
   - **Escopo homologado localmente e em CI:** validação completa da matriz dos **16 cenários críticos** (`docs/testing/critical-scenarios.md`) acrescida dos **Cenários 17–19** da Fase 14, execução integral dos **8 checks obrigatórios** (`typecheck`, `lint`, `format:check`, `test`, `test:coverage`, `build`, `test:e2e`, `git status`) e aprovação unânime dos **3 gates independentes** (Segurança, Arquitetura e Revisor Independente).
   - **Escopo manual pós-homologação (fora da automação local):** publicação efetiva na plataforma Vercel e smoke test na URL pública de produção, devido à ausência de credenciais/tokens e CLI Vercel autenticada no ambiente local de desenvolvimento, devendo seguir o runbook e checklist formalizados na release.
   - Reafirma-se a transparência de `SECURITY.md`: o PMS é um protótipo frontend local (IndexedDB + MSW v2) e a publicação estática na Vercel com cabeçalhos hardened não substitui backend real para autenticação, autorização e persistência remota.

---

## Alternativas Consideradas

1. **Manter `version` em `0.1.0` até após o deploy remoto na Vercel:**
   - *Descartada (`DN-01`)*, pois o artefato homologado, a tag/documentação de release e a exibição de versão na interface (`env.VITE_APP_VERSION`) devem refletir **`1.0.0`** de forma consistente desde o fechamento dos gates da Fase 14.
2. **Usar `Cache-Control: no-store` para `/index.html`, `/sw.js` e `/manifest.webmanifest`:**
   - *Descartada (`DN-03`)*, pois `public, max-age=0, must-revalidate` permite validação condicional eficiente (ETag / `304 Not Modified`) mantendo atualização imediata sem degradar a resiliência de revalidação offline do navegador e do Service Worker.
3. **Incluir `preload` no cabeçalho `Strict-Transport-Security`:**
   - *Descartada (`DN-03`)*, pois a diretiva `preload` é irreversível em listas públicas de navegadores e inadequada para um projeto cujo domínio final de publicação na Vercel ainda será provisionado pelo operador.
4. **Automatizar deploy para Vercel dentro do `.github/workflows/ci.yml` usando segredos não provisionados:**
   - *Descartada (`DN-06`)*, pois quebraria o CI em forks/ambientes sem `VERCEL_TOKEN` e misturaria o pipeline de verificação de qualidade (`quality` + `e2e`) com credenciais externas ausentes no repositório.

---

## Consequências

- **Positivas:**
  - Versão **`1.0.0`** unificada entre pacote, template `.env.example`, schema Zod e testes unitários.
  - Configuração `vercel.json` preparada para hospedagem estática segura de SPA + PWA (HSTS, CSP `'self'`, cache imutável em `/assets/(.*)` e revalidação imediata em `/sw.js`, `/manifest.webmanifest` e `/index.html`).
  - Pipeline CI passa a falhar fechado caso qualquer artefato obrigatório da entrega PWA (`index.html`, `sw.js`, `manifest.webmanifest`, ícones `192`/`512`) deixe de ser emitido no `dist/`.
  - Fronteira objetiva entre o que é garantido pelos gates técnicos locais e o que depende de execução manual do operador na Vercel.
- **Trade-offs e cuidados operacionais:**
  - Qualquer alteração futura de versão exigirá atualização conjunta em `package.json`, `.env.example`, `src/shared/config/env.ts` e `src/shared/config/env.test.ts`.
  - O smoke test em URL pública na Vercel permanece responsabilidade manual pós-merge utilizando o runbook documentado na entrega de release.
