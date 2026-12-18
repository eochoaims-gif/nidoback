import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../config/env.validation';
import { CloudinaryStorage } from './cloudinary.storage';
import { FilesService } from './files.service';
import { ImageOptimizer } from './image-optimizer';
import { LocalDiskStorage } from './local-disk.storage';
import { StorageProvider } from './storage.provider';

@Global()
@Module({
  providers: [
    // Strategy: STORAGE_DRIVER elige el proveedor sin tocar los módulos de negocio.
    {
      provide: StorageProvider,
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>): StorageProvider =>
        config.get('STORAGE_DRIVER', { infer: true }) === 'cloudinary' ? new CloudinaryStorage(config) : new LocalDiskStorage(config),
    },
    ImageOptimizer,
    FilesService,
  ],
  exports: [FilesService],
})
export class StorageModule {}
