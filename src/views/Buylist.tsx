import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import type { BuylistOfferRow, BuylistOffers, BuylistSection, BuylistShelf, BuylistShopOut } from '../api'
import { useStore } from '../store'
import { FirstUseTip, fmtUsd } from '../components'
import { EmptyState as UiEmpty } from '../ui/components'
import { Icon, type IconName } from '../ui/icons'
import { PrebuyInspectButton } from '../ui/PrebuyInspectButton'

// ---------------------------------------------------------------------------
// 🧾 The Buylist — the counter (roadmap: one verb per venue).
//
// The verb is DUMP: you walk in with a stack, a buyer flips through it, and you
// leave with money. The old screen was a checkbox list with the total hidden
// under it — a spreadsheet, not a counter. So the screen is a transaction:
//
//   • the shop rail ranks every buyer by what they'd pay for the stack you are
//     actually holding, so "who pays most" is a glance, not six tabs;
//   • the sheet is built with buckets (everything, wants, under $2, worn) —
//     dumping is bulk work, so selecting 40 cards takes one click;
//   • the receipt sits beside it the whole time: market value, what the shop
//     keeps, the cash/credit split, and the number you walk out with.
//
// No mechanic changed: 55–75% base rates, want-list premiums, credit bonus
// rates, the stale-quote guard and the shop-siloed credit are the same calls.
// ---------------------------------------------------------------------------

const round2 = (n: number) => Math.round(n * 100) / 100

type Bucket = 'all' | 'wants' | 'cheap' | 'big' | 'worn'
const BUCKETS: { id: Bucket; label: string; hint: string; icon?: IconName }[] = [
  { id: 'all', label: 'Everything', hint: 'Every card on this shop’s sheet' },
  { id: 'wants', label: 'Wants', icon: 'flame', hint: 'Only the cards this shop is hunting — they pay a premium' },
  { id: 'cheap', label: 'Under $2', hint: 'Bulk under $2 of market — the usual dump' },
  { id: 'big', label: '$25+', hint: 'The big cards, where the haircut costs the most' },
  { id: 'worn', label: 'LP or worse', hint: 'Played copies — the shop discounts these hardest' },
]

const inBucket = (o: BuylistOfferRow, b: Bucket) =>
  b === 'all' ? true
    : b === 'wants' ? o.want
      : b === 'cheap' ? o.market < 2
        : b === 'big' ? o.market >= 25
          : o.condition !== 'NM'

const SPLITS: { label: string; value: number }[] = [
  { label: 'All cash', value: 0 },
  { label: '25% credit', value: 0.25 },
  { label: '50% credit', value: 0.5 },
  { label: 'All credit', value: 1 },
]

const COUNTER_TIPS: { icon: IconName; label: string; text: string }[] = [
  { icon: 'banknote', label: 'Flat rate', text: 'every buyer pays 55–75% of market — their cut is what instant money costs.' },
  { icon: 'flame', label: 'Want lists', text: 'four cards each, paying a premium over their usual rate — sell into demand.' },
  { icon: 'store', label: 'Store credit', text: 'the credit leg pays a bonus rate at that shop, but only spends on that shop’s shelf.' },
  { icon: 'layers', label: 'Bare cards', text: 'a raw card with no sleeve is quoted under a protected copy — the counter pays for how it is stored, not just what it is.' },
  { icon: 'receipt', label: 'The receipt', text: 'the sheet is an offer; the register is the truth, so the quote is re-checked when you sell.' },
]

const BUYLIST_PAGE = 40

type OfferStack = {
  key: string
  offers: BuylistOfferRow[]
  first: BuylistOfferRow
  count: number
}

// Copies with the same card, printing, condition and quote are one row.
const stackKey = (o: BuylistOfferRow) =>
  [o.cardId, o.variant, o.condition, o.market, o.payoutCash, o.payoutCredit].join('|')

