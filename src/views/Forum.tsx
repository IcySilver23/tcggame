import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import type { ForumSection, ForumGroupBuy, ForumPost } from '../api'
import { useStore } from '../store'
import { fmtUsd, timeAgo } from '../components'
import { Button, EmptyState as UiEmptyState, Tabs } from '../ui/components'
import { Icon, type IconName } from '../ui/icons'
import { PrebuyInspectButton } from '../ui/PrebuyInspectButton'

// ---------------------------------------------------------------------------
// 🫂 The community scene — the local collector forum. Where the street layer
// (auth) punishes passing fakes, this is the positive half of the same social
// layer: post pulls, answer newbies, write guides, and a standing score
// accrues that the rest of the scene actually reads. Standing unlocks real
// privileges — group-buys (10), estate first-refusal DMs (25), ship-first
// trade trust (40) — and the street's conviction flag bleeds in: gains halve
// while suspicion is up, and this page says so out loud.
// ---------------------------------------------------------------------------

const TIER_META: Record<ForumSection['tier'], { label: string; color: string; blurb: string }> = {
  lurker: { label: 'Lurker', color: 'var(--text-faint)', blurb: 'You read more than you post. The room has not noticed you yet.' },
  regular: { label: 'Regular', color: 'var(--violet)', blurb: 'Faces nod when you show up at meets now.' },
  known: { label: 'Known', color: 'var(--gold)', blurb: 'People ask your opinion before they buy.' },
  trusted: { label: 'Trusted', color: 'var(--green)', blurb: 'The scene vouches for you unprompted.' },
  pillar: { label: 'Pillar', color: 'var(--yellow)', blurb: 'You ARE the local scene. Newbies are told to find your posts first.' },
}

const KIND_META: Record<ForumPost['kind'], { icon: IconName; label: string }> = {
  pull: { icon: 'sparkles', label: 'Pull' },
  guide: { icon: 'book', label: 'Guide' },
  reply: { icon: 'message', label: 'Answer' },
}

// Mirrors the server's GROUPBUY_POOL (the server validates the id — this is
// just the storefront for it).
const POOL: { cardId: string; name: string; flavor: string }[] = [
  { cardId: 'ecard2-149', name: 'Lugia', flavor: 'The forum\u2019s grail — the room has been hunting it for months' },
  { cardId: 'swsh4-181', name: 'Beauty', flavor: 'The chase card everyone pretends not to care about' },
  { cardId: 'base1-4', name: 'Charizard', flavor: 'The classic. Somebody always bites' },
  { cardId: 'neo1-7', name: 'Typhlosion', flavor: 'The mid-budget favorite — real card, real money, no drama' },
]

type Tab = 'threads' | 'post' | 'standing' | 'cobuys'
type Filter = 'all' | 'pull' | 'guide' | 'reply'

function RepBar({ rep, nextAt }: { rep: number; nextAt: number | null }) {
  return (
    <div
      className="fo-rep"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(rep)}
      aria-label="Standing progress"
    >
      <div className="fo-rep-fill" style={{ width: `${Math.max(1.5, rep)}%` }} />
      {nextAt != null && <div className="fo-rep-tick" style={{ left: `${nextAt}%` }} title={`${nextAt} standing`} />}
    </div>
  )
}

function ThreadRow({
  p,
  open,
  pinned,
  onOpen,
}: {
  p: ForumPost
  open: boolean
  pinned: boolean
  onOpen: () => void
}) {
  const k = KIND_META[p.kind] ?? KIND_META.reply
  const heat = Math.min(3, p.warmth)
  return (
    <button
      type="button"
      className={`fo-thread${open ? ' is-open' : ''}`}
      onClick={onOpen}
      aria-expanded={open}
    >
      <span className={`fo-thread-avatar kind-${p.kind}`} aria-hidden>
        <Icon name={k.icon} size={17} />
      </span>
      <span className="fo-thread-body">
        <span className="fo-thread-title">
          {pinned && (
            <span className="fo-pinned" title="Pinned">
              <Icon name="star" size={12} />
              <span className="fo-sr">Pinned </span>
            </span>
          )}
          {p.title}
        </span>
        <span className="fo-thread-meta">
          <span className={`fo-thread-tag kind-${p.kind}`}>{k.label}</span>
          {p.cardName && (
            <span className="fo-thread-card">
              <Icon name="card" size={12} /> {p.cardName}
            </span>
          )}
          <span>you · {timeAgo(p.createdAt)}</span>
          {open && <span className="fo-thread-open-note">· expanded</span>}
        </span>
        {open && (
          <span className="fo-thread-snippet">
            {p.body ?? 'No body on this one — just the headline and the photos.'}
          </span>
        )}
      </span>
      <span className="fo-thread-vote" title={`${p.warmth} warmth`}>
        <b className="fo-heat-pips" aria-hidden>
          {p.warmth > 0
            ? Array.from({ length: heat }).map((_, i) => <Icon key={i} name="flame" size={12} />)
            : '·'}
        </b>
        <span>{p.warmth > 0 ? `${p.warmth} heat` : 'quiet'}</span>
      </span>
    </button>
  )
}

