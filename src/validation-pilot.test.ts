import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { mapValidationIssues } from './validation-pilot';

describe('mapValidationIssues', () => {
  it('labels field errors and keeps the first invalid field for focus', () => {
    const schema = z.object({
      name: z.string().min(1, 'Enter your first name.'),
      date: z.string().min(1, 'Choose a date.'),
    });
    const result = schema.safeParse({ name: '', date: '' });
    if (result.success) throw new Error('Expected validation to fail.');

    const mapped = mapValidationIssues(
      result.error.issues,
      (issue) => (issue.path[0] === 'name' ? 'name' : 'date'),
      { name: 'Name', date: 'Ride date' },
    );

    expect(mapped).toEqual({
      errors: {
        name: 'Name: Enter your first name.',
        date: 'Ride date: Choose a date.',
      },
      firstField: 'name',
    });
  });
});
