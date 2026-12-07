import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

/**
 * E4: el script `purge:tokens` es un proceso aparte que escribe en el log del
 * planificador. Con un error del driver (credenciales, base inexistente) el
 * mensaje de `pg` o de Prisma puede nombrar el usuario, el host o la base de la
 * conexión: el script registra solo el tipo y el código del error (SPEC §8).
 *
 * Se ejecuta el script real con `ts-node`, como lo hace `npm run purge:tokens`.
 */
const execFileAsync = promisify(execFile);
const API_DIR = path.resolve(__dirname, '../..');
const TS_NODE = require.resolve('ts-node/dist/bin.js');

interface ScriptRun {
  readonly exitCode: number;
  readonly output: string;
}

interface ExecFailure {
  readonly code?: unknown;
  readonly stdout?: unknown;
  readonly stderr?: unknown;
}

function isExecFailure(error: unknown): error is ExecFailure {
  return typeof error === 'object' && error !== null && 'stdout' in error;
}

async function runScript(overrides: Record<string, string>): Promise<ScriptRun> {
  try {
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [TS_NODE, '--transpile-only', 'scripts/purge-expired-tokens.ts'],
      {
        cwd: API_DIR,
        env: { ...process.env, LOG_LEVEL: 'info', DATABASE_SCHEMA: 'public', ...overrides },
        timeout: 80_000,
      },
    );
    return { exitCode: 0, output: `${stdout}${stderr}` };
  } catch (error) {
    if (isExecFailure(error) && typeof error.code === 'number') {
      return { exitCode: error.code, output: `${String(error.stdout)}${String(error.stderr)}` };
    }
    throw error;
  }
}

/** Última línea JSON del log del script. */
function lastLogLine(output: string): Record<string, unknown> {
  const lines = output.split('\n').filter((line) => line.trim().startsWith('{'));
  const last = lines[lines.length - 1];
  if (!last) {
    throw new Error('El script no escribió ninguna línea de log');
  }
  return JSON.parse(last) as Record<string, unknown>;
}

describe('Script purge:tokens: errores sin datos de conexión (integración, E4)', () => {
  it('un fallo del driver se registra con su tipo y su código, sin usuario, clave ni base', async () => {
    const hostile = new URL(process.env['DATABASE_URL'] ?? '');
    hostile.username = 'usuario_secreto_q7';
    hostile.password = 'clave_secreta_q7';
    hostile.pathname = '/base_secreta_q7';

    const run = await runScript({ DATABASE_URL: hostile.toString() });

    expect(run.exitCode).toBe(1);
    expect(run.output).not.toContain('usuario_secreto_q7');
    expect(run.output).not.toContain('clave_secreta_q7');
    expect(run.output).not.toContain('base_secreta_q7');

    const log = lastLogLine(run.output);
    expect(log['msg']).toBe('La purga de tokens vencidos falló');
    const error = log['error'] as Record<string, unknown>;
    expect(typeof error['name']).toBe('string');
    expect(Object.keys(error).every((key) => key === 'name' || key === 'code')).toBe(true);
  }, 90_000);

  it('sin DATABASE_URL termina con código 1 y dice por qué', async () => {
    const run = await runScript({ DATABASE_URL: '' });

    expect(run.exitCode).toBe(1);
    expect(lastLogLine(run.output)['msg']).toBe(
      'DATABASE_URL es obligatoria para purgar los tokens vencidos',
    );
  }, 90_000);
});
