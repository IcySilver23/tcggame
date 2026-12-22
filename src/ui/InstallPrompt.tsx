import { useEffect, useState } from 'react'
import { getPwaInstallState, isAndroidDevice, isHandheldDevice, isIpadDevice, isIosDevice, isIosSafari, isNativeApp, promptPwaInstall, reloadToLatestApp, subscribePwaInstall } from '../pwa'
import { isLocalBackend } from '../mobile/backend'
import { ANDROID_APK_DOWNLOAD_URL, checkForHostedUpdate, type HostedUpdate } from '../appUpdate'
import { useStore } from '../store'
import { Icon } from './icons'

const DISMISS_KEY = 'tcglife.installBannerDismissed.v2'
const LOCAL_APK_URL = `${import.meta.env.BASE_URL}TCG-Life-Android.apk`

/** Device-aware phone banner: Android gets the APK and install steps; iPhone
 *  and iPad get the Safari Add to Home Screen steps. */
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

  const android = isAndroidDevice()
  const ios = install.ios && !android
  const ipad = isIpadDevice()
  const deviceName = ipad ? 'iPad' : 'iPhone'
  const iosSafari = ios && isIosSafari()
  const apkUrl = isLocalBackend() ? LOCAL_APK_URL : ANDROID_APK_DOWNLOAD_URL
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
    <section className="install-banner" aria-label={android ? 'Download TCG Life for Android' : ios ? `Install TCG Life on ${deviceName}` : 'Download TCG Life'}>
      <div className="install-banner-row">
        <Icon name={android || ios ? 'smartphone' : 'download'} size={17} />
        <div className="install-banner-copy">
          {android ? (
            <>
              <strong>Playing on Android? Download the TCG Life APK</strong>
              <span>Play from your home screen and keep your save in the app, not the browser tab.</span>
            </>
          ) : ios ? (
            <>
              <strong>Playing on {deviceName}? Add TCG Life to your Home Screen</strong>
              <span>Play full screen from your Home Screen and keep your save on your {deviceName}.</span>
            </>
          ) : (
            <>
              <strong>Download TCG Life</strong>
              <span>Install it on your phone. It opens from your home screen like an app.</span>
            </>
          )}
        </div>
        {android ? (
          <a
            className="ui-btn ui-btn-primary install-banner-btn"
            href={apkUrl}
            download="TCG-Life-Android.apk"
          >
            <Icon name="download" size={14} /> Download APK
          </a>
        ) : ios ? null : (
          <button type="button" className="primary install-banner-btn" onClick={download} disabled={busy}>
            {busy ? 'Opening…' : install.canInstall ? 'Download app' : 'How to install'}
          </button>
        )}
        <button type="button" className="install-banner-close" onClick={dismiss} aria-label="Dismiss install banner">
          <Icon name="x" size={16} />
        </button>
      </div>

      {android && (
        <div className="install-steps">
          <b>How to install on Android:</b>
          <ol className="install-steps-list">
            <li>Tap <b>Download APK</b> and wait for the file to finish.</li>
            <li>Open the downloaded <b>TCG-Life-Android.apk</b> file.</li>
            <li>If Android asks, allow installs from your browser, then tap <b>Install</b>.</li>
            <li>Open <b>TCG Life</b> from your home screen.</li>
          </ol>
          <div className="install-steps-note">
            The Android app starts with its own save, separate from this browser tab. Installing over an older TCG Life Android app keeps the app's save.
          </div>
        </div>
      )}

      {ios && (
        <div className="install-steps">
          <b>How to install on {deviceName}:</b>
          <ol className="install-steps-list">
            {!iosSafari && <li>Open this page in <b>Safari</b>.</li>}
            <li>Tap the <b>Share</b> button in Safari (the square with an arrow pointing up).</li>
            <li>Scroll down and tap <b>Add to Home Screen</b>.</li>
            <li>Tap <b>Add</b>.</li>
            <li>Open <b>TCG Life</b> from your Home Screen.</li>
          </ol>
        </div>
      )}

      {!android && !ios && steps && (
        <div className="install-steps">
          <b>On Android:</b> open the browser menu and tap <b>Install app</b> or <b>Add to Home screen</b>. In Chrome you can also tap the install icon in the address bar.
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
