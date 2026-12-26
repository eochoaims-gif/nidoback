# Contrato: servicios, pedidos y pagos

Extras de pago que un anunciante compra sueltos, aparte de su plan. El proveedor de pagos aún no está elegido:
con `PAYMENT_DRIVER=none` (por defecto) **no se puede comprar nada** y `checkoutEnabled` es `false`.

Rutas bajo `/api/v1`. Errores con el formato habitual: `{ "error": { code, message, details } }`; en 401, 403 y 404
el motivo concreto va en `details.reason`. Precios en CHF enteros. Fechas en ISO 8601.

## Reglas

- El precio lo pone siempre el backend y queda guardado en el pedido, aunque la tarifa cambie después.
- Un servicio se activa solo cuando el proveedor confirma el pago al backend, nunca porque lo diga el navegador.
- Una confirmación repetida se aplica una sola vez.
- Nido no recibe ni guarda datos de tarjetas: el pago se hace en la página del proveedor (`checkoutUrl`).

## Tipos

```ts
type ServiceKind = "featured_listing" | "listing_renewal" | "extra_listing";
type OrderStatus = "pending" | "paid" | "failed" | "cancelled" | "refunded";
type AdvertiserKind = "owner" | "representative" | "agency";
type ServiceText = { name: string; description: string };
type ServiceContent = { es: ServiceText; en?: ServiceText; "de-CH"?: ServiceText; fr?: ServiceText }; // si falta un idioma, usar es

type Service = {
  id: string;                 // slug
  kind: ServiceKind;
  priceCHF: number;
  durationDays: number;
  requiresProperty: boolean;  // false solo en extra_listing
  advertiserKinds: AdvertiserKind[]; // [] = todos
  planIds: string[];                 // [] = todos los planes
  content: ServiceContent;
  sortOrder: number;
};

type Eligibility = { eligible: boolean; reason: IneligibleReason | null };
type MyService = Service & Eligibility; // de la cuenta, sin mirar ningún anuncio
type MyServices = {
  checkoutEnabled: boolean;
  items: MyService[];
  properties: { id: string; services: ({ id: string } & Eligibility)[] }[]; // uno por anuncio de propertyIds
};

type AdminService = Omit<Service, "priceCHF" | "durationDays"> & {
  priceCHF: number | null;    // null = sin definir; entonces no se puede activar
  durationDays: number | null;
  active: boolean;
  ordersCount: number;
  createdAt: string;
  updatedAt: string;
};

type Order = {
  id: string;
  number: number;             // número correlativo para mostrar
  status: OrderStatus;
  service: { id: string; kind: ServiceKind; content: ServiceContent }; // textos en el momento de la compra
  amountCHF: number;
  durationDays: number;
  property: { id: string | null; title: string } | null; // id null = anuncio borrado; property null = extra_listing
  checkoutUrl: string | null; // solo si está pendiente y dentro de plazo
  expiresAt: string | null;   // límite para pagar, solo si está pendiente
  effect: { startsAt: string; endsAt: string; active: boolean } | null; // null = aún no aplicado
  activationPending: boolean; // cobrado, pero no se pudo aplicar: lo revisa administración
  createdAt: string;
  paidAt: string | null;
};

type AdminOrder = Order & {
  buyer: { id: string; name: string; email: string } | null; // null = cuenta eliminada
  provider: string;
  providerReference: string | null;
  issue: OrderIssue | null;   // no null = requiere atención
};

type AdminOrderDetail = AdminOrder & {
  events: PaymentEvent[]; // del más antiguo al más reciente
};

type PaymentEvent = {
  id: string;
  type: "paid" | "failed" | "cancelled" | "refunded";
  result: "applied" | "ignored" | "mismatch" | "unmatched";
  amountCHF: number | null;   // puede tener céntimos
  repeats: number;            // veces que el proveedor volvió a enviar este mismo aviso
  receivedAt: string;
};

type AdminPaymentEvent = PaymentEvent & {
  provider: string;
  providerReference: string | null;
  order: { id: string; number: number } | null; // null = unmatched
  reportedOrderId: string | null;               // solo en unmatched: el pedido que indicaba el aviso
};
```

