import type { ZodIssue } from 'zod';

export const accessibleValidationPilot =
  import.meta.env.VITE_ACCESSIBLE_VALIDATION_PILOT === 'true';

export function mapValidationIssues<Field extends string>(
  issues: readonly ZodIssue[],
  fieldForIssue: (issue: ZodIssue) => Field | undefined,
  labels: Record<Field, string>,
) {
  const errors: Partial<Record<Field, string>> = {};
  let firstField: Field | undefined;
  for (const issue of issues) {
    const field = fieldForIssue(issue);
    if (field && !errors[field]) {
      errors[field] = `${labels[field]}: ${issue.message}`;
      firstField ??= field;
    }
  }
  return { errors, firstField };
}
