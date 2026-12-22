const osShim = {
  EOL: '\n',
  platform: () => 'browser',
  type: () => 'Browser',
  arch: () => 'wasm',
  release: () => 'mobile',
  tmpdir: () => '/tmp',
  homedir: () => '/home',
  hostname: () => 'phone',
  networkInterfaces: () => ({} as Record<string, never[]>),
  cpus: () => [{ model: 'browser' }] as unknown[],
  totalmem: () => 0,
  freemem: () => 0,
}

export default osShim
export const { EOL, platform, type, arch, release, tmpdir, homedir, hostname, networkInterfaces, cpus, totalmem, freemem } = osShim
