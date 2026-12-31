import type { WorkVariant } from './HomeArt';

export type MagLayout = 'feature' | 'immersive' | 'quote' | 'data' | 'index' | 'closing';

export interface MagPage {
  kicker: string;
  title: string;
  body: string[];
  layout: MagLayout;
  big?: string;
  list?: string[];
  stat?: { label: string; value: string }[];
}

export interface Magazine {
  id: string;
  variant: WorkVariant;
  num: string;
  title: string;
  shortTitle: string;
  tag: string;
  issue: string;
  cover: string;
  spine: string;
  ink: string;
  pages: MagPage[];
}

const conceptNote = 'Conceptual study only. These are not client projects and carry no performance claims.';

export const MAGAZINES: Magazine[] = [
  {
    id: 'aether-audio',
    variant: 'aether',
    num: '01',
    title: 'AETHER AUDIO — Brand Launch',
    shortTitle: 'AETHER AUDIO',
    tag: 'Identity & Strategy',
    issue: 'Volume 01 / 2026',
    cover: '#fdc503',
    spine: '#0062f5',
    ink: '#111111',
    pages: [
      {
        kicker: 'Introduction',
        title: 'A loud idea for a quiet product.',
        body: [
          'Aether Audio is a fictional headphone brand imagined for this editorial study. The brief asked for a launch that felt as considered as the product itself.',
          'This issue documents how the concept was shaped: the positioning, the visual system and the campaign idea.',
        ],
        layout: 'feature',
      },
      {
        kicker: 'Cover story',
        title: 'Sound, shaped like an object.',
        body: [
          'A warm yellow field, polished chrome and one confident product image. The cover states the whole idea in a single frame.',
        ],
        layout: 'immersive',
      },
      {
        kicker: 'Challenge',
        title: 'Stand out without shouting.',
        body: [
          'Headphone launches often repeat the same dark, glossy product renders. The challenge was to feel premium while staying warm and human.',
          'The answer was restraint. A limited palette, oversized type and one confident image per surface.',
        ],
        layout: 'quote',
      },
      {
        kicker: 'Project overview',
        title: 'One system, every touchpoint.',
        body: [
          'The launch concept pairs a product-led art direction with a bold poster system. Each piece repeats the same headline, shape language and colour code.',
          'The goal is recognition: a viewer should know an Aether frame before reading a word.',
        ],
        layout: 'data',
        big: '01',
        stat: [
          { label: 'Channels', value: '04' },
          { label: 'Core palette', value: '03' },
        ],
      },
      {
        kicker: 'Creative direction',
        title: 'Warm yellow, electric blue.',
        body: [
          'The art direction uses a warm yellow field with electric blue accents. Chrome detail gives the headphones a premium, tactile finish.',
          'Editorial typography is heavy and tightly tracked, with generous space around each element.',
        ],
        layout: 'feature',
      },
      {
        kicker: 'Execution',
        title: 'Built in layers.',
        body: [
          'Each layout is assembled from a small kit: a product image, a colour field, one headline and a single supporting line.',
        ],
        layout: 'immersive',
      },
      {
        kicker: 'Deliverables',
        title: 'What the issue contains.',
        body: ['All deliverables are shown here as concept work for illustration.'],
        layout: 'index',
        big: '07',
        list: ['Launch poster set', 'Social template kit', 'Landing page layout', 'Brand guideline'],
      },
      {
        kicker: 'Closing',
        title: 'Quiet product. Loud idea.',
        body: [
          'Aether Audio shows how one strong composition can carry a whole launch. The system is small, but it is memorable.',
          conceptNote,
        ],
        layout: 'closing',
      },
    ],
  },
  {
    id: 'nexus-labs',
    variant: 'nexus',
    num: '02',
    title: 'NEXUS LABS — Growth Scale',
    shortTitle: 'NEXUS LABS',
    tag: 'Performance & Analytics',
    issue: 'Volume 02 / 2026',
    cover: '#0062f5',
    spine: '#009bf9',
    ink: '#f8f6ed',
    pages: [
      {
        kicker: 'Introduction',
        title: 'Growth is a system, not a stunt.',
        body: [
          'Nexus Labs is a fictional analytics company imagined for this editorial study. The brief asked for a launch that made measurement feel clear and modern.',
          'This issue traces the concept from positioning through to a modular content system.',
        ],
        layout: 'feature',
      },
      {
        kicker: 'Cover story',
        title: 'Proof, drawn in light.',
        body: [
          'A clear chart, one calm blue grid and honest labels. The cover turns analysis into editorial art.',
        ],
        layout: 'immersive',
      },
      {
        kicker: 'Challenge',
        title: 'Make data feel human.',
        body: [
          'Analytics brands often look cold or over-complicated. The challenge was to present data with warmth and clarity.',
          'The answer was simple shapes, short sentences and generous spacing.',
        ],
        layout: 'quote',
      },
      {
        kicker: 'Project overview',
        title: 'Clarity at every step.',
        body: [
          'The concept is built around one idea: show the work. Clean charts, honest labels and a calm blue palette replace hype.',
          'Every asset repeats the same grid so the brand feels technical and trustworthy.',
        ],
        layout: 'data',
        big: '02',
        stat: [
          { label: 'Modules', value: '05' },
          { label: 'Grid', value: '12' },
        ],
      },
      {
        kicker: 'Creative direction',
        title: 'Electric blue, cyan light.',
        body: [
          'The palette pairs electric blue with cyan highlights and cream paper. Charts use a consistent colour order so they read at a glance.',
          'Type is technical and precise, with a monospaced feel for labels.',
        ],
        layout: 'feature',
      },
      {
        kicker: 'Execution',
        title: 'From chart to campaign.',
        body: [
          'Each campaign piece starts with one chart or number, then adds a short line of context.',
        ],
        layout: 'immersive',
      },
      {
        kicker: 'Deliverables',
        title: 'What the issue contains.',
        body: ['All deliverables are concept work, shown for illustration.'],
        layout: 'index',
        big: '07',
        list: ['Modular content kit', 'Report cover system', 'Social stat cards', 'Brand guideline'],
      },
      {
        kicker: 'Closing',
        title: 'Proof, shown plainly.',
        body: [
          'Nexus Labs shows that technical brands can be clear and warm. The system keeps every chart honest.',
          conceptNote,
        ],
        layout: 'closing',
      },
    ],
  },
  {
    id: 'kinetic',
    variant: 'kinetic',
    num: '03',
    title: 'KINETIC — Integrated Launch',
    shortTitle: 'KINETIC',
    tag: 'Integrated Campaign',
    issue: 'Volume 03 / 2026',
    cover: '#f92514',
    spine: '#111111',
    ink: '#f8f6ed',
    pages: [
      {
        kicker: 'Introduction',
        title: 'A city in motion.',
        body: [
          'Kinetic is a fictional urban mobility brand imagined for this editorial study. The brief asked for a launch that felt cinematic and fast.',
          'This issue follows the concept from a single film frame to a full integrated campaign.',
        ],
        layout: 'feature',
      },
      {
        kicker: 'Cover story',
        title: 'One night. One frame.',
        body: [
          'A red car, a charcoal city and a trail of warm light. The cover is the first shot of the film.',
        ],
        layout: 'immersive',
      },
      {
        kicker: 'Challenge',
        title: 'Speed without noise.',
        body: [
          'Mobility launches often chase speed with clutter. The challenge was to feel fast while staying composed.',
          'The answer was a single strong image and a lot of dark space.',
        ],
        layout: 'quote',
      },
      {
        kicker: 'Project overview',
        title: 'One idea, every screen.',
        body: [
          'The campaign follows one car through one night. Film, social, search and out-of-home all borrow the same frame.',
          'A warm cream and charcoal palette balances the red, keeping the story readable.',
        ],
        layout: 'data',
        big: '03',
        stat: [
          { label: 'Channels', value: '05' },
          { label: 'Hero frames', value: '03' },
        ],
      },
      {
        kicker: 'Creative direction',
        title: 'Red, charcoal and warm cream.',
        body: [
          'The art direction uses a deep charcoal sky, a red car and warm cream type. Motion blur and light trails add speed.',
          'Type is cinematic and heavy, with tight tracking and short lines.',
        ],
        layout: 'feature',
      },
      {
        kicker: 'Execution',
        title: 'Frames that move.',
        body: [
          'Each asset is built from a hero frame, a colour grade and one line of copy.',
        ],
        layout: 'immersive',
      },
      {
        kicker: 'Deliverables',
        title: 'What the issue contains.',
        body: ['All deliverables are concept work, shown for illustration.'],
        layout: 'index',
        big: '07',
        list: ['Hero film concept', 'Out-of-home posters', 'Social cutdowns', 'Landing page layout'],
      },
      {
        kicker: 'Closing',
        title: 'Made to move.',
        body: [
          'Kinetic shows how one cinematic frame can carry a whole launch. The system is simple, and it travels well.',
          conceptNote,
        ],
        layout: 'closing',
      },
    ],
  },
];

export const getMagazine = (id: string) => MAGAZINES.find((m) => m.id === id);
