import { UploadPolicies, matchesSignature } from '../storage/upload-policies';

const TIMEOUT_MS = 5_000;
const PICTURE_SIZE = 512;

export interface DownloadedPicture {
  data: Buffer;
  mimeType: string;
}

/**
 * Dirección de la foto en el tamaño que guardamos, o `null` si no es de Google. La API solo descarga de los
 * servidores de imágenes de Google: así nadie puede usarla para llegar a otras direcciones (SSRF).
 */
export function googlePictureUrl(picture: string): string | null {
  let url: URL;
  try {
    url = new URL(picture);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
  if (!url.hostname.endsWith('.googleusercontent.com')) return null;
  // `…=s96-c` es una miniatura de 96 px.
  url.pathname = url.pathname.replace(/=s\d+(-c)?$/, `=s${PICTURE_SIZE}-c`);
  return url.toString();
}

/** Descarga la foto con límite de tiempo y de tamaño. `null` si no hay una imagen válida. */
export async function downloadGooglePicture(picture: string): Promise<DownloadedPicture | null> {
  const url = googlePictureUrl(picture);
  if (!url) return null;
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok || !response.body) return null;

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > UploadPolicies.avatar.maxBytes) return null;
    chunks.push(Buffer.from(chunk));
  }
  const data = Buffer.concat(chunks);
  const mimeType = Object.keys(UploadPolicies.avatar.allowed).find((type) => matchesSignature(type, data));
  return mimeType ? { data, mimeType } : null;
}