Los listados devuelven `{ items, total, page, pageSize, totalPages }`.

## Público

| Ruta | Respuesta |
|---|---|
| `GET /services` | `{ checkoutEnabled: boolean, items: Service[] }`: solo los activos |

## Anunciante (rol `ADVERTISER`)

| Ruta | Notas |
|---|---|
| `GET /me/services?propertyIds=` | `MyServices`. `propertyIds`: hasta 50 separados por comas; los ajenos o inexistentes se omiten |
| `POST /me/orders` | `{ serviceId, propertyId?, expectedPriceCHF, locale? }` → 201 `Order` con `checkoutUrl`: redirigir ahí al usuario |
| `GET /me/orders?page&pageSize&status&propertyId` | Más recientes primero. `status` admite varios separados por comas |
| `GET /me/orders/:id` | Para consultar el resultado al volver del pago |
| `POST /me/orders/:id/cancel` | 200 `Order`. 409 `order_not_pending` |

`expectedPriceCHF` es el precio que vio el usuario: si ha cambiado, 409 `price_changed` con `details.priceCHF`.
Repetir la compra mientras hay un pedido pendiente igual devuelve ese mismo pedido, sin crear otro.

`locale` (`es`, `en`, `de-CH`, `fr`) es el idioma de la página de pago y de la vuelta; por defecto, el de la cuenta.

Pasado `expiresAt` (60 minutos), una tarea cada 10 minutos marca el pedido como `cancelled`; `checkoutUrl` deja de enviarse en el momento.

El proveedor devuelve al usuario a `PAYMENT_RETURN_URL` (`/{locale}/dashboard/compras?order=<id>`), haya pagado o no. Esa página **no** debe dar el pago por hecho:
consulta `GET /me/orders/:id` hasta que deje de estar en `pending` (la confirmación puede tardar unos segundos).

### Motivos y errores

`IneligibleReason`, que coincide con el error de `POST /me/orders`:

| Motivo | HTTP | Significado |
|---|---|---|
| `verification_required` | 403 | La cuenta de anunciante no está verificada |
| `service_not_eligible` | 422 | No se ofrece a su tipo de anunciante o a su plan |
| `plan_required` | 422 | `extra_listing` necesita un plan activo |
| `property_not_published` | 422 | Destacar y renovar exigen un anuncio publicado; renovar admite también uno pausado |
| `property_without_expiry` | 422 | El anuncio no caduca: no hay nada que renovar |
| `already_featured` | 422 | Administración ya lo destacó sin fecha de fin |

Solo en `POST /me/orders`: 409 `checkout_disabled`, 404 `service_not_found`, 404 `property_not_found`,
422 `property_required`, 422 `property_not_allowed`, 409 `price_changed`, 409 `order_in_progress` (otra petición igual
a la vez) y 502 `payment_provider_error`.

## Administración (rol `ADMIN`)

| Ruta | Notas |
|---|---|
| `GET /admin/services` | `{ checkoutEnabled, provider, items: AdminService[] }`, también los inactivos. `provider`: `none` sin proveedor |
| `POST /admin/services` | `{ id, kind, content, priceCHF?, durationDays?, advertiserKinds?, planIds?, active?, sortOrder? }`. 409 `service_id_taken` |
| `PATCH /admin/services/:id` | Los mismos campos menos `id` y `kind`, que no cambian |
| `DELETE /admin/services/:id` | 204. 409 `service_in_use` `{ orders }` si tiene pedidos: archivar con `active: false` |
| `GET /admin/orders?page&pageSize&status&kind&serviceId&buyerId&propertyId&needsAttention&q&from&to&sortBy&sortOrder` | `AdminOrder`. `from` y `to` filtran por `createdAt`. `sortBy`: `createdAt` (por defecto), `paidAt`, `amountCHF` o `number`. `q`: número, nombre o correo del comprador, o título del anuncio |
| `GET /admin/orders/counts` | `{ byStatus: Record<OrderStatus, number>, needsAttention: number }` |
| `GET /admin/orders/:id` | `AdminOrderDetail` |
| `POST /admin/orders/:id/activate` | Reintenta aplicar un pedido cobrado con `issue`. 409 `order_not_activatable`; si sigue sin poder, 200 con `issue` |
| `GET /admin/payments/events?page&pageSize&type&result&orderId&from&to` | `AdminPaymentEvent`, más recientes primero. `type` y `result` admiten varios separados por comas. `from` y `to` filtran por `receivedAt` |

