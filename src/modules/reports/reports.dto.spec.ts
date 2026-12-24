import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ReportReason } from '../../generated/prisma/client';
import { CreatePropertyReportDto, REPORT_DETAILS_MAX, REPORT_DETAILS_MIN, ReportCasesQueryDto, ResolveReportCaseDto } from './reports.dto';

function check<T extends object>(type: new () => T, input: object): { dto: T; invalid: string[] } {
  const dto = plainToInstance(type, input);
  return { dto, invalid: validateSync(dto, { whitelist: true, forbidNonWhitelisted: true }).map((error) => error.property) };
}

describe('CreatePropertyReportDto', () => {
  const invalid = (input: object) => check(CreatePropertyReportDto, input).invalid;

  it.each(Object.values(ReportReason).filter((reason) => reason !== 'other'))('acepta «%s» sin explicación', (reason) => {
    expect(invalid({ reason })).toEqual([]);
  });

  it.each([undefined, null, '', 'FRAUD', 'spam', 3, ['fraud'], {}])('rechaza el motivo %p', (reason) => {
    expect(invalid({ reason })).toContain('reason');
  });

  it.each([undefined, null, '', '   ', 'x'.repeat(REPORT_DETAILS_MIN - 1)])('con «other» exige una explicación (%p)', (details) => {
    expect(invalid({ reason: 'other', details })).toEqual(['details']);
  });

  it('respeta los límites de longitud, sin contar espacios de los extremos', () => {
    const at = (length: number) => invalid({ reason: 'fraud', details: 'x'.repeat(length) });
    expect(at(REPORT_DETAILS_MIN - 1)).toEqual(['details']);
    expect(at(REPORT_DETAILS_MIN)).toEqual([]);
    expect(at(REPORT_DETAILS_MAX)).toEqual([]);
    expect(at(REPORT_DETAILS_MAX + 1)).toEqual(['details']);
    expect(invalid({ reason: 'fraud', details: `   ${'x'.repeat(REPORT_DETAILS_MIN - 1)}   ` })).toEqual(['details']);
    expect(check(CreatePropertyReportDto, { reason: 'fraud', details: '  Pide un depósito.  ' }).dto.details).toBe('Pide un depósito.');
  });

  it.each([undefined, null, '', '   '])('trata %p como «sin explicación» si el motivo no la exige', (details) => {
    expect(invalid({ reason: 'fraud', details })).toEqual([]);
  });

  it.each([0, false, 12, true, ['texto largo aquí'], { a: 1 }])('rechaza una explicación que no es texto (%p)', (details) => {
    expect(invalid({ reason: 'fraud', details })).toEqual(['details']);
  });

  it('rechaza campos que no existen', () => {
    expect(invalid({ reason: 'fraud', reporterId: 'otro' })).toEqual(['reporterId']);
  });
});

describe('ResolveReportCaseDto', () => {
  const invalid = (input: object) => check(ResolveReportCaseDto, input).invalid;

  it.each(['dismiss', 'uphold'])('«%s» no necesita motivo', (decision) => expect(invalid({ decision })).toEqual([]));

  it.each([undefined, null, '', '   ', 'x'.repeat(601), 5])('«suspend» exige un motivo válido (%p)', (note) => {
    expect(invalid({ decision: 'suspend', note })).toEqual(['note']);
  });

  it('acepta el motivo y la nota interna en su longitud máxima', () => {
    expect(invalid({ decision: 'suspend', note: 'x'.repeat(600), internalNote: 'x'.repeat(600) })).toEqual([]);
    expect(invalid({ decision: 'dismiss', internalNote: 'x'.repeat(601) })).toEqual(['internalNote']);
  });

  it.each([0, -1, 1.5, 'x'])('rechaza expectedReportCount %p', (expectedReportCount) => {
    expect(invalid({ decision: 'dismiss', expectedReportCount })).toEqual(['expectedReportCount']);
  });

  it.each([undefined, 'approve', ''])('rechaza la decisión %p', (decision) => expect(invalid({ decision })).toEqual(['decision']));
});

describe('ReportCasesQueryDto', () => {
  it('usa los casos abiertos y los más recientes por defecto', () => {
    const { dto, invalid } = check(ReportCasesQueryDto, {});
    expect(invalid).toEqual([]);
    expect(dto).toMatchObject({ status: 'open', sortBy: 'lastReportAt', sortOrder: 'desc', page: 1, pageSize: 12 });
  });

  it.each([
    ['status', 'upheld'], ['reason', 'spam'], ['sortBy', 'ownerId'], ['sortOrder', 'up'], ['q', 'x'.repeat(81)],
    ['page', '0'], ['page', '1.5'], ['page', 'abc'], ['pageSize', '0'], ['pageSize', '101'],
  ])('rechaza %s=%s', (field, value) => expect(check(ReportCasesQueryDto, { [field]: value }).invalid).toEqual([field]));

  it('acepta los extremos', () => {
    expect(check(ReportCasesQueryDto, { status: 'all', reason: 'other', q: 'x'.repeat(80), pageSize: '100' }).invalid).toEqual([]);
  });
});
