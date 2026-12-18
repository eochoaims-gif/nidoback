import { PassThrough } from 'node:stream';
import { askHidden } from './terminal-prompt';

function fakeTerminal() {
  const input = Object.assign(new PassThrough(), { isTTY: true, rawModes: [] as boolean[], setRawMode(mode: boolean) { this.rawModes.push(mode); } });
  const output = new PassThrough();
  let written = '';
  output.on('data', (chunk) => (written += chunk.toString()));
  return { input, output, written: () => written };
}

describe('askHidden', () => {
  it('lee la contraseña sin escribirla en la salida y admite borrar', async () => {
    const terminal = fakeTerminal();
    const answer = askHidden('Contraseña: ', terminal.input, terminal.output);
    terminal.input.write('Secreta-1x');
    terminal.input.write('\u007f2\r');

    await expect(answer).resolves.toBe('Secreta-12');
    expect(terminal.written()).not.toContain('Secreta');
    expect(terminal.input.rawModes).toEqual([true, false]);
  });

  it('se cancela con Ctrl+C', async () => {
    const terminal = fakeTerminal();
    const answer = askHidden('Contraseña: ', terminal.input, terminal.output);
    terminal.input.write('abc\u0003');
    await expect(answer).rejects.toThrow('Cancelado');
  });

  it('no funciona sin terminal interactiva', async () => {
    const input = new PassThrough();
    await expect(askHidden('x', input, new PassThrough())).rejects.toThrow(/terminal interactiva/);
  });
});
