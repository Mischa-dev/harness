// Host time source. Tests can drive both the JS daemon and Rust policy clock.
export class Clock {
  constructor(now = Date.now, timeout = (ms) => AbortSignal.timeout(ms)) {
    this.now = now
    this.timeout = timeout
  }
  day() {
    return new Date(this.now()).toISOString().slice(0, 10)
  }
}
export const systemClock = new Clock()
