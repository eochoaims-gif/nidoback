import { Operation, PropertyStatus } from '../../../generated/prisma/client';
import { PropertyStatusMachine } from './property-status.machine';

describe('PropertyStatusMachine', () => {
  it('permite al anunciante enviar un borrador a revisión', () => {
    expect(PropertyStatusMachine.canTransition(PropertyStatus.draft, PropertyStatus.in_review, 'owner', Operation.venta)).toBe(true);
  });

  it('solo un administrador publica o rechaza', () => {
    expect(PropertyStatusMachine.canTransition(PropertyStatus.in_review, PropertyStatus.published, 'owner', Operation.venta)).toBe(false);
    expect(PropertyStatusMachine.canTransition(PropertyStatus.in_review, PropertyStatus.published, 'admin', Operation.venta)).toBe(true);
    expect(PropertyStatusMachine.canTransition(PropertyStatus.in_review, PropertyStatus.rejected, 'admin', Operation.venta)).toBe(true);
  });

  it('no permite vender un arriendo ni alquilar una venta', () => {
    expect(PropertyStatusMachine.canTransition(PropertyStatus.published, PropertyStatus.sold, 'owner', Operation.arriendo)).toBe(false);
    expect(PropertyStatusMachine.canTransition(PropertyStatus.published, PropertyStatus.rented, 'owner', Operation.venta)).toBe(false);
    expect(PropertyStatusMachine.availableTransitions(PropertyStatus.published, 'owner', Operation.ambas)).toEqual(
      expect.arrayContaining([PropertyStatus.paused, PropertyStatus.sold, PropertyStatus.rented]),
    );
  });

  it('vendida y alquilada son estados finales', () => {
    expect(PropertyStatusMachine.availableTransitions(PropertyStatus.sold, 'owner', Operation.venta)).toEqual([]);
    expect(PropertyStatusMachine.availableTransitions(PropertyStatus.rented, 'owner', Operation.arriendo)).toEqual([]);
  });

  it('solo el sistema marca anuncios como vencidos', () => {
    expect(PropertyStatusMachine.canTransition(PropertyStatus.published, PropertyStatus.expired, 'owner', Operation.venta)).toBe(false);
    expect(PropertyStatusMachine.canTransition(PropertyStatus.published, PropertyStatus.expired, 'system', Operation.venta)).toBe(true);
  });

  it('un administrador suspende y reactiva; no toca la pausa del anunciante', () => {
    expect(PropertyStatusMachine.availableTransitions(PropertyStatus.published, 'admin', Operation.venta)).toEqual([PropertyStatus.suspended]);
    expect(PropertyStatusMachine.availableTransitions(PropertyStatus.suspended, 'admin', Operation.venta)).toEqual([PropertyStatus.published]);
    expect(PropertyStatusMachine.availableTransitions(PropertyStatus.paused, 'admin', Operation.venta)).toEqual([]);
  });

  it('un rechazado puede enviarse directamente a revisión o volver a borrador, solo por el anunciante', () => {
    expect(PropertyStatusMachine.availableTransitions(PropertyStatus.rejected, 'owner', Operation.venta)).toEqual([PropertyStatus.in_review, PropertyStatus.draft]);
    expect(PropertyStatusMachine.availableTransitions(PropertyStatus.rejected, 'admin', Operation.venta)).toEqual([]);
  });

  it('edición según el estado', () => {
    expect(PropertyStatusMachine.editing(PropertyStatus.draft)).toBe('full');
    expect(PropertyStatusMachine.editing(PropertyStatus.published)).toBe('partial');
    expect(PropertyStatusMachine.editing(PropertyStatus.paused)).toBe('partial');
    for (const status of [PropertyStatus.in_review, PropertyStatus.sold, PropertyStatus.rented]) expect(PropertyStatusMachine.editing(status)).toBe('none');
  });

  it('el anunciante reactiva su pausa, pero un anuncio suspendido debe corregirse y pasar por revisión', () => {
    expect(PropertyStatusMachine.canTransition(PropertyStatus.paused, PropertyStatus.published, 'owner', Operation.venta)).toBe(true);
    expect(PropertyStatusMachine.availableTransitions(PropertyStatus.suspended, 'owner', Operation.venta)).toEqual([PropertyStatus.in_review, PropertyStatus.draft]);
    expect(PropertyStatusMachine.isEditable(PropertyStatus.suspended)).toBe(true);
  });
});