function PerkRow({ at, icon, name, effect, open }: { at: number; icon: IconName; name: string; effect: string; open: boolean }) {
  return (
    <div className={`fo-perk${open ? ' is-open' : ' is-locked'}`}>
      <span className="fo-perk-icon" aria-hidden>
        <Icon name={open ? icon : 'lock'} size={17} />
      </span>
      <div className="fo-perk-main">
        <b className="fo-perk-name">{name}</b>
        <div className="fo-perk-effect">{effect}</div>
      </div>
      <div className="fo-perk-nums">
        {open ? (
          <span className="fo-pill is-open">Open</span>
        ) : (
          <span className="fo-perk-at">{at}</span>
        )}
      </div>
    </div>
  )
}

function BuyRow({ b }: { b: ForumGroupBuy }) {
  const landed = b.status === 'filled'
  return (
    <div className="fo-perk is-buy">
      <span className="fo-perk-icon" aria-hidden>
        <Icon name={landed ? 'package' : 'truck'} size={17} />
      </span>
      <div className="fo-perk-main">
        <b className="fo-perk-name">{b.cardName} · {b.splitN}-way split</b>
        <div className="fo-perk-effect">
          Lot {fmtUsd(b.totalCost)} · your share {fmtUsd(b.myShare)} paid · lands in ~{b.etaDays} day{b.etaDays === 1 ? '' : 's'}
        </div>
        {b.cardId && (
          <div style={{ marginTop: 6 }}>
            <PrebuyInspectButton venue="forum" id={b.cardId} label="Inspect target" />
          </div>
        )}
      </div>
      <div className="fo-perk-nums">
        <span className={`fo-pill${landed ? ' is-open' : ' is-neutral'}`}>
          <Icon name={landed ? 'inbox' : 'truck'} size={12} /> {landed ? 'boxing up' : 'gathering'}
        </span>
      </div>
    </div>
  )
}

