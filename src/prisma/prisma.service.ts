import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import type { EnvironmentVariables } from '../config/env.validation';
import { PrismaClient } from '../generated/prisma/client';
import { pgPoolConfig } from './pg-pool-config';

/** Cliente de Prisma 7 con el adaptador de PostgreSQL (`pg`), obligatorio desde esta versión. */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor(config: ConfigService<EnvironmentVariables, true>) {
    const { pool, schema } = pgPoolConfig(config.get('DATABASE_URL', { infer: true }));
    super({ adapter: new PrismaPg(pool, schema ? { schema } : undefined) });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
