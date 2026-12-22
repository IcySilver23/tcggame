import { useMemo, useState } from 'react'
import { Icon } from '../ui/icons'
import { analyticsConfigured } from '../analytics'

const SHARE_KEY = 'tcglife.devPanel.umamiShareUrl'
const SHARE_HOST = 'cloud.umami.is'

function readShareUrl(): string {
  try {
    return localStorage.getItem(SHARE_KEY) ?? ''
  } catch {
    return ''
  }
}

function cleanShareUrl(value: string): string | null {
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'https:' || url.hostname !== SHARE_HOST) return null
    if (!url.pathname.startsWith('/share/')) return null
    return url.toString()
  } catch {
    return null
  }
}

/**
 * Hidden owner-only screen at #/dev. It embeds a read-only Umami Cloud share
 * dashboard. The share link is kept in this browser's localStorage so it is
 * never bundled into the public site or committed to the repo.
 */
export function DevPanelView() {
  const [shareUrl, setShareUrl] = useState(readShareUrl)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [frameKey, setFrameKey] = useState(0)
  const active = useMemo(() => cleanShareUrl(shareUrl), [shareUrl])

  const save = () => {
    const next = cleanShareUrl(draft)
    if (!next) {
      setError('Paste the full https://cloud.umami.is/share/... link.')
      return
    }
    try {
      localStorage.setItem(SHARE_KEY, next)
    } catch { /* private browsing */ }
    setShareUrl(next)
    setDraft('')
    setError('')
  }

  const reset = () => {
    try {
      localStorage.removeItem(SHARE_KEY)
    } catch { /* ignore */ }
    setShareUrl('')
    setDraft('')
    setError('')
  }

  return (
    <div className="dev-page">
      <div className="dev-head">
        <div>
          <div className="dev-kicker"><Icon name="lock" size={12} /> Private · not in the game menu</div>
          <h1>Dev panel</h1>
          <p className="dev-sub">
            Traffic, time on site, and player actions for the GitHub Pages site. Open it at <code>#/dev</code>.
          </p>
        </div>
        <span className={`dev-status ${analyticsConfigured ? 'is-on' : 'is-off'}`}>
          <span className="dot" /> {analyticsConfigured ? 'Tracking configured' : 'Tracking off in this build'}
        </span>
      </div>

      {!analyticsConfigured && (
        <div className="dev-card dev-notice">
          <b>Tracking is not connected yet.</b>
          <p className="small muted">
            Set <code>VITE_UMAMI_WEBSITE_ID</code> when building the GitHub Pages site. Local dev builds and the
            Android app never send data.
          </p>
        </div>
      )}

      {!active ? (
        <div className="dev-card">
          <h2>Connect your Umami dashboard</h2>
          <p className="small muted">
            The panel shows a read-only Umami Cloud dashboard. The share link is saved only in this browser — it is
            not in the site code or repo.
          </p>
          <ol className="dev-steps">
            <li>
              Sign in at <a href="https://cloud.umami.is" target="_blank" rel="noreferrer">cloud.umami.is</a>, then add
              the website <b>TCG Life</b> with domain <code>icysilver23.github.io</code>.
            </li>
            <li>
              Open the website → <b>Edit</b> → <b>Share URL</b> → add a share. Pick the views you want (Traffic,
              Events, Sessions, Realtime, and the Behavior views). Save and copy the link.
            </li>
            <li>
              Paste the share link below. Keep it private: anyone with the link can see the stats.
            </li>
          </ol>
          <div className="dev-form">
            <input
              type="url"
              inputMode="url"
              placeholder="https://cloud.umami.is/share/..."
              value={draft}
              onChange={(e) => { setDraft(e.target.value); setError('') }}
              onKeyDown={(e) => { if (e.key === 'Enter') save() }}
              aria-label="Umami share URL"
              autoComplete="off"
              spellCheck={false}
            />
            <button type="button" className="primary" onClick={save}>Save link</button>
          </div>
          {error && <div className="dev-error" role="alert">{error}</div>}
          <p className="dev-note">
            <Icon name="shield-check" size={13} /> Tracked: screen path, referrer, browser, device, screen size,
            country from the request, and game actions like pack opens, buys, grading and card views. No save data
            or account names.
          </p>
        </div>
      ) : (
        <>
          <div className="dev-toolbar">
            <div className="dev-toolbar-info">
              <span className="dev-status is-on"><span className="dot" /> Live dashboard</span>
              <span className="small muted">Read-only Umami share · saved on this browser only</span>
            </div>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="ghost icon-label" onClick={() => setFrameKey((k) => k + 1)}>
                <Icon name="reset" size={13} /> Reload
              </button>
              <a className="ui-btn ui-btn-sm" href={active} target="_blank" rel="noreferrer">
                <Icon name="external" size={13} /> Open in Umami
              </a>
              <button type="button" className="ghost" onClick={reset}>Change link</button>
            </div>
          </div>
          <iframe
            key={frameKey}
            className="dev-frame"
            src={active}
            title="TCG Life Umami analytics dashboard"
            loading="lazy"
            referrerPolicy="no-referrer"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"
          />
          <p className="dev-note">
            <Icon name="shield-check" size={13} /> If the frame is blank, use <b>Open in Umami</b>. Some browsers
            block embedded dashboards.
          </p>
        </>
      )}
    </div>
  )
}
