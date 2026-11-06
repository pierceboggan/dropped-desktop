export const WORKOUT_CATEGORIES = {
  endurance: {
    label: 'Endurance',
    minIntensity: 55,
    maxIntensity: 75,
    effort: '2-3',
    description: 'Comfortable aerobic riding for time in the saddle.',
    cue: 'Keep enough breath to chat in full sentences.',
  },
  tempo: {
    label: 'Tempo',
    minIntensity: 76,
    maxIntensity: 87,
    effort: '5-6',
    description: 'Steady pressure for practicing sustained power.',
    cue: 'Breathing is deeper, with short sentences still comfortable.',
  },
  'sweet-spot': {
    label: 'Sweet Spot',
    minIntensity: 88,
    maxIntensity: 94,
    effort: '6-7',
    description:
      'Focused, sub-threshold intervals for sustained climbing effort.',
    cue: 'Expect a firm, controlled effort with only brief phrases comfortable.',
  },
  threshold: {
    label: 'Threshold',
    minIntensity: 95,
    maxIntensity: 105,
    effort: '7-8',
    description:
      'Demanding intervals around FTP to practice holding hard power.',
    cue: 'Speaking takes effort. Keep your breathing and pedal stroke controlled.',
  },
  vo2: {
    label: 'VO2 Max',
    minIntensity: 106,
    maxIntensity: 120,
    effort: '8-9',
    description: 'Short, hard repeats above FTP with time to recover.',
    cue: 'Expect very deep breathing and only a few words at a time. Keep each repeat controlled.',
  },
  recovery: {
    label: 'Recovery',
    minIntensity: 0,
    maxIntensity: 54,
    effort: '1-2',
    description: 'Light spinning for days when you want to take it easy.',
    cue: 'Use a light gear and relaxed breathing. A rest day is always an option.',
  },
} as const;
export type WorkoutCategory = keyof typeof WORKOUT_CATEGORIES;
export const CATEGORY_IDS = Object.keys(
  WORKOUT_CATEGORIES,
) as WorkoutCategory[];
export function categoryRange(category: WorkoutCategory) {
  const { minIntensity, maxIntensity } = WORKOUT_CATEGORIES[category];
  return category === 'recovery'
    ? `Below ${maxIntensity + 1}% FTP`
    : `${minIntensity}-${maxIntensity}% FTP`;
}
export function intensityCategory(intensity: number): WorkoutCategory {
  const category = CATEGORY_IDS.find(
    (category) =>
      intensity >= WORKOUT_CATEGORIES[category].minIntensity &&
      intensity <= WORKOUT_CATEGORIES[category].maxIntensity,
  );
  if (!category)
    throw new RangeError(`Unsupported workout intensity: ${intensity}`);
  return category;
}
export type Block = { label: string; minutes: number; intensity: number };
export type Workout = {
  id: string;
  name: string;
  category: WorkoutCategory;
  description: string;
  cue: string;
  blocks: Block[];
};
const block = (label: string, minutes: number, intensity: number): Block => ({
  label,
  minutes,
  intensity,
});
function repeats(
  label: string,
  count: number,
  minutes: number,
  intensity: number,
  recovery: number,
): Block[] {
  return Array.from({ length: count }, (_, index) => [
    ...(index ? [block('Recover', recovery, 45)] : []),
    block(`${label} ${index + 1}`, minutes, intensity),
  ]).flat();
}
function ride(
  category: WorkoutCategory,
  slug: string,
  name: string,
  description: string,
  cue: string,
  main: Block[],
): Workout {
  const warmup =
    category === 'recovery'
      ? [block('Ease in', 5, 35)]
      : category === 'endurance'
        ? [block('Ease in', 5, 45)]
        : category === 'tempo'
          ? [block('Warm up', 4, 45), block('Build gently', 4, 65)]
          : [
              block('Warm up', 4, 45),
              block('Build gently', 4, 60),
              block('Prepare', 4, 75),
            ];
  const cooldown =
    category === 'recovery' || category === 'endurance'
      ? 5
      : category === 'tempo'
        ? 6
        : 8;
  return {
    id: `${category}-${slug}`,
    name,
    category,
    description,
    cue,
    blocks: [...warmup, ...main, block('Cool down', cooldown, 40)],
  };
}

