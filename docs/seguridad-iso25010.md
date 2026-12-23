# Seguridad del código frente a ISO/IEC 25010

Autoevaluación del backend (23-12-2026) con la característica **Seguridad** de ISO/IEC 25010:2023, el modelo de calidad de la familia 25000. No es una certificación ni una auditoría externa. El resto de normas consultadas (12207, 33000, CMMI, 9001, 10005) evalúan sobre todo procesos y organización: el código solo aporta evidencias.

## Controles

| Subcaracterística | Control en el código | Evidencia |
| --- | --- | --- |
| **Confidencialidad** | Todas las rutas exigen sesión salvo las marcadas `@Public()`; rol y dueño comprobados en el servidor; documentos de identidad privados; contraseñas con Argon2id; tokens guardados solo como hash; sesiones caducadas purgadas a los 30 días. | `security.e2e-spec.ts`, `auth.e2e-spec.ts`, `security-audit.e2e-spec.ts` |
| **Integridad** | Validación estricta de entrada; SQL parametrizado; archivos comprobados por contenido; máquina de estados y bloqueo optimista en anuncios; panorámicas solo por HTTPS o del propio sitio. | `security.e2e-spec.ts`, `live-edit.e2e-spec.ts`, `virtual-tour.dto.spec.ts` |
| **No repudio** | `SecurityAuditLog`: un disparador de PostgreSQL impide modificar filas o borrarlas antes de 365 días. Aceptación de términos con versión y fecha. | `security-audit.e2e-spec.ts`, `terms-acceptance.e2e-spec.ts` |
| **Responsabilidad** | Cada evento guarda cuenta afectada, administrador que actuó y fecha; IP cuando se conoce. Incluye accesos de administración, documentos de identidad abiertos, verificaciones, planes, bloqueos y gestión de administradores. Consulta: `GET /admin/security-events`. | `security-audit.e2e-spec.ts` |
| **Autenticidad** | JWT de 15 min con emisor, audiencia y algoritmo fijados, contrastado con la base en cada petición; refresco rotado con detección de reutilización. | `auth.e2e-spec.ts`, `security.e2e-spec.ts` |
| **Resistencia** | Bloqueo de cuenta, límites de peticiones y de tamaño, cabeceras seguras, CORS con lista blanca; en producción no arranca con configuración insegura. | `security.e2e-spec.ts`, `env.validation.spec.ts` |

## Comprobaciones automáticas (cada push y pull request)

| Comprobación | Herramienta |
| --- | --- |
| Errores y patrones inseguros | `pnpm lint` (ESLint, `typescript-eslint`, `eslint-plugin-security`) |
| Vulnerabilidades por flujo de datos | CodeQL (`security-extended`), también cada lunes |
| Secretos en todo el historial | Gitleaks |
| Dependencias vulnerables | `pnpm audit --prod` y Dependabot semanal |
| Pruebas | Tipos, unitarias y e2e contra PostgreSQL desechable |

Las acciones de GitHub están fijadas por commit.

## Carencias conocidas

| Carencia | Efecto |
| --- | --- |
| Desarrollo y producción comparten base de datos | Un error local afecta a datos reales. |
| Hay secretos pendientes de rotar | Quien los haya visto podría usarlos. |
| Render despliega sin esperar a CI | Puede publicarse código con comprobaciones en rojo. |
| Sin proveedor de correo ni verificación del correo | No se comprueba que el correo sea del usuario, y la recuperación de contraseña no llega en producción. |
| Administradores sin segundo factor | Una contraseña robada basta para entrar. |
| Auditoría en la misma base, sin alertas | Quien administre PostgreSQL puede desactivar el disparador; nadie recibe aviso de un ataque. |
| Si la base falla, el evento queda solo en el log | La auditoría puede tener huecos. |
| Sin prueba de penetración externa | Esta evaluación la hizo el propio equipo de desarrollo. |

## Datos personales en la auditoría

Las filas guardan identificadores y, a veces, IP. El correo va enmascarado. **Sobreviven 365 días al borrado de la cuenta**: el plazo y su base legal deben constar en la política de privacidad. Cambiarlo exige una migración (disparador) y `AUDIT_RETENTION_DAYS`.
