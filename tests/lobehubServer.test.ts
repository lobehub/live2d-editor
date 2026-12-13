import { describe, expect, it } from 'vitest';
import superjson from 'superjson';
import { MAX_UPLOAD_BYTES, uploadToLobehub } from '../src/server/lobehub/upload.ts';
import { isSameOriginRequest } from '../src/server/lobehub/cookies.ts';
import { isAllowedImageHost, proxyImage } from '../src/server/lobehub/imageProxy.ts';
import { ALLOWED_PROCEDURES, parseProcedures, proxyTrpc } from '../src/server/lobehub/proxy.ts';
import { createLobehubSession } from '../src/server/lobehub/session.ts';
import { lobehubSignInUrl } from '../src/server/lobehub/signIn.ts';
import { buildPrototypePrompt, descriptionFromPrompt, encodeTrpcInput } from '../src/lib/lobehub.ts';

const req = (url: string, init: RequestInit = {}) => new Request(url, init);

describe('sign-in return', () => {
  it('goes through LobeHub\'s sign-in and comes back through the live2d-studio return route', () => {
    const u = new URL(lobehubSignInUrl('https://lobehub.com', '/models?x=1'));
    expect(u.origin + u.pathname).toBe('https://lobehub.com/signin');
    const cb = new URL(u.searchParams.get('callbackUrl')!, 'https://lobehub.com');
    expect(cb.pathname).toBe('/api/live2d-studio/return');
    expect(cb.searchParams.get('to')).toBe('/models?x=1');
  });
  it('never returns to another site', () => {
    for (const bad of ['https://evil.test', '//evil.test', '/\\evil.test', null]) {
      const cb = new URL(new URL(lobehubSignInUrl('https://lobehub.com', bad as string | null)).searchParams.get('callbackUrl')!, 'https://lobehub.com');
      expect(cb.searchParams.get('to')).toBe('/');
    }
  });
});

describe('same-origin check for writes', () => {
  it('accepts our own origin and refuses a sibling lobehub.com site', () => {
    expect(isSameOriginRequest(req('https://live2d.lobehub.com/api/x', { headers: { origin: 'https://live2d.lobehub.com' }, method: 'POST' }))).toBe(true);
    expect(isSameOriginRequest(req('https://live2d.lobehub.com/api/x', { headers: { origin: 'https://studio.lobehub.com' }, method: 'POST' }))).toBe(false);
    expect(isSameOriginRequest(req('https://live2d.lobehub.com/api/x', { headers: { 'sec-fetch-site': 'cross-site' }, method: 'POST' }))).toBe(false);
  });
});

