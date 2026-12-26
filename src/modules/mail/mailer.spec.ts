import { type MailMessage, PermanentMailError, sendWithRetry } from './mailer';

const message: MailMessage = { to: 'a@nido.ch', subject: 's', text: 't' };
const mailer = (send: jest.Mock) => ({ id: 'x', enabled: true, send });

describe('sendWithRetry', () => {
  it('no repite un envío correcto', async () => {
    const send = jest.fn().mockResolvedValue(undefined);
    await sendWithRetry(mailer(send), message, [0, 0]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('reintenta un fallo pasajero', async () => {
    const send = jest.fn().mockRejectedValueOnce(new Error('red')).mockResolvedValue(undefined);
    await sendWithRetry(mailer(send), message, [0, 0]);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('se rinde al agotar los intentos y conserva el error', async () => {
    const send = jest.fn().mockRejectedValue(new Error('caído'));
    await expect(sendWithRetry(mailer(send), message, [0, 0])).rejects.toThrow('caído');
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('no insiste si el proveedor lo rechaza', async () => {
    const send = jest.fn().mockRejectedValue(new PermanentMailError('dirección no válida'));
    await expect(sendWithRetry(mailer(send), message, [0, 0])).rejects.toThrow('dirección');
    expect(send).toHaveBeenCalledTimes(1);
  });
});
