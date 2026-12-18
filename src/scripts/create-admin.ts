/**
 * Crea un administrador (o promueve una cuenta existente) desde la terminal del servidor.
 *
 *   pnpm admin:create                                  # pregunta correo, nombre y contraseña (oculta, dos veces)
 *   pnpm admin:create --email a@nido.ch --name "Ana Weber"
 *   pnpm admin:create --email a@nido.ch --promote      # una cuenta que ya existe pasa a ADMIN
 *   pnpm admin:create --email a@nido.ch --name "Ana Weber" --generate-password
 *
 * La contraseña NUNCA se pasa como argumento (quedaría en el historial de la terminal).
 * Para automatizar (CI): variable de entorno NIDO_ADMIN_PASSWORD y --yes.
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { PrismaClient } from '../generated/prisma/client';
import { AdminAccountError, adminPasswordIssues, createAdminAccount, normalizeEmail } from '../modules/admin/admin-accounts';
import { PasswordHasher } from '../modules/auth/password-hasher.service';
import { pgPoolConfig } from '../prisma/pg-pool-config';
import { ask, askHidden } from './terminal-prompt';

const HELP = `Uso: pnpm admin:create [opciones]

  --email <correo>        Correo del administrador (si falta, se pregunta).
  --name <nombre>         Nombre visible (obligatorio para cuentas nuevas).
  --promote               Convierte en administradora una cuenta existente (no cambia su contraseña).
  --generate-password     Genera una contraseña segura y la muestra UNA vez.
  --yes                   No pide confirmación.
  --help                  Muestra esta ayuda.

La contraseña se escribe de forma oculta, o se toma de NIDO_ADMIN_PASSWORD (automatización).
`;

const ISSUE_TEXT: Record<string, string> = {
  too_short: 'mínimo 12 caracteres',
  too_long: 'máximo 128 caracteres',
  common: 'es una contraseña muy común',
  trivial: 'es demasiado simple (repeticiones o secuencias)',
  personal: 'contiene el nombre o el correo',
};

/** Host y base de destino, sin credenciales: para saber dónde se va a escribir. */
function describeDatabase(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  return `${url.hostname}${url.port ? `:${url.port}` : ''}${url.pathname}`;
}

function generatePassword(context: { email: string; name: string }): string {
  for (;;) {
    const candidate = randomBytes(18).toString('base64url');
    if (!adminPasswordIssues(candidate, context).length) return candidate;
  }
}

async function readPassword(context: { email: string; name: string }, generate: boolean): Promise<{ password: string; generated: boolean }> {
  if (generate) return { password: generatePassword(context), generated: true };

  const fromEnv = process.env.NIDO_ADMIN_PASSWORD;
  delete process.env.NIDO_ADMIN_PASSWORD;
  if (fromEnv) return { password: fromEnv, generated: false };

  for (let attempt = 1; attempt <= 3; attempt++) {
    const password = await askHidden('Contraseña (mín. 12 caracteres, no se muestra): ');
    const issues = adminPasswordIssues(password, context);
    if (issues.length) {
      console.error(`  ✗ ${issues.map((issue) => ISSUE_TEXT[issue] ?? issue).join('; ')}`);
      continue;
    }
    if ((await askHidden('Repita la contraseña: ')) !== password) {
      console.error('  ✗ Las contraseñas no coinciden.');
      continue;
    }
    return { password, generated: false };
  }
  throw new Error('Demasiados intentos.');
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      email: { type: 'string' },
      name: { type: 'string' },
      promote: { type: 'boolean', default: false },
      'generate-password': { type: 'boolean', default: false },
      yes: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
    strict: true,
  });
  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('Falta DATABASE_URL (revise .env).');
  const interactive = Boolean(process.stdin.isTTY);
  if (!interactive && !values.yes) throw new Error('Sin terminal interactiva hay que confirmar con --yes.');

  const email = normalizeEmail(values.email ?? (interactive ? await ask('Correo del administrador: ') : ''));
  if (!email) throw new Error('Falta --email.');

  const { pool, schema } = pgPoolConfig(databaseUrl);
  const prisma = new PrismaClient({ adapter: new PrismaPg({ ...pool, max: 1 }, schema ? { schema } : undefined) });
  try {
    const existing = await prisma.user.findUnique({ where: { email }, select: { role: true } });
    if (existing?.role === 'ADMIN') {
      console.log(`= ${email} ya es administrador. No se ha cambiado nada.`);
      return 0;
    }
    if (existing && !values.promote) {
      throw new AdminAccountError('user_exists', `Ya existe una cuenta ${email} (${existing.role}). Use --promote para convertirla en administradora.`);
    }

    let name = values.name?.trim() ?? '';
    let password: string | undefined;
    let generated = false;
    if (!existing) {
      if (!name && interactive) name = await ask('Nombre visible: ');
      ({ password, generated } = await readPassword({ email, name }, values['generate-password']));
    }

    const action = existing ? `promover ${email} (${existing.role} → ADMIN) y cerrar sus sesiones` : `crear el administrador ${email}`;
    console.log(`Base de datos: ${describeDatabase(databaseUrl)}`);
    if (!values.yes) {
      const answer = (await ask(`¿Confirma ${action}? (s/N) `)).toLowerCase();
      if (answer !== 's' && answer !== 'si' && answer !== 'sí') {
        console.log('Cancelado. No se ha cambiado nada.');
        return 1;
      }
    }

    const result = await createAdminAccount(prisma, new PasswordHasher(), { email, name, password, promote: values.promote });
    if (result.outcome === 'created') console.log(`✔ Administrador creado: ${result.email}`);
    if (result.outcome === 'promoted') console.log(`✔ ${result.email} ahora es administrador. Debe volver a iniciar sesión.`);
    if (result.outcome === 'already_admin') console.log(`= ${result.email} ya es administrador. No se ha cambiado nada.`);
    if (generated && password) {
      console.log(`\n  Contraseña generada (se muestra solo ahora): ${password}\n  Guárdela en un gestor de contraseñas y cámbiela tras el primer inicio de sesión.\n`);
    }
    return 0;
  } finally {
    await prisma.$disconnect();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    if (error instanceof AdminAccountError && error.issues.length) {
      console.error(`✗ ${error.message} ${error.issues.map((issue) => ISSUE_TEXT[issue] ?? issue).join('; ')}`);
    } else {
      console.error(`✗ ${error instanceof Error ? error.message : String(error)}`);
    }
    process.exit(2);
  });
