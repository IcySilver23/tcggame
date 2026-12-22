export function spawnSync() {
  return {
    pid: 0,
    output: [null, null, null],
    stdout: null,
    stderr: null,
    status: 1,
    signal: null,
    error: new Error('Not available on this device'),
  }
}

export function exec(_cmd: string, _opts: unknown, cb?: (err: Error) => void) {
  const err = new Error('Not available on this device')
  if (typeof cb === 'function') cb(err)
  return { kill() {} }
}

export default { spawnSync, exec }
