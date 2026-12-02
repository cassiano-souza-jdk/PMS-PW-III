// @vitest-environment node
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FORBIDDEN_ENV_KEY_PATTERNS, parseEnv } from '@/shared/config/env';

const WORKSPACE_ROOT = process.cwd();

interface VercelHeaderEntry {
  readonly key: string;
  readonly value: string;
}

interface VercelHeaderRule {
  readonly source: string;
  readonly headers: readonly VercelHeaderEntry[];
}

interface VercelRewriteRule {
  readonly source: string;
  readonly destination: string;
}

interface VercelConfig {
  readonly headers: readonly VercelHeaderRule[];
  readonly rewrites: readonly VercelRewriteRule[];
}

interface CriticalScenarioEvidenceRef {
  readonly filePath: string;
  readonly requiredSnippets: readonly string[];
}

interface CriticalScenarioTraceEntry {
  readonly scenarioNumber: number;
  readonly title: string;
  readonly phase: string;
  readonly evidence: readonly CriticalScenarioEvidenceRef[];
}

const CRITICAL_SCENARIO_MATRIX: readonly CriticalScenarioTraceEntry[] = [
  {
    scenarioNumber: 1,
    title: 'Usuário de organização A tenta ler registro da organização B.',
    phase: 'Fases 02–13',
    evidence: [
      {
        filePath: 'src/modules/authorization/domain/policy-engine.test.ts',
        requiredSnippets: [
          'Cenário 1: ADMIN em Organização A não acessa recurso de Organização B sem associação ativa a B',
        ],
      },
      {
        filePath: 'src/shared/persistence/pms-database.integration.test.ts',
        requiredSnippets: [
          'impõe isolamento multi-org: Organização B tentando getBlob, deleteBlob ou sobrescrever putBlob da Organização A recebe AuthorizationError',
        ],
      },
      {
        filePath: 'src/app/composition/msw-and-demo-seed.integration.test.ts',
        requiredSnippets: ['cross-organization (403)'],
      },
    ],
  },
  {
    scenarioNumber: 2,
    title: 'MEMBER tenta configurar quadro.',
    phase: 'Fase 05',
    evidence: [
      {
        filePath: 'src/modules/authorization/domain/policy-engine.test.ts',
        requiredSnippets: [
          'Cenário 4: MEMBER participante do Projeto X consulta o quadro, mas não altera colunas ou WIP',
        ],
      },
      {
        filePath: 'src/modules/kanban/application/use-cases/kanban-service.integration.test.ts',
        requiredSnippets: ['expect(memberView.permissions.canManageWip).toBe(false)'],
      },
      {
        filePath: 'src/app/composition/projects-kanban-msw.integration.test.ts',
        requiredSnippets: [
          'executa fluxo completo de quadro Kanban, colunas, cartões rápidos e movimentação via MSW',
        ],
      },
    ],
  },
  {
    scenarioNumber: 3,
    title: 'MANAGER tenta decidir contestação.',
    phase: 'Fase 09',
    evidence: [
      {
        filePath: 'src/modules/authorization/domain/policy-engine.test.ts',
        requiredSnippets: [
          'Cenário 12: MANAGER delegado analisa contestação, mas não pode decidir',
          'Cenário 13: Somente ADMIN decide contestação e aprova reabertura excepcional',
        ],
      },
      {
        filePath: 'src/modules/feedback/application/services/feedback-service.integration.test.ts',
        requiredSnippets: ['orchestrates contestations'],
      },
      {
        filePath: 'src/app/composition/feedback-msw.integration.test.ts',
        requiredSnippets: [
          'orchestrates contestation delegation + PermissionGrant sync, ADMIN decision, exceptional reopen, and segmented JSON/CSV export',
        ],
      },
    ],
  },
  {
    scenarioNumber: 4,
    title: 'Tarefa excede WIP sem exceção.',
    phase: 'Fase 05',
    evidence: [
      {
        filePath: 'src/modules/kanban/application/use-cases/kanban-service.integration.test.ts',
        requiredSnippets: [
          'controla WIP override, tarefas pausadas, bloqueios de conclusão/FINAL, reabertura com novo ciclo e separação §12.1 de lastMovedAt',
        ],
      },
      {
        filePath: 'e2e/projects-and-kanban.spec.ts',
        requiredSnippets: ['executes accessible move with WIP override'],
      },
    ],
  },
  {
    scenarioNumber: 5,
    title: 'Dependência cria ciclo.',
    phase: 'Fase 06',
    evidence: [
      {
        filePath:
          'src/modules/dependencies/application/services/dependency-service.integration.test.ts',
        requiredSnippets: [
          'impede auto-dependência, ciclo direto/indireto, duplicidade, cross-project e cross-org, e preserva lastMovedAt',
        ],
      },
      {
        filePath: 'src/app/composition/tasks-dependencies-impediments-msw.integration.test.ts',
        requiredSnippets: ['valida ciclo indireto de 3 tarefas (A→B→C→A)'],
      },
    ],
  },
  {
    scenarioNumber: 6,
    title: 'Tarefa é concluída com dependência pendente.',
    phase: 'Fase 06',
    evidence: [
      {
        filePath: 'src/modules/tasks/application/services/task-service.integration.test.ts',
        requiredSnippets: [
          'exige DEPENDENCY_MANAGE e justificativa não vazia auditada para concluir tarefa com dependência obrigatória pendente',
        ],
      },
      {
        filePath: 'src/app/composition/tasks-dependencies-impediments-msw.integration.test.ts',
        requiredSnippets: ['exceção de conclusão com dependência pendente via MSW'],
      },
    ],
  },
  {
    scenarioNumber: 7,
    title: 'Pausa é aberta e encerrada; tempo efetivo confere.',
    phase: 'Fases 06 e 10',
    evidence: [
      {
        filePath: 'src/modules/tasks/application/services/task-service.integration.test.ts',
        requiredSnippets: ['inicia, pausa/retoma, conclui e reabre com ciclo #2'],
      },
      {
        filePath: 'src/modules/analytics/domain/analytics-focus-bottlenecks.test.ts',
        requiredSnippets: ['computes Lead Time, EFFECTIVE vs TOTAL Cycle Time'],
      },
      {
        filePath: 'e2e/tasks-dependencies-impediments.spec.ts',
        requiredSnippets: ['runs full task lifecycle (start, pause, resume'],
      },
    ],
  },
  {
    scenarioNumber: 8,
    title: 'Feedback aguarda contestação e não encerra enquanto há contestação pendente.',
    phase: 'Fase 09',
    evidence: [
      {
        filePath: 'src/modules/feedback/domain/feedback-governance.test.ts',
        requiredSnippets: [
          'blocks auto-closure on pending contest, preserves status RESOLVED on expiration closure and transitions to CLOSED on explicit author confirmation',
        ],
      },
      {
        filePath: 'src/modules/feedback/application/services/feedback-service.integration.test.ts',
        requiredSnippets: [
          'covers all 7 canonical states, invalid transitions, orthogonal closure',
        ],
      },
    ],
  },
  {
    scenarioNumber: 9,
    title: 'Contestação é decidida e encerra automaticamente.',
    phase: 'Fase 09',
    evidence: [
      {
        filePath: 'src/modules/feedback/domain/feedback-governance.test.ts',
        requiredSnippets: ['validates contest opening, ADMIN-only decisions'],
      },
      {
        filePath: 'src/app/composition/feedback-msw.integration.test.ts',
        requiredSnippets: [
          'orchestrates contestation delegation + PermissionGrant sync, ADMIN decision',
        ],
      },
      {
        filePath: 'e2e/feedback.spec.ts',
        requiredSnippets: [
          'MEMBER contests -> ADMIN delegates -> MANAGER analyzes -> ADMIN accepts',
        ],
      },
    ],
  },
  {
    scenarioNumber: 10,
    title: 'Reabertura excepcional cria novo ciclo com novos SLAs.',
    phase: 'Fase 09',
    evidence: [
      {
        filePath: 'src/modules/feedback/domain/feedback-governance.test.ts',
        requiredSnippets: ['reopened cycles'],
      },
      {
        filePath: 'src/modules/feedback/application/services/feedback-service.integration.test.ts',
        requiredSnippets: ['and exceptional reopen'],
      },
      {
        filePath: 'e2e/feedback.spec.ts',
        requiredSnippets: ['ADMIN accepts & spawns Cycle #2'],
      },
    ],
  },
  {
    scenarioNumber: 11,
    title: 'Autor não visualiza nota interna.',
    phase: 'Fase 09',
    evidence: [
      {
        filePath: 'src/modules/authorization/domain/policy-engine.test.ts',
        requiredSnippets: [
          'Cenário 11: MANAGER consulta apenas feedback atribuído e nunca notas internas de feedback não atribuído; autor MEMBER nunca vê notas internas',
        ],
      },
      {
        filePath: 'src/modules/feedback/application/services/feedback-service.integration.test.ts',
        requiredSnippets: ['enforces DN-04 segregation on assign, delegate, internal notes'],
      },
      {
        filePath: 'src/app/composition/phase11-notifications-audit-search-msw.integration.test.ts',
        requiredSnippets: ['zero internal note leakage'],
      },
      {
        filePath: 'e2e/feedback.spec.ts',
        requiredSnippets: ['internal notes hidden'],
      },
    ],
  },
  {
    scenarioNumber: 12,
    title: 'Exportação exclui dados fora do escopo.',
    phase: 'Fases 10–12',
    evidence: [
      {
        filePath: 'src/modules/authorization/domain/policy-engine.test.ts',
        requiredSnippets: [
          'Cenário 15: Analytics, relatórios e exportações bloqueiam recursos fora do escopo e métricas individuais de terceiros sob Default Deny',
        ],
      },
      {
        filePath: 'src/modules/reports/application/services/report-service.integration.test.ts',
        requiredSnippets: ['enforces critical reportAccessRule mitigation'],
      },
      {
        filePath: 'src/app/composition/analytics-reports-msw.integration.test.ts',
        requiredSnippets: ['enforces reportAccessRule mitigation, preview <-> export parity'],
      },
    ],
  },
  {
    scenarioNumber: 13,
    title: 'Importação inválida realiza rollback.',
    phase: 'Fase 12',
    evidence: [
      {
        filePath: 'src/modules/backups/application/services/backup-service.integration.test.ts',
        requiredSnippets: [
          'deterministically rejects tampered hash, incompatible schemaVersion/formatVersion, cross-org import, prohibited collections, and missing explicit confirmation',
          'creates PRE_RESTORE, rolls back atomically on simulated transaction failure',
        ],
      },
      {
        filePath: 'src/modules/backups/domain/backup.test.ts',
        requiredSnippets: [
          'rejects cross-organization envelopes, wrong schemaVersion, and restricted credential collections',
        ],
      },
      {
        filePath: 'src/app/router/phase12.presentation.test.tsx',
        requiredSnippets: ['preview invalid & valid import'],
      },
    ],
  },
  {
    scenarioNumber: 14,
    title: 'Restauração não altera outras organizações.',
    phase: 'Fase 12',
    evidence: [
      {
        filePath: 'src/modules/backups/application/services/backup-service.integration.test.ts',
        requiredSnippets: ['preserves other organizations on valid restore/import'],
      },
      {
        filePath: 'src/app/composition/phase12-services-msw.integration.test.ts',
        requiredSnippets: ['restores/imports atomically without touching other orgs'],
      },
    ],
  },
  {
    scenarioNumber: 15,
    title: 'Migração Dexie preserva dados.',
    phase: 'Fase 03',
    evidence: [
      {
        filePath: 'src/shared/persistence/pms-database.integration.test.ts',
        requiredSnippets: [
          'executa migração não-destrutiva version(1) -> version(2) preservando Organization e User gravados na v1 e habilitando escrita/leitura na nova tabela localCredentials',
        ],
      },
    ],
  },
  {
    scenarioNumber: 16,
    title: 'Atualização PWA não interrompe operação crítica.',
    phase: 'Fase 13',
    evidence: [
      {
        filePath: 'src/app/pwa/pwa-controller.test.ts',
        requiredSnippets: [
          'registra com immediate: false, suporta "Mais tarde" sem reload e executa updateServiceWorker(true) apenas em applyUpdate',
        ],
      },
      {
        filePath: 'src/test/phase13-pwa-monitoring.presentation.test.tsx',
        requiredSnippets: [
          'supports PWA safe update (Mais tarde preserves draft, Atualizar agora calls applyUpdate)',
        ],
      },
      {
        filePath: 'e2e/phase13-pwa-monitoring-a11y.spec.ts',
        requiredSnippets: ['Offline / Reconnection simulation preserving UI operation'],
      },
    ],
  },
  {
    scenarioNumber: 17,
    title: 'Manutenção / Reset Demo protegida por permissão especial (Fase 12).',
    phase: 'Fase 12',
    evidence: [
      {
        filePath: 'src/modules/authorization/domain/policy-engine.test.ts',
        requiredSnippets: [
          'Cenário 17: ADMIN comum não executa manutenção demo sem permissão especial demo.maintenance.*',
        ],
      },
      {
        filePath: 'src/modules/backups/application/services/backup-service.integration.test.ts',
        requiredSnippets: [
          'Cenário 17: denies DEMO_MAINTENANCE_VIEW and DEMO_MAINTENANCE_RESTORE to regular ADMIN/MANAGER without explicit grant, and resets demo baseline when granted',
        ],
      },
      {
        filePath: 'src/app/composition/phase12-services-msw.integration.test.ts',
        requiredSnippets: [
          'protects demo maintenance with special grants (Cenário 17) and records permanent MaintenanceEvent + PRE_RESTORE',
        ],
      },
      {
        filePath: 'src/app/router/phase12.presentation.test.tsx',
        requiredSnippets: ['Cenário 17 hidden vs authorized'],
      },
    ],
  },
  {
    scenarioNumber: 18,
    title:
      'Monitoramento & Diagnóstico local (/monitoring), redação de segredos, TTL 30d e RBAC ADMIN (Fases 13–14).',
    phase: 'Fases 13–14',
    evidence: [
      {
        filePath: 'src/modules/monitoring/domain/monitoring.test.ts',
        requiredSnippets: [
          'computes 30-day TTL expiration and selects expired technical logs accurately',
          'scrubs inline Bearer tokens and key-value secrets without leaking regex state or altering normal text',
        ],
      },
      {
        filePath:
          'src/modules/monitoring/application/services/monitoring-service.integration.test.ts',
        requiredSnippets: [
          'enforces ORGANIZATION_SETTINGS_MANAGE (ADMIN active only)',
          'DN-04: redacts inline secrets (Bearer, password=, token=, cookie=, sessionId=) in message and stackSummary',
        ],
      },
      {
        filePath: 'src/app/composition/phase13-monitoring-msw.integration.test.ts',
        requiredSnippets: [
          'exposes MSW v2 §16 endpoints with ADMIN-only RBAC, client-logs beacon, purge-expired, and export audit',
          'DN-04 regression: POST /api/v1/monitoring/client-logs scrubs inline Bearer, password=, token=, cookie= and sessionId=',
        ],
      },
      {
        filePath: 'src/test/phase13-pwa-monitoring.presentation.test.tsx',
        requiredSnippets: [
          'blocks /monitoring UI for MANAGER and MEMBER without leaking diagnostics or logs',
        ],
      },
      {
        filePath: 'e2e/phase13-pwa-monitoring-a11y.spec.ts',
        requiredSnippets: [
          'ADMIN /monitoring (diagnostics, filters, redacted JSON download), keyboard/landmarks a11y, and MEMBER restriction',
        ],
      },
    ],
  },
  {
    scenarioNumber: 19,
    title:
      'Restauração de tarefa da Lixeira via Kanban/WIP e exclusão definitiva com confirmação "EXCLUIR" (Fases 12–13).',
    phase: 'Fases 12–13',
    evidence: [
      {
        filePath: 'src/modules/trash/application/services/trash-service.integration.test.ts',
        requiredSnippets: [
          'Cenário 19: enforces referential integrity on restore (deleted/archived parents), delegates Task restore (relocated column & WIP), and never reactivates revoked PermissionGrants',
          'enforces TRASH_DELETE_PERMANENTLY (ADMIN only, explicit confirmation',
        ],
      },
      {
        filePath: 'src/app/composition/phase12-services-msw.integration.test.ts',
        requiredSnippets: [
          'enforces Trash RBAC/ABAC scoping, parent integrity on restore (Cenário 19), TaskService.restoreTask delegation, and safe permanent purge',
        ],
      },
      {
        filePath: 'src/test/phase13-pwa-monitoring.presentation.test.tsx',
        requiredSnippets: [
          'DN-08 #1 parity: TrashManagementPanel on /trash requires typed confirmation phrase EXCLUIR and blocks submission on mismatch',
        ],
      },
      {
        filePath: 'e2e/phase12-backups-trash-settings-onboarding.spec.ts',
        requiredSnippets: ['/projects -> /trash restore'],
      },
    ],
  },
] as const;

