# Modelo de datos de los anuncios

`Property` tenía 46 columnas y los listados las leían todas. Ahora un anuncio se reparte así:

| Tabla | Relación | Contenido |
| --- | --- | --- |
| `Property` | — | Lo que usan listados, buscador y mapa: precio, ubicación, superficies, habitaciones, equipamiento, estado y fechas |
| `PropertyDetail` | 1:1 | Textos, características, calefacción, planta, año, aseos, salones y cocinas |
| `PropertyContact` | 1:1 | Datos de contacto del anuncio |
| `PropertyModerationLog` | 1:N | Cada paso por revisión, con la nota **que ve el anunciante** |

Las tres tablas nuevas se borran con el anuncio. **El JSON de la API no cambia**: el frontend no necesita adaptarse.

## Reglas para el código

- `src/modules/properties/property-record.ts` es el único módulo que conoce el reparto. Los servicios trabajan con el anuncio completo.
- **Leer:** `include: propertyInclude` y, si se necesitan campos de varias tablas, `toFullProperty(fila)`.
- **Crear:** `property.create({ data: { ...toCreateData(datos), owner } })`. Crea las tres filas en una operación.
- **Modificar:** `updatePropertyIf(tx, id, condición, datos)` dentro de una transacción. Cambia siempre `updatedAt`, aunque solo cambie un texto: de ello depende `409 stale_property`.
- **Moderar:** `recordModeration(tx, …)` en la misma transacción que cambia el estado. La nota vigente es la de la última entrada.
- Los motivos internos (p. ej. por qué se bloqueó una cuenta) van solo en `PropertyStatusHistory`, nunca en `PropertyModerationLog`.
- **Columna nueva en una tabla 1:1:** añadirla también a `EMPTY_DETAIL` o `EMPTY_CONTACT`; TypeScript y una prueba lo exigen.
- **DTO:** los de entrada están en `owner/dto/` y los de respuesta en `property.dto.ts` y `admin/admin-properties-response.dto.ts`. Swagger se genera a partir de ellos con `pnpm openapi`.

## Validación por tipo de inmueble

Las reglas están en `domain/property-type.rules.ts`.

| Tipo | No admite | Superficie obligatoria al enviar |
| --- | --- | --- |
| Casa, apartamento, loft, penthouse | — | `area` |
| Terreno | Habitaciones, baños, aseos, salones, cocinas, plazas, planta, año, calefacción, clase energética | `lotArea` |
| Comercial | Habitaciones, salones | `area` |

- Un dato que no aplica devuelve `422 field_not_applicable` con `details.fields`. `0`, `null` y vacío significan «sin dato» y se aceptan.
- Al cambiar de tipo se vacía lo que no aplica al nuevo.
- La API sigue admitiendo solo los cuatro tipos residenciales. Las reglas de terreno y comercial quedan listas para cuando se decida abrirlos.

## Fechas

Todas las columnas de fecha y hora son `timestamptz(3)`. El adaptador de Prisma envía las fechas en UTC sin indicar la zona, así que la conexión debe estar en UTC. `pg-pool-config.ts` lo fija, salvo en el pooler de Supabase, que ignora la opción: allí la base ya está en UTC y no debe cambiarse.

## Diferencias con la propuesta inicial

- `amenities` sigue en `Property`: el buscador filtra por ese campo, y en otra tabla el filtro no mejoraría.
- Se conservan los índices de estado con fecha: los usan los listados de administración.
- Las fechas guardan milisegundos (`timestamptz(3)`), necesarios para detectar ediciones simultáneas.

## Publicación

La migración `20261228090000_split_property` copia los datos, comprueba que todos coinciden y solo entonces borra las columnas antiguas. Si algo no coincide, se cancela entera. **La versión anterior de la API no funciona con el esquema nuevo**, y la nueva no funciona con el anterior: hay que cambiar ambos a la vez, con el servicio detenido.

1. Ensayar la migración con una copia reciente de los datos en una base local.
2. Suspender el servicio en Render.
3. Hacer la copia de seguridad con el servicio ya detenido.
4. Aplicar la migración con `pnpm exec prisma migrate deploy` contra la base de producción. Aplica también las migraciones `video_text` y `plan_video_limit`, que solo añaden columnas vacías (ver [contrato-videos.md](contrato-videos.md)).
5. Publicar el código y reanudar el servicio.
6. Comprobar el catálogo, una ficha, la edición de un anuncio y el panel de administración.

Volver atrás después del paso 4 requiere restaurar la copia de seguridad.
