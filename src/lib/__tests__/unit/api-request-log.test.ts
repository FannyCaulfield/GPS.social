import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formatDate } from 'date-fns';
import { formatRequestLine, installApiRequestLog } from '@/lib/api-request-log';

describe('api-request-log', () => {
  let dir: string;
  let server: http.Server;
  let base: string;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'api-request-log-'));
    process.env.LOG_DIR = dir;
    process.env.API_REQUEST_LOG = 'true';
    // un fichier de 30 jours, à effacer à l'ouverture du journal
    fs.writeFileSync(path.join(dir, 'app_request_2000-01-01.log'), 'ancien\n');

    expect(installApiRequestLog()).toBe(true);
    expect(installApiRequestLog()).toBe(true);

    server = http.createServer((req, res) => {
      res.statusCode = req.url?.startsWith('/api/missing') ? 404 : 200;
      res.end('ok');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('formate une ligne lisible', () => {
    const at = new Date('2026-11-02T10:00:00.000Z');
    expect(formatRequestLine(at, 'GET', '/api/search?q=a', 200, 12)).toBe(
      '2026-11-02T10:00:00.000Z GET /api/search?q=a 200 12ms'
    );
  });

  it('note les appels /api/ une seule fois, pas les pages', async () => {
    await fetch(`${base}/api/search?q=a`);
    await fetch(`${base}/api/missing`, { method: 'POST' });
    await fetch(`${base}/fr/app`);
    await new Promise((resolve) => setTimeout(resolve, 50));

    const file = path.join(dir, `app_request_${formatDate(new Date(), 'yyyy-MM-dd')}.log`);
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/ GET \/api\/search\?q=a 200 \d+ms$/);
    expect(lines[1]).toMatch(/ POST \/api\/missing 404 \d+ms$/);
    expect(fs.existsSync(path.join(dir, 'app_request_2000-01-01.log'))).toBe(false);
  });
});
