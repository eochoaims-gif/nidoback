import { StreamableFile } from '@nestjs/common';
import type { StoredFile } from '../../generated/prisma/client';
import type { Readable } from 'node:stream';

/** Descarga segura de archivos privados: siempre como adjunto y sin sniffing de tipo. */
export function toAttachment(stream: Readable, file: Pick<StoredFile, 'originalName' | 'mimeType' | 'size'>): StreamableFile {
  return new StreamableFile(stream, {
    type: file.mimeType,
    length: file.size,
    disposition: `attachment; filename*=UTF-8''${encodeURIComponent(file.originalName)}`,
  });
}
