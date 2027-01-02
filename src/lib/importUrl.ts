export interface ImportUrlRequest {
  target: 'character' | 'look';
  url: string;
}

/** Validates an external URL pasted by the user or received via `?import=` (HTTP(S) only). */
export function normalizeImportUrl(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Validates a custom conversational split Agent URL (HTTPS, or HTTP for localhost dev only). */
export function normalizeAgentSplitUrl(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return parsed.toString();
    if (parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/** Extracts `?import=<url>&target=look` from a query string when valid. */
export function parseImportParams(search: string): ImportUrlRequest | null {
  const params = new URLSearchParams(search);
  const url = normalizeImportUrl(params.get('import'));
  if (!url) return null;
  const target = params.get('target') === 'look' ? 'look' : 'character';
  return { target, url };
}

/** Removes `import` and `target` parameters from a URL while preserving unrelated query params and hash. */
export function stripImportParams(href: string): string {
  try {
    const parsed = new URL(href);
    parsed.searchParams.delete('import');
    parsed.searchParams.delete('target');
    return parsed.pathname + (parsed.search ? parsed.search : '') + parsed.hash;
  } catch {
    return href;
  }
}

const MIME_EXT: Record<string, string> = {
  'application/octet-stream': '',
  'application/vnd.adobe.photoshop': '.psd',
  'application/x-photoshop': '.psd',
  'application/x-zip-compressed': '.zip',
  'application/zip': '.zip',
  'image/png': '.png',
  'image/vnd.adobe.photoshop': '.psd',
};

const sanitizeFileName = (raw: string): string =>
  raw
    .replace(/[/\\?%*:|"<>]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();

/** Picks a clean filename (preserving `.zip` / `.psd` / `.png` extension so `importLayered` recognizes it). */
export function extractImportFileName(url: string, contentDisposition?: string | null, contentType?: string | null): string {
  if (contentDisposition) {
    const utf8 = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(contentDisposition);
    if (utf8?.[1]) {
      try {
        const decoded = sanitizeFileName(decodeURIComponent(utf8[1]));
        if (decoded) return decoded;
      } catch {
        // fall through
      }
    }
    const quoted = /filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;]+)/i.exec(contentDisposition);
    const rawName = (quoted?.[1] ?? quoted?.[2] ?? '').trim();
    const clean = sanitizeFileName(rawName);
    if (clean) return clean;
  }

  let base = '';
  try {
    const pathname = new URL(url).pathname;
    const seg = decodeURIComponent(pathname.split('/').filter(Boolean).pop() ?? '');
    base = sanitizeFileName(seg);
  } catch {
    base = '';
  }

  const mime = (contentType ?? '').split(';')[0].trim().toLowerCase();
  const mimeExt = MIME_EXT[mime] ?? '';
  if (base && /\.(zip|psd|png)$/i.test(base)) return base;
  if (base && mimeExt) return `${base}${mimeExt}`;
  if (mimeExt) return `agent-import${mimeExt}`;
  return base || 'agent-import.zip';
}