// Keep these IDs and blocks stable: version-1 calendars store workout IDs.
const legacyEndurance = [
  [30, 'Lunch Lap'],
  [45, 'Pocket Picnic'],
  [60, 'Open Road'],
  [75, 'Scenic Detour'],
  [90, 'The Long Fuse'],
  [120, 'The Long Way Home'],
] as const;
const legacyWorkouts: Workout[] = [
  ...legacyEndurance.map(([minutes, name]): Workout => ({
    id: `endurance-${minutes}`,
    name,
    category: 'endurance',
    description:
      'A steady aerobic ride with room to breathe. Keep your effort comfortable enough to hold a conversation.',
    cue: 'Choose a smooth, comfortable cadence. Ease off on hills to keep the effort steady.',
    blocks: [
      block('Ease in', 5, 45),
      block('Steady endurance', minutes - 10, 65),
      block('Cool down', 5, 40),
    ],
  })),
  {
    id: 'tempo-45',
    name: 'Rolling hills',
    category: 'tempo',
    description:
      'Three controlled tempo efforts with easy spinning between them. A focused session for a stronger, steadier pedal stroke.',
    cue: 'Stay seated where comfortable. Each effort should feel controlled, around 5 to 6 out of 10.',
    blocks: [
      block('Warm up', 8, 50),
      block('Tempo 1', 8, 82),
      block('Recover', 3, 45),
      block('Tempo 2', 8, 82),
      block('Recover', 3, 45),
      block('Tempo 3', 8, 82),
      block('Cool down', 7, 40),
    ],
  },
  {
    id: 'tempo-60',
    name: 'Over the ridge',
    category: 'tempo',
    description:
      'Longer tempo intervals for settling into a sustained effort. Leave enough in reserve to finish the last block smoothly.',
    cue: 'Aim for an even effort rather than a speed target. Reduce the intensity if your form starts to fade.',
    blocks: [
      block('Warm up', 10, 50),
      block('Tempo 1', 12, 85),
      block('Recover', 4, 45),
      block('Tempo 2', 12, 85),
      block('Recover', 4, 45),
      block('Tempo 3', 12, 85),
      block('Cool down', 6, 40),
    ],
  },
  {
    id: 'recovery-30',
    name: 'Coffee spin',
    category: 'recovery',
    description:
      'An easy spin with no pressure to push the pace. Keep the pedals light and let the ride fit around your day.',
    cue: 'Use a light gear. If you feel tired, taking the day off is always an option.',
    blocks: [
      block('Ease in', 5, 35),
      block('Easy spin', 20, 45),
      block('Wind down', 5, 35),
    ],
  },
];

