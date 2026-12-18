import { SetMetadata } from '@nestjs/common';
import type { Role } from '../../generated/prisma/client';

export const ROLES_KEY = 'roles';

/** Restringe la ruta a los roles indicados (control de acceso basado en roles). */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
