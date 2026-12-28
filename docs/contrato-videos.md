# Contrato: vídeos de un anuncio

Título y descripción opcionales de cada vídeo, y máximo de vídeos según el plan. Los errores usan el formato habitual `{ error: { code, message, details } }`.

Estado: sin publicar. Sale junto con el resto de cambios del modelo de anuncios (ver [Publicación](modelo-anuncios.md#publicación)); hasta entonces la API publicada no devuelve estos campos.

## Título y descripción

| Campo | Tipo | Límite |
| --- | --- | --- |
| `title` | `string \| null` | 80 caracteres |
| `description` | `string \| null` | 300 caracteres |

Se recortan los espacios antes de medir; un texto vacío se guarda como `null`. Es un solo texto, sin traducir.

### Dónde se devuelven

| Respuesta | Forma |
| --- | --- |
| Anunciante, `PropertyMediaDto` | `title` y `description` en cada archivo (siempre `null` en fotos y documentos) |
| Administración, `GET /admin/properties/:id` | Igual, en cada elemento de `videos` |
| Pública, `PublicPropertyDto` | Nuevo `videoItems: { url, title, description }[]`, en el mismo orden que `videos` (que no cambia) |

### Dónde se envían

- **Subida normal:** `POST /advertiser/properties/:id/media`, campos `title` y `description` del formulario (en el cuerpo, no en la URL).
- **Subida directa:** `POST /advertiser/properties/:id/media/direct-upload/complete` con `{ uploadToken, title?, description? }`. Valide los textos antes de subir: si la confirmación responde 400, puede repetirla con el mismo `uploadToken`.
- **Editar:** `PATCH /advertiser/properties/:id/media/:mediaId` con `{ title?, description? }` → 200 con el `PropertyMediaDto`. Lo que no se envía no cambia; `null` o vacío lo quita.

Al duplicar un anuncio, la copia conserva los textos.

### Cuándo se puede editar

La misma regla que para añadir, quitar u ordenar archivos:

| Estado del anuncio | Resultado |
| --- | --- |
| Borrador, rechazado, vencido, suspendido | Se edita |
| En revisión | 409 `property_not_editable` |
| Publicado, pausado | 409 `review_required` con `details.fields: ["media"]`: hay que pasarlo a borrador, y deja de verse hasta que se apruebe |

En los demás estados (vendido, alquilado) responde 409 `property_not_editable`.

## Máximo de vídeos

Antes había un máximo fijo de **3 vídeos** por anuncio para todos. Ahora cada plan puede cambiarlo.

### En el plan: `videosPerListing: number | null`

| Valor | Significado |
| --- | --- |
| `null` | El máximo general: 3. Es el valor de todos los planes, así que nada cambia hasta que el administrador lo edite. **No** significa «sin límite» |
| `0` | El plan no incluye vídeos |
| `1` a `50` | Ese máximo, mayor o menor que 3 |

- Se devuelve en `PlanDto`: `GET /plans`, y `GET`, `POST`, `PATCH` de `/admin/plans`.
- Se edita con `POST /admin/plans` y `PATCH /admin/plans/:id` (opcional; `null` vuelve al general). Fuera de rango o con decimales: 400 `validation_error`.
- `POST /admin/plans/reset` lo devuelve a `null` en los planes iniciales.

### En el anuncio: `limits: { videos: number }`

En `AdvertiserPropertyDto`, ya resuelto con el plan **actual** de la cuenta (sin plan: 3). Nunca es `null`. Puede ser menor que los vídeos que el anuncio ya tiene: para saber si se puede añadir otro, compare `videos < limits.videos`.

### Al superarlo

**422 `media_limit_reached`** con `details: { kind: "video", limit: 3 }`. Es el código que ya existía para todos los archivos; solo se han añadido los `details`. Se comprueba en la subida normal, al pedir la subida directa (antes de enviar nada al proveedor) y otra vez al confirmarla.

### Si el plan baja el máximo

No se borra nada. Los vídeos que ya hay se ven, se ordenan, se editan y se pueden enviar a revisión; solo se impide añadir más hasta quedar por debajo. Duplicar un anuncio copia todos sus vídeos aunque superen el máximo.

## Errores

| HTTP | `code` | `details` | Cuándo |
| --- | --- | --- | --- |
| 400 | `validation_error` | Por campo | Texto demasiado largo o de otro tipo |
| 404 | `not_found` | `reason: "property_not_found"` o `"media_not_found"` | No existe o es de otra cuenta |
| 409 | `review_required`, `property_not_editable` | Ver arriba | Estado del anuncio |
| 409 | `stale_property` | — | El estado cambió mientras se guardaba: vuelva a cargarlo |
| 422 | `media_limit_reached` | `kind`, `limit` | Máximo alcanzado |
| 422 | `media_text_not_supported` | — | Texto en una foto o un documento |
