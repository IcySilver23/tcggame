import { useEffect, useState, type ReactNode } from 'react'
import { useIsNarrow } from '../lib/use-is-narrow'
import { api } from '../api'
import type { SealedBackfillStatus, SaveBackupRow } from '../api'
import { THEMES, useStore } from '../store'
import { EmptyState, fmtDate, fmtUsd, LoadFailure } from '../components'
import { fmtGameDayKey } from '../format'
import { uiSound } from '../audio'
import { isAnalyticsOptedOut, setAnalyticsOptedOut } from '../analytics'
import { getPwaInstallState, isAndroidDevice, isIpadDevice, isIosDevice, isIosSafari, isNativeApp, promptPwaInstall, reloadToLatestApp, subscribePwaInstall } from '../pwa'
import { isLocalBackend } from '../mobile/backend'
import { ANDROID_APK_DOWNLOAD_URL, checkForHostedUpdate, type HostedUpdate } from '../appUpdate'
import { Icon } from '../ui/icons'

type SettingsData = Awaited<ReturnType<typeof api.settings>>
type SyncInfo = NonNullable<Awaited<ReturnType<typeof api.syncProgress>>>

function FoldPanel({ title, open, children }: { title: ReactNode; open: boolean; children: ReactNode }) {
  return (
    <details className="panel mt14 settings-fold" open={open}>
      <summary><h2>{title}</h2></summary>
      <div className="settings-fold-body">{children}</div>
    </details>
  )
}

