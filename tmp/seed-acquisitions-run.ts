import { seedAcquisitions, acquisitionsFor } from '../server/services/acquisitions'
const r = seedAcquisitions()
console.log('seeded', r)
console.log('mcd21-1', acquisitionsFor('mcd21-1'))
console.log('mcd11-12', acquisitionsFor('mcd11-12'))
