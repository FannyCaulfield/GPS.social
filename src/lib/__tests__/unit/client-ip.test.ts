import { describe, expect, it } from 'vitest'
import { clientIp } from '@/lib/clientIp'

const request = (headers: Record<string, string>) => ({ headers: new Headers(headers) })

/**
 * nginx pose `X-Real-IP $remote_addr` (fiable) et `X-Forwarded-For $proxy_add_x_forwarded_for`, dont le
 * début est écrit par le navigateur : seule la dernière valeur est sûre.
 */
describe('clientIp', () => {
  it('prend X-Real-IP quand nginx le pose, quoi que dise X-Forwarded-For', () => {
    expect(clientIp(request({ 'x-real-ip': ' 203.0.113.7 ', 'x-forwarded-for': '1.2.3.4, 203.0.113.7' }))).toBe('203.0.113.7')
    expect(clientIp(request({ 'x-real-ip': '2a01:cb00::1' }))).toBe('2a01:cb00::1')
  })

  it('sinon la DERNIÈRE valeur de X-Forwarded-For (la première est écrite par le client)', () => {
    expect(clientIp(request({ 'x-forwarded-for': '1.2.3.4, 5.6.7.8,  198.51.100.2 ' }))).toBe('198.51.100.2')
    expect(clientIp(request({ 'x-forwarded-for': '198.51.100.2' }))).toBe('198.51.100.2')
    expect(clientIp(request({ 'x-forwarded-for': '198.51.100.2, ' }))).toBe('198.51.100.2')
  })

  it("une valeur qui n'a pas la forme d'une adresse est ignorée", () => {
    expect(clientIp(request({ 'x-real-ip': '<script>', 'x-forwarded-for': '198.51.100.2' }))).toBe('198.51.100.2')
    expect(clientIp(request({ 'x-forwarded-for': '1.2.3.4, pas-une-adresse' }))).toBe('unknown')
  })

  it("sans rien : 'unknown'", () => {
    expect(clientIp(request({}))).toBe('unknown')
    expect(clientIp(request({ 'x-real-ip': '  ' }))).toBe('unknown')
  })
})
