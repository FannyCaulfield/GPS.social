import { createServer, type Server } from 'http'
import type { AddressInfo } from 'net'
import { gzipSync } from 'zlib'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  readResponseJson,
  readResponseText,
  readResponseTextPrefix,
  ResponseTooLargeError,
} from '@/lib/security/boundedResponse'

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
}

describe('la lecture plafonnée d’une réponse d’instance', () => {
  it('rend le JSON comme response.json()', async () => {
    expect(await readResponseJson(new Response('{"id":"42"}'))).toEqual({ id: '42' })
    await expect(readResponseJson(new Response('pas du json'))).rejects.toThrow(SyntaxError)
  })

  it('refuse un Content-Length annoncé au-delà du plafond, sans lire le corps', async () => {
    const response = new Response('x', { headers: { 'content-length': '5000' } })
    await expect(readResponseText(response, 1000)).rejects.toBeInstanceOf(ResponseTooLargeError)
  })

  it('s’arrête au plafond quand le corps est envoyé par morceaux, sans taille annoncée', async () => {
    const response = new Response(streamOf(Array.from({ length: 20 }, () => 'x'.repeat(100))))
    await expect(readResponseText(response, 1000)).rejects.toBeInstanceOf(ResponseTooLargeError)
  })

  it('le début du corps pour un message d’erreur : tronqué, jamais d’exception pour la taille', async () => {
    const response = new Response(streamOf(['abc', 'def', 'ghi']))
    expect(await readResponseTextPrefix(response, 5)).toBe('abcde')
    expect(await readResponseTextPrefix(new Response(null), 5)).toBe('')
  })

  describe('une bombe gzip servie par un vrai serveur', () => {
    let server: Server
    let url: string
    const inflated = 50 * 1024 * 1024
    const bomb = gzipSync(Buffer.alloc(inflated, 0x20))

    beforeAll(async () => {
      server = createServer((_req, res) => {
        res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' })
        res.end(bomb)
      })
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
    })

    afterAll(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    })

    it('fetch décompresse, mais la lecture s’arrête à 1 Mo décompressé', async () => {
      expect(bomb.length).toBeLessThan(100 * 1024)
      const response = await fetch(url)
      await expect(readResponseJson(response)).rejects.toBeInstanceOf(ResponseTooLargeError)
    })
  })
})
