import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import * as argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import { AppModule } from '../../../src/app.module';
import { Role } from '../../../src/generated/prisma/client';
import { configureApp, NEST_OPTIONS } from '../../../src/main';
import { Mailer, type MailMessage } from '../../../src/modules/mail/mailer';
import { DEFAULT_PLANS } from '../../../src/modules/plans/plan-defaults';
import { PrismaService } from '../../../src/prisma/prisma.service';

/** Buzón en memoria: sustituye al Mailer real para leer los enlaces que envía la API. */
export class MemoryMailer extends Mailer {
  readonly id = 'memory';
  /** Apagado por defecto, como en producción sin proveedor: solo salen los correos de contraseña. */
  enabled = false;
  readonly sent: MailMessage[] = [];
  /** Errores que lanzarán los próximos envíos. */
  readonly failures: Error[] = [];

  async send(message: MailMessage): Promise<void> {
    const failure = this.failures.shift();
    if (failure) throw failure;
    this.sent.push(message);
  }

  to(address: string): MailMessage[] {
    return this.sent.filter((message) => message.to === address.toLowerCase());
  }

  /** Espera a un correo (algunos se envían en segundo plano para no revelar si la cuenta existe). */
  async waitFor(address: string, count = 1, timeoutMs = 5_000): Promise<MailMessage[]> {
    const deadline = Date.now() + timeoutMs;
    while (this.to(address).length < count) {
      if (Date.now() > deadline) throw new Error(`No llegaron ${count} correos a ${address}.`);
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return this.to(address);
  }
}

/** Almacén del límite de peticiones que se puede vaciar entre pruebas (todas llegan desde la misma IP). */
export class ResettableThrottlerStorage implements ThrottlerStorage {
  private inner = new ThrottlerStorageService();

  increment(...args: Parameters<ThrottlerStorage['increment']>): ReturnType<ThrottlerStorage['increment']> {
    return this.inner.increment(...args);
  }

  reset(): void {
    this.inner.onApplicationShutdown();
    this.inner = new ThrottlerStorageService();
  }

  dispose(): void {
    this.inner.onApplicationShutdown();
  }
}

export interface TestApp {
  app: INestApplication;
  http: ReturnType<INestApplication['getHttpServer']>;
  prisma: PrismaService;
  mailer: MemoryMailer;
  throttler: ResettableThrottlerStorage;
  close(): Promise<void>;
}

/** Arranca la API completa (mismos guards, filtros, pipes y cabeceras que en producción) contra la base e2e. */
export async function createTestApp(): Promise<TestApp> {
  const mailer = new MemoryMailer();
  const throttler = new ResettableThrottlerStorage();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(Mailer)
    .useValue(mailer)
    .overrideProvider(ThrottlerStorage)
    .useValue(throttler)
    .compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>({ ...NEST_OPTIONS, logger: ['error'] });
  await configureApp(app);
  await app.init();

  return {
    app,
    http: app.getHttpServer(),
    prisma: app.get(PrismaService),
    mailer,
    throttler,
    async close() {
      await app.close();
      throttler.dispose();
      rmSync(process.env.STORAGE_LOCAL_DIR!, { recursive: true, force: true });
    },
  };
}

/** Vacía todas las tablas (salvo el historial de migraciones) y vuelve a crear los planes. */
export async function resetDatabase(prisma: PrismaService): Promise<void> {
  if (process.env.NODE_ENV !== 'test' || process.env.E2E_ENV_APPLIED !== 'true') {
    throw new Error('resetDatabase solo se ejecuta en las pruebas e2e.');
  }
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations'`;
  if (tables.length) {
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables.map(({ tablename }) => `"${tablename}"`).join(', ')} CASCADE`);
  }
  await prisma.plan.createMany({ data: DEFAULT_PLANS.map((plan) => ({ ...plan, featureKeys: [...plan.featureKeys] })) });
}

export interface Credentials {
  email: string;
  password: string;
}

/** Crea un administrador directamente en la base (no hay registro público de administradores). */
export async function createAdmin(prisma: PrismaService): Promise<Credentials & { id: string }> {
  const credentials = { email: `admin-${randomBytes(4).toString('hex')}@e2e.nido.test`, password: `Torre-${randomBytes(9).toString('base64url')}` };
  const passwordHash = await argon2.hash(credentials.password, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
  const admin = await prisma.user.create({ data: { email: credentials.email, passwordHash, name: 'Equipo Moderación', role: Role.ADMIN } });
  return { ...credentials, id: admin.id };
}