export const WORKOUTS: Workout[] = [
  ...legacyWorkouts,
  ride(
    'endurance',
    'back-lane-bingo',
    'Back Lane Bingo',
    'A short aerobic loop that lifts gently through the middle before easing home.',
    'Let the small change in pressure happen smoothly while you keep chatting.',
    [
      block('Settle in', 10, 60),
      block('Cruise', 10, 68),
      block('Ease back', 5, 60),
    ],
  ),
  ride(
    'endurance',
    'blue-sky-shuffle',
    'Blue Sky Shuffle',
    'Three ten-minute steps from low to upper endurance for practicing patient pacing.',
    'Change gear before adding pressure. Keep the final step conversational.',
    [
      block('Find your feet', 10, 58),
      block('Open the road', 10, 65),
      block('Steady finish', 10, 72),
    ],
  ),
  ride(
    'endurance',
    'postcard-loop',
    'Postcard Loop',
    'Two steady eighteen-minute stretches with a gentle four-minute reset.',
    'Use the reset to relax your hands and shoulders while keeping the pedals light.',
    [
      block('Outward leg', 18, 68),
      block('Gentle reset', 4, 55),
      block('Homeward leg', 18, 68),
    ],
  ),
  ride(
    'endurance',
    'cadence-cafe',
    'Cadence Cafe',
    'Five aerobic waves alternate six minutes of steady riding with three lighter minutes.',
    'During each lighter block, try a slightly quicker comfortable cadence while holding the lower effort.',
    Array.from({ length: 5 }, (_, i) => [
      block(`Steady ${i + 1}`, 6, 70),
      block(`Light feet ${i + 1}`, 3, 58),
    ]).flat(),
  ),
  ride(
    'endurance',
    'river-ribbon',
    'River Ribbon',
    'A long central cruise framed by gentler endurance riding to practice settling into a rhythm.',
    'Keep the middle section even through changes in gradient.',
    [
      block('Follow the river', 10, 60),
      block('Long cruise', 35, 70),
      block('Quiet return', 10, 60),
    ],
  ),
  ride(
    'endurance',
    'scenic-route-tax',
    'Scenic Route Tax',
    'Three twenty-minute endurance stretches with five-minute easy valleys between them.',
    'Use the valleys to sit comfortably and sip your drink before the next stretch.',
    [
      block('First vista', 20, 65),
      block('Valley', 5, 55),
      block('Second vista', 20, 70),
      block('Valley', 5, 55),
      block('Last vista', 20, 72),
    ],
  ),
  ride(
    'endurance',
    'rolling-postcards',
    'Rolling Postcards',
    'Three thirty-minute aerobic waves build time on the bike with gentle changes in pressure.',
    'Plan drinks and food for the ride length. Keep each rise comfortable enough for conversation.',
    Array.from({ length: 3 }, (_, i) => [
      block(`Roll out ${i + 1}`, 10, 60),
      block(`Cruise ${i + 1}`, 15, 70),
      block(`Valley ${i + 1}`, 5, 58),
    ]).flat(),
  ),
  ride(
    'endurance',
    'weekend-wanderer',
    'Weekend Wanderer',
    'Two hours and a half for riders already comfortable with long rides, including two gentle resets.',
    'Choose a familiar route with places to stop. Bring enough food and drink for the full outing.',
    [
      block('First hour unfolds', 40, 65),
      block('Reset', 10, 55),
      block('Keep wandering', 40, 68),
      block('Reset', 10, 55),
      block('Home stretch', 40, 65),
    ],
  ),
  ride(
    'tempo',
    'false-flat-club',
    'False Flat Club',
    'Two six-minute efforts at low tempo introduce steady pressure in a half-hour ride.',
    'Keep enough breath for a short sentence and let the four-minute recovery feel easy.',
    repeats('False flat', 2, 6, 78, 4),
  ),
  ride(
    'tempo',
    'tailwind-toll',
    'Tailwind Toll',
    'Three six-minute tempo efforts for repeating a controlled pace after a full reset.',
    'Match the last effort to the first, using the recoveries to settle your breathing.',
    repeats('Steady pull', 3, 6, 80, 4),
  ),
  ride(
    'tempo',
    'diesel-daisy',
    'Diesel Daisy',
    'Two fifteen-minute tempo stretches give you time to find an economical rhythm.',
    'Start each stretch patiently and keep your upper body relaxed.',
    repeats('Diesel pace', 2, 15, 80, 4),
  ),
  ride(
    'tempo',
    'gravel-grin',
    'Gravel Grin',
    'Four six-minute efforts at upper tempo practice rebuilding steady pressure.',
    'Use a comfortable cadence and back off if the effort stops feeling controlled.',
    repeats('Firm footing', 4, 6, 84, 4),
  ),
  ride(
    'tempo',
    'freight-train',
    'Freight Train',
    'Two twenty-two-minute tempo blocks for extending time at a consistent working pace.',
    'Choose this after shorter tempo rides feel manageable. Keep the six-minute reset gentle.',
    repeats('Long haul', 2, 22, 82, 6),
  ),
  ride(
    'tempo',
    'stairway-to-snacks',
    'Stairway to Snacks',
    'Three ten-minute efforts step from low to upper tempo with five-minute recoveries.',
    'Let each step feel deliberate; the final effort should still leave some reserve.',
    [
      block('First step', 10, 78),
      block('Recover', 5, 45),
      block('Second step', 10, 82),
      block('Recover', 5, 45),
      block('Top step', 10, 86),
    ],
  ),
  ride(
    'tempo',
    'headwind-hotel',
    'Headwind Hotel',
    'Three sixteen-minute upper-tempo blocks for riders building longer sustained efforts.',
    'Keep the pressure even and use all five minutes of each recovery.',
    repeats('Into the wind', 3, 16, 84, 5),
  ),
  ride(
    'tempo',
    'cruise-control-club',
    'Cruise Control Club',
    'Forty uninterrupted minutes at low tempo, followed by an easy aerobic return.',
    'Find a route or trainer setup where you can hold a calm, steady rhythm.',
    [block('Cruise control', 40, 78), block('Gentle return', 10, 60)],
  ),
  ride(
    'sweet-spot',
    'honey-badger',
    'Honey Badger',
    'Three five-minute efforts at the lower end of Sweet Spot introduce focused sub-threshold work.',
    'Finish each effort with control. Use the three-minute recoveries to breathe easily again.',
    repeats('Honey hunt', 3, 5, 88, 3),
  ),
  ride(
    'sweet-spot',
    'jam-session',
    'Jam Session',
    'Three seven-minute blocks build time at a firm, repeatable effort.',
    'Keep your cadence natural and aim for the same pressure on every repeat.',
    repeats('Jam', 3, 7, 90, 3),
  ),
  ride(
    'sweet-spot',
    'golden-ticket',
    'Golden Ticket',
    'Two ten-minute efforts for practicing a settled sub-threshold rhythm.',
    'A brief phrase should still be possible. Ease off if your breathing runs away.',
    repeats('Golden stretch', 2, 10, 90, 4),
  ),
  ride(
    'sweet-spot',
    'sticky-wicket',
    'Sticky Wicket',
    'Three nine-minute efforts add sustained work while keeping regular resets.',
    'Keep your shoulders quiet and begin each block at a pressure you can repeat.',
    repeats('Hold steady', 3, 9, 91, 3),
  ),
  ride(
    'sweet-spot',
    'maple-miles',
    'Maple Miles',
    'Two fifteen-minute Sweet Spot blocks practice holding steady power on longer climbs.',
    'Settle into each block gradually and use the five-minute valley to recover.',
    repeats('Maple climb', 2, 15, 90, 5),
  ),
  ride(
    'sweet-spot',
    'waffle-works',
    'Waffle Works',
    'Four eight-minute upper Sweet Spot efforts build repeatability with short recoveries.',
    'Treat the first block as a pacing check and lower the target if form starts to slip.',
    repeats('Waffle iron', 4, 8, 92, 3),
  ),
  ride(
    'sweet-spot',
    'amber-orbit',
    'Amber Orbit',
    'Three twelve-minute efforts accumulate sustained sub-threshold work over an hour.',
    'Keep the recoveries light and plan to finish the final orbit with the same cadence.',
    repeats('Orbit', 3, 12, 90, 4),
  ),
  ride(
    'sweet-spot',
    'long-pour',
    'Long Pour',
    'Two twenty-minute blocks at low Sweet Spot extend sustained work for practiced riders.',
    'Choose this after shorter blocks feel manageable. Keep drinks close and pacing even.',
    repeats('Long pour', 2, 20, 89, 5),
  ),
  ride(
    'sweet-spot',
    'syrup-staircase',
    'Syrup Staircase',
    'Two eighteen-minute staircases rise through three Sweet Spot targets.',
    'Add pressure gently at each step. The five-minute gap is a full easy reset.',
    [
      block('Staircase 1: low', 6, 88),
      block('Staircase 1: middle', 6, 91),
      block('Staircase 1: high', 6, 94),
      block('Recover', 5, 45),
      block('Staircase 2: low', 6, 88),
      block('Staircase 2: middle', 6, 91),
      block('Staircase 2: high', 6, 94),
    ],
  ),
  ride(
    'sweet-spot',
    'beehive-boulevard',
    'Beehive Boulevard',
    'A six-eight-ten-eight-six minute pyramid changes the length and pressure of each effort.',
    'Keep the ten-minute center controlled, then match your opening rhythm on the way down.',
    [
      block('Build 1', 6, 88),
      block('Recover', 3, 45),
      block('Build 2', 8, 90),
      block('Recover', 3, 45),
      block('Top of the hive', 10, 92),
      block('Recover', 3, 45),
      block('Return 1', 8, 90),
      block('Recover', 3, 45),
      block('Return 2', 6, 88),
    ],
  ),
  ride(
    'sweet-spot',
    'honeycomb-highway',
    'Honeycomb Highway',
    'Three fifteen-minute upper Sweet Spot blocks form a demanding sustained-power session.',
    'Save this for when shorter Sweet Spot sessions feel repeatable. Keep every recovery easy.',
    repeats('Honeycomb', 3, 15, 92, 5),
  ),
  ride(
    'sweet-spot',
    'velvet-engine',
    'Velvet Engine',
    'A single thirty-minute Sweet Spot effort follows ten minutes of easy endurance.',
    'Build toward this from shorter continuous efforts and reduce pressure if breathing becomes ragged.',
    [block('Settle into endurance', 10, 65), block('Velvet engine', 30, 90)],
  ),
  ride(
    'threshold',
    'doorbell-dare',
    'Doorbell Dare',
    'Four four-minute efforts just below FTP introduce short, controlled threshold work.',
    'Each effort should feel hard and repeatable. Keep the three-minute recoveries light.',
    repeats('Ring the bell', 4, 4, 98, 3),
  ),
  ride(
    'threshold',
    'redline-postcard',
    'Redline Postcard',
    'Three six-minute efforts at FTP practice a steady response to a demanding target.',
    'Avoid surging at the start. Give yourself the full four minutes to reset.',
    repeats('At the line', 3, 6, 100, 4),
  ),
  ride(
    'threshold',
    'bridge-troll',
    'Bridge Troll',
    'Two ten-minute blocks just below FTP trade frequent resets for longer concentration.',
    'Keep the first minutes patient and use the five-minute bridge between efforts to recover.',
    repeats('Crossing', 2, 10, 98, 5),
  ),
  ride(
    'threshold',
    'metronome-mischief',
    'Metronome Mischief',
    'Four six-minute efforts at FTP practice repeating hard power with three-minute recoveries.',
    'Keep cadence consistent across all four blocks and reduce the target if the rhythm breaks.',
    repeats('On the beat', 4, 6, 100, 3),
  ),
  ride(
    'threshold',
    'steady-eddy',
    'Steady Eddy',
    'Three eight-minute threshold blocks extend the time you hold a demanding, even effort.',
    'Use a stable gear and let the recoveries bring your breathing under control.',
    repeats('Steady pressure', 3, 8, 100, 4),
  ),
  ride(
    'threshold',
    'tunnel-vision',
    'Tunnel Vision',
    'Two twelve-minute efforts near FTP build concentration during longer hard blocks.',
    'Break each interval into small landmarks while holding the same pressure.',
    repeats('Through the tunnel', 2, 12, 99, 5),
  ),
  ride(
    'threshold',
    'clockwork-climber',
    'Clockwork Climber',
    'Three ten-minute efforts just below FTP accumulate thirty minutes of demanding work.',
    'Choose this after shorter threshold sessions feel controlled and leave the recoveries gentle.',
    repeats('Clockwork climb', 3, 10, 98, 5),
  ),
  ride(
    'threshold',
    'long-game',
    'The Long Game',
    'Two fifteen-minute blocks near FTP practice sustained hard pacing with a six-minute reset.',
    'Build toward this from shorter intervals. Back off when smooth form becomes difficult.',
    repeats('Long game', 2, 15, 97, 6),
  ),
  ride(
    'threshold',
    'seesaw-society',
    'Seesaw Society',
    'Three six-minute sets alternate two minutes just under FTP with one minute just over it.',
    'Let the small power changes feel smooth. Recover fully in the four-minute gaps between sets.',
    Array.from({ length: 3 }, (_, i) => [
      ...(i ? [block('Recover between sets', 4, 45)] : []),
      block(`Set ${i + 1}: under 1`, 2, 95),
      block(`Set ${i + 1}: over 1`, 1, 105),
      block(`Set ${i + 1}: under 2`, 2, 95),
      block(`Set ${i + 1}: over 2`, 1, 105),
    ]).flat(),
  ),
  ride(
    'threshold',
    'summit-switchboard',
    'Summit Switchboard',
    'Five-, seven- and nine-minute threshold steps lead to a shorter five-minute finish.',
    'Keep reserve for the longest step at 102% FTP and let the final block settle back down.',
    [
      block('Connect 1', 5, 98),
      block('Recover', 3, 45),
      block('Connect 2', 7, 100),
      block('Recover', 4, 45),
      block('High connection', 9, 102),
      block('Recover', 4, 45),
      block('Home connection', 5, 98),
    ],
  ),
  ride(
    'vo2',
    'matchbox',
    'Matchbox',
    'Six one-minute efforts above FTP alternate with one-minute easy spins.',
    'Use controlled hard pressure from the start of each minute. Keep enough reserve to repeat it.',
    repeats('Strike', 6, 1, 118, 1),
  ),
  ride(
    'vo2',
    'firefly-parade',
    'Firefly Parade',
    'Eight one-minute efforts with one-minute recoveries build a longer string of short repeats.',
    'Hold the same effort on every flash and keep the easy minutes light.',
    repeats('Flash', 8, 1, 120, 1),
  ),
  ride(
    'vo2',
    'rocket-socks',
    'Rocket Socks',
    'Four two-minute efforts above FTP introduce longer hard repeats with equal recovery.',
    'Expect deep breathing. Ease off if you cannot keep your pedaling controlled.',
    repeats('Lift off', 4, 2, 115, 2),
  ),
  ride(
    'vo2',
    'popcorn-patrol',
    'Popcorn Patrol',
    'Five two-minute efforts add another repeat at a demanding aerobic target.',
    'Keep your first effort measured so the final pop is still repeatable.',
    repeats('Pop', 5, 2, 116, 2),
  ),
  ride(
    'vo2',
    'oxygen-arcade',
    'Oxygen Arcade',
    'Four three-minute efforts above FTP give you time to settle into each hard repetition.',
    'Keep the three-minute recoveries easy. Lower the target when the effort becomes uncontrolled.',
    repeats('Next level', 4, 3, 112, 3),
  ),
  ride(
    'vo2',
    'cloud-chaser',
    'Cloud Chaser',
    'Five three-minute efforts build fifteen minutes of hard work with equal easy recoveries.',
    'Choose this after four-repeat sessions feel manageable and keep the opening minute patient.',
    repeats('Chase', 5, 3, 112, 3),
  ),
  ride(
    'vo2',
    'kite-factory',
    'Kite Factory',
    'Four four-minute efforts use a lower above-FTP target to support longer repetitions.',
    'Use all four minutes of each recovery. Aim for deep, controlled breathing through every effort.',
    repeats('Kite flight', 4, 4, 110, 4),
  ),
  ride(
    'vo2',
    'high-wire',
    'High Wire',
    'Three five-minute efforts just above FTP practice holding hard pressure for longer.',
    'Work toward this from shorter repeats and keep the five-minute recoveries very easy.',
    repeats('High wire', 3, 5, 108, 5),
  ),
  ride(
    'vo2',
    'bottle-rocket-ladder',
    'Bottle Rocket Ladder',
    'One-, two- and three-minute efforts climb the ladder before two shorter efforts bring you home.',
    'Let the target decrease as the repeats get longer. Keep each launch smooth.',
    [
      block('Launch 1', 1, 120),
      block('Recover', 2, 45),
      block('Launch 2', 2, 116),
      block('Recover', 3, 45),
      block('Top rung', 3, 112),
      block('Recover', 3, 45),
      block('Return 1', 2, 116),
      block('Recover', 2, 45),
      block('Return 2', 1, 120),
    ],
  ),
  ride(
    'vo2',
    'spark-plug-social',
    'Spark Plug Social',
    'Two sets of five one-minute efforts use short resets within each set and a longer gap between sets.',
    'Keep the one-minute rests light. Use the four-minute set break to prepare for the same effort again.',
    [
      ...repeats('Spark A', 5, 1, 118, 1),
      block('Recover between sets', 4, 45),
      ...repeats('Spark B', 5, 1, 118, 1),
    ],
  ),
  ride(
    'recovery',
    'tea-break',
    'Tea Break',
    'Twenty minutes of light spinning for a short, low-pressure outing.',
    'Keep your feet moving gently and choose rest if riding feels like a chore.',
    [block('Light spin', 10, 40)],
  ),
  ride(
    'recovery',
    'cloud-nine',
    'Cloud Nine',
    'A thirty-five-minute easy spin with a softer patch in the middle.',
    'Let your shoulders relax and keep your breathing comfortable throughout.',
    [
      block('Float out', 10, 45),
      block('Drift', 5, 35),
      block('Float home', 10, 45),
    ],
  ),
  ride(
    'recovery',
    'sunday-slippers',
    'Sunday Slippers',
    'Forty-five gentle minutes with a small change of pace to keep the pedals turning.',
    'Keep gear pressure light; shorten the ride if extra time would add fatigue.',
    [
      block('Soft start', 10, 40),
      block('Easy wandering', 15, 50),
      block('Soft return', 10, 40),
    ],
  ),
];

// Library expansion must not increase the starter plan's workload or intensity.
export const STARTER_WORKOUTS = legacyWorkouts.filter(
  (workout) => workout.category !== 'recovery',
);
