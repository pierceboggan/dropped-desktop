import { describe, expect, it } from 'vitest';
import { MAX_ZWO_BYTES, parseZwo } from './zwo-import';
import { proposeShortening } from './personal-workouts';

const file = (
  steps: string,
  metadata = '',
) => `<?xml version="1.0" encoding="UTF-8"?>
<workout_file><name>Synthetic test</name><sportType>bike</sportType>${metadata}<workout>${steps}</workout></workout_file>`;
const steady = '<SteadyState Duration="600" Power="0.65"/>';

describe('bounded ZWO import', () => {
  it('protects imported recovery and preparation even inside the main intensity zone', () => {
    const { workout } = parseZwo(
      file(`
      <Warmup Duration="300" PowerLow=".45" PowerHigh=".45"/>
      <Warmup Duration="300" PowerLow=".55" PowerHigh=".55"/>
      <IntervalsT Repeat="1" OnDuration="3600" OffDuration="1200" OnPower=".75" OffPower=".55"/>
      <Cooldown Duration="300" PowerLow=".4" PowerHigh=".4"/>
    `),
    );
    expect(() => proposeShortening(workout, 75)).toThrow('80 minutes');
    const shortened = proposeShortening(workout, 80).workout;
    expect(shortened.blocks.map((block) => block.minutes)).toEqual([
      5, 5, 45, 20, 5,
    ]);
    expect(() => proposeShortening(parseZwo(file(steady)).workout, 8)).toThrow(
      'known interval roles',
    );
  });
  it('maps supported steps exactly, including the final interval recovery', () => {
    const { workout } = parseZwo(
      file(`
      <Warmup Duration="300" PowerLow="0.45" PowerHigh="0.45"/>
      <IntervalsT Repeat="2" OnDuration="480" OffDuration="180" OnPower="0.82" OffPower="0.45"/>
      <Cooldown Duration="300" PowerLow="0.40" PowerHigh="0.40"/>
    `),
    );
    expect(
      workout.blocks.map(({ minutes, intensity }) => [minutes, intensity]),
    ).toEqual([
      [5, 45],
      [8, 82],
      [3, 45],
      [8, 82],
      [3, 45],
      [5, 40],
    ]);
    expect(workout.category).toBe('tempo');
    expect(workout.origin.kind).toBe('zwo');
  });

  it('keeps encoded markup as inert text and warns about omitted cues and metadata', () => {
    const result = parseZwo(
      file(
        '<SteadyState Duration="600" Power=".65"><textevent timeoffset="1" message="&lt;script&gt;bad()&lt;/script&gt;"/></SteadyState>',
        '<description>&lt;img src=x onerror=bad()&gt;</description><author>Example</author><tags><tag name="test"/></tags>',
      ),
    );
    expect(result.workout.description).toBe('<img src=x onerror=bad()>');
    expect(result.warnings.join(' ')).toContain('Timed text cues');
    expect(result.warnings.join(' ')).toContain('author metadata');
    expect(result.warnings.join(' ')).toContain('Zwift tags');
    expect(JSON.stringify(result.workout)).not.toContain('bad()&lt;');
  });

  it.each([
    '<!DOCTYPE workout_file [<!ENTITY x "boom">]>',
    '<!DOCTYPE workout_file SYSTEM "file:///etc/passwd">',
    '<!DOCTYPE workout_file [<!ENTITY x SYSTEM "https://example.invalid/x">]>',
    '<!ENTITY x "boom">',
  ])('rejects declarations before XML parsing: %s', (declaration) => {
    expect(() => parseZwo(declaration + file(steady))).toThrow('forbidden');
  });

  it.each([
    '<workout_file><name>Test</name>',
    '<workout_file><name>Test</Name></workout_file>',
    file('<SteadyState Duration="600" Power="0.65" Power="1.0"/>'),
    file('<SteadyState Duration=600 Power="0.65"/>'),
    file(steady).replace('Synthetic test', '&unknown;'),
    file(steady).replace(
      '<name>Synthetic test</name>',
      '<name><script>bad()</script></name>',
    ),
    file(steady) + '<workout_file/>',
    file(steady).replace(
      '<workout_file>',
      '<workout_file xmlns="urn:unknown">',
    ),
    '<?xml-stylesheet href="https://example.invalid/style.xsl"?>' +
      file(steady),
  ])('rejects malformed or unsupported XML structure', (source) => {
    expect(() => parseZwo(source)).toThrow();
  });

  it.each([
    '<Warmup Duration="600" PowerLow="0.4" PowerHigh="0.7"/>',
    '<Ramp Duration="600" PowerLow="0.5" PowerHigh="0.8"/>',
    '<FreeRide Duration="600"/>',
    '<IntervalsT Repeat="2" OnDuration="60" OffDuration="60" PowerOnLow=".5" PowerOnHigh=".9" OffPower=".4"/>',
    '<SteadyState Duration="600" Power=".65" Cadence="90"/>',
    '<SteadyState Duration="600" Power=".65" pace="2"/>',
    '<SteadyState Duration="600" Power=".65" ftptest="1"/>',
    '<MaxEffort Duration="60"/>',
    '<Unknown Duration="600" Power=".6"/>',
    '<SteadyState Duration="600" Power=".6"><gameplayevent type="GPE_AUDIO"/></SteadyState>',
  ])('refuses prescriptions it cannot faithfully map', (step) => {
    expect(() => parseZwo(file(step))).toThrow(
      /Unsupported|cannot be represented/,
    );
  });

  it.each([
    '<ftpOverride>200</ftpOverride>',
    '<sportType>run</sportType>',
    '<durationType>distance</durationType>',
    '<name>Second name</name>',
  ])(
    'rejects ambiguous metadata or changed prescription semantics',
    (metadata) => {
      expect(() => parseZwo(file(steady, metadata))).toThrow();
    },
  );

  it.each([
    ['Duration', '0'],
    ['Duration', '-60'],
    ['Duration', '30'],
    ['Duration', '90'],
    ['Duration', '10860'],
    ['Duration', 'Infinity'],
    ['Duration', '1e3'],
    ['Power', '1.21'],
    ['Power', '-.1'],
    ['Power', '.655'],
    ['Power', 'NaN'],
  ])('bounds %s=%s', (attribute, value) => {
    const step = steady.replace(
      new RegExp(`${attribute}="[^"]+"`),
      `${attribute}="${value}"`,
    );
    expect(() => parseZwo(file(step))).toThrow();
  });

  it('bounds repetition, total work, XML complexity and encoded byte size', () => {
    for (const repeat of ['0', '65', '2.5', '999999999'])
      expect(() =>
        parseZwo(
          file(
            `<IntervalsT Repeat="${repeat}" OnDuration="60" OffDuration="60" OnPower=".8" OffPower=".4"/>`,
          ),
        ),
      ).toThrow();
    expect(() => parseZwo(file(steady.repeat(37)))).toThrow('360 minutes');
    expect(() =>
      parseZwo(file('<SteadyState Duration="60" Power=".6"/>'.repeat(257))),
    ).toThrow('256 intervals');
    expect(() => parseZwo(file('<x>'.repeat(10) + '</x>'.repeat(10)))).toThrow(
      'nesting',
    );
    expect(() => parseZwo(file('<!---->'.repeat(2050) + steady))).toThrow(
      'node',
    );
    expect(() => parseZwo(' '.repeat(MAX_ZWO_BYTES + 1))).toThrow('128 KiB');
    expect(() =>
      parseZwo(file(steady, `<description>${'é'.repeat(65536)}</description>`)),
    ).toThrow('128 KiB');
    expect(() => parseZwo(file(''))).toThrow('no supported intervals');
  });

  it('accepts exact lower and upper supported intensity bounds', () => {
    const result = parseZwo(
      file(
        '<SteadyState Duration="300" Power="0"/><SteadyState Duration="300" Power="1.20"/>',
      ),
    );
    expect(result.workout.blocks.map((block) => block.intensity)).toEqual([
      0, 120,
    ]);
  });
});
