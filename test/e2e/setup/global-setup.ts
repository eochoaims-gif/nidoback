import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { BACKEND_ROOT, resolveE2eDatabaseUrl } from './e2e-database';

/** Aplica las migraciones a la base de pruebas antes de ejecutar los archivos e2e. */
export default function globalSetup(): void {
  const databaseUrl = resolveE2eDatabaseUrl();
  try {
    execFileSync(process.execPath, [join(BACKEND_ROOT, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'], {
      cwd: BACKEND_ROOT,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'pipe',
    });
  } catch (error) {
    const output = (error as { stderr?: Buffer; stdout?: Buffer }).stderr?.toString() || (error as { stdout?: Buffer }).stdout?.toString();
    throw new Error(`No se pudieron aplicar las migraciones a la base e2e. ¿Está en marcha?\n${output ?? ''}`);
  }
}