async function readWorkspaceFile(relativePath: string): Promise<string> {
  return readFile(path.resolve(WORKSPACE_ROOT, relativePath), 'utf8');
}

async function listMarkdownRelativePaths(
  directory: string,
  baseDir = directory,
): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const results: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const nested = await listMarkdownRelativePaths(fullPath, baseDir);
      results.push(...nested);
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      const relative = path.relative(baseDir, fullPath).replace(/\\/g, '/');
      results.push(relative);
    }
  }

  return results.sort();
}

function parseDotEnvExample(rawContent: string): Record<string, string> {
  const parsed: Record<string, string> = {};

  for (const rawLine of rawContent.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      continue;
    }

    const equalsIndex = trimmed.indexOf('=');
    if (equalsIndex <= 0) {
      continue;
    }

    const key = trimmed.slice(0, equalsIndex).trim();
    let value = trimmed.slice(equalsIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    parsed[key] = value;
  }

  return parsed;
}

describe('Phase 14 — v1.0.0 Release Readiness, Vercel Hardening, Doc Integrity & Critical Scenario Matrix', () => {
  it('verifies SemVer 1.0.0 consistency across package.json, .env.example, and parseEnv({}) with zero forbidden env keys', async () => {
    const [packageJsonRaw, envExampleRaw] = await Promise.all([
      readWorkspaceFile('package.json'),
      readWorkspaceFile('.env.example'),
    ]);

    const packageJson = JSON.parse(packageJsonRaw) as {
      readonly name: string;
      readonly version: string;
    };
    expect(packageJson.name).toBe('pms-frontend');
    expect(packageJson.version).toBe('1.0.0');

    const defaultEnv = parseEnv({});
    expect(defaultEnv.VITE_APP_VERSION).toBe('1.0.0');

    const parsedExample = parseDotEnvExample(envExampleRaw);
    expect(parsedExample.VITE_APP_VERSION).toBe('1.0.0');

    for (const key of Object.keys(parsedExample)) {
      const upperKey = key.toUpperCase();
      const matchesForbidden = FORBIDDEN_ENV_KEY_PATTERNS.some((pattern) =>
        upperKey.includes(pattern),
      );
      expect(matchesForbidden).toBe(false);
    }

    const validatedExampleEnv = parseEnv(parsedExample);
    expect(validatedExampleEnv.VITE_APP_VERSION).toBe('1.0.0');
  });

  it('validates vercel.json structural hardening (CSP, HSTS, security headers, Cache-Control, and SPA rewrite)', async () => {
    const vercelRaw = await readWorkspaceFile('vercel.json');
    const vercelConfig = JSON.parse(vercelRaw) as VercelConfig;

    expect(Array.isArray(vercelConfig.headers)).toBe(true);
    expect(Array.isArray(vercelConfig.rewrites)).toBe(true);

    const headerMapBySource = new Map<string, Map<string, string>>();
    for (const rule of vercelConfig.headers) {
      const headers = new Map<string, string>();
      for (const item of rule.headers) {
        headers.set(item.key, item.value);
      }
      headerMapBySource.set(rule.source, headers);
    }

    const globalHeaders = headerMapBySource.get('/(.*)');
    expect(globalHeaders).toBeDefined();

    const csp = globalHeaders?.get('Content-Security-Policy') ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("worker-src 'self'");
    expect(csp).toContain("manifest-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("'unsafe-eval'");

    const hsts = globalHeaders?.get('Strict-Transport-Security') ?? '';
    expect(hsts).toContain('max-age=31536000');
    expect(hsts).toContain('includeSubDomains');

    expect(globalHeaders?.get('X-Content-Type-Options')).toBe('nosniff');
    expect(globalHeaders?.get('X-Frame-Options')).toBe('DENY');
    expect(globalHeaders?.get('Referrer-Policy')).toBeTruthy();
    expect(globalHeaders?.get('Permissions-Policy')).toBeTruthy();

    for (const entryPath of ['/sw.js', '/manifest.webmanifest', '/index.html']) {
      const cacheControl = headerMapBySource.get(entryPath)?.get('Cache-Control') ?? '';
      expect(cacheControl).toContain('max-age=0');
      expect(cacheControl).toContain('must-revalidate');
    }

    const assetsCacheControl = headerMapBySource.get('/assets/(.*)')?.get('Cache-Control') ?? '';
    expect(assetsCacheControl).toContain('max-age=31536000');
    expect(assetsCacheControl).toContain('immutable');

    expect(vercelConfig.rewrites).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: '/(.*)',
          destination: '/index.html',
        }),
      ]),
    );
  });

  it('validates README.md, CHANGELOG.md, ADR-0018, CI PWA artifact checks, and exact 46-file PMS_Documentacao/INDEX.md synchronization', async () => {
    const [readmeRaw, changelogRaw, adr0018Raw, ciRaw, indexRaw] = await Promise.all([
      readWorkspaceFile('README.md'),
      readWorkspaceFile('CHANGELOG.md'),
      readWorkspaceFile(
        'PMS_Documentacao/ADR/ADR-0018-release-homologation-and-deployment-architecture.md',
      ),
      readWorkspaceFile('.github/workflows/ci.yml'),
      readWorkspaceFile('PMS_Documentacao/INDEX.md'),
    ]);

    expect(readmeRaw).toContain('1.0.0');
    expect(readmeRaw).toContain('Runbook de Publicação na Vercel');
    expect(readmeRaw).toContain('Checklist de Smoke Test Pós-Deploy');

    expect(changelogRaw).toContain('## [1.0.0]');
    expect(changelogRaw).toContain('ADR-0018');
    expect(changelogRaw).toContain('sanitizeInlineSecrets');
    expect(changelogRaw).toContain('vercel.json');

    expect(adr0018Raw).toContain('Status:** Aceita');
    for (const dn of ['DN-01', 'DN-02', 'DN-03', 'DN-04', 'DN-05', 'DN-06']) {
      expect(adr0018Raw).toContain(dn);
    }

    expect(ciRaw).toContain('Verify PWA and release build artifacts');
    expect(ciRaw).toContain('dist/index.html');
    expect(ciRaw).toContain('dist/sw.js');
    expect(ciRaw).toContain('dist/manifest.webmanifest');
    expect(ciRaw).toContain('dist/icons/pms-icon-192.png');
    expect(ciRaw).toContain('dist/icons/pms-icon-512.png');

    const countMatch = indexRaw.match(/Total de arquivos Markdown:\s*(\d+)/);
    expect(countMatch).not.toBeNull();
    expect(Number(countMatch?.[1])).toBe(46);

    const indexedPaths = Array.from(
      indexRaw.matchAll(/^\s*-\s+`([^`]+\.md)`/gm),
      (match) => match[1]!,
    ).sort();
    expect(indexedPaths).toHaveLength(46);

    const docsDir = path.resolve(WORKSPACE_ROOT, 'PMS_Documentacao');
    for (const relativeDocPath of indexedPaths) {
      const targetStat = await stat(path.resolve(docsDir, relativeDocPath));
      expect(targetStat.isFile()).toBe(true);
    }

    const diskMarkdownFiles = await listMarkdownRelativePaths(docsDir);
    expect(diskMarkdownFiles).toHaveLength(47);
    const nonIndexDiskFiles = diskMarkdownFiles.filter((filePath) => filePath !== 'INDEX.md');
    expect(nonIndexDiskFiles).toEqual(indexedPaths);
  });

  it('validates mechanical traceability of all 19 critical scenarios (1..16 + Phases 12-13 scenarios 17..19) against real test suites and assertions', async () => {
    const criticalScenariosDoc = await readWorkspaceFile(
      'PMS_Documentacao/docs/testing/critical-scenarios.md',
    );
    for (let scenarioIndex = 1; scenarioIndex <= 16; scenarioIndex += 1) {
      expect(criticalScenariosDoc).toMatch(new RegExp(`^${scenarioIndex}\\.\\s+`, 'm'));
    }

    expect(CRITICAL_SCENARIO_MATRIX).toHaveLength(19);
    const seenNumbers = new Set<number>();

    for (const scenario of CRITICAL_SCENARIO_MATRIX) {
      expect(seenNumbers.has(scenario.scenarioNumber)).toBe(false);
      seenNumbers.add(scenario.scenarioNumber);
      expect(scenario.evidence.length).toBeGreaterThan(0);

      for (const ref of scenario.evidence) {
        const content = await readWorkspaceFile(ref.filePath);
        expect(content).toMatch(/\b(it|test)\s*\(/);
        expect(content).toMatch(/\bexpect\s*\(/);

        for (const snippet of ref.requiredSnippets) {
          expect(content).toContain(snippet);
        }
      }
    }

    for (let expectedNumber = 1; expectedNumber <= 19; expectedNumber += 1) {
      expect(seenNumbers.has(expectedNumber)).toBe(true);
    }
  });
});
