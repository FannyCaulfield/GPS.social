import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'crypto'
import { queryNetwork, queryNextAuth } from '@/lib/database'
import { MatchingService } from '@/lib/services/matchingService'

describe('send-follow partial failure persistence', () => {
  const userId = randomUUID()
  const successNodeId = BigInt(`6${Date.now().toString().slice(-15)}`)
  const failedNodeId = successNodeId + BigInt(1)

  beforeAll(async () => {
    await queryNextAuth(
      `INSERT INTO "next-auth".users (id, name, email, created_at, updated_at, has_onboarded, hqx_newsletter, oep_accepted, research_accepted, have_seen_newsletter, automatic_reconnect)
       VALUES ($1::uuid, 'partial-follow-test-user', $2, now(), now(), true, false, false, false, false, false)`,
      [userId, `partial-follow-${userId}@example.com`]
    )

    await queryNetwork(
      `INSERT INTO network.sources (id)
       VALUES ($1::uuid)
       ON CONFLICT (id) DO NOTHING`,
      [userId]
    )

    await queryNetwork(
      `INSERT INTO network.nodes (twitter_id)
       VALUES ($1::bigint), ($2::bigint)
       ON CONFLICT (twitter_id) DO NOTHING`,
      [successNodeId.toString(), failedNodeId.toString()]
    )

    await queryNetwork(
      `INSERT INTO network.sources_targets (source_id, node_id, has_follow_bluesky, has_follow_mastodon)
       VALUES ($1::uuid, $2::bigint, false, false), ($1::uuid, $3::bigint, false, false)
       ON CONFLICT DO NOTHING`,
      [userId, successNodeId.toString(), failedNodeId.toString()]
    )
  })

  afterAll(async () => {
    await queryNetwork('DELETE FROM network.sources_targets WHERE source_id = $1::uuid', [userId])
    await queryNetwork('DELETE FROM network.nodes WHERE twitter_id = ANY($1::bigint[])', [[successNodeId.toString(), failedNodeId.toString()]])
    await queryNetwork('DELETE FROM network.sources WHERE id = $1::uuid', [userId])
    await queryNextAuth('DELETE FROM "next-auth".users WHERE id = $1::uuid', [userId])
  })

  it('persists successful and failed Bluesky targets separately', async () => {
    const service = new MatchingService()

    await service.updateFollowStatusBatch(userId, [successNodeId.toString()], 'bluesky', true)
    await service.updateFollowStatusBatch(userId, [failedNodeId.toString()], 'bluesky', false, 'Account has been suspended')

    const targets = await queryNetwork<{
      node_id: string
      has_follow_bluesky: boolean
      followed_at_bluesky: Date | string | null
    }>(
      `SELECT node_id::text, has_follow_bluesky, followed_at_bluesky
       FROM network.sources_targets
       WHERE source_id = $1::uuid
         AND node_id = ANY($2::bigint[])
       ORDER BY node_id`,
      [userId, [successNodeId.toString(), failedNodeId.toString()]]
    )

    const successRow = targets.rows.find(row => row.node_id === successNodeId.toString())
    const failedRow = targets.rows.find(row => row.node_id === failedNodeId.toString())

    expect(successRow).toMatchObject({ has_follow_bluesky: true })
    expect(successRow?.followed_at_bluesky).toBeTruthy()
    expect(failedRow).toMatchObject({ has_follow_bluesky: false })
    expect(failedRow?.followed_at_bluesky).toBeTruthy()

    const failedNode = await queryNetwork<{
      bluesky_unavailable: boolean | null
      failure_reason_bluesky: string | null
    }>(
      `SELECT bluesky_unavailable, failure_reason_bluesky
       FROM network.nodes
       WHERE twitter_id = $1::bigint`,
      [failedNodeId.toString()]
    )

    expect(failedNode.rows[0]).toMatchObject({
      bluesky_unavailable: true,
      failure_reason_bluesky: 'Account has been suspended',
    })
  })
})
