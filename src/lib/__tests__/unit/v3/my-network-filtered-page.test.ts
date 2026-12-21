import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/repositories/network/pg-my-network-repository', () => ({ pgMyNetworkRepository: {}, PG_INVALID_PARAMETER_VALUE: '22023' }))
vi.mock('@/lib/log_utils', () => ({ default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() } }))

import { fillFilteredPage } from '@/lib/services/myNetworkService'
import { RELATIONS_FILTER_MAX_READS } from '@/lib/v3/networkFilter'
import type { MyNetworkRow } from '@/lib/repositories/network/pg-my-network-repository'

/** Une page de Relations filtrée par plateforme (18/12) : relectures bornées, curseur après la dernière ligne LUE. */

const rows = (from: number, n: number, keepEvery: number) =>
  Array.from({ length: n }, (_, index) => ({ id: from + index, keep: (from + index) % keepEvery === 0 }) as unknown as MyNetworkRow)
const keep = (row: MyNetworkRow) => (row as unknown as { keep: boolean }).keep
const idOf = (row: MyNetworkRow | null) => (row as unknown as { id: number } | null)?.id ?? null

describe('fillFilteredPage', () => {
  it('une lecture suffit : les gardées, et « more » si une ligne lue reste après', async () => {
    const fetchAfter = vi.fn()
    const out = await fillFilteredPage(rows(0, 5, 1), 4, 0, keep, fetchAfter)
    expect(out.rows.map(idOf)).toEqual([0, 1, 2, 3])
    expect(out.more).toBe(true)
    expect(idOf(out.lastRead)).toBe(3)
    expect(fetchAfter).not.toHaveBeenCalled()
  })

  it('relit la suite après la dernière ligne lue jusqu’à remplir la page', async () => {
    const fetchAfter = vi.fn(async (last: MyNetworkRow, n: number) => rows(idOf(last)! + 1, n, 3))
    const out = await fillFilteredPage(rows(0, 5, 3), 4, 0, keep, fetchAfter)
    expect(out.rows.map(idOf)).toEqual([0, 3, 6, 9])
    expect(fetchAfter).toHaveBeenNthCalledWith(1, expect.objectContaining({ id: 3 }), 5)
    expect(out.more).toBe(true)
  })

  it('au plus RELATIONS_FILTER_MAX_READS lectures : page courte, more = true, curseur après la dernière lue', async () => {
    const fetchAfter = vi.fn(async (last: MyNetworkRow, n: number) => rows(idOf(last)! + 1, n, 1000))
    const out = await fillFilteredPage(rows(1, 5, 1000), 4, 0, keep, fetchAfter)
    expect(out.rows).toEqual([])
    expect(fetchAfter).toHaveBeenCalledTimes(RELATIONS_FILTER_MAX_READS - 1)
    expect(out.more).toBe(true)
    expect(idOf(out.lastRead)).toBe(4 * RELATIONS_FILTER_MAX_READS)
  })

  it('fin de liste : more = false', async () => {
    const out = await fillFilteredPage(rows(0, 3, 2), 4, 0, keep, vi.fn())
    expect(out.rows.map(idOf)).toEqual([0, 2])
    expect(out.more).toBe(false)
  })

  it('newCount : les gardées parmi les newCount premières lues', async () => {
    const out = await fillFilteredPage(rows(0, 9, 2), 8, 4, keep, vi.fn(async () => []))
    expect(out.newCount).toBe(2)
  })
})
