import type { Request } from 'express';

export interface RequestMeta {
  userAgent?: string;
  ip?: string;
}

export function getRequestMeta(request: Request): RequestMeta {
  return {
    userAgent: request.headers['user-agent']?.slice(0, 255),
    ip: request.ip,
  };
}
