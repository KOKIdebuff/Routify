import { z } from 'zod';
import { AppError } from '../errors';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function parseCalendarDate(value: string): number | null {
  if (!DATE_RE.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date.getTime();
}

export const actionIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9_-]+$/, 'action_id 只能包含字母、数字、下划线和短横线');

export const expectedVersionSchema = z.number().int().min(1);

export const dateStringSchema = z
  .string()
  .refine((value) => parseCalendarDate(value) !== null, '日期必须是合法的 YYYY-MM-DD');

export const timeStringSchema = z.string().regex(TIME_RE, '时间必须是 HH:mm');

export const dateRangeSchema = z
  .tuple([dateStringSchema, dateStringSchema])
  .refine(
    ([start, end]) => {
      const startMs = parseCalendarDate(start);
      const endMs = parseCalendarDate(end);
      if (startMs === null || endMs === null || endMs < startMs) return false;
      const dayCount = Math.floor((endMs - startMs) / 86_400_000) + 1;
      return dayCount >= 1 && dayCount <= 10;
    },
    '日期范围需满足开始不晚于结束，且最多 10 天'
  );

const prebookedFlightSchema = z.object({
  enabled: z.boolean(),
  arrival_time: timeStringSchema,
  departure_time: timeStringSchema,
  cost: z.number().finite().min(0).optional(),
});

const prebookedHotelSchema = z.object({
  enabled: z.boolean(),
  district: z.string().trim().min(1).max(40),
  cost_total: z.number().finite().min(0).optional(),
});

const prebookedSchema = z.object({
  flight: prebookedFlightSchema.optional(),
  hotel: prebookedHotelSchema.optional(),
});

export const constraintsLedgerSchema = z.object({
  origin: z.string().trim().min(1).max(40).optional(),
  destination: z.string().trim().min(1).max(40).optional(),
  date_range: dateRangeSchema.optional(),
  travelers: z.number().int().min(1).max(10).optional(),
  total_budget: z.number().finite().min(500).max(1_000_000).optional(),
  dietary_restrictions: z.array(z.string().trim().min(1).max(20)).max(10).default([]),
  custom_hard_rules: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
  hotel_tier: z.enum(['economy', 'comfort', 'luxury']).optional(),
  pace: z.enum(['relaxed', 'balanced', 'compact']).optional(),
  prebooked: prebookedSchema.optional(),
});

export const lifecycleBodySchema = z.object({
  action_id: actionIdSchema,
  expected_version: expectedVersionSchema.optional(),
});

export const actionOnlyBodySchema = z.object({
  action_id: actionIdSchema,
});

export const messageBodySchema = z.object({
  action_id: actionIdSchema,
  expected_version: expectedVersionSchema,
  text: z.string().trim().min(1, '消息不能为空').max(1000, '消息最多 1000 字'),
});

export const tripParamBodySchema = z.object({
  action_id: actionIdSchema,
  expected_version: expectedVersionSchema,
  card_id: z.string().min(1),
  card_version: z.number().int().min(1).optional(),
  ledger: constraintsLedgerSchema,
});

export const conflictBodySchema = z.object({
  action_id: actionIdSchema,
  expected_version: expectedVersionSchema,
  card_id: z.string().min(1),
  card_version: z.number().int().min(1).optional(),
  option_id: z.string().min(1),
});

export const optionBodySchema = conflictBodySchema;

export const blockedBodySchema = z.object({
  action_id: actionIdSchema,
  expected_version: expectedVersionSchema,
  card_id: z.string().min(1),
  card_version: z.number().int().min(1).optional(),
  resolution_id: z.string().min(1),
});

export const nodePinBodySchema = z.object({
  action_id: actionIdSchema,
  expected_version: expectedVersionSchema,
  card_id: z.string().min(1).optional(),
  day_index: z.number().int().min(1),
  node_id: z.string().min(1),
});

export const nodeSwapBodySchema = z.object({
  action_id: actionIdSchema,
  expected_version: expectedVersionSchema,
  card_id: z.string().min(1).optional(),
  day_index: z.number().int().min(1),
  node_id: z.string().min(1),
  candidate_id: z.string().min(1).optional(),
});

export const nodeRemoveBodySchema = z.object({
  action_id: actionIdSchema,
  expected_version: expectedVersionSchema,
  card_id: z.string().min(1).optional(),
  day_index: z.number().int().min(1),
  node_id: z.string().min(1),
});

export const nodeReorderBodySchema = z.object({
  action_id: actionIdSchema,
  expected_version: expectedVersionSchema,
  card_id: z.string().min(1).optional(),
  day_index: z.number().int().min(1),
  node_id: z.string().min(1),
  direction: z.enum(['up', 'down']),
});

export const previewBodySchema = z.object({
  action_id: actionIdSchema,
  expected_version: expectedVersionSchema,
  preview_id: z.string().min(1),
});

export const undoBodySchema = z.object({
  action_id: actionIdSchema,
  expected_version: expectedVersionSchema,
});

export const candidatesQuerySchema = z.object({
  day_index: z.coerce.number().int().min(1),
  node_id: z.string().min(1),
});

export function parseBody<T extends z.ZodTypeAny>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new AppError(
      422,
      'VALIDATION_ERROR',
      '请求参数不合法',
      result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      }))
    );
  }
  return result.data;
}
