import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import middleware from '@/middleware';
import { CSP_HEADER, NONCE_HEADER, buildContentSecurityPolicy, generateNonce } from '@/lib/security/csp';
import { getScriptNonceFromHeader } from 'next/dist/server/app-render/get-script-nonce-from-header';

/**
 * La CSP des pages, en observation (V3-13) : src/lib/security/csp.ts, posée par src/middleware.ts.
 * Entièrement mocké, sans base : lancer avec `TEST_SKIP_DB=1`.
 */

// Les vraies classes de Next (le setup les remplace par un bouchon) : le middleware et la lecture
// de ses en-têtes en dépendent.
vi.mock('next/server', async () => {
  const { NextRequest } = await import('next/dist/server/web/spec-extension/request');
  const { NextResponse } = await import('next/dist/server/web/spec-extension/response');
  return { NextRequest, NextResponse };
});

// next-intl ne se charge pas sous vitest (import ESM de `next/server` sans extension) : remplacé
// par ce qu'il fait d'une page déjà préfixée — recopier les en-têtes de la requête dans celle
// qu'il transmet (next-intl 4.12, `middleware.js`, `next()`).
vi.mock('next-intl/middleware', async () => {
  const { NextResponse } = await import('next/dist/server/web/spec-extension/response');
  return {
    default: () => (request: Request) => NextResponse.next({ request: { headers: new Headers(request.headers) } }),
  };
});

function directives(policy: string): Map<string, string[]> {
  return new Map(
    policy.split(';').map((part) => {
      const [name, ...sources] = part.trim().split(/\s+/);
      return [name, sources];
    }),
  );
}

describe('buildContentSecurityPolicy', () => {
  it('pose le nonce et strict-dynamic, jamais unsafe-eval ni unsafe-inline pour les scripts', () => {
    const script = directives(buildContentSecurityPolicy('abc123==')).get('script-src');
    expect(script).toEqual(["'self'", "'nonce-abc123=='", "'strict-dynamic'"]);
    expect(buildContentSecurityPolicy('n')).not.toContain('unsafe-eval');
    expect(buildContentSecurityPolicy('n')).not.toContain('wasm-unsafe-eval');
  });

  it("n'ajoute unsafe-eval qu'en next dev", () => {
    expect(directives(buildContentSecurityPolicy('n', { dev: true })).get('script-src')).toContain("'unsafe-eval'");
  });

  it('garde les directives de verrouillage', () => {
    const d = directives(buildContentSecurityPolicy('n'));
    expect(d.get('default-src')).toEqual(["'self'"]);
    expect(d.get('object-src')).toEqual(["'none'"]);
    expect(d.get('base-uri')).toEqual(["'self'"]);
    expect(d.get('form-action')).toEqual(["'self'"]);
    expect(d.get('frame-ancestors')).toEqual(["'none'"]);
    expect(d.get('frame-src')).toContain("'self'");
    expect(d.get('img-src')).toEqual(expect.arrayContaining(['https:', 'blob:', 'data:']));
  });

  it('se lit par Next : le nonce est bien celui que Next pose sur ses scripts', () => {
    const nonce = generateNonce();
    expect(getScriptNonceFromHeader(buildContentSecurityPolicy(nonce))).toBe(nonce);
  });
});

describe('generateNonce', () => {
  it('tire 128 bits en base64, différents à chaque appel', () => {
    const a = generateNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(generateNonce()).not.toBe(a);
  });
});

describe('middleware', () => {
  it("pose l'en-tête Report-Only, jamais l'en-tête bloquant, et transmet le même nonce à Next", () => {
    const res = middleware(new NextRequest('https://app.example/fr/app', { headers: { 'content-security-policy': "script-src 'nonce-forge'" } }));
    const csp = res.headers.get(CSP_HEADER);
    expect(csp).toBeTruthy();
    expect(res.headers.get('content-security-policy')).toBeNull();
    const nonce = getScriptNonceFromHeader(csp!);
    expect(nonce).toBeTruthy();
    // La requête transmise par next-intl (en-têtes recopiés en x-middleware-request-*).
    expect(res.headers.get(`x-middleware-request-${NONCE_HEADER}`)).toBe(nonce);
    expect(res.headers.get(`x-middleware-request-${CSP_HEADER.toLowerCase()}`)).toBe(csp);
    expect(res.headers.get('x-middleware-request-content-security-policy')).toBeNull();
  });

  it('tire un nonce différent à chaque requête', () => {
    const a = middleware(new NextRequest('https://app.example/fr/app')).headers.get(CSP_HEADER);
    const b = middleware(new NextRequest('https://app.example/fr/app')).headers.get(CSP_HEADER);
    expect(a).not.toBe(b);
  });
});
