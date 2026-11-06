import { DOMParser, type Element, type Node } from '@xmldom/xmldom';
import {
  personalWorkoutSchema,
  workoutCategory,
  WORKOUT_LIMITS,
  type PersonalWorkout,
  type IntervalRole,
} from './personal-workouts';
import type { Block } from './workouts';

export const MAX_ZWO_BYTES = 128 * 1024;
const MAX_XML_NODES = 2048;
const MAX_XML_DEPTH = 8;
export type ZwoImport = { workout: PersonalWorkout; warnings: string[] };

function children(element: Element): Element[] {
  const result: Element[] = [];
  for (let node = element.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 1) result.push(node as Element);
    else if (
      (node.nodeType === 3 || node.nodeType === 4) &&
      node.nodeValue?.trim()
    )
      throw new Error(`Unexpected text inside <${element.tagName}>.`);
  }
  return result;
}

function attributes(element: Element, allowed: readonly string[]) {
  for (let index = 0; index < element.attributes.length; index++) {
    const name = element.attributes.item(index)!.name;
    if (!allowed.includes(name))
      throw new Error(
        `Unsupported ${name} attribute on <${element.tagName}>. Its prescription cannot be imported faithfully.`,
      );
  }
}

function numberAttribute(element: Element, name: string) {
  const text = element.getAttribute(name);
  if (text === null || !/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(text))
    throw new Error(`<${element.tagName}> needs a numeric ${name} attribute.`);
  const value = Number(text);
  if (!Number.isFinite(value))
    throw new Error(`${name} is outside the supported range.`);
  return value;
}

function minutes(element: Element, name: string) {
  const seconds = numberAttribute(element, name);
  if (
    !Number.isInteger(seconds / 60) ||
    seconds < 60 ||
    seconds > WORKOUT_LIMITS.blockMinutes * 60
  )
    throw new Error(
      `${name} must be a whole number of minutes (60-10800 seconds). Short or fractional-minute intervals are unsupported.`,
    );
  return seconds / 60;
}

function intensity(element: Element, name: string) {
  const percent = numberAttribute(element, name) * 100;
  const rounded = Math.round(percent);
  if (
    Math.abs(percent - rounded) > 1e-8 ||
    rounded < 0 ||
    rounded > WORKOUT_LIMITS.intensity
  )
    throw new Error(
      `${name} must represent a whole percent from 0% to 120% FTP (0.00-1.20).`,
    );
  return rounded;
}

function plainText(element: Element, maximum: number) {
  attributes(element, []);
  for (let child = element.firstChild; child; child = child.nextSibling)
    if (child.nodeType !== 3 && child.nodeType !== 4 && child.nodeType !== 8)
      throw new Error(`<${element.tagName}> must contain plain text.`);
  const value = element.textContent?.trim() ?? '';
  if (value.length > maximum)
    throw new Error(`<${element.tagName}> exceeds ${maximum} characters.`);
  return value;
}

function inspectTree(root: Node) {
  const queue = [{ node: root, depth: 0 }];
  let count = 0;
  while (queue.length) {
    const { node, depth } = queue.pop()!;
    if (++count > MAX_XML_NODES || depth > MAX_XML_DEPTH)
      throw new Error('ZWO XML exceeds the node or nesting limit.');
    if (node.nodeType === 7 || node.nodeType === 10)
      throw new Error('XML processing instructions and DTDs are unsupported.');
    for (let child = node.firstChild; child; child = child.nextSibling)
      queue.push({ node: child, depth: depth + 1 });
  }
}

