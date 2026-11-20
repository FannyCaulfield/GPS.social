import { afterEach, describe, expect, it, vi } from 'vitest'

const deleteByPattern = vi.fn(async (pattern: string) => (pattern === 'graph:map:*' ? 5 : pattern === 'graph:catalog*' ? 1 : 0))
vi.mock('@/lib/redis', () => ({ redis: { deleteByPattern: (p: string) => deleteByPattern(p) } }))

import { GRAPH_CACHE_PATTERNS, graphCacheResetEnabled, resetGraphCaches } from '@/lib/services/graphCacheReset'

afterEach(() => {
  vi.unstubAllEnvs()
  deleteByPattern.mockClear()
})

describe('graphCacheReset', () => {
  it('ne s’ouvre qu’avec DEV_CACHE_RESET=on', () => {
    vi.stubEnv('DEV_CACHE_RESET', '')
    expect(graphCacheResetEnabled()).toBe(false)
    vi.stubEnv('DEV_CACHE_RESET', 'true')
    expect(graphCacheResetEnabled()).toBe(false)
    vi.stubEnv('DEV_CACHE_RESET', 'on')
    expect(graphCacheResetEnabled()).toBe(true)
  })

  it('efface chaque motif et rend le total', async () => {
    const result = await resetGraphCaches()
    expect(deleteByPattern).toHaveBeenCalledTimes(GRAPH_CACHE_PATTERNS.length)
    expect(result.deleted).toBe(6)
    expect(result.byPattern['graph:map:*']).toBe(5)
  })

  it('ne touche jamais aux états de l’ancien front', () => {
    const legacy = ['graph:labels:public', 'graph:labels:version', 'graph:nodes:version', 'graph:node-type-changes', 'graph:node-type-version']
    const matches = (pattern: string, key: string) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(key)
    for (const key of legacy) {
      expect(GRAPH_CACHE_PATTERNS.some((p) => matches(p, key)), key).toBe(false)
    }
    // et couvre bien les caches rangés par version
    for (const key of ['graph:map:current_version', 'graph:catalog2:7', 'graph:map:base:7', 'community:cards:u:7', 'feed:community:7:u', 'search:community_sizes:7', 'graph:followers-communities:7:u:f']) {
      expect(GRAPH_CACHE_PATTERNS.some((p) => matches(p, key)), key).toBe(true)
    }
  })

  it('remonte une panne de Redis', async () => {
    deleteByPattern.mockRejectedValueOnce(new Error('ECONNREFUSED'))
    await expect(resetGraphCaches()).rejects.toThrow('ECONNREFUSED')
  })
})