`result` de un aviso: `applied` (cambió el pedido), `ignored` (auténtico, pero sin efecto: p. ej. otro cobro anunciado de un pedido ya
pagado), `mismatch` (importe o moneda incorrectos: no se activó nada) y `unmatched` (no corresponde a ningún pedido).

Qué **no** aparece en la lista:

- Los avisos con la firma incorrecta: se rechazan y no se guardan, porque no vienen del proveedor.
- Los repetidos como filas nuevas: suman en `repeats`.
- Los fallos internos: no se guarda nada a medias y el proveedor reintenta.

`applied` no garantiza que el servicio se activara: si no se pudo, lo dice `issue` del pedido.

Límites: `priceCHF` 1–100 000, `durationDays` 1–3650 (`listing_renewal`, mínimo 7), `name` 60 y `description` 300.
Activar sin precio o duración: 422 `service_incomplete` con `details.missing`. Renovación de menos de 7 días: 422 `invalid_duration`. Plan inexistente: 422 `unknown_plan` con `details.planIds`.

`OrderIssue`: `amount_mismatch` (el importe cobrado no coincide; no se activa), `buyer_deleted`, `property_deleted`,
`property_not_published`, `property_without_expiry`, `already_featured`.

## Qué hace cada servicio

| Tipo | Efecto al confirmarse el pago |
|---|---|
| `featured_listing` | Destaca el anuncio `durationDays` días; si ya lo estaba por compra, los suma. Al terminar, deja de destacarse |
| `listing_renewal` | Suma `durationDays` días a la fecha de vencimiento |
| `extra_listing` | Una plaza más durante `durationDays` días. `limit` y `remaining` de `/me/advertiser/quota` ya la incluyen |

- `featuredUntil` (fecha o `null`) llega junto a `featured` en los anuncios del anunciante y en el detalle de administración.
  `featured: true` con `featuredUntil: null` = destacado por administración, sin fecha de fin.
- El tiempo sigue corriendo aunque el anuncio se pause.
- Al terminar una plaza adicional no se retira ningún anuncio: simplemente no se puede enviar otro por encima del cupo.
- Un reembolso marca el pedido como `refunded` y retira la plaza adicional. El destacado y la renovación no se deshacen
  solos: los ajusta administración.
- Historial del anuncio en administración: acción nueva `renewed`; `featured` y `unfeatured` pueden llegar con autor `null` (sistema).

## Probar en local

Con `PAYMENT_DRIVER=fake` (rechazado en producción), `checkoutUrl` apunta a la propia API y simula el pago al abrirlo:
añada `?result=paid`, `failed` o `cancelled` (por defecto, `paid`). Después redirige a `PAYMENT_RETURN_URL`.

## Conectar un proveedor real

1. Implementar `PaymentProvider` (`src/modules/payments/payment-provider.ts`): crear el pago, verificar la firma del aviso y traducirlo.
2. Añadirlo a `PAYMENT_DRIVER` y a la factoría de `payments.module.ts`.
3. Registrar en su panel `POST /api/v1/payments/webhook`.

Fuera de este contrato: suscripciones y renovación automática de planes, facturas e IVA, y emitir reembolsos desde Nido.
