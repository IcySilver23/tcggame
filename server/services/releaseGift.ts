import { db, getMeta, setMeta, logActivity, nowIso } from '../lib/db'

// ---------------------------------------------------------------------------
// The TCG Life 1.0 beta thank-you gift.
//
// One claim per save, stored in meta so an old save from the beta gets the gift
// on its first launch of 1.0 and never sees the pop-up again once claimed. The
// cash lands in the same transaction that writes the claim flag, so a crash or
// a double-click cannot pay twice or pay nothing.
// ---------------------------------------------------------------------------

export const RELEASE_GIFT_VERSION = '1.0'
export const RELEASE_GIFT_CASH = 10000
const CLAIM_KEY = 'gift:release-1.0:claimedAt'

export type ReleaseGiftState = {
  version: string
  title: string
  cash: number
  claimed: boolean
  claimedAt: string | null
}

export function releaseGiftState(): ReleaseGiftState {
  const claimedAt = getMeta(CLAIM_KEY)
  return {
    version: RELEASE_GIFT_VERSION,
    title: "1.0 Founder's Gift",
    cash: RELEASE_GIFT_CASH,
    claimed: Boolean(claimedAt),
    claimedAt: claimedAt || null,
  }
}

export type ClaimReleaseGiftResult =
  | { ok: true; cash: number; state: ReleaseGiftState }
  | { ok: false; error: string }

export function claimReleaseGift(): ClaimReleaseGiftResult {
  let awarded = false
  const stamp = nowIso()
  try {
    db.transaction(() => {
      if (getMeta(CLAIM_KEY)) return
      const changed = db.prepare('UPDATE game_state SET cash = cash + ? WHERE id = 1').run(RELEASE_GIFT_CASH)
      if (changed.changes === 0) throw new Error('Could not find this game save.')
      logActivity(
        'gift',
        `1.0 beta thank-you gift — $${RELEASE_GIFT_CASH.toLocaleString('en-US')} added to your cash.`,
        RELEASE_GIFT_CASH,
      )
      setMeta(CLAIM_KEY, stamp)
      awarded = true
    })()
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not claim the gift.' }
  }
  if (!awarded) {
    return { ok: false, error: 'You already claimed the 1.0 thank-you gift on this save.' }
  }
  return { ok: true, cash: RELEASE_GIFT_CASH, state: releaseGiftState() }
}
