// Static host worker for the phone download: serves the built dist folder.
// The game's own server runs in the browser worker, so no server code runs here.
export default {
  async fetch(request, env) {
    const response = await env.ASSETS.fetch(request)
    const { pathname } = new URL(request.url)
    if (pathname === '/TCG-Life-Android.apk' || pathname === '/android-latest.json' || pathname === '/sw.js') {
      const headers = new Headers(response.headers)
      if (pathname === '/TCG-Life-Android.apk') {
        headers.set('Content-Disposition', 'attachment; filename="TCG-Life-Android.apk"')
      } else if (pathname === '/android-latest.json') {
        headers.set('Access-Control-Allow-Origin', '*')
        headers.set('Cache-Control', 'no-store')
      } else {
        headers.set('Cache-Control', 'no-cache')
      }
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      })
    }
    return response
  },
}
