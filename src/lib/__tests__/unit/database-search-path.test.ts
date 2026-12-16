import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Pool } from 'pg'
import {
  executeQuery,
  resetRoleSearchPathForTests,
  roleCoversSearchPath,
  roleSearchPathSchemas,
  searchPathSchemas,
} from '../../database'

/**
 * 192 : le chemin des schémas porté par le rôle de l'app. Sans base : une connexion simulée qui note ce
 * qu'elle reçoit.
 */

const ROLE_192 = ['search_path="next-auth", network, graph, consent, jobs, instances, cache, public']

type Reply = { rows: unknown[] } | Error

/** Une connexion du pool : la lecture du rôle, puis les réponses données, dans l'ordre. */
function fakePool(rolconfig: string[] | null | Error, replies: Reply[] = []) {
  const sent: string[] = []
  const queue = [...replies]
  const client = {
    query: vi.fn(async (text: string) => {
      sent.push(text)
      if (text.includes('pg_catalog.pg_roles')) {
        if (rolconfig instanceof Error) throw rolconfig
        return { rows: [{ rolconfig }] }
      }
      if (text.startsWith('SET search_path') || text.startsWith('BEGIN') || text === 'COMMIT' || text === 'ROLLBACK') {
        return { rows: [] }
      }
      const next = queue.shift() ?? { rows: [] }
      if (next instanceof Error) throw next
      return next
    }),
    release: vi.fn(),
  }
  const pool = { connect: vi.fn(async () => client) } as unknown as Pool
  return { pool, client, sent }
}

const pgError = (code: string) => Object.assign(new Error(`error ${code}`), { code })

describe('searchPathSchemas / roleSearchPathSchemas / roleCoversSearchPath', () => {
  it('lit un chemin écrit comme dans SET ou rolconfig, guillemets retirés', () => {
    expect(searchPathSchemas('"next-auth", public')).toEqual(['next-auth', 'public'])
    expect(searchPathSchemas('network, graph, public, "next-auth"')).toEqual(['network', 'graph', 'public', 'next-auth'])
  })

  it('le réglage du rôle : null sans search_path', () => {
    expect(roleSearchPathSchemas(null)).toBeNull()
    expect(roleSearchPathSchemas(['statement_timeout=0'])).toBeNull()
    expect([...(roleSearchPathSchemas(ROLE_192) ?? [])]).toContain('next-auth')
  })

  it('le chemin de 192 couvre les huit pools ; un schéma de plus ne l\'est pas', () => {
    const role = roleSearchPathSchemas(ROLE_192)
    for (const path of [
      '"next-auth", public', 'public', 'consent, public', 'jobs, public', 'network, graph, public, "next-auth"',
      'instances, public', 'graph, consent, network, public, "next-auth"', 'cache, public',
    ]) {
      expect(roleCoversSearchPath(role, path), path).toBe(true)
    }
    expect(roleCoversSearchPath(role, 'identity, public')).toBe(false)
    expect(roleCoversSearchPath(null, 'public')).toBe(false)
  })
})

describe('executeQuery', () => {
  beforeEach(() => {
    resetRoleSearchPathForTests()
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
  })

  it('rôle avec 192 : la requête seule, sans SET ; le rôle lu une fois', async () => {
    const { pool, sent } = fakePool(ROLE_192, [{ rows: [{ a: 1 }] }, { rows: [{ a: 2 }] }])
    expect((await executeQuery(pool, 'network, graph, public, "next-auth"', 't', 'SELECT 1')).rows).toEqual([{ a: 1 }])
    expect((await executeQuery(pool, 'consent, public', 't', 'SELECT 2')).rows).toEqual([{ a: 2 }])
    expect(sent.filter((q) => q.includes('pg_roles'))).toHaveLength(1)
    expect(sent.filter((q) => q.startsWith('SET'))).toEqual([])
  })

  it('rôle sans 192 : le SET d\'avant chaque requête', async () => {
    const { pool, sent } = fakePool(null, [{ rows: [] }])
    await executeQuery(pool, 'consent, public', 't', 'SELECT 1')
    expect(sent.slice(1)).toEqual(['SET search_path TO consent, public', 'SELECT 1'])
  })

  it('réglage illisible : le SET d\'avant, et le rôle relu à la requête suivante', async () => {
    const { pool, sent } = fakePool(new Error('connection reset'), [{ rows: [] }, { rows: [] }])
    await executeQuery(pool, 'public', 't', 'SELECT 1')
    await executeQuery(pool, 'public', 't', 'SELECT 2')
    expect(sent.filter((q) => q.includes('pg_roles'))).toHaveLength(2)
    expect(sent.filter((q) => q.startsWith('SET search_path'))).toHaveLength(2)
  })

  it('objet introuvable sur une connexion d\'avant 192 : rejouée une fois avec SET LOCAL, dans une transaction', async () => {
    const { pool, sent, client } = fakePool(ROLE_192, [pgError('42P01'), { rows: [{ ok: true }] }])
    const res = await executeQuery(pool, 'network, graph, public, "next-auth"', 't', 'SELECT * FROM my_network_x')
    expect(res.rows).toEqual([{ ok: true }])
    expect(sent.slice(1)).toEqual([
      'SELECT * FROM my_network_x',
      'BEGIN; SET LOCAL search_path TO network, graph, public, "next-auth"',
      'SELECT * FROM my_network_x',
      'COMMIT',
    ])
    expect(client.release).toHaveBeenCalledTimes(1)
  })

  it('autre erreur : pas de rejeu, l\'erreur remonte', async () => {
    const { pool, sent } = fakePool(ROLE_192, [pgError('57014')])
    await expect(executeQuery(pool, 'public', 't', 'SELECT pg_sleep(9)')).rejects.toMatchObject({ code: '57014' })
    expect(sent.filter((q) => q.startsWith('BEGIN'))).toEqual([])
  })

  it('le rejeu échoue aussi : ROLLBACK, l\'erreur du rejeu remonte, la connexion est rendue', async () => {
    const { pool, sent, client } = fakePool(ROLE_192, [pgError('42883'), pgError('42883')])
    await expect(executeQuery(pool, 'public', 't', 'SELECT f()')).rejects.toMatchObject({ code: '42883' })
    expect(sent.at(-1)).toBe('ROLLBACK')
    expect(client.release).toHaveBeenCalledTimes(1)
  })
})
