/** Source of "now". Injected wherever time matters so tests can control it. */
export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

/** Manually driven clock for tests and simulations. */
export class ManualClock implements Clock {
  private current: number;

  constructor(start: number | Date | string) {
    this.current = typeof start === 'number' ? start : new Date(start).getTime();
  }

  now(): number {
    return this.current;
  }

  set(to: number | Date | string): void {
    this.current = typeof to === 'number' ? to : new Date(to).getTime();
  }

  advance(ms: number): void {
    this.current += ms;
  }
}
