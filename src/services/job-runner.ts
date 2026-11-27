import type { Job, JobKind, JobPayloads, JobQueue } from '../db/repositories/jobs.ts';
import type { Clock } from '../lib/clock.ts';
import type { Logger } from '../lib/logger.ts';

export type JobHandlers = {
  [K in JobKind]: (payload: JobPayloads[K], job: Job<K>) => Promise<void>;
};

export interface JobRunnerOptions {
  queue: JobQueue;
  handlers: JobHandlers;
  clock: Clock;
  logger: Logger;
  batchSize?: number;
  /** How long a claimed job stays locked; a crashed worker's jobs are retried after this. */
  leaseMs?: number;
  baseBackoffMs?: number;
}

/**
 * Polls the job table and runs due jobs. Delivery is at-least-once per job; handlers that
 * talk to the outside world make themselves idempotent (see NotificationLog).
 */
export class JobRunner {
  private readonly opts: Required<JobRunnerOptions>;
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<number> | undefined;
  private stopped = true;

  constructor(opts: JobRunnerOptions) {
    this.opts = { batchSize: 20, leaseMs: 60_000, baseBackoffMs: 30_000, ...opts };
  }

  /** Runs one polling round. Returns the number of jobs processed. Safe to call manually in tests. */
  async tick(): Promise<number> {
    if (this.running) return this.running;
    this.running = this.runBatch().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private async runBatch(): Promise<number> {
    const { queue, clock, logger } = this.opts;
    const jobs = queue.claimDue(clock.now(), this.opts.batchSize, this.opts.leaseMs);
    for (const job of jobs) {
      const handler = this.opts.handlers[job.kind] as (p: unknown, j: Job) => Promise<void>;
      try {
        await handler(job.payload, job);
        queue.complete(job.id, clock.now());
      } catch (err) {
        const now = clock.now();
        const backoff = this.opts.baseBackoffMs * 2 ** (job.attempts - 1);
        const outcome = queue.fail(job, (err as Error).message ?? String(err), now, now + backoff);
        logger.warn({ err, jobId: job.id, kind: job.kind, outcome }, 'job failed');
      }
    }
    return jobs.length;
  }

  start(intervalMs: number): void {
    if (!this.stopped) return;
    this.stopped = false;
    const loop = () => {
      if (this.stopped) return;
      this.tick()
        .catch((err: unknown) => this.opts.logger.error({ err }, 'job poll failed'))
        .finally(() => {
          if (!this.stopped) this.timer = setTimeout(loop, intervalMs);
        });
    };
    loop();
  }

  /** Stops polling and waits for the in-flight batch to finish. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
  }
}