export function ForumView() {
  const toast = useStore((s) => s.toast)
  const refreshState = useStore((s) => s.refreshState)
  const [s, setS] = useState<ForumSection | null>(null)
  const [collection, setCollection] = useState<{ id: number; label: string; name: string }[]>([])
  const [pullId, setPullId] = useState('')
  const [busy, setBusy] = useState(false)
  const [tab, setTab] = useState<Tab>('threads')
  const [filter, setFilter] = useState<Filter>('all')
  const [openId, setOpenId] = useState<number | null>(null)
  // The board silently rendered "0 threads on the board" when its fetch
  // failed, which reads as a real, empty forum. It now says what happened.
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  const load = () =>
    api.forum()
      .then((r) => { setS(r); setStatus('ready') })
      .catch(() => setStatus((st) => (st === 'ready' ? st : 'error')))
  useEffect(() => {
    load()
    api.inventoryLight()
      .then((rows) =>
        setCollection(
          rows
            .filter((r) => r.status === 'collection' && !r.graded_grade)
            .sort((a, b) => b.cost_basis - a.cost_basis)
            .map((r) => ({ id: r.id as number, label: `${r.name} (${r.condition}${r.favorite ? ' · fav' : ''})`, name: r.name })),
        ),
      )
      .catch(() => {})
  }, [])

  const run = async (fn: () => Promise<any>, onOk: (r: any) => void) => {
    setBusy(true)
    try {
      const r = await fn()
      if (r.ok !== false) onOk(r)
      else toast(r.error ?? 'The forum is not interested', 'bad')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Post failed', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const posts = s?.posts ?? []
  const counts = useMemo(
    () => ({
      all: posts.length,
      pull: posts.filter((p) => p.kind === 'pull').length,
      guide: posts.filter((p) => p.kind === 'guide').length,
      reply: posts.filter((p) => p.kind === 'reply').length,
    }),
    [posts],
  )
  const shown = filter === 'all' ? posts : posts.filter((p) => p.kind === filter)
  const pinnedId = posts.find((p) => p.kind === 'guide' && p.warmth >= 2)?.id
  const selected = collection.find((c) => String(c.id) === pullId)
  const tier = s ? TIER_META[s.tier] : null

  if (status === 'error') {
    return (
      <div className="fo">
        <div className="fo-state">
          <UiEmptyState
            icon="alert"
            title="Couldn't load the community board"
            text="The local server did not answer. No thread or co-buy was touched."
            action={<Button variant="secondary" icon="reset" onClick={load}>Try again</Button>}
          />
        </div>
      </div>
    )
  }
  if (!s) {
    return (
      <div className="fo">
        <div className="fo-state" role="status">
          <span className="fo-state-icon"><Icon name="messages" size={24} /></span>
          <b>Opening the board…</b>
          <p>Reading the threads, your standing and the co-buys in flight.</p>
        </div>
      </div>
    )
  }

  const tabItems = [
    { id: 'threads' as Tab, label: 'Threads', icon: 'messages' as IconName, badge: posts.length, title: 'The board — every thread you have posted' },
    { id: 'post' as Tab, label: 'Post', icon: 'send' as IconName, title: 'Compose — pulls, answers and guides' },
    { id: 'standing' as Tab, label: 'Standing', icon: 'trophy' as IconName, badge: s.rep.toFixed(0), title: 'Your standing and the perk ladder' },
    { id: 'cobuys' as Tab, label: 'Co-buys', icon: 'handshake' as IconName, badge: s.groupBuyList.length, title: 'Co-buys — the room splits a big lot with you' },
  ]

  return (
    <div className="fo">
      <section className="fo-hero">
        <div className="fo-hero-main">
          <span className="fo-kicker"><Icon name="users" size={13} /> Community · the local collector scene</span>
          <h1>Community</h1>
          <p>The local collector forum. Post pulls, answer newbies, write guides — standing here unlocks real privileges around town.</p>
        </div>
        <div className="fo-board-card">
          <span className="fo-board-icon" aria-hidden><Icon name="messages" size={22} /></span>
          <div className="fo-board-main">
            <div className="fo-board-name">The Binder Board</div>
            <div className="fo-board-tag">
              the local sub · {posts.length} thread{posts.length === 1 ? '' : 's'} on the board
              {s.deliveredBuys > 0 ? ` · ${s.deliveredBuys} co-buys delivered` : ''}
            </div>
          </div>
          {tier && (
            <span className="fo-tier" style={{ color: tier.color }}>
              {tier.label} {s.rep.toFixed(1)}
            </span>
          )}
        </div>
      </section>

      {s.streetHot && (
        <div className="fo-alert" role="status">
          <Icon name="alert" size={16} />
          <span>Street gossip reached the board — <b>rep gains are HALVED</b> while suspicion is up. Lay low, let it fade.</span>
        </div>
      )}

      {repHint(s) && tab === 'threads' && (
        <div className="fo-help">
          <Icon name="info" size={15} />
          <span>
            Lurking is free, standing is earned: <b>post a pull</b>, <b>answer newbies</b> (3/day), <b>write a guide</b> (1/day).
            Code {s.thresholds.groupBuy} opens co-buys, {s.thresholds.firstRefusal} estate first-refusal, {s.thresholds.shipFirst} ship-first trades.
          </span>
        </div>
      )}

      <Tabs<Tab>
        items={tabItems}
        value={tab}
        onChange={setTab}
        ariaLabel="Community modes"
        className="fo-tabs"
      />

      {tab === 'threads' && (
        <>
          <div className="fo-filters" role="group" aria-label="Filter threads by kind">
            {(['all', 'pull', 'guide', 'reply'] as Filter[]).map((f) => (
              <button
                key={f}
                type="button"
                className={`fo-chip${filter === f ? ' is-on' : ''}`}
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
              >
                {f !== 'all' && <Icon name={KIND_META[f].icon} size={13} />}
                {f === 'all' ? 'All' : KIND_META[f].label + 's'}
                <span className="fo-chip-n">{counts[f]}</span>
              </button>
            ))}
          </div>

          {shown.length === 0 ? (
            <div className="fo-panel fo-empty">
              <UiEmptyState
                icon="messages"
                title={posts.length === 0 ? 'The board is quiet' : 'Nothing under that tag yet'}
                text={posts.length === 0 ? 'Be the first to post — a pull from the collection always warms the room up.' : 'Switch the tag back to All, or post something new.'}
              />
            </div>
          ) : (
            <div className="fo-list">
              {shown.map((p) => (
                <ThreadRow
                  key={p.id}
                  p={p}
                  pinned={p.id === pinnedId}
                  open={openId === p.id}
                  onOpen={() => setOpenId(openId === p.id ? null : p.id)}
                />
              ))}
            </div>
          )}

          <div className="fo-note">
            Tap a thread to open it. The board keeps the last 12 threads — the room reads everything, but old posts slide off.
          </div>
        </>
      )}

      {tab === 'post' && (
        <>
          <section className="fo-composer">
            <div className="fo-composer-head">
              <span className="fo-composer-icon" aria-hidden><Icon name="sparkles" size={17} /></span>
              <h2>Post a pull</h2>
              <span className="fo-composer-sub">the room loves these</span>
            </div>
            <label className="fo-field">
              <span className="fo-field-label">Card from your collection</span>
              <select
                className="fo-select"
                value={pullId}
                onChange={(e) => setPullId(e.target.value)}
                aria-label="Choose a card from your collection"
              >
                <option value="">Choose a card from your collection…</option>
                {collection.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </label>
            <div className="fo-preview">
              <div className="fo-preview-lbl">Your thread</div>
              <div className="fo-preview-card">
                <span className="fo-thread-avatar kind-pull" aria-hidden><Icon name="sparkles" size={17} /></span>
                <div className="fo-preview-body">
                  <div className="fo-thread-title">
                    {selected ? `Pulled a ${selected.name} — found in the wild` : 'Pulled a … — found in the wild'}
                  </div>
                  <div className="fo-thread-meta">
                    <span className="fo-thread-tag kind-pull">Pull</span>
                    {selected && <span className="fo-thread-card"><Icon name="card" size={12} /> {selected.name}</span>}
                    <span>you · just now</span>
                  </div>
                </div>
              </div>
            </div>
            <div className="fo-composer-actions">
              <Button
                variant="primary"
                icon="send"
                loading={busy}
                disabled={busy || !pullId}
                onClick={() =>
                  run(() => api.forumPull(Number(pullId)), (r) => {
                    toast(`Pull posted — the thread earned ${r.warmth ?? 1} heat (+${r.rep} standing)`, 'good')
                    setPullId('')
                    setTab('threads')
                    setFilter('all')
                    load()
                  })
                }
              >
                Post to the board
              </Button>
              <span className="fo-hint">Warmth scales with the card’s story — favorites flex harder.</span>
            </div>
          </section>

          <section className="fo-composer">
            <div className="fo-composer-head">
              <span className="fo-composer-icon" aria-hidden><Icon name="message" size={17} /></span>
              <h2>Answer a newbie</h2>
              <span className="fo-composer-sub">{s.repliesToday}/3 today</span>
            </div>
            <p className="fo-composer-copy">
              Someone asked a basic question in the help thread. Answering is the cheapest +1 standing on the board.
            </p>
            <div className="fo-composer-actions">
              <Button
                variant="secondary"
                icon="message"
                loading={busy}
                disabled={busy || s.repliesToday >= 3}
                onClick={() =>
                  run(() => api.forumReply(), (r) => {
                    toast(`Newbie helped: “${r.reply}” (+1 standing)`, 'good')
                    load()
                  })
                }
              >
                {s.repliesToday >= 3 ? 'Bin is empty today' : 'Answer one'}
              </Button>
            </div>
          </section>

          <section className="fo-composer">
            <div className="fo-composer-head">
              <span className="fo-composer-icon" aria-hidden><Icon name="book" size={17} /></span>
              <h2>Write a guide</h2>
              <span className="fo-composer-sub">{s.guideToday}/1 today</span>
            </div>
            <p className="fo-composer-copy">
              Long-form, photos, receipts. One a day, and the warmth it earns is the biggest single jump on the ladder.
            </p>
            <div className="fo-composer-actions">
              <Button
                variant="secondary"
                icon="book"
                loading={busy}
                disabled={busy || s.guideToday >= 1}
                onClick={() =>
                  run(() => api.forumGuide(), (r) => {
                    toast(`Guide up: “${r.title}” — ${r.warmth ?? 1} heat (+${r.rep} standing)`, 'good')
                    load()
                  })
                }
              >
                {s.guideToday >= 1 ? 'Already posted today' : 'Publish a guide'}
              </Button>
            </div>
          </section>
        </>
      )}

      {tab === 'standing' && tier && (
        <>
          <section className="fo-panel">
            <div className="fo-standing-head">
              <div>
                <span className="fo-tier" style={{ color: tier.color }}>{tier.label}</span>
                <div className="fo-standing-rep">
                  {s.rep.toFixed(1)}<small> / 100 standing</small>
                </div>
              </div>
              <div className="fo-standing-next">
                {s.nextAt != null ? <>next perk at <b>{s.nextAt}</b> — {s.nextLabel}</> : 'every perk on the board is yours'}
              </div>
            </div>
            <div className="fo-rep-wrap"><RepBar rep={s.rep} nextAt={s.nextAt} /></div>
            <div className="fo-standing-blurb">{tier.blurb}</div>
          </section>

          <section className="fo-panel">
            <div className="fo-panel-head">Perk ladder</div>
            <div className="fo-perks">
              <PerkRow at={s.thresholds.groupBuy} icon="handshake" name="Group-buys" effect="Co-fund a big lot with the room and split the entry cost" open={s.groupBuys} />
              <PerkRow at={s.thresholds.firstRefusal} icon="mail" name="Estate first-refusal" effect="Heirs DM you before a lot goes public — a 1-day exclusive window" open={s.firstRefusal} />
              <PerkRow at={s.thresholds.shipFirst} icon="package" name="Ship-first trade trust" effect="Partners mail their card before you mail yours (Trading Post)" open={s.shipFirst} />
            </div>
          </section>
        </>
      )}

      {tab === 'cobuys' && (
        <>
          <section className="fo-panel">
            <div className="fo-panel-head">
              In flight
              {!s.groupBuys && <span className="fo-panel-note">unlocks at {s.thresholds.groupBuy}</span>}
            </div>
            {!s.groupBuys ? (
              <div className="fo-unlock">
                <Icon name="lock" size={16} />
                <span>
                  The room co-funds one big card at a time: everyone throws in a share, the lot lands on the game clock, and it ships to you.
                  Earn <b>{s.thresholds.groupBuy}</b> standing to open the board.
                </span>
              </div>
            ) : s.groupBuyList.length === 0 ? (
              <p className="fo-composer-copy">
                Nothing in flight. Start one below — the room splits the cost, the card lands in your binder at the full-lot basis
                {s.deliveredBuys > 0 ? ` (${s.deliveredBuys} delivered so far)` : ''}.
              </p>
            ) : (
              <div className="fo-perks">
                {s.groupBuyList.map((b) => <BuyRow key={b.id} b={b} />)}
              </div>
            )}
          </section>

          {s.groupBuys && (
            <section className="fo-panel">
              <div className="fo-panel-head">
                Start a co-buy
                <span className="fo-panel-note">one at a time</span>
              </div>
              <div className="fo-cobuy-grid">
                {POOL.map((p) => (
                  <div key={p.cardId} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <button
                      type="button"
                      className="fo-cobuy"
                      disabled={busy || s.groupBuyList.length > 0}
                      title={p.flavor}
                      onClick={() =>
                        run(() => api.forumGroupBuy(p.cardId), (r) => {
                          toast(`Co-buy started: ${r.cardName}, ${r.splitN} collectors splitting the lot — your share ${fmtUsd(r.myShare)}`, 'good')
                          refreshState()
                          load()
                        })
                      }
                    >
                      <div className="fo-cobuy-name"><Icon name="handshake" size={15} /> {p.name}</div>
                      <div className="fo-cobuy-fl">{p.flavor}</div>
                    </button>
                    <PrebuyInspectButton venue="forum" id={p.cardId} label="Inspect before starting" />
                  </div>
                ))}
              </div>
              <div className="fo-note fo-note-inline">
                {s.groupBuyList.length > 0 ? 'One co-buy at a time — the last one has to land first.' : 'The room votes with its wallet; a full split means a smaller share for you.'}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  )
}

function repHint(s: ForumSection): boolean {
  return !s.groupBuys
}