describe('tRPC proxy', () => {
  it('only forwards the procedures this app uses, alone or batched', () => {
    expect(parseProcedures('image.createImage')).toEqual(['image.createImage']);
    expect(parseProcedures('generation.getGenerationStatus,image.createImage')).toHaveLength(2);
    for (const bad of ['user.deleteAccount', '../x', 'image.createImage,file.deleteAll', '']) expect(parseProcedures(bad)).toBeNull();
    expect(ALLOWED_PROCEDURES.has('image.createImage')).toBe(true);
  });
  it('refuses a write that does not come from this app, or without a LobeHub cookie', async () => {
    const cross = await proxyTrpc(req('https://x.lobehub.com/api/trpc/lambda/image.createImage', { body: '{}', headers: { cookie: 'a=b', origin: 'https://evil.test' }, method: 'POST' }), 'image.createImage', (() => { throw new Error('must not call'); }) as never);
    expect(cross.status).toBe(403);
    const anon = await proxyTrpc(req('https://x.lobehub.com/api/trpc/lambda/image.createImage', { body: '{}', headers: { origin: 'https://x.lobehub.com' }, method: 'POST' }), 'image.createImage');
    expect(anon.status).toBe(401);
    expect((await proxyTrpc(req('https://x.lobehub.com/a', { headers: { cookie: 'a=b' } }), 'user.deleteAccount')).status).toBe(400);
  });
  it('forwards the cookie, never follows redirects, and hands LobeHub\'s Set-Cookie back', async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const upstream = new Response('{"ok":1}', { headers: { 'content-type': 'application/json' } });
    upstream.headers.append('set-cookie', 'session=renewed; Path=/');
    const res = await proxyTrpc(
      req('https://x.lobehub.com/api/trpc/lambda/image.createImage?batch=1', { body: '{"0":{}}', headers: { cookie: 'session=abc', 'content-type': 'application/json', origin: 'https://x.lobehub.com' }, method: 'POST' }),
      'image.createImage',
      (async (url: URL, init: RequestInit) => { seen = { init, url: String(url) }; return upstream; }) as never,
    );
    expect(seen!.url).toBe('https://app.lobehub.com/trpc/lambda/image.createImage?batch=1');
    expect((seen!.init.headers as Record<string, string>).cookie).toBe('session=abc');
    expect(seen!.init.redirect).toBe('manual');
    expect(res.headers.getSetCookie()).toEqual(['session=renewed; Path=/']);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
  it('never forwards a workspace: the studio is personal', async () => {
    let sent: Record<string, string> = {};
    const ok = (async (_u: URL, init: RequestInit) => { sent = init.headers as Record<string, string>; return new Response('{}'); }) as never;
    await proxyTrpc(req('https://x/a?batch=1', { headers: { cookie: 'c', 'x-workspace-id': 'ws_12-ab' } }), 'generation.getGenerationStatus', ok);
    expect(sent['x-workspace-id']).toBeUndefined();
  });
  it('does not allow listing workspaces', () => {
    expect(parseProcedures('workspace.list')).toBeNull();
  });
});

describe('LobeHub session', () => {
  it('reads the signed-in user and renews a session that asks for it', async () => {
    const calls: string[] = [];
    const s = createLobehubSession({
      appUrl: 'https://lobehub.com',
      fetch: (async (url: URL, init: RequestInit) => {
        calls.push(`${init.method} ${url.pathname}`);
        const r = new Response(JSON.stringify({ needsRefresh: init.method === 'GET', user: { id: 'u1', name: 'Lin' } }));
        if (init.method === 'POST') r.headers.append('set-cookie', 'session=new');
        return r;
      }) as never,
    });
    const out = await s.read('session=old');
    expect(out.user).toEqual({ email: null, id: 'u1', image: null, name: 'Lin' });
    expect(calls).toEqual(['GET /api/auth/get-session', 'POST /api/auth/get-session']);
    expect(out.setCookies).toEqual(['session=new']);
  });
  it('is signed out without a cookie, and does not ask LobeHub', async () => {
    const s = createLobehubSession({ appUrl: 'https://lobehub.com', fetch: (() => { throw new Error('no call'); }) as never });
    expect((await s.read(null)).user).toBeNull();
  });
});

describe('image proxy', () => {
  it('only fetches from LobeHub\'s own hosts over https', async () => {
    expect(isAllowedImageHost('app.lobehub.com')).toBe(true);
    expect(isAllowedImageHost('abc.r2.cloudflarestorage.com')).toBe(true);
    for (const h of ['evil.test', 'lobehub.com.evil.test', 'localhost', '169.254.169.254']) expect(isAllowedImageHost(h)).toBe(false);
    const nofetch = (() => { throw new Error('no call'); }) as never;
    expect((await proxyImage(req('https://x/api/image?url=http%3A%2F%2Fapp.lobehub.com%2Fa.png'), nofetch)).status).toBe(400);
    expect((await proxyImage(req('https://x/api/image?url=https%3A%2F%2Fevil.test%2Fa.png'), nofetch)).status).toBe(400);
    expect((await proxyImage(req('https://x/api/image'), nofetch)).status).toBe(400);
  });
  it('refuses non-images and passes images through', async () => {
    const ok = await proxyImage(req('https://x/api/image?url=https%3A%2F%2Fapp.lobehub.com%2Ff%2Fa'), (async () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } })) as never);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('image/png');
    const html = await proxyImage(req('https://x/api/image?url=https%3A%2F%2Fapp.lobehub.com%2Ff%2Fa'), (async () => new Response('<html>', { headers: { 'content-type': 'text/html' } })) as never);
    expect(html.status).toBe(415);
  });
  it('follows LobeHub file links through their redirect to signed storage, without cookies', async () => {
    const seen: { headers: unknown; url: string }[] = [];
    const fetchImpl = (async (url: URL, init: RequestInit) => {
      seen.push({ headers: init.headers, url: String(url) });
      if (url.hostname === 'app.lobehub.com') return new Response(null, { headers: { location: 'https://bucket.r2.cloudflarestorage.com/files/a.png?sig=1' }, status: 302 });
      return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } });
    }) as never;
    const res = await proxyImage(req('https://x/api/image?url=https%3A%2F%2Fapp.lobehub.com%2Ff%2Ffile_a', { headers: { cookie: 'session=secret' } }), fetchImpl);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(seen.map((s) => new URL(s.url).hostname)).toEqual(['app.lobehub.com', 'bucket.r2.cloudflarestorage.com']);
    expect(seen.every((s) => s.headers === undefined)).toBe(true);
  });
  it('refuses a redirect that leaves LobeHub\'s hosts, and a redirect loop', async () => {
    const away = (async () => new Response(null, { headers: { location: 'https://evil.test/a.png' }, status: 302 })) as never;
    expect((await proxyImage(req('https://x/api/image?url=https%3A%2F%2Fapp.lobehub.com%2Ff%2Fa'), away)).status).toBe(400);
    const loop = (async () => new Response(null, { headers: { location: 'https://app.lobehub.com/f/b' }, status: 302 })) as never;
    expect((await proxyImage(req('https://x/api/image?url=https%3A%2F%2Fapp.lobehub.com%2Ff%2Fa'), loop)).status).toBe(502);
  });
});

