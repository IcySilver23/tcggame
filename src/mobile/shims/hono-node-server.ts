// Captures the Hono fetch handler instead of opening a network port.
export function serve(options: { fetch: (req: Request) => Response | Promise<Response> }) {
  ;(globalThis as unknown as { __TCGLIFE_APP_FETCH__?: typeof options.fetch }).__TCGLIFE_APP_FETCH__ = options.fetch
  return {
    on() { return this },
    close() { return this },
  }
}

export default { serve }
