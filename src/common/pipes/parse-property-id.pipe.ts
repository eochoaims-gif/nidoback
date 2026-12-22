import { BadRequestException, Injectable, type PipeTransform } from '@nestjs/common';
import { isUUID } from 'class-validator';

/**
 * Identificadores de propiedad heredados del catálogo de demostración (`n001`…):
 * cortos y solo con letras, dígitos, `-` y `_`. Los anuncios nuevos usan UUID.
 */
export const LEGACY_PROPERTY_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export function isPropertyId(value: unknown): value is string {
  return typeof value === 'string' && (isUUID(value) || LEGACY_PROPERTY_ID.test(value));
}

/**
 * Valida el `:id` de una propiedad. Acepta UUID o el formato heredado; rechaza cualquier
 * otra cosa con 400 antes de tocar la base de datos. Si no existe, el servicio responde 404.
 */
@Injectable()
export class ParsePropertyIdPipe implements PipeTransform<unknown, string> {
  transform(value: unknown): string {
    if (isPropertyId(value)) return value;
    throw new BadRequestException({ code: 'INVALID_PROPERTY_ID', message: 'Identificador de propiedad no válido.' });
  }
}
