import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Category } from './components';
import { CATEGORY_IDS, WORKOUT_CATEGORIES, WORKOUTS } from './domain';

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
