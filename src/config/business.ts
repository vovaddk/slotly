import { readFileSync } from 'node:fs';
import { Info } from 'luxon';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { parseClock } from '../domain/time.ts';
import type { BusinessConfig, DaySchedule, MinuteRange, WeeklySchedule } from '../domain/types.ts';
import { LANGS, WEEKDAYS } from '../domain/types.ts';
import { ConfigError, formatIssues } from './env.ts';

/** Short ids keep inline-keyboard callback data well under Telegram's 64-byte limit. */
const id = z.string().regex(/^[a-z0-9-]{1,12}$/, 'ids must be 1-12 chars of a-z, 0-9 and -');
const localized = z.object({ uk: z.string().min(1), en: z.string().min(1) });

const range = z.string().transform((value, ctx): MinuteRange => {
  const m = /^(\d{2}:\d{2})-(\d{2}:\d{2})$/.exec(value);
  try {
    if (!m) throw new RangeError('expected "HH:mm-HH:mm"');
    const r = { start: parseClock(m[1]!), end: parseClock(m[2]!) };
    if (r.end <= r.start)
      throw new RangeError('end must be after start (overnight shifts are not supported)');
    return r;
  } catch (e) {
    ctx.addIssue({ code: 'custom', message: `"${value}": ${(e as Error).message}` });
    return z.NEVER;
  }
});

const dayObject = z
  .object({ hours: range, breaks: z.array(range).default([]) })
  .superRefine((d, ctx) => {
    for (const b of d.breaks) {
      if (b.start < d.hours.start || b.end > d.hours.end) {
        ctx.addIssue({ code: 'custom', message: 'breaks must be inside working hours' });
      }
    }
  });

/** `off` or `{ hours, breaks }`. Not a z.union, so the real reason is reported on errors. */
const daySchedule = z.unknown().transform((value, ctx): DaySchedule | null => {
  if (value === 'off') return null;
  const parsed = dayObject.safeParse(value);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      ctx.addIssue({ code: 'custom', message: issue.message, path: issue.path });
    }
    return z.NEVER;
  }
  return parsed.data;
});

const weeklySchedule = z
  .object(
    Object.fromEntries(WEEKDAYS.map((d) => [d, daySchedule])) as Record<
      (typeof WEEKDAYS)[number],
      typeof daySchedule
    >,
  )
  .transform((s): WeeklySchedule => s);

export const businessConfigSchema = z
  .object({
    business: z.object({
      name: z.string().min(1),
      timezone: z
        .string()
        .refine((tz) => Info.isValidIANAZone(tz), 'must be a valid IANA time zone'),
      currency: z.string().length(3).default('UAH'),
      address: z.string().default(''),
      phone: z.string().default(''),
      defaultLanguage: z.enum(LANGS).default('uk'),
    }),
    booking: z.object({
      slotStepMinutes: z.number().int().min(5).max(120).default(15),
      minLeadMinutes: z.number().int().min(0).default(120),
      horizonDays: z.number().int().min(1).max(365).default(30),
      freeCancelHours: z.number().min(0).default(3),
      paymentHoldMinutes: z.number().int().min(1).max(120).default(15),
      remindersMinutesBefore: z.array(z.number().int().positive()).default([1440, 120]),
    }),
    owners: z.array(z.number().int().positive()).default([]),
    services: z
      .array(
        z.object({
          id,
          name: localized,
          durationMinutes: z.number().int().min(5).max(600),
          bufferMinutes: z.number().int().min(0).max(240).default(0),
          priceUah: z.number().int().min(0),
          depositStars: z.number().int().min(0).max(10_000).default(0),
        }),
      )
      .min(1),
    staff: z
      .array(
        z.object({
          id,
          name: localized,
          title: localized,
          telegramId: z.number().int().positive().nullable().default(null),
          services: z.array(id).min(1),
          schedule: weeklySchedule,
        }),
      )
      .min(1),
  })
  .superRefine((cfg, ctx) => {
    const serviceIds = new Set(cfg.services.map((s) => s.id));
    if (serviceIds.size !== cfg.services.length) {
      ctx.addIssue({ code: 'custom', path: ['services'], message: 'service ids must be unique' });
    }
    if (new Set(cfg.staff.map((s) => s.id)).size !== cfg.staff.length) {
      ctx.addIssue({ code: 'custom', path: ['staff'], message: 'staff ids must be unique' });
    }
    cfg.staff.forEach((s, i) => {
      for (const sid of s.services) {
        if (!serviceIds.has(sid)) {
          ctx.addIssue({
            code: 'custom',
            path: ['staff', i, 'services'],
            message: `unknown service "${sid}"`,
          });
        }
      }
    });
    for (const svc of cfg.services) {
      if (!cfg.staff.some((s) => s.services.includes(svc.id))) {
        ctx.addIssue({
          code: 'custom',
          path: ['services'],
          message: `nobody provides service "${svc.id}"`,
        });
      }
    }
  })
  .transform((cfg): BusinessConfig => ({
    ...cfg,
    staff: cfg.staff.map(({ services, ...rest }) => ({ ...rest, serviceIds: services })),
  }));

export function parseBusinessConfig(raw: unknown, extraOwners: number[] = []): BusinessConfig {
  const parsed = businessConfigSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ConfigError(`Invalid business configuration:\n${formatIssues(parsed.error)}`);
  }
  const cfg = parsed.data;
  return { ...cfg, owners: [...new Set([...cfg.owners, ...extraOwners])] };
}

export function loadBusinessConfig(path: string, extraOwners: number[] = []): BusinessConfig {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (e) {
    throw new ConfigError(`Cannot read business config at ${path}: ${(e as Error).message}`);
  }
  const raw: unknown = path.endsWith('.json') ? JSON.parse(text) : parseYaml(text);
  return parseBusinessConfig(raw, extraOwners);
}
