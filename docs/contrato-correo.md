# Contrato: correo de la cuenta

Estado: el envío está **apagado en producción** hasta elegir proveedor (`sendingEnabled: false`). En desarrollo, con `MAIL_DRIVER=log`, está encendido y los correos salen en la consola del backend. Los errores usan el formato habitual `{ error: { code, message, details } }`.

## Qué correos hay

| Correo | Cuándo | ¿Se puede desactivar? |
| --- | --- | --- |
| Recuperar contraseña / contraseña cambiada | Como hasta ahora | No |
| Confirmar el correo | Al registrarse y al pedir el reenvío | No |
| Avisos de anuncios (revisión, vencimiento, suspensión, denuncias) | Con el aviso de la bandeja | Sí: `properties` |
| Verificación del anunciante | Con el aviso de la bandeja | Sí: `verification` |
| Pago confirmado / devolución | Al aplicarse el aviso del proveedor de pagos | No |

Los avisos (`properties` y `verification`) solo se envían a direcciones confirmadas. No hay cambio de correo, enlace público de baja ni recibos o facturas.

## `UserDto.emailVerified: boolean`

Nuevo en todas las respuestas que llevan el usuario (registro, inicio de sesión, refresco, `/users/me`). Sin confirmar solo hay un límite: no se pueden enviar anuncios a revisión (ver abajo).

## Enviar un anuncio a revisión: `POST /advertiser/properties/:id/status`

Con `sendingEnabled: true` y el correo sin confirmar, `{ "status": "in_review" }` responde **403** `forbidden` con `details.reason: "email_verification_required"`. Qué hacer: explicar que falta confirmar el correo y ofrecer el reenvío. El borrador no se pierde.

- Con `sendingEnabled: false` no se exige.
- También se exige al volver a enviar un anuncio devuelto, vencido o suspendido.
- No afecta a crear y editar borradores, guardar favoritos, ni a lo que ya está en revisión o publicado (pausar, reactivar, marcar como vendido).
- Para avisar antes de pulsar: `sendingEnabled && !verified`.
- Orden de los errores: `property_incomplete`, `verification_required`, `plan_required`, `email_verification_required`, `plan_limit_reached`.

## `GET /users/me/email` (con sesión) → 200

```json
{
  "address": "ana@example.com",
  "verified": false,
  "sendingEnabled": true,
  "preferences": { "properties": true, "verification": true }
}
```

Con `sendingEnabled: false`, no mostrar ni el aviso de «confirme su correo» ni el botón de reenvío.

## `PATCH /users/me/email/preferences` (con sesión) → 200, misma respuesta que el GET

Cuerpo: `{ "properties"?: boolean, "verification"?: boolean }`. Lo que no se envía no cambia. Un valor que no es booleano o una clave desconocida responde 400.

## `POST /users/me/email/verification` (con sesión, sin cuerpo) → 202

| Estado | Código | Qué hacer |
| --- | --- | --- |
| 409 | `email_already_verified` | Refrescar el estado: ya está confirmado |
| 409 | `email_disabled` | Ocultar el reenvío |
| 429 | `rate_limited`, con `details.reason: "email_recently_sent"` | Un envío por minuto y cinco cada 24 h, contando el del registro |
| 429 | `rate_limited`, sin ese `reason` | Límite general: 5 peticiones por minuto |

## `POST /auth/email/verify` (pública) → 204

Cuerpo: `{ "token": "…" }`.

| Estado | Código | Qué hacer |
| --- | --- | --- |
| 204 | — | Confirmado. Repetir el mismo enlace también da 204: no hay error de «ya usado» |
| 400 | `invalid_verification_token` | No válido o caducado (no se distinguen). Con sesión, ofrecer el reenvío; sin ella, iniciar sesión |
| 400 | error de validación | El token no tiene forma de token: tratarlo igual |
| 429 | `rate_limited` | 10 por minuto y por IP |

## Página que espera el backend

`/{locale}/confirmar-correo#token=…`, con `locale` = `es`, `en`, `de-CH` o `fr`. El enlace dura 24 horas.

- Pública: puede abrirse en un dispositivo sin sesión.
- El token va en el fragmento. Leerlo, quitarlo de la barra de direcciones y enviarlo en el cuerpo.
- Si hay sesión, volver a pedir `/users/me` al terminar.

Los demás correos enlazan a páginas que ya existen: `/dashboard/notificaciones`, `/dashboard/compras`, `/admin/propiedades` y `/admin/denuncias`. El dominio sale de `PASSWORD_RESET_URL`; no hay variables nuevas.
