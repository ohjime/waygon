import type { Rates } from './rides.ts'
export const emptyRates: Rates = {
  mode: 'flat',
  base: 0,
  minimum: 0,
  distance: 0,
  duration: 0,
  extraPassenger: 0,
  waiting: 0,
  grace: 0,
  tax: 0,
  tip: 0,
  unit: 'km',
  interval: 1,
}
