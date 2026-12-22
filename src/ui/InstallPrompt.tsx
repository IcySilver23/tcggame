import { useEffect, useState } from 'react'
import { getPwaInstallState, isAndroidDevice, isHandheldDevice, isIosDevice, isIosSafari, isNativeApp, promptPwaInstall, reloadToLatestApp, subscribePwaInstall } from '../pwa'
import { isLocalBackend } from '../mobile/backend'
import { checkForHostedUpdate, type HostedUpdate } from '../appUpdate'
import { useStore } from '../store'
import { Icon } from './icons'

const DISMISS_KEY = 'tcglife.installBannerDismissed'
const APK_URL = `${import.meta.env.BASE_URL}TCG-Life-Android.apk`

/** One-tap phone download banner: the APK file on Android, and the browser
 *  install prompt or home-screen steps where that is what the platform allows. */
export function InstallAppBanner() {
  const toast = useStore((s) => s.toast)
  const [install, setInstall] = useState(getPwaInstallState())
  const [steps, setSteps] = useState(false)
  const [busy, setBusy] = useState(false)
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem(DISMISS_KEY) === '1' } catch { return false }
  })
  useEffect(() => subscribePwaInstall(() => setInstall(getPwaInstallState())), [])

  if (dismissed || install.standalone || !isHandheldDevice()) return null

  const directApk = isAndroidDevice() && isLocalBackend()
  const iosSafari = install.ios && isIosSafari()
  const download = async () => {
    if (busy) return
    if (install.canInstall) {
      setBusy(true)
      const outcome = await promptPwaInstall()
      setBusy(false)
      if (outcome === 'accepted') toast('TCG Life installed on this device', 'good')
      else if (outcome === 'unavailable') setSteps(true)
    } else {
      setSteps((v) => !v)
    }
  }
  const dismiss = () => {
    setDismissed(true)
    try { localStorage.setItem(DISMISS_KEY, '1') } catch { /* private mode */ }
  }

  return (
    <section className="install-banner" aria-label="Download TCG Life">
      <div className="install-banner-row">
        <Icon name="download" size={17} />
        <div className="install-banner-copy">
          <strong>{directApk ? 'Download TCG Life for Android' : 'Download TCG Life'}</strong>
          <span>
            {directApk
              ? 'Tap Download APK to get the app file. Open it to install TCG Life like any app.'
              : install.ios
                ? iosSafari
                  ? 'Tap Share in Safari, then Add to Home Screen. It opens from your home screen like an app.'
                  : 'Open this page in Safari to add TCG Life to your home screen.'
                : 'Install it on your phone. It opens from your home screen like an app.'}
          </span>
        </div>
        {directApk ? (
          <a
            className="ui-btn ui-btn-primary install-banner-btn"
            href={APK_URL}
            download="TCG-Life-Android.apk"
            onClick={() => setSteps(true)}
          >
            <Icon name="download" size={14} /> Download APK
          </a>
        ) : (
          <button type="button" className="primary install-banner-btn" onClick={download} disabled={busy}>
            {busy ? 'Opening…' : install.canInstall ? 'Download app' : install.ios ? (iosSafari ? 'Add to Home Screen' : 'How to install') : 'How to install'}
          </button>
        )}
        <button type="button" className="install-banner-close" onClick={dismiss} aria-label="Dismiss install banner">
          <Icon name="x" size={16} />
        </button>
      </div>
      {steps && (
        <div className="install-steps">
          {directApk ? (
            <><b>After the download:</b> open the TCG Life file and allow installs from this browser when Android asks.</>
          ) : install.ios ? (
            iosSafari ? (
              <><b>On iPhone or iPad:</b> 1. Tap the <b>Share</b> button in Safari (the square with an arrow). 2. Scroll down and tap <b>Add to Home Screen</b>. 3. Tap <b>Add</b>. TCG Life then opens from your home screen with the full game.</>
            ) : (
              <><b>On iPhone or iPad:</b> open this page in <b>Safari</b> first. Then tap <b>Share</b>, tap <b>Add to Home Screen</b>, and tap <b>Add</b>.</>
            )
          ) : (
            <><b>On Android:</b> open the browser menu and tap <b>Install app</b> or <b>Add to Home screen</b>. In Chrome you can also tap the install icon in the address bar.</>
          )}
        </div>
      )}
    </section>
  )
}

/** Checks the hosted version file at launch: the Android app gets a Download APK
 *  link, and the iPhone home-screen app gets one-tap Update now. */
export function AppUpdateBanner() {
  const androidApp = isNativeApp() && isAndroidDevice()
  const iosApp = !isNativeApp() && isIosDevice() && isLocalBackend()
  const [update, setUpdate] = useState<HostedUpdate | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!androidApp && !iosApp) return
    let live = true
    checkForHostedUpdate()
      .then((next) => { if (live && next) setUpdate(next) })
      .catch(() => { /* offline or unreachable: check again next launch */ })
    return () => { live = false }
  }, [androidApp, iosApp])
  if (!update || dismissed) return null
  const applyUpdate = async () => {
    if (busy) return
    setBusy(true)
    await reloadToLatestApp()
  }
  return (
    <section className="install-banner" aria-label="App update available">
      <div className="install-banner-row">
        <Icon name="download" size={17} />
        <div className="install-banner-copy">
          <strong>Update available: TCG Life {update.latest}</strong>
          <span>
            {androidApp
              ? `You have version ${update.current}. Download the new APK and install it to update.`
              : `You have version ${update.current}. Tap Update now to load the new version. Your save stays.`}
          </span>
        </div>
        {androidApp ? (
          <a className="ui-btn ui-btn-primary install-banner-btn" href={update.apkUrl}>
            <Icon name="download" size={14} /> Download APK
          </a>
        ) : (
          <button type="button" className="ui-btn ui-btn-primary install-banner-btn" onClick={applyUpdate} disabled={busy}>
            {busy ? 'Updating…' : 'Update now'}
          </button>
        )}
        <button type="button" className="install-banner-close" onClick={() => setDismissed(true)} aria-label="Dismiss update banner">
          <Icon name="x" size={16} />
        </button>
      </div>
    </section>
  )
}