export function BuylistView() {
  const { toast, refreshState, openCard } = useStore()
  const [data, setData] = useState<BuylistSection | null>(null)
  // Every shop's sheet is fetched, not just the active one: a counter can tell
  // you who pays most for the stack in your hands, and that comparison is the
  // whole reason to walk to a different buyer.
  const [sheets, setSheets] = useState<Record<number, BuylistOffers>>({})
  const [shelf, setShelf] = useState<BuylistShelf | null>(null)
  const [shopId, setShopId] = useState<number | null>(null)
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const [split, setSplit] = useState(0)
  const [sort, setSort] = useState<'spread' | 'payout' | 'name'>('spread')
  const [visibleCount, setVisibleCount] = useState(BUYLIST_PAGE)
  const [tab, setTab] = useState<'sell' | 'spend'>('sell')
  const [busy, setBusy] = useState(false)
  const [loadingSheets, setLoadingSheets] = useState(true)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  const loadSheets = async (initial = false) => {
    if (initial) { setStatus('loading'); setLoadingSheets(true) }
    try {
      const section = await api.buylist()
      setData(section)
      const pairs = await Promise.all(
        section.shops.map((s) => api.buylistOffers(s.id).then((o) => [s.id, o] as const).catch(() => null)),
      )
      const next: Record<number, BuylistOffers> = {}
      for (const p of pairs) if (p) next[p[0]] = p[1]
      setSheets(next)
      setShopId((cur) => cur ?? section.shops[0]?.id ?? null)
      setStatus('ready')
    } catch {
      /* keep the last sheet on screen rather than blanking the counter */
      if (initial) setStatus('error')
    } finally { setLoadingSheets(false) }
  }

  useEffect(() => { loadSheets(true) }, [])

  useEffect(() => {
    if (shopId == null) return
    api.buylistShelf(shopId).then(setShelf).catch(() => setShelf(null))
  }, [shopId])

  // Voicing a new shop re-quotes the sheet, so a stale split/pick set can't
  // ride along from the previous counter.
  useEffect(() => { setPicked(new Set()) }, [shopId])
  useEffect(() => { setVisibleCount(BUYLIST_PAGE) }, [shopId, sort])

  const shop: BuylistShopOut | undefined = data?.shops.find((s) => s.id === shopId)
  const offers: BuylistOfferRow[] = useMemo(
    () => (shopId != null ? sheets[shopId]?.offers ?? [] : []),
    [sheets, shopId],
  )

  const stacks = useMemo(() => {
    const map = new Map<string, BuylistOfferRow[]>()
    for (const o of offers) {
      const key = stackKey(o)
      const list = map.get(key)
      if (list) list.push(o)
      else map.set(key, [o])
    }
    const arr: OfferStack[] = [...map.entries()].map(([key, group]) => ({
      key, offers: group, first: group[0], count: group.length,
    }))
    if (sort === 'payout') arr.sort((a, b) => b.first.payoutCash - a.first.payoutCash)
    else if (sort === 'name') {
      arr.sort((a, b) =>
        a.first.name.localeCompare(b.first.name)
        || a.first.condition.localeCompare(b.first.condition)
        || b.first.payoutCash - a.first.payoutCash)
    }
    return arr
  }, [offers, sort])
  const shownStacks = stacks.slice(0, visibleCount)

  const pickedRows = useMemo(() => offers.filter((o) => picked.has(o.inventoryId)), [offers, picked])
  const grossCash = round2(pickedRows.reduce((a, o) => a + o.payoutCash, 0))
  const grossCredit = round2(pickedRows.reduce((a, o) => a + o.payoutCredit, 0))
  const marketTotal = round2(pickedRows.reduce((a, o) => a + o.market, 0))
  const cashOut = round2(grossCash * (1 - split))
  const creditOut = round2(grossCredit * split)
  const kept = round2(Math.max(0, marketTotal - cashOut - creditOut))

  // Who pays most for what you're holding. With an empty stack the rail still
  // answers the useful question — what each shop would pay for everything.
  const stackTotals = useMemo(() => {
    const shops = data?.shops ?? []
    return shops.map((s) => {
      const list = sheets[s.id]?.offers ?? []
      const ids = picked.size > 0 ? picked : new Set(list.map((o) => o.inventoryId))
      const cash = round2(list.filter((o) => ids.has(o.inventoryId)).reduce((a, o) => a + o.payoutCash, 0))
      return { shop: s, cash }
    }).sort((a, b) => b.cash - a.cash)
  }, [data, sheets, picked])
  const best = stackTotals[0]
  const activeTotal = stackTotals.find((t) => t.shop.id === shopId)?.cash ?? 0
  const beatBy = best && shopId !== best.shop.id ? round2(best.cash - activeTotal) : 0

  const stackQty = (stack: OfferStack) => stack.offers.reduce((n, o) => n + (picked.has(o.inventoryId) ? 1 : 0), 0)

  const setStackQty = (stack: OfferStack, qty: number) => {
    const n = Math.max(0, Math.min(stack.count, qty))
    setPicked((prev) => {
      const next = new Set(prev)
      // Every copy in a stack has the same quote, so the first n IDs pay the same.
      stack.offers.forEach((o, i) => {
        if (i < n) next.add(o.inventoryId)
        else next.delete(o.inventoryId)
      })
      return next
    })
  }

  const doSell = async () => {
    if (shopId == null || picked.size === 0) return
    setBusy(true)
    try {
      const r = await api.buylistSell(shopId, [...picked], split, grossCash)
      if (r.ok) {
        const cash = r.cash ?? 0
        const credit = r.credit ?? 0
        toast(`Sold ${picked.size} card${picked.size === 1 ? '' : 's'} — ${fmtUsd(cash)} cash${credit > 0 ? ` + ${fmtUsd(credit)} store credit` : ''}.`, 'good')
        setPicked(new Set())
        refreshState()
        loadSheets()
        if (shopId != null) api.buylistShelf(shopId).then(setShelf).catch(() => {})
      } else {
        // A refused stale quote isn't a failure — the shop re-checked its
        // sheet, so show the fresh numbers and keep the player's picks.
        const moved = !!r.error && r.error.includes('now offers')
        if (moved) loadSheets()
        toast(r.error ?? 'Sale failed', moved ? 'info' : 'bad')
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Sale failed', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const doBuy = async (rowId: number, payCredit: boolean) => {
    if (shopId == null) return
    setBusy(true)
    try {
      const r = await api.buylistBuyShelf(shopId, rowId, payCredit)
      if (r.ok) {
        toast(`Bought off the shelf — ${fmtUsd(r.paid ?? 0)} ${r.method === 'credit' ? 'store credit' : 'cash'}.`, 'good')
        refreshState()
        loadSheets()
        api.buylistShelf(shopId).then(setShelf).catch(() => {})
      } else toast(r.error ?? 'Purchase failed', 'bad')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Purchase failed', 'bad')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="bl-page">
      <section className="bl-hero">
        <div className="bl-hero-main">
          <span className="bl-kicker"><Icon name="receipt" size={13} /> Buylist · the counter</span>
          <h1>The Buylist</h1>
          <p>
            Six shops buy outright — instant cash, no listing wait, no sell fee, and they keep a cut. Build a stack,
            watch the receipt, take part of it in store credit if the bonus is worth it.
          </p>
        </div>
        <div className="bl-hero-side">
          <div className="bl-seg" role="group" aria-label="Buylist mode">
            <button
              type="button"
              className={`bl-seg-btn ${tab === 'sell' ? 'is-on' : ''}`}
              aria-pressed={tab === 'sell'}
              onClick={() => setTab('sell')}
            >
              <Icon name="inbox" size={15} /> Dump cards
            </button>
            <button
              type="button"
              className={`bl-seg-btn ${tab === 'spend' ? 'is-on' : ''}`}
              aria-pressed={tab === 'spend'}
              onClick={() => setTab('spend')}
            >
              <Icon name="wallet" size={15} /> Spend credit{shop?.credit ? ` · ${fmtUsd(shop.credit)}` : ''}
            </button>
          </div>
        </div>
      </section>

      <FirstUseTip surface="buylist">
        <div className="bl-tips">
          <b className="bl-tips-title">The counter rules</b>
          {COUNTER_TIPS.map((it) => (
            <div key={it.label} className="bl-tip-row">
              <span className="bl-tip-ic"><Icon name={it.icon} size={15} /></span>
              <span><b>{it.label}</b> — {it.text}</span>
            </div>
          ))}
        </div>
      </FirstUseTip>

      {status === 'error' ? (
        <UiEmpty
          icon="alert"
          title="Couldn't load the buylist"
          text="The local server did not answer. Nothing was changed."
          action={<button type="button" className="bl-btn bl-btn-primary" onClick={() => loadSheets(true)}>Try again</button>}
        />
      ) : !data || loadingSheets ? (
        <UiEmpty icon="receipt" title="Counting the tills…" text="Every shop is quoting your collection." />
      ) : data.shops.length === 0 ? (
        <UiEmpty
          icon="receipt"
          title="No shop is buying today"
          text="The counters rotate their sheets — try again in a moment."
          action={<button type="button" className="bl-btn bl-btn-primary" onClick={() => loadSheets(true)}>Try again</button>}
        />
      ) : tab === 'sell' ? (
        <div className="bl-counter">
          {/* BUYER RAIL — ranked by what they'd pay for the stack in hand. */}
          <aside className="bl-rail" aria-label="Buyers">
            <div className="bl-rail-head">
              <span>{picked.size > 0 ? 'Who pays most for this stack' : 'Who pays most for everything'}</span>
            </div>
            <div className="bl-rail-list">
            {stackTotals.map(({ shop: s, cash }) => {
              const active = s.id === shopId
              return (
                <button
                  type="button"
                  key={s.id}
                  className={`bl-shop ${active ? 'is-active' : ''}`}
                  onClick={() => setShopId(s.id)}
                  title={s.blurb}
                >
                  <span className="bl-shop-name">
                    {s.name}
                    {best && s.id === best.shop.id && <span className="bl-best">BEST</span>}
                  </span>
                  <span className="bl-shop-rate">
                    {Math.round(s.basePct)}% cash{s.bonusRate > 0 ? ` · credit +${Math.round(s.bonusRate)}%` : ''}
                  </span>
                  <span className="bl-shop-quote">{fmtUsd(cash)}</span>
                  {s.credit > 0 && <span className="bl-shop-credit">{fmtUsd(s.credit)} credit</span>}
                </button>
              )
            })}
            </div>
          </aside>

          {/* THE SHEET — buckets first, because dumping is bulk work. */}
          <div className="bl-main">
            <section className="bl-wants">
              <div className="bl-wants-head">
                <b><Icon name="flame" size={15} /> {shop?.name} is hunting</b>
                <span className="bl-note">rotates weekly · pays over their usual rate</span>
              </div>
              <div className="bl-wants-row">
                {(shop?.wants ?? []).map((w) => {
                  const est = w.market * Math.min(1.15, ((shop?.basePct ?? 0) / 100) * (1 + w.premium / 100))
                  return (
                    <button
                      type="button"
                      key={w.cardId}
                      className="bl-want-chip"
                      onClick={() => openCard(w.cardId)}
                      title={`Market ${fmtUsd(w.market)} · they pay ≈${fmtUsd(est)}`}
                    >
                      <b>{w.name}</b>
                      <span>≈{fmtUsd(est)} <span className="bl-want-bonus">+{Math.round(w.premium)}%</span></span>
                    </button>
                  )
                })}
              </div>
            </section>

            <section className="bl-sheet">
              <div className="bl-sheet-head">
                <div className="bl-buckets" role="group" aria-label="Select cards by group">
                  {BUCKETS.map((b) => {
                    const ids = offers.filter((o) => inBucket(o, b.id)).map((o) => o.inventoryId)
                    const on = ids.length > 0 && ids.every((id) => picked.has(id))
                    return (
                      <button
                        type="button"
                        key={b.id}
                        className={`bl-bucket ${on ? 'is-on' : ''}`}
                        aria-pressed={on}
                        title={`${b.hint} — ${ids.length} card${ids.length === 1 ? '' : 's'}`}
                        onClick={() => setPicked(new Set(ids))}
                      >
                        {b.icon && <Icon name={b.icon} size={13} />} {b.label} <span className="bl-bucket-count">{ids.length}</span>
                      </button>
                    )
                  })}
                  <button
                    type="button"
                    className="bl-bucket is-ghost"
                    onClick={() => setPicked(new Set())}
                    disabled={picked.size === 0}
                  >
                    Clear
                  </button>
                </div>
                <select
                  className="bl-select"
                  value={sort}
                  onChange={(e) => setSort(e.target.value as typeof sort)}
                  aria-label="Sort the sheet"
                >
                  <option value="spread">Sort: Best relative deal</option>
                  <option value="payout">Sort: Biggest payout</option>
                  <option value="name">Sort: Name A→Z</option>
                </select>
              </div>

              {offers.length === 0 ? (
                <UiEmpty
                  icon="receipt"
                  title="Nothing on your sheet they'd buy"
                  text="Pull cards, grade them, or wait — offers refresh with your collection."
                />
              ) : (
                <div className="bl-table" role="group" aria-label="Buylist sheet">
                  <div className="bl-sheet-row is-head">
                    <span />
                    <span>Card</span>
                    <span className="bl-right">Market</span>
                    <span className="bl-right">They pay each</span>
                    <span className="bl-right">Rate</span>
                  </div>
                  {shownStacks.map((stack) => {
                    const o = stack.first
                    const count = stackQty(stack)
                    const rate = o.market > 0 ? Math.round((o.payoutCash / o.market) * 100) : 0
                    return (
                      <div key={stack.key} className={`bl-sheet-row ${count > 0 ? 'is-on' : ''}`}>
                        <input
                          type="checkbox"
                          checked={count > 0 && count === stack.count}
                          ref={(el) => { if (el) el.indeterminate = count > 0 && count < stack.count }}
                          aria-label={stack.count === 1 ? `Select ${o.name}` : `Select all ${stack.count} copies of ${o.name}`}
                          onChange={() => setStackQty(stack, count === stack.count ? 0 : stack.count)}
                        />
                        <span className="bl-sheet-name">
                          <span className="bl-name-line">
                            <button type="button" className="bl-card-link" onClick={() => openCard(o.cardId)}>{o.name}</button>
                            {stack.count > 1 && <span className="bl-stack-qty">×{stack.count}</span>}
                          </span>
                          <span className="bl-sheet-sub">
                            {o.condition}
                            {o.want && <span className="bl-want-tag"><Icon name="flame" size={11} /> want</span>}
                          </span>
                          {stack.count > 1 && (
                            <span className="bl-stack-controls" role="group" aria-label={`How many ${o.name} copies to sell`}>
                              <button
                                type="button"
                                className="bl-qty-btn"
                                disabled={count <= 0}
                                aria-label={`Sell one fewer ${o.name}`}
                                title="Sell one fewer"
                                onClick={() => setStackQty(stack, count - 1)}
                              >−</button>
                              <span className="bl-stack-count">{count} of {stack.count}</span>
                              <button
                                type="button"
                                className="bl-qty-btn"
                                disabled={count >= stack.count}
                                aria-label={`Sell one more ${o.name}`}
                                title="Sell one more"
                                onClick={() => setStackQty(stack, count + 1)}
                              >+</button>
                              <button
                                type="button"
                                className="bl-stack-all"
                                disabled={count >= stack.count}
                                aria-label={`Sell all ${stack.count} copies of ${o.name}`}
                                title={`Sell all ${stack.count} copies`}
                                onClick={() => setStackQty(stack, stack.count)}
                              >All</button>
                            </span>
                          )}
                        </span>
                        <span className="bl-right bl-muted">{fmtUsd(o.market)}</span>
                        <span className="bl-right bl-pay">{fmtUsd(o.payoutCash)}</span>
                        <span
                          className={`bl-right bl-rate ${rate < 55 ? 'is-low' : rate > 75 ? 'is-high' : ''}`}
                          title={`${rate}% of market in cash`}
                        >
                          {rate}%
                        </span>
                      </div>
                    )
                  })}
                </div>
              )}
              {stacks.length > shownStacks.length && (
                <div className="bl-more-bar">
                  <span className="bl-more-count">Showing {shownStacks.length} of {stacks.length} stacks</span>
                  <button type="button" className="bl-btn" onClick={() => setVisibleCount((n) => n + BUYLIST_PAGE)}>
                    Show {BUYLIST_PAGE} more
                  </button>
                </div>
              )}
            </section>
          </div>

          {/* THE RECEIPT — the number you walk out with, always visible. */}
          <aside className="bl-receipt">
            <div className="bl-receipt-head"><Icon name="receipt" size={14} /> Receipt</div>
            <div className="bl-receipt-line"><span>Picked</span><b>{picked.size} card{picked.size === 1 ? '' : 's'}</b></div>
            <div className="bl-receipt-line"><span>Market value</span><b>{fmtUsd(marketTotal)}</b></div>
            <div className="bl-receipt-line"><span>{shop?.name ?? 'Shop'} pays</span><b>{fmtUsd(grossCash)}</b></div>

            <div className="bl-splits">
              <div className="bl-mini-label">PAYOUT SPLIT</div>
              <div className="bl-split-row">
                {SPLITS.map((s) => (
                  <button
                    type="button"
                    key={s.label}
                    className={`bl-split ${split === s.value ? 'is-on' : ''}`}
                    aria-pressed={split === s.value}
                    onClick={() => setSplit(s.value)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              <div className="bl-split-note">
                Credit leg pays {shop ? `+${Math.round(shop.bonusRate)}%` : 'a bonus'} at this shop, and spends only here.
              </div>
            </div>

            <div className="bl-total">
              <div className="bl-mini-label">YOU WALK OUT WITH</div>
              <div className="bl-total-cash">{fmtUsd(cashOut)}</div>
              {creditOut > 0 && <div className="bl-total-credit">+ {fmtUsd(creditOut)} store credit</div>}
            </div>
            <div className="bl-receipt-line"><span>The shop keeps</span><b className="bl-muted">{fmtUsd(kept)}</b></div>

            {beatBy > 0 && (
              <button
                type="button"
                className="bl-tip"
                onClick={() => best && setShopId(best.shop.id)}
                title={`${best?.shop.name} pays ${fmtUsd(best?.cash ?? 0)} for this stack`}
              >
                <Icon name="info" size={14} />
                <span>{best?.shop.name} pays <b>{fmtUsd(beatBy)} more</b> for this stack — switch counter.</span>
              </button>
            )}

            <button
              type="button"
              className="bl-btn bl-btn-primary bl-receipt-go"
              disabled={picked.size === 0 || busy}
              onClick={doSell}
            >
              {picked.size === 0 ? 'Pick a stack' : busy ? '…' : `CASH OUT ${fmtUsd(cashOut + creditOut)}`}
            </button>
            <div className="bl-note bl-receipt-note">
              Instant — no fee, no wait. The quote is re-checked at the register in case a want rotated.
            </div>
          </aside>
        </div>
      ) : (
        <div className="bl-counter">
          <aside className="bl-rail" aria-label="Shops">
            <div className="bl-rail-head"><span>Spend at</span></div>
            <div className="bl-rail-list">
            {(data?.shops ?? []).map((s) => (
              <button
                type="button"
                key={s.id}
                className={`bl-shop ${s.id === shopId ? 'is-active' : ''}`}
                onClick={() => setShopId(s.id)}
                title={s.blurb}
              >
                <span className="bl-shop-name">{s.name}</span>
                <span className="bl-shop-rate">{Math.round(s.basePct)}% buylist rate</span>
                <span className="bl-shop-quote">{fmtUsd(s.credit)}</span>
                <span className="bl-shop-credit">store credit</span>
              </button>
            ))}
            </div>
          </aside>

          <div className="bl-main">
            <section className="bl-sheet">
              <div className="bl-sheet-head">
                <b className="bl-shelf-title">{shelf?.shop.name ?? shop?.name}’s shelf</b>
                <span className="bl-note">
                  Credit here: <b>{fmtUsd(shelf?.credit ?? shop?.credit ?? 0)}</b> · cash works too
                </span>
              </div>
              {!shelf || shelf.rows.length === 0 ? (
                <UiEmpty
                  icon="store"
                  title="The shelf is empty right now"
                  text="Shops restock weekly — check back after the next rotation."
                />
              ) : (
                <div className="bl-table" role="group" aria-label="Shop shelf">
                  <div className="bl-sheet-row is-head">
                    <span />
                    <span>Card</span>
                    <span className="bl-right">Market</span>
                    <span className="bl-right">Price</span>
                    <span className="bl-right">Buy</span>
                  </div>
                  {shelf.rows.map((r) => (
                    <div key={r.id} className="bl-sheet-row is-shelf">
                      <span />
                      <span className="bl-sheet-name">
                        <b className="bl-card-link" onClick={() => openCard(r.cardId)}>{r.name}</b>
                        <span className="bl-sheet-sub">
                          {r.condition}
                          {r.wantStock && <span className="bl-want-tag"><Icon name="flame" size={11} /> stocked for their wants</span>}
                        </span>
                      </span>
                      <span className="bl-right bl-muted">{fmtUsd(r.market)}</span>
                      <span className={`bl-right bl-pay ${r.price < r.market * 0.95 ? 'is-deal' : ''}`}>{fmtUsd(r.price)}</span>
                      <span className="bl-buy-actions">
                        <PrebuyInspectButton venue="shelf" id={`${shelf.shopId}:${r.id}`} value={r.market} label="Inspect" />
                        <button
                          type="button"
                          className="bl-btn bl-btn-sm bl-btn-primary"
                          disabled={busy || (shelf.credit < r.price)}
                          onClick={() => doBuy(r.id, true)}
                          title="Pay with store credit"
                        >
                          Credit
                        </button>
                        <button
                          type="button"
                          className="bl-btn bl-btn-sm"
                          disabled={busy}
                          onClick={() => doBuy(r.id, false)}
                          title="Pay cash"
                        >
                          Cash
                        </button>
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {(shelf?.history.length ?? 0) > 0 && (
                <div className="bl-history">
                  {shelf!.history.slice(0, 5).map((h, i) => (
                    <div key={i}>{h.delta >= 0 ? '+' : ''}{fmtUsd(h.delta)} — {h.note}</div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <aside className="bl-receipt">
            <div className="bl-receipt-head"><Icon name="receipt" size={14} /> Credit</div>
            <div className="bl-receipt-line"><span>At {shop?.name ?? 'this shop'}</span><b>{fmtUsd(shop?.credit ?? 0)}</b></div>
            <div className="bl-total">
              <div className="bl-mini-label">SPENDABLE HERE</div>
              <div className="bl-total-cash">{fmtUsd(shelf?.credit ?? shop?.credit ?? 0)}</div>
            </div>
            <div className="bl-note bl-spend-note">
              Credit is siloed to the shop that paid it. Dump a stack with part of the payout as credit and this
              balance grows — the credit leg pays a bonus rate, which is the whole point.
            </div>
            <button type="button" className="bl-btn bl-btn-primary bl-receipt-go" onClick={() => setTab('sell')}>
              Build a stack to earn credit
            </button>
          </aside>
        </div>
      )}
    </div>
  )
}
