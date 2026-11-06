import { z } from 'zod';

const mondaySchema = z
  .string()
  .date()
  .refine(
    (value) => new Date(`${value}T12:00:00Z`).getUTCDay() === 1,
    'Choose a Monday to start the block.',
  );
export const planInputSchema = z.object({
  startDate: mondaySchema,
  weeks: z.union([z.literal(4), z.literal(8), z.literal(12)]),
  goal: z.enum(['consistency', 'endurance', 'climbing']),
  experience: z.enum(['new', 'regular', 'experienced']),
  weeklyHours: z.number().finite().min(0.5).max(15),
  recentWeeklyHours: z.number().finite().min(0).max(15),
  availability: z.array(z.number().int().min(0).max(240)).length(7),
  style: z.enum(['mostly-easy', 'sweet-spot', 'polarized']),
  eventDate: z.string().date().optional(),
});
export type PlanInput = z.infer<typeof planInputSchema>;
export const planWeekSchema = z.object({
  startDate: mondaySchema,
  phase: z.enum(['build', 'recovery', 'taper']),
  targetMinutes: z.number().int().min(0).max(900),
});
export type PlanWeek = z.infer<typeof planWeekSchema>;
export const appliedPlanSchema = z.object({
  version: z.literal(1),
  id: z.string().min(1),
  createdAt: z.string().datetime(),
  input: planInputSchema,
  sessionIds: z
    .array(z.string().min(1))
    .max(1000)
    .refine(
      (ids) => new Set(ids).size === ids.length,
      'Duplicate planned ride IDs.',
    ),
  weeks: z.array(planWeekSchema).min(1).max(12),
});
export type AppliedPlan = z.infer<typeof appliedPlanSchema>;
