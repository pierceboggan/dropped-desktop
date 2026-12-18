import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Category, WorkoutTile } from './components';
import {
  CATEGORY_IDS,
  WORKOUT_CATEGORIES,
  WORKOUTS,
} from './domain';

describe('Category', () => {
  it.each(CATEGORY_IDS)(
    'renders the label and category class for %s',
    (category) => {
      const workout = WORKOUTS.find(
        (candidate) => candidate.category === category,
      );
      if (!workout) throw new Error(`Missing workout for ${category}`);

      const markup = renderToStaticMarkup(createElement(Category, { workout }));

      expect(markup).toContain(`class="category ${category}"`);
      expect(markup).toContain(WORKOUT_CATEGORIES[category].label);
    },
  );
});

const workout = WORKOUTS[0];

describe('WorkoutTile', () => {
  it('calls its click handler', () => {
    const onClick = vi.fn();
    const tile = WorkoutTile({ workout, onClick });

    tile.props.onClick();

    expect(onClick).toHaveBeenCalledOnce();
  });

  it('labels manual rides as scheduled rides', () => {
    const markup = renderToStaticMarkup(
      WorkoutTile({ workout, onClick: vi.fn(), source: 'manual' }),
    );

    expect(markup).toContain('Scheduled ride');
    expect(markup).not.toContain('Starter plan');
  });

  it('labels non-manual workouts as starter plans', () => {
    const markup = renderToStaticMarkup(
      WorkoutTile({ workout, onClick: vi.fn(), source: 'starter' }),
    );

    expect(markup).toContain('Starter plan');
    expect(markup).not.toContain('Scheduled ride');
  });
});