describe('prototype prompt and creations', () => {
  it('adds what makes a good rig source and can read the description back', () => {
    const p = buildPrototypePrompt('  black twin tails, pink blouse  ');
    expect(p).toContain('front view');
    expect(p).toContain('plain pure white background');
    expect(descriptionFromPrompt(p)).toBe('black twin tails, pink blouse');
  });
  it('ignores prompts that did not come from this studio', () => {
    expect(descriptionFromPrompt('a cat on a sofa')).toBeNull();
  });
  it('encodes tRPC input in the batched superjson wire format', () => {
    const wire = JSON.parse(encodeTrpcInput({ at: new Date('2026-01-01T00:00:00Z') }));
    expect(wire['0'].json.at).toBe('2026-01-01T00:00:00.000Z');
    expect(wire['0'].meta.values.at[0]).toBe('Date');
  });
});

describe('upload to LobeHub files', () => {
  const trpcOk = (data: unknown) => new Response(JSON.stringify([{ result: { data: superjson.serialize(data) } }]), { headers: { 'content-type': 'application/json' } });
  it('looks the bytes up, signs a storage URL, puts them and creates the file record with the account cookie', async () => {
    const seen: { body?: unknown; cookie?: string; method?: string; url: string }[] = [];
    const fetchImpl = (async (url: URL | string, init: RequestInit) => {
      const u = String(url);
      seen.push({ body: init.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined, cookie: (init.headers as Record<string, string>)?.cookie, method: init.method, url: u });
      if (u.includes('file.checkFileHash')) return trpcOk({ isExist: false });
      if (u.includes('upload.createS3PreSignedUrl')) return trpcOk('https://bucket.r2.cloudflarestorage.com/files/x?sig=1');
      if (u.startsWith('https://bucket.')) return new Response(null, { status: 200 });
      return trpcOk({ id: 'file_abc' });
    }) as never;
    const out = await uploadToLobehub({ bytes: new Uint8Array([1, 2, 3]).buffer, contentType: 'image/png', cookie: 'session=1', fileName: 'my pic.png' }, fetchImpl, 'https://app.lobehub.com');
    expect(out).toEqual({ id: 'file_abc', url: 'https://app.lobehub.com/f/file_abc' });
    expect(seen.map((s) => new URL(s.url).pathname)).toEqual(['/trpc/lambda/file.checkFileHash', '/trpc/lambda/upload.createS3PreSignedUrl', '/files/x', '/trpc/lambda/file.createFile']);
    expect(seen[0].cookie).toBe('session=1');
    expect(seen[2].cookie).toBeUndefined();
    const created = superjson.deserialize((seen[3].body as { 0: never })[0]) as { name: string; size: number; url: string };
    expect(created.name).toBe('my pic.png');
    expect(created.size).toBe(3);
    expect(created.url).toMatch(/^files\/\d{4}-\d{2}-\d{2}\/[0-9a-f]{64}\.png$/);
  });
  it('files the picture in the personal account, with no workspace', async () => {
    const spaces: (string | undefined)[] = [];
    const fetchImpl = (async (url: URL | string, init: RequestInit) => {
      const u = String(url);
      if (u.startsWith('https://bucket.')) return new Response(null, { status: 200 });
      spaces.push((init.headers as Record<string, string>)['x-workspace-id']);
      if (u.includes('checkFileHash')) return trpcOk({ isExist: false });
      if (u.includes('createS3PreSignedUrl')) return trpcOk('https://bucket.r2.cloudflarestorage.com/f?sig=1');
      return trpcOk({ id: 'file_ws' });
    }) as never;
    await uploadToLobehub({ bytes: new Uint8Array([7]).buffer, contentType: 'image/png', cookie: 'c', fileName: 'a.png' }, fetchImpl, 'https://app.lobehub.com');
    expect(spaces).toEqual([undefined, undefined, undefined]);
  });
  it('skips the storage upload when LobeHub already holds the same bytes', async () => {
    const paths: string[] = [];
    const fetchImpl = (async (url: URL | string) => {
      paths.push(new URL(String(url)).pathname);
      return String(url).includes('checkFileHash') ? trpcOk({ isExist: true, url: 'files/2026-01-01/abc.png' }) : trpcOk({ id: 'file_same' });
    }) as never;
    const out = await uploadToLobehub({ bytes: new Uint8Array([9]).buffer, contentType: 'image/png', cookie: 'c', fileName: 'a.png' }, fetchImpl, 'https://app.lobehub.com');
    expect(out.id).toBe('file_same');
    expect(paths).toEqual(['/trpc/lambda/file.checkFileHash', '/trpc/lambda/file.createFile']);
  });
  it('refuses other file types, empty files and pictures over the function body limit', async () => {
    const nofetch = (() => { throw new Error('no call'); }) as never;
    const base = { cookie: 'c', fileName: 'a' };
    await expect(uploadToLobehub({ ...base, bytes: new Uint8Array([1]).buffer, contentType: 'application/pdf' }, nofetch)).rejects.toThrow('Only PNG');
    await expect(uploadToLobehub({ ...base, bytes: new ArrayBuffer(0), contentType: 'image/png' }, nofetch)).rejects.toThrow('Empty');
    await expect(uploadToLobehub({ ...base, bytes: new ArrayBuffer(MAX_UPLOAD_BYTES + 1), contentType: 'image/png' }, nofetch)).rejects.toThrow('4 MB');
  });
});

describe('reference picture in the prototype prompt', () => {
  it('adds nothing without a reference, and keeps the description readable with one', () => {
    expect(buildPrototypePrompt('a witch')).not.toMatch(/attached picture/);
    for (const mode of ['style', 'character'] as const) {
      const p = buildPrototypePrompt('a witch', mode);
      expect(p).toMatch(/attached picture/);
      expect(descriptionFromPrompt(p)).toBe('a witch');
    }
    expect(buildPrototypePrompt('x', 'style')).toMatch(/style reference only/);
    expect(buildPrototypePrompt('x', 'character')).toMatch(/keep her face/);
  });
});

describe('LobeHub is only used to run generations', () => {
  it('no longer lets the page list, read or remove LobeHub files (the gallery is our own)', () => {
    expect(parseProcedures('file.getFiles')).toBeNull();
    expect(parseProcedures('file.removeFile')).toBeNull();
    expect(parseProcedures('file.removeFiles')).toBeNull();
    expect(parseProcedures('image.createImage,generation.getGenerationStatus')).not.toBeNull();
  });
});
