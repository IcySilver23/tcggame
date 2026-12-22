import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api } from '../api'
import { useStore } from '../store'
import { Icon, type IconName } from '../ui/icons'

/**
 * The starting tutorial — a hands-on tour of the main loop for new saves:
 * buy a sealed product, open it, sell what you do not keep. Each task opens
 * the right screen, docks as a small guide while the player does the work, and
 * ticks itself from real save counts (sealed stock, opened packs, sales).
 * Skipping or finishing flips the server `tut:start` flag; Settings can replay
 * it on any save. The rest of the game is taught by the Collector's Academy.
 */

type LoopCounts = { sealed: number; openedPacks: number; sales: number }

type Step = {
  id: 'welcome' | 'buy' | 'open' | 'sell' | 'done'
  icon: IconName
  kicker: string
  title: string
  body: ReactNode
  task?: string
  hint?: string
  action?: { label: string; hash: string; icon: IconName }
}

const STEPS: Step[] = [
  {
    id: 'welcome',
    icon: 'repeat',
    kicker: 'Welcome',
    title: 'The main loop',
    body: (
      <>
        <p>
          You start with <b>$1,000</b> and a hobby. Every card and sealed product uses{' '}
          <b>real market prices</b>.
        </p>
        <div className="tut-loop" aria-label="The main loop">
          <div className="tut-loop-step">
            <span className="tut-loop-num">1</span>
            <Icon name="package" size={22} />
            <b>Buy sealed</b>
            <span>Pick a pack at the Pack Shop.</span>
          </div>
          <div className="tut-loop-step">
            <span className="tut-loop-num">2</span>
            <Icon name="package-open" size={22} />
            <b>Open it</b>
            <span>Rip it in Collection → Inventory → Sealed.</span>
          </div>
          <div className="tut-loop-step">
            <span className="tut-loop-num">3</span>
            <Icon name="tag" size={22} />
            <b>Sell the rest</b>
            <span>Keep the hits; sell what you do not want.</span>
          </div>
        </div>
        <p>
          <b>Your first goal:</b> run the loop once. This tour opens each screen and ticks the task when
          you do it.
        </p>
        <p className="faint">
          The Academy teaches everything else — grading, deals, storage, events, shops and more.
        </p>
      </>
    ),
  },
  {
    id: 'buy',
    icon: 'package',
    kicker: 'Task 1 of 3',
    title: 'Buy a sealed product',
    body: (
      <>
        <p>
          The <b>Pack Shop</b> sells every product <b>sealed</b> at the shelf price. That price is for the
          wrapper — the cards inside can be worth less, or much more.
        </p>
        <p>
          On each tile, <b>TYP</b> is the typical rip as a share of the price. You start with $1,000, so a
          single booster is a safe first buy.
        </p>
      </>
    ),
    task: 'Buy one sealed product at the Pack Shop.',
    hint: 'It lands in Collection → Inventory → Sealed.',
    action: { label: 'Open Pack Shop', hash: '#/packs', icon: 'store' },
  },
  {
    id: 'open',
    icon: 'package-open',
    kicker: 'Task 2 of 3',
    title: 'Open the pack',
    body: (
      <>
        <p>
          Your sealed stock lives in <b>Collection → Inventory → Sealed</b>. Find your pack and press{' '}
          <b>OPEN</b>.
        </p>
        <p>
          Opening deals the cards one at a time and adds them to your collection. Keep the cards you want;
          the rest are stock to sell.
        </p>
      </>
    ),
    task: 'Open the sealed pack you bought.',
    hint: 'The Sealed tab opens with your stock.',
    action: { label: 'Open sealed stock', hash: '#/inventory/cards?tab=sealed', icon: 'boxes' },
  },
  {
    id: 'sell',
    icon: 'tag',
    kicker: 'Task 3 of 3',
    title: 'Sell what you do not keep',
    body: (
      <>
        <p>
          Keep what you want. Sell the rest at <b>Market → Buylist</b>: it pays cash at once, usually a
          little under full market.
        </p>
        <p>
          For a better price, list a card on the <b>Marketplace</b> and wait for a buyer. Your first three
          sales unlock <b>Deals</b>.
        </p>
      </>
    ),
    task: 'Sell one card.',
    hint: 'Buylist is the quickest way to make a sale.',
    action: { label: 'Open Buylist', hash: '#/market/buylist', icon: 'tag' },
  },
  {
    id: 'done',
    icon: 'check-circle',
    kicker: 'Loop complete',
    title: 'You know the main loop',
    body: (
      <>
        <p>
          <b>Buy sealed → open it → keep what you want → sell the rest.</b> Repeat that to grow your cash
          and your collection.
        </p>
        <p>
          The <b>Academy</b> covers all the other systems: condition and grading, deals and auctions,
          storage, events, your own Card Shop, battles and more. It sits right above Settings in Profile.
        </p>
      </>
    ),
  },
]