export function parseZwo(source: string): ZwoImport {
  if (
    source.length > MAX_ZWO_BYTES ||
    new TextEncoder().encode(source).length > MAX_ZWO_BYTES
  )
    throw new Error('ZWO files must be 128 KiB or smaller.');
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(source))
    throw new Error(
      'DTDs and entity declarations are forbidden in ZWO imports.',
    );
  // Only an ordinary UTF-8 XML declaration may precede the document.
  const xml = source.replace(
    /^\uFEFF?<\?xml\s+version=(["'])1\.0\1(?:\s+encoding=(["'])UTF-8\2)?(?:\s+standalone=(["'])(?:yes|no)\3)?\s*\?>/i,
    '',
  );
  const document = new DOMParser({
    onError: () => {
      throw new Error('Malformed XML.');
    },
  }).parseFromString(xml, 'application/xml');
  inspectTree(document);
  const root = document.documentElement;
  if (!root || root.tagName !== 'workout_file')
    throw new Error('Expected one <workout_file> root element.');
  attributes(root, []);
  const warnings = new Set<string>();
  const metadata = new Map<string, Element>();
  const knownMetadata = new Set([
    'name',
    'description',
    'author',
    'category',
    'subcategory',
    'sportType',
    'durationType',
    'tags',
    'workout',
  ]);
  for (const element of children(root)) {
    if (!knownMetadata.has(element.tagName))
      throw new Error(
        `Unsupported <${element.tagName}> metadata. FTP overrides, running workouts and unknown prescription options cannot be imported.`,
      );
    if (metadata.has(element.tagName))
      throw new Error(`Duplicate <${element.tagName}> element.`);
    metadata.set(element.tagName, element);
  }
  const nameElement = metadata.get('name');
  const workoutElement = metadata.get('workout');
  if (!nameElement || !workoutElement)
    throw new Error('A ZWO import needs <name> and <workout>.');
  const name = plainText(nameElement, 80);
  const descriptionElement = metadata.get('description');
  const description = descriptionElement
    ? plainText(descriptionElement, 2000)
    : '';
  for (const tag of ['sportType', 'durationType'] as const) {
    const element = metadata.get(tag);
    if (
      element &&
      plainText(element, 20) !== (tag === 'sportType' ? 'bike' : 'time')
    )
      throw new Error('Only time-based cycling workouts are supported.');
  }
  if (!metadata.has('sportType'))
    warnings.add(
      'sportType is missing; this import is treated as a cycling workout.',
    );
  for (const tag of ['author', 'category', 'subcategory'] as const) {
    const element = metadata.get(tag);
    if (element) {
      plainText(element, 200);
      warnings.add(`${tag} metadata is omitted from the personal workout.`);
    }
  }
  const tags = metadata.get('tags');
  if (tags) {
    attributes(tags, []);
    for (const tag of children(tags)) {
      if (tag.tagName !== 'tag')
        throw new Error('Unsupported element in <tags>.');
      attributes(tag, ['name']);
      if (children(tag).length) throw new Error('Nested tags are unsupported.');
    }
    warnings.add('Zwift tags are omitted from the personal workout.');
  }
  attributes(workoutElement, []);
  const blocks: Block[] = [];
  const shorteningRoles: IntervalRole[] = [];
  let total = 0;
  function add(
    label: string,
    duration: number,
    power: number,
    role: IntervalRole,
  ) {
    total += duration;
    if (
      blocks.length >= WORKOUT_LIMITS.blocks ||
      total > WORKOUT_LIMITS.totalMinutes
    )
      throw new Error('Import exceeds 256 intervals or 360 minutes.');
    blocks.push({ label, minutes: duration, intensity: power });
    shorteningRoles.push(role);
  }
  function textEvent(element: Element) {
    attributes(element, ['timeoffset', 'message', 'duration', 'y']);
    if (children(element).length)
      throw new Error('Nested text events are unsupported.');
    warnings.add(
      'Timed text cues are omitted. Review the prescription and its original instructions before saving.',
    );
  }
  for (const element of children(workoutElement)) {
    if (element.tagName === 'textevent') {
      textEvent(element);
      continue;
    }
    for (const child of children(element)) {
      if (child.tagName !== 'textevent')
        throw new Error(
          `Unsupported <${child.tagName}> inside <${element.tagName}>.`,
        );
      textEvent(child);
    }
    if (element.tagName === 'SteadyState') {
      attributes(element, ['Duration', 'Power']);
      add(
        'Steady effort',
        minutes(element, 'Duration'),
        intensity(element, 'Power'),
        'unknown',
      );
    } else if (['Warmup', 'Cooldown', 'Ramp'].includes(element.tagName)) {
      attributes(element, ['Duration', 'PowerLow', 'PowerHigh']);
      const low = intensity(element, 'PowerLow');
      const high = intensity(element, 'PowerHigh');
      if (low !== high)
        throw new Error(
          `<${element.tagName}> changes power over time. Ramps cannot be represented faithfully by constant-power intervals.`,
        );
      add(
        element.tagName === 'Warmup'
          ? 'Warm up'
          : element.tagName === 'Cooldown'
            ? 'Cool down'
            : 'Steady effort',
        minutes(element, 'Duration'),
        low,
        element.tagName === 'Warmup'
          ? 'preparation'
          : element.tagName === 'Cooldown'
            ? 'cooldown'
            : 'unknown',
      );
    } else if (element.tagName === 'IntervalsT') {
      attributes(element, [
        'Repeat',
        'OnDuration',
        'OffDuration',
        'OnPower',
        'OffPower',
      ]);
      const repeat = numberAttribute(element, 'Repeat');
      if (!Number.isInteger(repeat) || repeat < 1 || repeat > 64)
        throw new Error('IntervalsT Repeat must be an integer from 1 to 64.');
      const on = minutes(element, 'OnDuration');
      const off = minutes(element, 'OffDuration');
      const onPower = intensity(element, 'OnPower');
      const offPower = intensity(element, 'OffPower');
      for (let index = 0; index < repeat; index++) {
        add(`Work ${index + 1}`, on, onPower, 'work');
        add(`Recover ${index + 1}`, off, offPower, 'recovery');
      }
    } else {
      throw new Error(
        `Unsupported <${element.tagName}> workout step. The file was rejected to preserve its prescription.`,
      );
    }
  }
  if (!blocks.length)
    throw new Error('The workout contains no supported intervals.');
  if (shorteningRoles.includes('unknown'))
    warnings.add(
      'Automatic shortening is unavailable because steady steps do not identify their preparation/recovery role. You can edit their values yourself.',
    );
  warnings.add(
    'Imported workouts need your review. Warm-up, recovery and cool-down are preserved exactly as supplied.',
  );
  return {
    workout: personalWorkoutSchema.parse({
      id: `personal-${crypto.randomUUID()}`,
      name,
      description,
      category: workoutCategory({ blocks }),
      cue: 'Use your own effort judgement and stop if you feel unwell.',
      blocks,
      revision: 1,
      origin: { kind: 'zwo' },
      shorteningRoles,
    }),
    warnings: [...warnings],
  };
}
