import { createInterface } from 'node:readline/promises';

type Input = NodeJS.ReadableStream & { isTTY?: boolean; setRawMode?: (mode: boolean) => unknown };
type Output = NodeJS.WritableStream;

/** Pregunta en texto visible (correo, nombre, confirmaciones). */
export async function ask(question: string, input: Input = process.stdin, output: Output = process.stdout): Promise<string> {
  const rl = createInterface({ input, output, terminal: false });
  output.write(question);
  try {
    const iterator = rl[Symbol.asyncIterator]();
    const { value } = await iterator.next();
    return typeof value === 'string' ? value.trim() : '';
  } finally {
    rl.close();
  }
}

/**
 * Lee una contraseña sin mostrarla (modo raw: no hay eco ni queda en el historial de la terminal).
 * Admite borrar con Retroceso y cancelar con Ctrl+C.
 */
export function askHidden(question: string, input: Input = process.stdin, output: Output = process.stdout): Promise<string> {
  if (!input.isTTY || !input.setRawMode) {
    return Promise.reject(new Error('Hace falta una terminal interactiva para escribir la contraseña (o use --generate-password).'));
  }
  output.write(question);
  input.setRawMode(true);
  input.resume();

  return new Promise((resolve, reject) => {
    let value = '';
    const finish = (error?: Error) => {
      input.setRawMode?.(false);
      input.pause();
      input.removeListener('data', onData);
      output.write('\n');
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk: Buffer | string) => {
      for (const char of chunk.toString('utf8')) {
        if (char === '\r' || char === '\n') return finish();
        if (char === '\u0003') return finish(new Error('Cancelado.'));
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else if (char >= ' ') value += char;
      }
    };
    input.on('data', onData);
  });
}