export function SettingsView() {
  const { toast, refreshState, state: st, theme, setTheme, soundOn, setSoundOn, reduceMotion, setReduceMotion } = useStore()
  const narrow = useIsNarrow()
  const current = THEMES.find((t) => t.id === theme) ?? THEMES[0]
  const [analyticsOff, setAnalyticsOff] = useState(isAnalyticsOptedOut)
  const toggleAnalytics = () => {
    const next = !analyticsOff
    setAnalyticsOptedOut(next)
    setAnalyticsOff(next)
  }
  const replayTutorial = async () => {
    await api.tutorialReplay()
    await refreshState()
    toast('Starting loop tour reopened at step 1', 'good')
  }
  // Pace copy is derived, not written into the markup: the boundary text has to
  // follow whichever length the save is actually running.
  const dayHours = st?.day?.lengthHours ?? 2
  const dayLabel = dayHours === 2
    ? '2 real hours (rolling at every even UTC hour)'
    : dayHours === 12 ? '12 real hours (rolling at 00:00 and 12:00 UTC)' : '24 real hours (rolling at 00:00 UTC)'
  const rollLabel = dayHours === 24
    ? '00:00 UTC'
    : dayHours === 12 ? '00:00 / 12:00 UTC' : 'every even UTC hour'
  // Shorter form for the "after each … boundary" rows, where the long label
  // read as "each every even UTC hour boundary".
  const boundaryLabel = dayHours === 24 ? '00:00 UTC' : dayHours === 12 ? '00:00 / 12:00 UTC' : 'even-hour'
  const setDayLength = async (hours: 2 | 12 | 24) => {
    if (dayHours === hours) return
    if (!confirm(hours === 2
      ? 'Switch game days to 2 real hours? The daily heartbeat (rent, wear, snapshots, grading) fires twelve times per real day from the next boundary, and the day number counts up about six times faster.'
      : hours === 12
        ? 'Switch game days to 12 real hours? The daily heartbeat (rent, wear, snapshots, grading) fires twice per real day from the next boundary.'
        : 'Switch game days to 24 real hours? The daily heartbeat returns to one pass per real day.')) return
    try {
      await api.setDayLength(hours)
      toast(`Game days are ${hours} real hours now`, 'good')
    } catch {
      toast('Could not change day length', 'bad')
    }
    refreshState()
  }
  const [data, setData] = useState<SettingsData | null>(null)
  // The page used to render with `data?` defaults, so a failed first fetch
  // reported "Cards 0" and "Sets synced —" as if those were facts.
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [key, setKey] = useState('')
  const [pc, setPc] = useState('')
  const [ebayId, setEbayId] = useState('')
  const [ebaySecret, setEbaySecret] = useState('')
  const [fx, setFx] = useState('')
  const [sealedBf, setSealedBf] = useState<SealedBackfillStatus | null>(null)
  const [backups, setBackups] = useState<SaveBackupRow[] | null>(null)
  const [lastBackupDay, setLastBackupDay] = useState<string | null>(null)
  const [shopInfo, setShopInfo] = useState<{ rent: number; tierLabel: string } | null>(null)
  const [install, setInstall] = useState(getPwaInstallState())
  const [installing, setInstalling] = useState(false)
  const nativeAndroid = isNativeApp() && isAndroidDevice()
  const hostedPhoneApp = nativeAndroid || (!isNativeApp() && isIosDevice() && isLocalBackend() && install.standalone)
  const [appVersion, setAppVersion] = useState<string | null>(null)
  const [updateCheck, setUpdateCheck] = useState<'idle' | 'checking' | 'latest' | 'available' | 'error'>('idle')
  const [hostedUpdate, setHostedUpdate] = useState<HostedUpdate | null>(null)
  const [updatingApp, setUpdatingApp] = useState(false)
  useEffect(() => subscribePwaInstall(() => setInstall(getPwaInstallState())), [])
  useEffect(() => {
    if (!hostedPhoneApp) return
    api.changelogSummary().then((r) => setAppVersion(r.current)).catch(() => {})
  }, [hostedPhoneApp])
  const checkUpdate = async () => {
    setUpdateCheck('checking')
    try {
      const next = await checkForHostedUpdate()
      setHostedUpdate(next)
      setUpdateCheck(next ? 'available' : 'latest')
    } catch {
      setUpdateCheck('error')
    }
  }
  const applyIosUpdate = async () => {
    if (updatingApp) return
    setUpdatingApp(true)
    await reloadToLatestApp()
  }
  const installApp = async () => {
    setInstalling(true)
    const outcome = await promptPwaInstall()
    setInstalling(false)
    if (outcome === 'accepted') toast('TCG Life installed on this device', 'good')
  }
  // Live numbers for the pace panel — your actual rent and your last snapshot
  // moment, so the table shows YOUR day rather than a generic one.
  useEffect(() => {
    api.shop().then((d) => { if (d.open) setShopInfo({ rent: d.shop.rent, tierLabel: d.shop.tierLabel }) }).catch(() => {})
  }, [])
  const pace = {
    rent: shopInfo ? `${fmtUsd(shopInfo.rent)}/day at ${shopInfo.tierLabel}` : '',
    snapshot: lastBackupDay ? fmtGameDayKey(lastBackupDay) : '',
  }
  const [restoring, setRestoring] = useState<string | null>(null)
  const [deltaBusy, setDeltaBusy] = useState(false)
  const [sync, setSync] = useState<SyncInfo | null>(null)

  const load = () => {
    api.settings()
      .then((d) => { setData(d); setStatus('ready') })
      .catch(() => setStatus((s) => (s === 'ready' ? s : 'error')))
    api.sealedStatus().then(setSealedBf).catch(() => {})
    api.saveBackups().then((r) => { setBackups(r.backups); setLastBackupDay(r.daily.lastDay) }).catch(() => {})
  }
  useEffect(() => { load() }, [])

  // A backfill pass takes ~40 minutes for ~900 cards at PriceCharting's 1 req/sec —
  // keep the progress line live while it runs.
  useEffect(() => {
    if (!data?.backfill.running) return
    const t = setInterval(() => {
      api.priceBackfillStatus().then((b) => setData((d) => (d ? { ...d, backfill: b } : d))).catch(() => {})
    }, 5000)
    return () => clearInterval(t)
  }, [data?.backfill.running])

  // A weekly catalog delta runs on a server timer — reflect its live state here.
  useEffect(() => {
    if (!data?.delta?.running && !deltaBusy) return
    const t = setInterval(() => {
      api.catalogDelta().then((d) => setData((prev) => (prev ? { ...prev, delta: d } : prev))).catch(() => {})
    }, 2000)
    return () => clearInterval(t)
  }, [data?.delta?.running, deltaBusy])

  // Full-sync progress lives on its own endpoint: poll it so the bar moves even
  // when the sync was started from the header or another tab.
  useEffect(() => {
    let live = true
    const pull = () => api.syncProgress().then((s) => { if (live) setSync(s) }).catch(() => {})
    pull()
    const t = setInterval(pull, 2000)
    return () => { live = false; clearInterval(t) }
  }, [])

  const saveKey = async () => {
    await api.setApiKey(key)
    toast('API key saved — future syncs use it (20,000 req/day)', 'good')
    setKey('')
    load()
  }

  const savePriceSources = async () => {
    try {
      await api.setPriceSources({
        ...(pc ? { pricechartingToken: pc } : {}),
        ...(ebayId ? { ebayClientId: ebayId } : {}),
        ...(ebaySecret ? { ebayClientSecret: ebaySecret } : {}),
      })
      toast(pc ? 'Price sources saved — backfilling cards AND real sealed prices now' : 'Price sources saved — backfilling unpriced cards now', 'good')
      setPc(''); setEbayId(''); setEbaySecret('')
      load()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Save failed', 'bad')
    }
  }

  const saveFx = async () => {
    const v = Number(fx)
    if (!(Number.isFinite(v) && v >= 0.5 && v <= 3)) {
      toast('Rate must be a number between 0.5 and 3', 'bad')
      return
    }
    try {
      const r = await api.setPriceSources({ eurUsdRate: v })
      if (!r.ok || r.error) toast(r.error || 'Rate rejected — previous value kept', 'bad')
      else {
        toast(`Cardmarket FX rate updated — €1 = $${r.eurUsdRate}`, 'good')
        setFx('')
        load()
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Save failed', 'bad')
    }
  }

  const runSealedBackfill = async () => {
    const r = await api.startSealedBackfill()
    if (r.ok && r.status.configured) {
      toast('Sealed backfill started — ~1 product/second, the shop converts to real prices as it runs', 'good')
      load()
    } else {
      toast('Add a PriceCharting token first — sealed backfill needs it', 'bad')
    }
  }

  const runBackfill = async () => {
    try {
      const res = await api.priceBackfill()
      toast(res.started ? 'Backfill started — free TCGplayer mirror first, then PriceCharting/eBay within their daily quotas' : res.reason || 'Backfill not started', res.started ? 'good' : 'bad')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Backfill failed to start', 'bad')
    }
    load()
  }

  const runMirror = async () => {
    try {
      const r = await api.tcgcsvSync()
      if (r.ok) toast(r.cardsPriced > 0 ? `Free mirror sync done — ${r.cardsPriced} cards priced across ${r.setsSynced} set(s)` : 'Mirror sync done — nothing new to price', 'good')
      else toast(r.error || 'Mirror sync did not run', 'bad')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Mirror sync failed', 'bad')
    }
    load()
  }

  const restartSync = async () => {
    try {
      const r = await fetch('/api/sync/restart', { method: 'POST' })
      if (!r.ok) throw new Error('restart failed')
      toast('Sync restarted from the beginning — progress is below', 'good')
      refreshState()
      api.syncProgress().then(setSync).catch(() => {})
    } catch {
      toast('Could not restart the sync', 'bad')
    }
  }

  const runDelta = async () => {
    setDeltaBusy(true)
    try {
      const r = await api.runCatalogDelta()
      if (!r.ran) toast(r.reason || 'Delta sync did not run', 'bad')
      else {
        const s = r.summary
        const n = s?.newSets.length ?? 0
        const u = s?.updatedSets.length ?? 0
        const f = s?.errors.length ?? 0
        toast(n + u > 0 ? `Catalog delta done — ${n} new set(s), ${u} updated${f ? `, ${f} failed` : ''}` : 'Catalog is already current — no new sets found', 'good')
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Delta sync failed', 'bad')
    } finally {
      setDeltaBusy(false)
      load()
    }
  }

  const resetSave = async () => {
    if (!confirm('Reset your save? Everything starts fresh — $1,000, day 1, empty collection, no businesses, no events in flight, no records or achievements. The card database and your Settings (API keys, day length) are kept.')) return
    try {
      await api.resetSave()
      toast('Save reset', 'good')
    } catch (e) {
      // req() surfaces the server's {error} — show the exact statement that
      // broke the wipe instead of a generic "see the server log".
      const m = e instanceof Error ? e.message : ''
      toast(m && !m.startsWith('Request failed') ? `Reset failed — ${m}` : 'Reset failed — nothing was changed; see the server log', 'bad')
    }
    refreshState()
    load()
  }

  const backupNow = async () => {
    try {
      const r = await api.saveBackupNow()
      toast('Snapshot saved — the last 3 are kept below', 'good')
      setBackups([r.backup, ...(backups ?? [])].slice(0, 3))
      setLastBackupDay(new Date().toISOString().slice(0, 10))
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Snapshot failed', 'bad')
    }
    load()
  }

  const restore = async (b: SaveBackupRow) => {
    const when = `${fmtDate(b.createdAt)} · ${new Date(b.createdAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`
    if (!confirm(`Restore ${when}?\n\nThe game rewinds to this snapshot: cash ${b.cash != null ? fmtUsd(b.cash) : '—'} and ${b.inventory} cards in the collection. Everything since the snapshot is parked in a safety backup first, so a restore can itself be undone.`)) return
    setRestoring(b.file)
    try {
      const r = await api.saveRestore(b.file)
      if (r.safety) {
        toast(`Restored ${when} — your pre-restore state was kept as a safety backup`, 'good')
      } else {
        toast(`Restored ${when}`, 'good')
      }
      await refreshState()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Restore failed', 'bad')
    }
    setRestoring(null)
    load()
  }

  if (status === 'error') return <LoadFailure what="your settings" sub="The local server did not answer. Your keys, save and backups were not touched." onRetry={load} />
  if (!data) return <EmptyState iconName="settings" text="Reading your settings…" sub="Database counts, price sources, save snapshots and game pace." />

  const bf = data?.backfill
  const fxNum = Number(fx)
  const fxValid = fx.trim() !== '' && Number.isFinite(fxNum) && fxNum >= 0.5 && fxNum <= 3

  // One bar for either job. A full sync knows how many sets it has to walk; a
  // delta check does not, so it sweeps rather than inventing a percentage.
  const deltaRunning = Boolean(data?.delta?.running || deltaBusy)
  const runningSync = sync?.running ? sync : null
  const syncRunning = Boolean(runningSync)
  const syncTotal = runningSync?.setsTotal ?? 0
  const syncPct = runningSync && syncTotal > 0 ? Math.min(100, Math.round(((runningSync.setsDone ?? 0) / syncTotal) * 100)) : 0
  const syncIndeterminate = deltaRunning || !runningSync || runningSync.phase === 'cards' || syncTotal === 0
  const syncLabel = runningSync
    ? runningSync.phase === 'cards'
      ? `Syncing cards — ${runningSync.currentSet ?? 'catalog'} (${(runningSync.cardsSyncedTotal ?? 0).toLocaleString()} pulled)`
      : runningSync.phase === 'sets'
        ? `Syncing sets ${runningSync.setsDone}/${syncTotal}`
        : 'Starting the catalog sync…'
    : 'Checking pokemontcg.io for new sets…'

  return (
    <div>
      <div className="page-head desk">
        <div className="ph-id">
          <span className="ph-mark" aria-hidden><Icon name="settings" size={19} /></span>
          <div>
            <h1>Settings</h1>
            <div className="sub">Data sources, sync management, and save controls.</div>
          </div>
        </div>
      </div>

      <div className="grid cols2">
        <div className="panel" style={{ margin: 0 }}>
          <h2>Pokémon TCG API key <span className="badge">optional</span></h2>
          <p className="small muted mb14">
            The game syncs real card data from the official pokemontcg.io API. Without a key you get
            1,000 requests/day (fine — the sync is checkpointed and resumes). With a free API key you get
            20,000/day. Get one at <a href="https://pokemontcg.io" target="_blank" rel="noreferrer">pokemontcg.io</a>.
          </p>
          <div className="row">
            <input type="password" placeholder={data?.apiKeySet ? '•••••••• (saved)' : 'X-Api-Key'} value={key} onChange={(e) => setKey(e.target.value)} style={{ flex: 1 }} />
            <button className="primary" onClick={saveKey}>Save</button>
          </div>
        </div>

        <div className="panel" style={{ margin: 0 }}>
          <h2>Database status</h2>
          <div className="table-scroll db-status-scroll" tabIndex={0} role="region" aria-label="Database status">
            <table className="table db-status-table">
              <tbody>
                <tr><td>Cards</td><td className="num">{(data?.cardCount ?? 0).toLocaleString()}</td></tr>
                <tr><td>Price records</td><td className="num">{(data?.priceRecordCount ?? 0).toLocaleString()}</td></tr>
                <tr><td>Sets synced</td><td className="num">{fmtDate(data?.setsSyncedAt)}</td></tr>
                <tr><td>Cards synced</td><td className="num">{fmtDate(data?.cardsSyncedAt)}</td></tr>
                <tr><td>Last delta sync</td><td className="num">{fmtDate(data?.delta?.lastRunAt)}</td></tr>
                <tr><td>Last price snapshot</td><td className="num">{fmtDate(data?.lastSnapshotAt)}</td></tr>
              </tbody>
            </table>
          </div>
          <p className="small muted mt14">
            Every week the game checks pokemontcg.io for new sets and cards and pulls just the delta, so new releases
            appear in the shop and pack pool automatically.
            {(() => {
              const s = data?.delta?.lastSummary
              if (!s) return null
              const n = s.newSets.length
              const u = s.updatedSets.length
              if (n + u === 0) return <> Last check: catalog already current.</>
              const names = [...s.newSets, ...s.updatedSets].slice(0, 3).map((x) => x.name)
              return <> Last check pulled {n} new and {u} updated set(s){names.length ? ` — ${names.join(', ')}${n + u > names.length ? '…' : ''}` : ''}.</>
            })()}
          </p>
          <div className="row" style={{ gap: 8 }}>
            <button onClick={runDelta} disabled={deltaRunning || syncRunning}>
              {deltaRunning ? 'Checking for new releases…' : 'Check for new sets now'}
            </button>
            <button className="danger" onClick={restartSync} disabled={deltaRunning || syncRunning}>Restart full sync</button>
          </div>
          {(syncRunning || deltaRunning) && (
            <div className={`sync-run ${syncIndeterminate ? 'indeterminate' : ''}`} role="status" aria-live="polite">
              <div className="sync-run-head">
                <span>{syncLabel}</span>
                {!syncIndeterminate && <span className="num">{syncPct}%</span>}
              </div>
              <div className="bar" role="progressbar" aria-label="Sync progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={syncIndeterminate ? undefined : syncPct}>
                <div className="fill" style={{ width: syncIndeterminate ? undefined : `${syncPct}%` }} />
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="panel mt14" id="phone-install">
        <h2><span className="icon-label"><Icon name="smartphone" size={16} /> Play on your phone</span></h2>
        {isLocalBackend() ? (
          <p className="small muted mb14">
            TCG Life is running fully on this device. Your cards, cash and progress are saved in this browser or
            home-screen app, so you do not need a computer.
          </p>
        ) : (
          <p className="small muted mb14">
            TCG Life works in Chrome on Android and Safari on iPhone. Your phone plays the same save as this computer,
            so keep the game running here and connect both devices to the same Wi-Fi. You can also open the hosted
            game directly on your phone to play without a computer.
          </p>
        )}
        {install.standalone ? (
          hostedPhoneApp ? (
            <div className="row pwa-install-row">
              <p className="small" style={{ margin: 0 }}>
                You are playing in the installed app{appVersion ? ` (version ${appVersion})` : ''}.
              </p>
              <button type="button" className="icon-label" onClick={checkUpdate} disabled={updateCheck === 'checking'}>
                <Icon name="download" size={14} /> {updateCheck === 'checking' ? 'Checking…' : 'Check for update'}
              </button>
              {updateCheck === 'latest' && <span className="small muted">You have the latest version.</span>}
              {updateCheck === 'error' && <span className="small muted">Could not check for updates. Try again later.</span>}
              {updateCheck === 'available' && hostedUpdate && (
                <>
                  <span className="small muted">Version {hostedUpdate.latest} is available.</span>
                  {nativeAndroid ? (
                    <a className="ui-btn ui-btn-primary icon-label" href={hostedUpdate.apkUrl}>
                      <Icon name="download" size={14} /> Download APK
                    </a>
                  ) : (
                    <button type="button" className="primary icon-label" onClick={applyIosUpdate} disabled={updatingApp}>
                      <Icon name="download" size={14} /> {updatingApp ? 'Updating…' : 'Update now'}
                    </button>
                  )}
                </>
              )}
            </div>
          ) : (
            <p className="small">You are playing in the installed app.</p>
          )
        ) : isAndroidDevice() ? (
          <div>
            <p className="small" style={{ marginBottom: 8 }}>
              <b>Playing on Android?</b> Download the APK to keep your save in the app, not the browser tab.
            </p>
            <div className="row pwa-install-row">
              <a
                className="ui-btn ui-btn-primary icon-label"
                href={ANDROID_APK_DOWNLOAD_URL}
                download="TCG-Life-Android.apk"
              >
                <Icon name="download" size={14} /> Download APK
              </a>
              <span className="small muted">Downloads the Android app file. Open it to install TCG Life like any app.</span>
            </div>
            <ol className="install-steps-list" style={{ marginTop: 8 }}>
              <li className="small">Tap <b>Download APK</b> and wait for the file to finish.</li>
              <li className="small">Open the downloaded <b>TCG-Life-Android.apk</b> file.</li>
              <li className="small">If Android asks, allow installs from your browser, then tap <b>Install</b>.</li>
              <li className="small">Open <b>TCG Life</b> from your home screen.</li>
            </ol>
            <p className="faint small" style={{ marginTop: 5 }}>
              The Android app starts with its own save, separate from this browser tab. Installing over an older TCG Life Android app keeps the app's save.
            </p>
          </div>
        ) : install.canInstall ? (
          <div className="row pwa-install-row">
            <button className="primary icon-label" onClick={installApp} disabled={installing}>
              <Icon name="download" size={14} /> {installing ? 'Opening install…' : 'Download app'}
            </button>
            <span className="small muted">Adds a home-screen icon and opens without browser controls, like an app.</span>
          </div>
        ) : install.ios ? (
          <div>
            <p className="small"><b>Playing on {isIpadDevice() ? 'iPad' : 'iPhone'}?</b> Add TCG Life to your Home Screen to play full screen and keep your save on your device.</p>
            <ol className="install-steps-list" style={{ marginTop: 8 }}>
              {!isIosSafari() && <li className="small">Open this page in <b>Safari</b>.</li>}
              <li className="small">Tap the <b>Share</b> button in Safari (the square with an arrow pointing up).</li>
              <li className="small">Scroll down and tap <b>Add to Home Screen</b>.</li>
              <li className="small">Tap <b>Add</b>.</li>
              <li className="small">Open <b>TCG Life</b> from your Home Screen.</li>
            </ol>
          </div>
        ) : (
          <p className="small">
            On Android: open the browser menu and choose <b>Install app</b> or <b>Add to Home screen</b>.
            The full app install is offered when this page is opened over HTTPS or on the computer itself.
          </p>
        )}
        {(data?.mobile?.urls?.length ?? 0) > 0 && (
          <div className="pwa-urls">
            <div className="faint small mb8">OPEN THIS ADDRESS ON YOUR PHONE</div>
            {data!.mobile.urls.map((url) => (
              <a key={url} className="pwa-url" href={url} target="_blank" rel="noreferrer">{url}</a>
            ))}
            {!isLocalBackend() && (
              <div className="faint small mt8">
                If the address does not open, allow TCG Life through the computer firewall and check that both devices use the same Wi-Fi.
              </div>
            )}
          </div>
        )}
      </div>

      <FoldPanel open={!narrow} title={<>External price sources <span className="badge">optional</span></>}>
        <p className="small muted mb14">
          Cards without TCGplayer data (2026 sets, novelty promos) are priced from these REAL marketplaces
          instead of an internal estimate. The <b>free TCGplayer mirror</b> (tcgcsv.com) runs first automatically —
          no key needed. <b>PriceCharting</b> supplies its tracked raw card price
          (paid API — token from your PriceCharting subscription page, 1,000 calls/day). <b>eBay</b> supplies the median of
          active US fixed-price listings (free app credentials from
          the <a href="https://developer.ebay.com" target="_blank" rel="noreferrer">eBay Developer Program</a> —
          production keys, 5,000 calls/day). When a daily quota runs out, unpriced cards fall back to a clearly-labeled
          simulated market price until the quota resets — real prices return automatically. Cardmarket's
          European trend prices are also a real fallback tier, converted from EUR with the rate below.
        </p>
        <div className="grid cols2">
          <div>
            <div className="faint small mb8">PRICECHARTING TOKEN {data?.pricechartingTokenSet && <span className="badge live">saved</span>}</div>
            <input type="password" placeholder={data?.pricechartingTokenSet ? '•••••••• (saved)' : '40-character API token'} value={pc} onChange={(e) => setPc(e.target.value)} style={{ width: '100%' }} />
          </div>
          <div>
            <div className="faint small mb8">EBAY APP ID (CLIENT ID) {data?.ebayClientIdSet && <span className="badge live">saved</span>}</div>
            <input type="password" placeholder={data?.ebayClientIdSet ? '•••••••• (saved)' : 'Client ID'} value={ebayId} onChange={(e) => setEbayId(e.target.value)} style={{ width: '100%' }} />
            <div className="faint small mb8 mt14">EBAY CLIENT SECRET</div>
            <input type="password" placeholder={data?.ebayClientIdSet ? '•••••••• (saved)' : 'Client secret'} value={ebaySecret} onChange={(e) => setEbaySecret(e.target.value)} style={{ width: '100%' }} />
          </div>
        </div>
        <div className="mt14">
          <div className="faint small mb8">EUR→USD RATE <span className="badge">cardmarket</span></div>
          <div className="row" style={{ gap: 8 }}>
            <input
              type="text"
              inputMode="decimal"
              placeholder={data ? `Current: €1 = $${data.eurUsdRate.toFixed(2)} — enter a new rate` : 'e.g. 1.17'}
              value={fx}
              onChange={(e) => setFx(e.target.value)}
              style={{ flex: 1 }}
            />
            <button className="primary" onClick={saveFx} disabled={!fxValid}>Update rate</button>
          </div>
          <div className="small muted mt8">
            Cardmarket trend prices are European (EUR) — this rate converts them to the game's USD economy, and
            changes apply immediately to future price lookups.{' '}
            {fxValid ? <>You're setting €1 = <b>${fxNum.toFixed(3)}</b>.</> : <>Valid range: 0.5 – 3.</>}
          </div>
        </div>
        <div className="row mt14" style={{ gap: 8 }}>
          <button className="primary" onClick={savePriceSources} disabled={!pc && !ebayId && !ebaySecret}>Save sources</button>
          <button onClick={runMirror}>Sync free TCGplayer mirror now</button>
          <button onClick={runBackfill} disabled={bf?.running}>Price my unpriced cards now</button>
        </div>
        {bf && (bf.running || bf.done > 0) && (
          <div className="mt14">
            <div className="small muted mb8">
              {bf.running
                ? `Backfilling… ${bf.done}/${bf.total} cards checked, ${bf.priced} priced (${bf.lastSource ?? '…'}) — about ${Math.max(1, Math.ceil((bf.total - bf.done) * 2.2 / 60))} min remaining`
                : `Last backfill: ${bf.priced} of ${bf.total} cards priced from external sources${bf.lastError ? ` — stopped: ${bf.lastError}` : ''}`}
            </div>
            <div style={{ height: 6, background: 'var(--panel-border, #2a2a35)', borderRadius: 3, overflow: 'hidden' }}>
              <div style={{ width: `${bf.total ? Math.round((bf.done / bf.total) * 100) : 0}%`, height: '100%', background: 'var(--accent, var(--blue))', transition: 'width 1s' }} />
            </div>
            {bf.running && bf.lastError && <div className="small muted mt8" style={{ display: 'flex', alignItems: 'center', gap: 5 }}><Icon name="alert" size={13} /> {bf.lastError}</div>}
          </div>
        )}
        {bf && !bf.running && (data?.unpricedCount ?? 0) > 0 && (
          <div className="small muted mt14">
            {(data?.unpricedCount ?? 0).toLocaleString()} cards still have no REAL market price (mostly 2026 sets the upstream API doesn't price yet). They're priced automatically in this order: the <b>free TCGplayer mirror</b> (tcgcsv.com — no key, no quota) → <b>PriceCharting/eBay</b> within their daily quotas → a clearly-labeled <span className="badge sim">SIM · MARKET</span> simulated price until real data lands.
          </div>
        )}
        {data?.quota && (
          <div className="small muted mt8">
            Today's external-API budget — PriceCharting {data.quota.pc.budget}/{data.quota.pc.limit} · eBay {data.quota.ebay.budget}/{data.quota.ebay.limit}, resets {fmtDate(data.quota.resetsAt)}.
            {data.tcgcsv?.lastSync && <> Last free-mirror sync: {fmtDate(data.tcgcsv.lastSync)}.</>}
          </div>
        )}
      </FoldPanel>

      <FoldPanel open={!narrow} title={<>S&P 500 benchmark feed {data?.benchmark && (
          <span className={`badge ${data.benchmark.mode === 'real' ? 'live' : 'est'}`} style={{ marginLeft: 8 }}>
            {data.benchmark.mode === 'real' ? 'real closes' : 'model ~10%/yr'}
          </span>
        )}</>}>
        <p className="small muted">
          The Portfolio view's index line and "if it had been the S&P" what-if run on real ^GSPC daily closes from
          Yahoo Finance's public chart endpoint — free, no key — cached here and topped up twice a day, with a
          five-minute retry after a failed fetch. When the feed is dry the portfolio says so and falls back to the
          labeled long-run model instead of pretending.
        </p>
        <div className="row small" style={{ gap: 18, flexWrap: 'wrap', alignItems: 'center' }}>
          <span><b>{(data?.benchmark.rows ?? 0).toLocaleString()}</b> <span className="muted">closes cached</span></span>
          {data?.benchmark.oldestDay && <span className="muted">{data.benchmark.oldestDay} → {data.benchmark.newestDay}</span>}
          <span><span className="muted">last attempt:</span> {data?.benchmark.lastFetchAt ? fmtDate(data.benchmark.lastFetchAt) : '—'}</span>
          <span><span className="muted">last success:</span> {data?.benchmark.lastSuccessAt ? fmtDate(data.benchmark.lastSuccessAt) : 'never'}</span>
          {data?.benchmark.lastHost && <span className="muted">via {data.benchmark.lastHost}</span>}
          <span className={`badge ${data?.benchmark.covered ? 'live' : 'est'}`}>{data?.benchmark.covered ? 'covers save span' : 'catching up'}</span>
        </div>
      </FoldPanel>

      <FoldPanel open={!narrow} title={<>Sealed product prices {sealedBf?.real != null && sealedBf.products != null && (
          <span className={`badge ${sealedBf.configured ? 'live' : 'est'}`} style={{ marginLeft: 8 }}>
            {sealedBf.real}/{sealedBf.products} from PriceCharting
          </span>
        )}</>}>
        <p className="small muted">
          The same PriceCharting token also prices <b>sealed product</b> — booster packs, bundles, ETBs, and displays
          for every synced set. Until a token is set, sealed prices are model estimates anchored to each set's real
          pull value (and they still appreciate out of print). Backfill runs at PriceCharting's 1 request/second pace,
          so the full catalog takes a few minutes; new products are priced as they're added.
        </p>
        <div className="row mt14" style={{ gap: 8 }}>
          <button className="primary" onClick={runSealedBackfill} disabled={!sealedBf?.configured || sealedBf.running}>
            {sealedBf?.running ? 'Backfilling…' : 'Price sealed products now'}
          </button>
          {!sealedBf?.configured && <span className="small muted">Save a PriceCharting token above to unlock this.</span>}
          {sealedBf && (sealedBf.running || sealedBf.total > 0) && (
            <span className="small muted">
              {sealedBf.running
                ? `Pricing… ${sealedBf.done}/${sealedBf.total} products checked, ${sealedBf.updated} matched on PriceCharting`
                : `Last run: ${sealedBf.updated}/${sealedBf.total} products matched`}
            </span>
          )}
        </div>
      </FoldPanel>

      <FoldPanel open={!narrow} title="Data sources & attribution">
        <p className="small muted">
          TCG Life does not generate card data or prices. Card identity, sets, and imagery come from the
          official Pokémon TCG API (pokemontcg.io); USD market prices are TCGplayer's, retrieved through that
          API with retrieval timestamps; EUR prices and sale averages are Cardmarket's. Optional PriceCharting
          and eBay prices are fetched live from those marketplaces and stored with retrieval timestamps.
          Images are loaded directly from the API's official image CDN — nothing is copied into this project.
          Card text and artwork © Pokémon / Nintendo / Creatures Inc. / GAME FREAK inc. This is a fan-made
          simulator and is not affiliated with or endorsed by The Pokémon Company.
        </p>
        <div className="table-scroll mt8" tabIndex={0} role="region" aria-label="Data sources and attribution">
          <table className="table">
            <thead><tr><th>Source</th><th>Provides</th><th></th></tr></thead>
            <tbody>
              {(data?.dataSources ?? []).map((s) => (
                <tr key={s.name}>
                  <td><b>{s.name}</b></td>
                  <td className="small muted">{s.role}</td>
                  <td className="right"><a href={s.url} target="_blank" rel="noreferrer">visit</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </FoldPanel>

      <div className="panel mt14">
        <h2>Tutorial</h2>
        <div className="row" style={{ alignItems: 'center', gap: 12 }}>
          <button className="ghost" onClick={replayTutorial}>Replay the starting loop tour</button>
          <span className="faint small">
            {st?.tutorials.start ? 'Not shown — you finished it on this save.' : 'Opens now from step 1 — buy a pack, open it and sell a card.'}
          </span>
        </div>
      </div>

      <FoldPanel open={!narrow} title="Game pace — what one game day means">
        <div className="row small" style={{ gap: 8, alignItems: 'center', marginBottom: 8 }}>
          <span>Game day length:</span>
          <button
            type="button"
            className={`chip ${dayHours === 2 ? 'on' : ''}`}
            aria-pressed={dayHours === 2}
            onClick={() => setDayLength(2)}
          >2h — twelve game-days per real day</button>
          <button
            type="button"
            className={`chip ${dayHours === 12 ? 'on' : ''}`}
            aria-pressed={dayHours === 12}
            onClick={() => setDayLength(12)}
          >12h — two game-days per real day</button>
          <button
            type="button"
            className={`chip ${dayHours === 24 ? 'on' : ''}`}
            aria-pressed={dayHours === 24}
            onClick={() => setDayLength(24)}
          >24h — the classic cadence</button>
          <span className="faint small">takes effect at the next UTC boundary</span>
        </div>
        <p className="small muted" style={{ marginTop: 0 }}>
          One game day is <b>{dayLabel}</b> — the header day clock counts down to the next
          boundary. Every daily system below lands at that boundary, and only the real-world data syncs ignore the game
          day (they mirror live market sources on their own schedules).
        </p>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Game pace schedule">
          <table className="table">
            <thead><tr><th>System</th><th>Cadence</th><th className="right">When it lands</th></tr></thead>
          <tbody>
            <tr><td className="small"><span className="icon-label"><Icon name="store" size={13} /> Shop rent + staff payroll</span></td><td className="small muted">every game day</td><td className="num small">{rollLabel}{pace.rent ? ` — ~${pace.rent}` : ''}</td></tr>
            <tr><td className="small"><span className="icon-label"><Icon name="banknote" size={13} /> Loan interest</span></td><td className="small muted">accrues every game day</td><td className="num small">{rollLabel}</td></tr>
            <tr><td className="small"><span className="icon-label"><Icon name="card" size={13} /> Condition wear + <Icon name="alert" size={13} /> disaster roll</span></td><td className="small muted">daily chances</td><td className="num small">rolled through the day, stamped at each boundary</td></tr>
            <tr><td className="small"><span className="icon-label"><Icon name="disc" size={13} /> Save snapshot</span></td><td className="small muted">once per game day</td><td className="num small">first tick after each {boundaryLabel} boundary{pace.snapshot ? ` — last: ${pace.snapshot}` : ''}</td></tr>
            <tr><td className="small"><span className="icon-label"><Icon name="shield-check" size={13} /> Insurance, <Icon name="warehouse" size={13} /> lockers, <Icon name="lock" size={13} /> vault</span></td><td className="small muted">weekly bills</td><td className="num small">their own next-draft clock (see Today panel)</td></tr>
            <tr><td className="small"><span className="icon-label"><Icon name="scale" size={13} /> Grading turnaround</span></td><td className="small muted">Express 1–2 days · Standard 3–6 · Premium 1</td><td className="num small">game-days ({dayHours}h) — express is back overnight</td></tr>
            <tr><td className="small"><span className="icon-label"><Icon name="building" size={13} /> Franchise stores</span></td><td className="small muted">rent + manager wage every game day</td><td className="num small">{rollLabel}</td></tr>
            <tr><td className="small"><span className="icon-label"><Icon name="sun" size={13} /> Day recap</span></td><td className="small muted">once per rollover</td><td className="num small">first tick after each boundary</td></tr>
            <tr><td className="small"><span className="icon-label"><Icon name="signal" size={13} /> Real-world syncs (prices, catalog)</span></td><td className="small muted muted">daily refresh · weekly delta</td><td className="num small">real-world schedule — NOT game days</td></tr>
            </tbody>
          </table>
        </div>
        <div className="faint small" style={{ marginTop: 6 }}>
          Hover the header day clock any time for today's rolls and the known-out total.
        </div>
      </FoldPanel>

      <div className="panel mt14">
        <h2>Appearance</h2>
        <div className="row" style={{ alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {THEMES.map((t) => (
            <button
              type="button"
              key={t.id}
              className={`theme-swatch ${theme === t.id ? 'on' : ''}`}
              aria-pressed={theme === t.id}
              onClick={() => setTheme(t.id)}
              title={`${t.label} — ${t.blurb}`}
            >
              {t.swatch.map((c) => <i key={c} style={{ background: c }} />)}
              <b>{t.label}</b>
            </button>
          ))}
        </div>
        <div className="faint small" style={{ marginTop: 8 }}>
          {current.label} — {current.blurb}
        </div>
      </div>

      <div className="panel mt14">
        <h2>Sound</h2>
        <div className="row" style={{ alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <button
            className={`icon-label ${soundOn ? 'ghost' : 'primary'}`}
            aria-pressed={soundOn}
            onClick={() => { const next = !soundOn; setSoundOn(next); if (next) uiSound('good') }}
          >
            <Icon name={soundOn ? 'volume-x' : 'volume-2'} size={14} /> {soundOn ? 'Mute sound' : 'Unmute sound'}
          </button>
          {soundOn && (
            <button className="ghost icon-label" onClick={() => uiSound('good')}>
              <Icon name="play" size={13} /> Test sound
            </button>
          )}
          <span className="faint small">
            {soundOn
              ? 'On — foil crinkles while you pull, a chime when the rip lands, stingers for big pulls, and soft cues for toasts.'
              : 'Muted — the game stays visual only (this browser remembers your choice).'}
          </span>
        </div>
      </div>

      <div className="panel mt14">
        <h2>Motion</h2>
        <div className="row" style={{ alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <button
            className={`icon-label ${reduceMotion ? 'primary' : 'ghost'}`}
            aria-pressed={reduceMotion}
            onClick={() => setReduceMotion(!reduceMotion)}
          >
            <Icon name={reduceMotion ? 'check' : 'activity'} size={14} /> {reduceMotion ? 'Reduced motion on' : 'Reduce motion'}
          </button>
          <span className="faint small">
            {reduceMotion
              ? 'On — animations and transitions are shortened or turned off.'
              : 'Off — short animations play as usual. Your system setting is followed until you choose here.'}
          </span>
        </div>
      </div>

      <div className="panel mt14">
        <h2>Analytics</h2>
        <div className="row" style={{ alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`icon-label ${analyticsOff ? 'primary' : 'ghost'}`}
            aria-pressed={analyticsOff}
            onClick={toggleAnalytics}
          >
            <Icon name={analyticsOff ? 'shield-check' : 'eye'} size={14} /> {analyticsOff ? 'Turn analytics on' : 'Turn analytics off'}
          </button>
          <span className="faint small">
            {analyticsOff
              ? 'Off — this browser sends no analytics. Your save is not touched.'
              : 'On — screen views, game actions, session time, browser, device, and country go to Umami Cloud. No save data is sent. This browser remembers your choice.'}
          </span>
        </div>
      </div>

      <FoldPanel open={!narrow} title={<>Save backups <span className="badge">last 3 · once per game day</span></>}>
        <p className="small muted mb14">
          The game photographs its entire save — cash, collection, sealed, every history — once per game day and keeps
          the last three. A mistake that would otherwise be permanent (a mispriced mass sale, a disaster, a bad bulk
          buy) only costs you back to yesterday. Restoring rewinds the whole save to the snapshot's moment and first
          parks a safety copy of the current world, so even a restore can be undone.
        </p>
        <div className="row mt8" style={{ gap: 8, alignItems: 'center' }}>
          <button className="icon-label" onClick={backupNow}><Icon name="camera" size={14} /> Snapshot now</button>
          <span className="faint small">
            {lastBackupDay ? `Last automatic snapshot: ${fmtGameDayKey(lastBackupDay)} (game day)` : 'No automatic snapshot yet — one lands on the first game day you play.'}
          </span>
        </div>
        <div className="table-scroll mt14" tabIndex={0} role="region" aria-label="Save backups">
          <table className="table">
            <thead>
              <tr><th>Snapshot</th><th>Cash</th><th>Cards</th><th>Sealed</th><th>Size</th><th></th></tr>
            </thead>
            <tbody>
              {(backups ?? []).map((b) => (
                <tr key={b.file}>
                  <td>
                    <b>{new Date(b.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</b>{' '}
                    <span className="muted small">{new Date(b.createdAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span>
                  </td>
                  <td className="num">{b.cash != null ? fmtUsd(b.cash) : '—'}</td>
                  <td className="num">{b.inventory.toLocaleString()}</td>
                  <td className="num">{b.sealed.toLocaleString()}</td>
                  <td className="num">{(b.bytes / 1024).toFixed(0)} KB</td>
                  <td className="right">
                    <button
                      className="danger"
                      disabled={restoring === b.file}
                      onClick={() => restore(b)}
                    >
                      {restoring === b.file ? 'Restoring…' : 'Restore'}
                    </button>
                  </td>
                </tr>
              ))}
              {backups != null && backups.length === 0 && (
                <tr><td colSpan={6} className="muted small">No snapshots yet — the first lands after a game day passes.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </FoldPanel>

      <div className="panel mt14">
        <h2>Danger zone</h2>
        <div className="row mt8">
          <button className="danger" onClick={resetSave}>Reset save (keeps card database)</button>
        </div>
      </div>
    </div>
  )
}
