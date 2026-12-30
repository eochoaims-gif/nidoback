import { Injectable, Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';
import type { EnvironmentVariables } from '../../config/env.validation';

/** Datos del ID token de Google, ya verificado. */
export interface GoogleIdentity {
  /** Identificador estable de la cuenta de Google. */
  sub: string;
  /** En minúsculas. */
  email: string;
  emailVerified: boolean;
  name: string | null;
  picture: string | null;
  issuedAt: Date;
}

/** Comprueba la firma, la caducidad, el emisor y que el token se emitió para Nido. */
@Injectable()
export class GoogleTokenVerifier {
  private readonly logger = new Logger(GoogleTokenVerifier.name);
  private readonly client = new OAuth2Client();
  private readonly clientId: string;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    this.clientId = config.get('GOOGLE_CLIENT_ID', { infer: true })?.trim() ?? '';
  }

  async verify(credential: string): Promise<GoogleIdentity> {
    // Sin `audience` la librería aceptaría tokens emitidos para cualquier otra web.
    if (!this.clientId) throw unavailable('El acceso con Google no está activado.');
    // Se piden antes las claves públicas (la librería las guarda): un fallo de red no es un token no válido.
    try {
      await this.client.getFederatedSignonCertsAsync();
    } catch {
      this.logger.error('No se pudieron obtener las claves públicas de Google.');
      throw unavailable('No se pudo comprobar la cuenta de Google. Inténtelo de nuevo.');
    }
    const payload = await this.client
      .verifyIdToken({ idToken: credential, audience: this.clientId })
      .then((ticket) => ticket.getPayload())
      // El mensaje de la librería incluye el token: no se registra.
      .catch(() => undefined);
    if (!payload?.sub || !payload.email) {
      throw new UnauthorizedException({ code: 'GOOGLE_TOKEN_INVALID', message: 'El acceso con Google no es válido o ha caducado.' });
    }
    return {
      sub: payload.sub,
      email: payload.email.trim().toLowerCase(),
      emailVerified: payload.email_verified === true,
      name: payload.name?.trim() || null,
      picture: payload.picture ?? null,
      issuedAt: new Date(payload.iat * 1000),
    };
  }
}

const unavailable = (message: string) => new ServiceUnavailableException({ code: 'GOOGLE_UNAVAILABLE', message });
