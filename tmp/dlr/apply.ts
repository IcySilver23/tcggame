import { applyReleaseLine, releaseStatuses } from '../../server/services/localcatalog'
const r = applyReleaseLine('en')
console.log('apply:', r)
console.log('status:', releaseStatuses().find((l) => l.line === 'en'))
console.log('second run:', applyReleaseLine('en'))