const STEP_KEY = 'tcglife.tutorialStep'
const DOCK_KEY = 'tcglife.tutorialDocked'
const BASE_KEY = 'tcglife.tutorialBase'

function readStep(): number {
  try {
    const v = Number(localStorage.getItem(STEP_KEY) ?? '0')
    return Number.isFinite(v) && v >= 0 && v < STEPS.length ? v : 0
  } catch {
    return 0
  }
}

function readBase(): LoopCounts | null {
  try {
    const raw = localStorage.getItem(BASE_KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as Partial<LoopCounts>
    if (typeof v.sealed !== 'number' || typeof v.openedPacks !== 'number' || typeof v.sales !== 'number') return null
    return { sealed: v.sealed, openedPacks: v.openedPacks, sales: v.sales }
  } catch {
    return null
  }
}

function clearSavedTutorial() {
  try {
    localStorage.removeItem(STEP_KEY)
    localStorage.removeItem(DOCK_KEY)
    localStorage.removeItem(BASE_KEY)
  } catch { /* localStorage can be unavailable */ }
}

export function StartingTutorial() {
  const { state, refreshState, toast } = useStore()
  const [step, setStep] = useState(readStep)
  const [docked, setDocked] = useState(() => {
    try {
      const s = readStep()
      return localStorage.getItem(DOCK_KEY) === '1' && s > 0 && s < STEPS.length - 1
    } catch {
      return false
    }
  })
  const [base, setBase] = useState<LoopCounts | null>(readBase)

  const loop = state?.tutorialLoop
  const visible = !!state && !state.tutorials.start &&
    (state.tutorialEligible || state.tutorialReplayPending === true || state.tutorialActive === true)
  const began = useRef(false)
  const advancedFor = useRef(0)

  useEffect(() => {
    if (!state?.tutorials.start) return
    clearSavedTutorial()
    setDocked(false)
    setStep(0)
    setBase(null)
    began.current = false
    advancedFor.current = 0
  }, [state?.tutorials.start])

  // Once the tour opens, keep it active on this save until the player finishes
  // or skips. Opening the first pack ends "new save" eligibility; the tour has
  // to survive that so its Sell task can still be done.
  useEffect(() => {
    if (!visible || state?.tutorialActive || began.current) return
    began.current = true
    api.tutorialBegin()
      .then(() => refreshState())
      .catch(() => { began.current = false })
  }, [visible, state?.tutorialActive, refreshState])

  useEffect(() => {
    if (!visible) return
    try { localStorage.setItem(STEP_KEY, String(step)) } catch { /* ignore */ }
  }, [visible, step])

  useEffect(() => {
    if (!visible) return
    try {
      if (docked) localStorage.setItem(DOCK_KEY, '1')
      else localStorage.removeItem(DOCK_KEY)
    } catch { /* ignore */ }
  }, [visible, docked])

  // Capture where the save stood when this tour opened, so a replay on an
  // older save still asks for fresh actions rather than ticking itself.
  useEffect(() => {
    if (!visible || !loop || base) return
    const next = { sealed: loop.sealed, openedPacks: loop.openedPacks, sales: loop.sales }
    setBase(next)
    try { localStorage.setItem(BASE_KEY, JSON.stringify(next)) } catch { /* ignore */ }
  }, [visible, loop, base])

  const buyDone = !!base && !!loop && (loop.sealed > base.sealed || loop.openedPacks > base.openedPacks)
  const openDone = !!base && !!loop && loop.openedPacks > base.openedPacks
  const sellDone = !!base && !!loop && loop.sales > base.sales

  const advance = (next: number, message?: string) => {
    setStep(next)
    if (next >= STEPS.length - 1) setDocked(false)
    if (message) toast(message, 'good')
  }

  // Real actions tick the current task and move the tour forward.
  useEffect(() => {
    if (!visible || !base || !loop || advancedFor.current === step) return
    if (step === 1 && buyDone) {
      advancedFor.current = step
      advance(2, 'Sealed pack bought — next, open it in Collection → Inventory → Sealed.')
    } else if (step === 2 && openDone) {
      advancedFor.current = step
      advance(3, 'Pack opened — next, sell what you do not keep at Market → Buylist.')
    } else if (step === 3 && sellDone) {
      advancedFor.current = step
      advance(4, 'You ran the full loop — one sale done.')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, base, loop, step, buyDone, openDone, sellDone])

  // A slow fallback check while a task is open. Screens refresh state after
  // their own actions; this catches actions done in another tab or window.
  useEffect(() => {
    if (!visible || step < 1 || step > 3) return
    const beat = () => {
      if (document.visibilityState === 'visible') void refreshState()
    }
    const id = window.setInterval(beat, 5000)
    window.addEventListener('focus', beat)
    document.addEventListener('visibilitychange', beat)
    return () => {
      window.clearInterval(id)
      window.removeEventListener('focus', beat)
      document.removeEventListener('visibilitychange', beat)
    }
  }, [visible, step, refreshState])

  const finish = async (completed: boolean) => {
    setDocked(false)
    try {
      await api.tutorialDone()
      clearSavedTutorial()
      await refreshState()
      began.current = false
      advancedFor.current = 0
      setStep(0)
      setBase(null)
      toast(
        completed
          ? "Welcome in — buy sealed, open it, and sell what you don't keep. The Academy covers the rest."
          : 'Tutorial skipped — Settings can replay it any time',
        completed ? 'good' : 'info',
      )
    } catch {
      toast('Could not save the tutorial result — try again from Settings', 'bad')
    }
  }

  if (!visible) return null

  const s = STEPS[step]
  const onOpening = window.location.hash.startsWith('#/opening')
  const isTask = s.id === 'buy' || s.id === 'open' || s.id === 'sell'
  const taskDone = s.id === 'buy' ? buyDone : s.id === 'open' ? openDone : s.id === 'sell' ? sellDone : false

  if (docked && step > 0 && step < STEPS.length - 1) {
    if (onOpening) return null
    return (
      <div className="tut-dock" role="dialog" aria-label="Tutorial task">
        <button type="button" className="tut-dock-main" onClick={() => setDocked(false)}>
          <span className="tut-dock-icon"><Icon name={s.icon} size={20} /></span>
          <span className="tut-dock-text">
            <span className="tut-kicker">Tutorial · {s.kicker}</span>
            <b>{s.task ?? s.title}</b>
            <span className="tut-dock-hint">{s.hint ?? 'Click to open the guide.'}</span>
          </span>
          <span className="tut-dock-open">Open <Icon name="chevron-right" size={14} /></span>
        </button>
      </div>
    )
  }

  return (
    <div className="tut-backdrop">
      <div className="tut-card" role="dialog" aria-modal="true" aria-labelledby="tut-title">
        <div className="tut-tag"><Icon name={s.icon} size={26} /></div>
        <div className="tut-kicker">{s.kicker} · Step {step + 1} of {STEPS.length}</div>
        <h2 id="tut-title">{s.title}</h2>
        <div className="tut-body">{s.body}</div>
        {isTask && s.task && (
          <div className={`tut-task${taskDone ? ' done' : ''}`}>
            <span className="tut-task-mark" aria-hidden>{taskDone ? <Icon name="check" size={14} /> : <Icon name="target" size={14} />}</span>
            <span>
              <b>Your task:</b> {s.task}
              {s.hint && <span className="tut-task-hint">{s.hint}</span>}
            </span>
          </div>
        )}
        <div className="tut-dots" aria-hidden="true">
          {STEPS.map((dot, i) => {
            const done = (i === 1 && buyDone) || (i === 2 && openDone) || (i === 3 && sellDone) || (i === 4 && step === 4)
            return <span key={dot.id} className={`dot${i === step ? ' on' : ''}${done ? ' done' : ''}`} title={dot.title} />
          })}
        </div>
        <div className="tut-actions">
          {step < STEPS.length - 1
            ? <button className="ghost" onClick={() => finish(false)}>Skip tour</button>
            : <span className="faint small">You can replay this tour from Settings.</span>}
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {step === 0 && (
              <button className="primary icon-label" onClick={() => advance(1)}>
                Start the loop <Icon name="arrow-right" size={14} />
              </button>
            )}
            {isTask && (
              <>
                <button className="ghost" onClick={() => advance(step + 1)}>Next step →</button>
                {s.action && (
                  <button
                    className="primary icon-label"
                    onClick={() => {
                      setDocked(true)
                      window.location.hash = s.action!.hash
                    }}
                  >
                    <Icon name={s.action.icon} size={15} /> {s.action.label}
                  </button>
                )}
              </>
            )}
            {step === STEPS.length - 1 && (
              <>
                <button className="ghost" onClick={() => finish(true)}>Stay in the game</button>
                <button
                  className="primary icon-label"
                  onClick={async () => {
                    await finish(true)
                    window.location.hash = '#/academy'
                  }}
                >
                  <Icon name="academy" size={15} /> Open Academy
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
