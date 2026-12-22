import {
  BusinessAnswersSchema,
  GOAL_LABELS,
  IdeaAnswersSchema,
  type ClaimBasis,
  type DiscoveryReport,
  type DiscoveryType,
  type Dimension,
  type GovernanceBlock,
  type Pillar,
  type Recommendation,
  type ReportBand,
  type ReportSection,
  type SourceUsage,
} from './types.js';

/**
 * Deterministic Business Discovery engine.
 *
 * Everything here runs in Brandzy's own code: scores, evidence labels, gaps,
 * roadmap and KPIs. Consequences that matter for honesty:
 *
 *  - Market size, competitor revenue, demand and financial projections are never
 *    produced. The engine has no data source for them, so it says so.
 *  - Every statement carries a basis. `user_input` means the reader supplied it,
 *    `model_reasoning` means Brandzy derived it from what they said, `estimate`
 *    means it is a judgement, `unknown` means it is missing.
 *  - A thin answer produces a low score and an explicit evidence gap, not a
 *    confident-sounding paragraph.
 */

const MAX_TEXT = 320;

function clean(value: string | undefined | null): string {
  if (!value) return '';
  return value.replace(/\s+/g, ' ').trim();
}

function clip(value: string, limit = MAX_TEXT): string {
  // Clipped user text is always embedded mid-sentence, so terminal punctuation
  // is dropped to avoid "…18 months.." when the caller adds its own full stop.
  const text = clean(value).replace(/[.;,!]+$/, '');
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

function words(value: string | undefined): number {
  const text = clean(value);
  return text ? text.split(' ').length : 0;
}

function band(score: number): ReportBand {
  if (score >= 70) return 'strong';
  if (score >= 45) return 'developing';
  if (score > 0) return 'thin';
  return 'unverified';
}

/**
 * Coverage + specificity, bounded to 0–100.
 *
 * Both inputs arrive as 0–1 fractions, so the weighted blend is scaled by 100
 * before rounding. Without that scale every dimension collapsed into 0–1 and
 * the report read as if nothing had been answered.
 */
function scoreOf(coverage: number, specificity: number): number {
  const blended = coverage * 0.65 + specificity * 0.35;
  return Math.max(0, Math.min(100, Math.round(blended * 100)));
}

function dimension(
  key: string,
  label: string,
  score: number,
  why: string,
  basis: ClaimBasis
): Dimension {
  return { key, label, score, band: band(score), why: clip(why, 380), basis };
}

function listOrDefault(values: string[], fallback: string): string[] {
  return values.length > 0 ? values : [fallback];
}

/** Business goals → the Brandzy capability that would actually support them. */
const GOAL_CAPABILITY: Record<string, { name: string; why: string }> = {
  revenue_growth: {
    name: 'Business Intelligence',
    why: 'Connect product, customer and margin context so growth decisions start from verified figures.',
  },
  profitability: {
    name: 'Performance Intelligence',
    why: 'Track contribution and campaign outcomes so spend is assessed against margin, not revenue alone.',
  },
  customer_acquisition: {
    name: 'Marketing Intelligence',
    why: 'Turn acquisition goals into campaign strategies with explicit owner approval before anything executes.',
  },
  market_expansion: {
    name: 'Governance & Compliance',
    why: 'Assess market-entry activity against applicable requirements before launching in a new jurisdiction.',
  },
  brand_positioning: {
    name: 'Marketing Intelligence',
    why: 'Develop positioning and creative grounded in your actual products and customers.',
  },
  marketing_efficiency: {
    name: 'Performance Intelligence',
    why: 'Measure what each channel returns so budget follows evidence.',
  },
  customer_retention: {
    name: 'Business Intelligence',
    why: 'Use repeat-purchase and cohort context to find where retention actually breaks.',
  },
  operational_automation: {
    name: 'Governed Action Lifecycle',
    why: 'Automate repeatable work while keeping approval with a named owner.',
  },
  new_products: {
    name: 'Business Intelligence',
    why: 'Evaluate catalogue and margin context before committing to a new line.',
  },
  financial_visibility: {
    name: 'Performance Intelligence',
    why: 'Bring unit economics and outcomes into one governed view.',
  },
  governance_compliance: {
    name: 'Governance & Compliance',
    why: 'Assess marketing activity against applicable Indian regulations with cited provisions.',
  },
  scalable_growth: {
    name: 'Governed Action Lifecycle',
    why: 'Standardise execution so growth does not multiply manual review.',
  },
  validate_demand: {
    name: 'Business Intelligence',
    why: 'Record what you have verified about customer demand and keep assumptions separate from facts.',
  },
  sustainable_business: {
    name: 'Performance Intelligence',
    why: 'Measure whether acquisition cost and repeat revenue support the business you want.',
  },
  launch_product: {
    name: 'Marketing Intelligence',
    why: 'Plan the launch narrative and channels from the customer definition you have.',
  },
  initial_customers: {
    name: 'Marketing Intelligence',
    why: 'Translate a first-customer goal into specific, testable acquisition actions.',
  },
  investment_ready: {
    name: 'Governance & Compliance',
    why: 'Keep evidence traceable so claims you take to investors can be defended.',
  },
  new_markets: {
    name: 'Governance & Compliance',
    why: 'Check market-specific requirements before committing spend.',
  },
  scalable_company: {
    name: 'Governed Action Lifecycle',
    why: 'Scale execution with approval and audit trails rather than ad-hoc process.',
  },
};

function scoreDimensionsForIdea(a: ReturnType<typeof IdeaAnswersSchema.parse>): Dimension[] {
  const problemWords = words(a.problem);
  const customerWords = words(a.customers);
  const ideaWords = words(a.idea);

  return [
    dimension(
      'problem_clarity',
      'Problem clarity',
      scoreOf(problemWords >= 8 ? 1 : problemWords > 0 ? 0.6 : 0, problemWords >= 30 ? 1 : Math.min(problemWords / 30, 0.9)),
      problemWords
        ? `You described the problem in ${problemWords} word(s). ${
            problemWords < 15 ? 'It is still broad enough that two people could read it differently.' : 'The description is specific enough to test.'
          }`
        : 'No problem statement was provided, so clarity cannot be assessed.',
      problemWords ? 'user_input' : 'unknown'
    ),
    dimension(
      'customer_definition',
      'Customer definition',
      scoreOf(customerWords >= 6 ? 1 : customerWords > 0 ? 0.55 : 0, customerWords >= 25 ? 1 : Math.min(customerWords / 25, 0.9)),
      customerWords
        ? `Your customer description runs to ${customerWords} word(s). ${
            customerWords < 10 ? 'It names a group rather than a reachable segment.' : 'Keep distinguishing that segment from adjacent buyers.'
          }`
        : 'No customer description was provided. Demand cannot be validated against an unnamed audience.',
      customerWords ? 'user_input' : 'unknown'
    ),
    dimension(
      'market_assumptions',
      'Market assumptions',
      scoreOf(a.industry ? 0.7 : 0, a.location ? 0.8 : 0.3),
      a.industry
        ? `Market context: ${clip(a.industry, 80)}${a.location ? `, operating in ${clip(a.location, 80)}` : ', with no location stated'}. No external market data has been used.`
        : 'No industry was given, so market assumptions cannot be anchored.',
      a.industry ? 'user_input' : 'unknown'
    ),
    dimension(
      'differentiation',
      'Differentiation',
      scoreOf(ideaWords >= 12 ? 0.8 : ideaWords > 0 ? 0.45 : 0, ideaWords >= 40 ? 0.85 : Math.min(ideaWords / 40, 0.8)),
      ideaWords
        ? 'Derived from how you described the idea. No competitor comparison exists in the record, so this is a reasoning judgement, not a market fact.'
        : 'No idea description was provided.',
      ideaWords ? 'model_reasoning' : 'unknown'
    ),
    dimension(
      'business_model',
      'Business model',
      scoreOf(a.stage !== 'exploring' ? 0.8 : 0.45, a.budget || a.resources ? 0.7 : 0.3),
      `Stage recorded as ${a.stage.replace(/_/g, ' ')}. ${
        a.budget ? `Stated starting budget: ${clip(a.budget, 60)}.` : 'No budget was stated, so revenue assumptions cannot be evaluated.'
      }`,
      a.stage !== 'exploring' || a.budget ? 'user_input' : 'estimate'
    ),
    dimension(
      'startup_requirements',
      'Startup requirements',
      scoreOf(a.resources ? 0.8 : 0.2, a.experience ? 0.75 : 0.25),
      a.resources || a.experience
        ? 'Based on the resources and experience you listed. Capital, licences and hire requirements were not independently checked.'
        : 'No resources, experience, budget or time were provided, so requirements are unknown.',
      a.resources || a.experience ? 'user_input' : 'unknown'
    ),
    dimension(
      'go_to_market',
      'Go-to-market readiness',
      scoreOf(a.customers ? 0.7 : 0.2, a.idea ? 0.5 : 0.15),
      'Derived from the customer definition and idea description. No channel performance exists yet, so any go-to-market view is a hypothesis.',
      a.customers ? 'model_reasoning' : 'unknown'
    ),
    dimension(
      'evidence',
      'Validation evidence',
      0,
      'No demand, pricing or competitor evidence was supplied with this assessment. Everything above is reasoning from your own description.',
      'unknown'
    ),
  ];
}

function scoreDimensionsForBusiness(a: ReturnType<typeof BusinessAnswersSchema.parse>): Dimension[] {
  const hasWebsite = /^https?:\/\//i.test(a.website) || /\./.test(a.website);
  const marketing = a.marketingChannels.length;
  const sales = a.salesChannels.length;
  const performanceWords = words(a.performance);

  return [
    dimension(
      'positioning',
      'Business positioning',
      scoreOf(a.products || a.customers ? 0.8 : 0.2, a.products && a.customers ? 0.85 : 0.35),
      a.products || a.customers
        ? `Positioning assessed from your description of ${a.products ? 'products and services' : 'customers'}${
            a.customers ? ' and target customers' : ''
          }. No third-party market data was used.`
        : 'No products, services or customers were described.',
      a.products || a.customers ? 'user_input' : 'unknown'
    ),
    dimension(
      'marketing',
      'Marketing performance',
      scoreOf(marketing > 0 ? 0.8 : 0.15, marketing >= 3 ? 0.85 : Math.min(marketing / 3, 0.7)),
      marketing
        ? `Channels listed: ${a.marketingChannels.map((c) => clip(c, 30)).join(', ')}. Channel performance figures were ${
            performanceWords ? 'partially supplied' : 'not supplied'
          }.`
        : 'No marketing channels were listed, so marketing performance cannot be assessed.',
      marketing ? 'user_input' : 'unknown'
    ),
    dimension(
      'sales_conversion',
      'Sales and conversion',
      scoreOf(sales > 0 ? 0.7 : 0.15, performanceWords >= 20 ? 0.7 : Math.min(performanceWords / 20, 0.5)),
      sales || performanceWords
        ? 'Based on stated sales channels and any performance detail you provided. Conversion rates are only as reliable as that input.'
        : 'No sales channels or conversion data were provided.',
      sales || performanceWords ? 'user_input' : 'unknown'
    ),
    dimension(
      'acquisition',
      'Customer acquisition',
      scoreOf(marketing || a.customers ? 0.7 : 0.2, a.customers && marketing ? 0.7 : 0.3),
      marketing
        ? 'Assessed from the channel mix and customer description you provided. Customer acquisition cost was not supplied.'
        : 'No acquisition channels were provided, so efficiency is unknown.',
      marketing ? 'model_reasoning' : 'unknown'
    ),
    dimension(
      'retention',
      'Retention',
      scoreOf(performanceWords >= 10 ? 0.65 : 0.1, performanceWords >= 30 ? 0.6 : 0.2),
      performanceWords
        ? 'Derived from the performance information you supplied. No cohort or repeat-purchase data was available to this assessment.'
        : 'No retention or repeat-purchase information was provided.',
      performanceWords ? 'model_reasoning' : 'unknown'
    ),
    dimension(
      'digital_presence',
      'Digital presence',
      scoreOf(hasWebsite ? 0.9 : 0.1, hasWebsite ? 0.6 : 0),
      hasWebsite
        ? `A website was recorded (${clip(a.website, 80)}). Its content and traffic were not crawled for this assessment.`
        : 'No website was provided. Digital presence cannot be judged from description alone.',
      hasWebsite ? 'user_input' : 'unknown'
    ),
    dimension(
      'financial',
      'Financial visibility',
      performanceWords >= 15 ? scoreOf(0.6, 0.4) : 0,
      performanceWords >= 15
        ? 'Based only on the performance information you supplied. Revenue, margin and cash figures were not independently verified.'
        : 'No financial information was supplied. Nothing here is a financial projection.',
      performanceWords >= 15 ? 'estimate' : 'unknown'
    ),
    dimension(
      'operations',
      'Operations',
      scoreOf(a.teamSize ? 0.6 : 0.2, a.challenges ? 0.6 : 0.25),
      a.challenges
        ? 'Derived from the challenges you described. Operational process detail beyond that description was not available.'
        : 'No operational information was provided.',
      a.challenges ? 'model_reasoning' : 'unknown'
    ),
    dimension(
      'competitive',
      'Competitive position',
      0,
      'No competitor information was supplied. Brandzy has not compared you to any other business in this assessment.',
      'unknown'
    ),
    dimension(
      'governance',
      'Governance and compliance',
      scoreOf(a.industry ? 0.35 : 0.1, a.stage === 'established' || a.stage === 'scaling' ? 0.4 : 0.2),
      a.industry
        ? 'Based on industry and stage alone. No governance artefacts, contracts or regulatory assessment were supplied.'
        : 'Industry was not provided, so applicable obligations cannot be scoped.',
      a.industry ? 'estimate' : 'unknown'
    ),
  ];
}

function goalLabels(goals: string[], customGoal: string): string[] {
  const labels = goals.map((g) => GOAL_LABELS[g] ?? clip(g, 80));
  if (customGoal) labels.push(clip(customGoal, 120));
  return labels;
}

function capabilitySet(goals: string[]): Array<{ name: string; why: string }> {
  const seen = new Map<string, { name: string; why: string }>();
  for (const goal of goals) {
    const capability = GOAL_CAPABILITY[goal];
    if (capability && !seen.has(capability.name)) seen.set(capability.name, capability);
  }
  if (seen.size === 0) {
    seen.set('Business Intelligence', {
      name: 'Business Intelligence',
      why: 'Start by recording business context so later recommendations rest on something verified.',
    });
  }
  return Array.from(seen.values()).slice(0, 6);
}

function gapForGoal(goal: string, idea: boolean): string | null {
  const map: Record<string, string> = {
    validate_demand: idea
      ? 'Demand has not been tested with real prospective customers yet.'
      : 'Repeatable demand beyond current customers is not evidenced.',
    initial_customers: 'No first-customer acquisition plan or channel test is recorded.',
    launch_product: 'No launch sequence, channel plan or success measure is recorded.',
    investment_ready: 'There is no evidence pack that would stand behind investor-facing claims.',
    sustainable_business: 'Unit economics (acquisition cost against repeat revenue) are not established.',
    marketing_efficiency: 'Channel-level efficiency is not measured, so budget allocation is guesswork.',
    customer_acquisition: 'Acquisition cost and channel performance are not recorded.',
    customer_retention: 'Retention and repeat-purchase behaviour are not measured.',
    operational_automation: 'Repeated manual work has not been mapped for automation.',
    financial_visibility: 'Margin, contribution and cash are not visible in one place.',
    governance_compliance: 'Marketing claims have not been assessed against applicable requirements.',
    scalable_growth: 'Process depends on manual review, which caps growth.',
    new_products: 'Product decisions are not tied to catalogue or margin evidence.',
    new_markets: 'Market-entry requirements and local demand are not evidenced.',
    brand_positioning: 'Positioning is not distinguished from adjacent offers in your own words.',
    market_expansion: 'Expansion targets have not been qualified.',
    profitability: 'Cost drivers are not separated from revenue movement.',
    revenue_growth: 'Growth is not attributed to a specific, measured lever.',
  };
  return map[goal] ?? null;
}

function ideaRoadmap(a: ReturnType<typeof IdeaAnswersSchema.parse>, goals: string[]): DiscoveryReport['roadmap'] {
  const customer = clip(a.customers, 60) || 'your target customer';
  const problem = clip(a.problem, 60) || 'the problem you described';
  const wantsDemand = goals.includes('validate_demand') || goals.length === 0;

  return {
    d30: [
      `Write a one-page problem statement for ${problem} and test whether 10 prospective buyers describe it in the same words.`,
      `Interview 8–12 people who match ${customer}. Record what they currently do instead, not what they say they would buy.`,
      wantsDemand
        ? 'Publish a concrete offer (price included) and measure replies or deposits rather than compliments.'
        : 'Talk to five people who have already paid for an adjacent solution.',
    ],
    d60: [
      'Compare three alternative approaches to the same problem and pick the cheapest one to test next.',
      'Build the smallest version of the offer that can be priced and delivered manually.',
      'Ask interviewees what would make them switch, and record the objections verbatim.',
    ],
    d90: [
      'Run a paid or pre-sale test with a fixed budget and a decision rule written before you start.',
      'Decide one way or the other: continue, narrow the segment, or stop.',
      'Document unit economics so far — what it costs to reach one paying customer.',
    ],
    short: ['Customer interviews', 'Written offer and price test'],
    medium: ['Pilot delivery with 3–5 customers', 'Decision rule applied to results'],
    long: ['Decide whether to invest further', 'Define the next 90-day validation cycle'],
  };
}

function businessRoadmap(
  a: ReturnType<typeof BusinessAnswersSchema.parse>,
  goals: string[]
): DiscoveryReport['roadmap'] {
  const name = clip(a.name, 60) || 'the business';
  const channel = a.marketingChannels[0] ? clip(a.marketingChannels[0], 40) : 'your best-performing channel';

  return {
    d30: [
      'Write down the numbers you can actually verify: revenue, margin and acquisition cost per channel.',
      `Audit ${channel} against a stated objective rather than impressions.`,
      'List the three decisions currently made on intuition that could be measured instead.',
    ],
    d60: [
      'Fix measurement before increasing spend: one source of truth per channel.',
      goals.includes('customer_retention')
        ? 'Segment customers by repeat behaviour and identify where the drop-off happens.'
        : 'Identify the single largest funnel drop-off and address only that.',
      'Run one controlled change and compare against the prior period.',
    ],
    d90: [
      `Review whether ${name} is closer to the stated goal, using the same measures as day one.`,
      'Retire the activities that cannot be tied to an outcome.',
      'Set the next quarter against the gap that remains, not against a new list of tactics.',
    ],
    short: ['Measurement baseline', 'One funnel fix'],
    medium: ['Controlled change with a comparison period', 'Budget reallocation'],
    long: ['Quarterly review against the stated goal', 'Governance check on marketing claims'],
  };
}

export interface BuildReportInput {
  type: DiscoveryType;
  version: number;
  answers: unknown;
  goals: string[];
  customGoal: string;
  horizon: string;
  provider: { name: string; model: string | null; aiUsed: boolean };
  /** Deterministic compliance context from the stored regulatory library. */
  governance?: GovernanceBlock;
  /** Where the assessment's information came from. */
  sourceUsage?: SourceUsage;
}

/**
 * The action a gap calls for, and which Brandzy pillars it draws on. Text is
 * deliberately operational — it describes work the reader can do this week, not
 * a feature to buy.
 */
const RECOMMENDATION_ACTIONS: Record<
  string,
  { text: string; pillars: Pillar[]; measure: string }
> = {
  problem_clarity: {
    text: 'Write the problem in one paragraph using your customers’ words, then check whether ten prospective buyers describe it the same way.',
    pillars: ['business_intelligence'],
    measure: 'Prospects who describe the problem unprompted',
  },
  customer_definition: {
    text: 'Narrow the customer to a group you can actually reach and name three places you can find them this month.',
    pillars: ['business_intelligence', 'marketing_intelligence'],
    measure: 'Interviews completed with people matching the definition',
  },
  market_assumptions: {
    text: 'Record which market assumptions you are relying on and mark each one as verified or unverified before spending against it.',
    pillars: ['business_intelligence'],
    measure: 'Assumptions marked verified',
  },
  differentiation: {
    text: 'Name two alternatives your customer uses today and state, in one sentence each, why they would switch to you.',
    pillars: ['business_intelligence', 'marketing_intelligence'],
    measure: 'Prospects who can repeat your difference back',
  },
  business_model: {
    text: 'Write the price, the cost to deliver once and the number of customers needed to cover fixed costs — using your own figures only.',
    pillars: ['business_intelligence', 'performance_intelligence'],
    measure: 'Unit economics written down',
  },
  startup_requirements: {
    text: 'List what the first version genuinely requires (money, licences, skills, time) and cut everything that is not needed to test demand.',
    pillars: ['business_intelligence'],
    measure: 'Requirements costed',
  },
  go_to_market: {
    text: 'Pick one channel, write the first message you would send, and define what response would make you continue.',
    pillars: ['marketing_intelligence'],
    measure: 'Replies or deposits from the first test',
  },
  evidence: {
    text: 'Run one cheap demand test — a priced offer to real prospects — and record what happened rather than what was said.',
    pillars: ['business_intelligence', 'performance_intelligence'],
    measure: 'Priced offers presented vs accepted',
  },
  positioning: {
    text: 'Rewrite your positioning from the customer’s problem, then check it against the three competitors your buyers actually mention.',
    pillars: ['business_intelligence', 'marketing_intelligence'],
    measure: 'Qualified prospects who understand the offer',
  },
  marketing: {
    text: 'Instrument one channel end to end so spend can be tied to orders, before adding or increasing budget anywhere else.',
    pillars: ['marketing_intelligence', 'performance_intelligence'],
    measure: 'Cost per acquisition on the instrumented channel',
  },
  sales_conversion: {
    text: 'Map the buying steps and measure the drop-off at each one, then fix only the largest step.',
    pillars: ['performance_intelligence'],
    measure: 'Conversion at the largest funnel step',
  },
  acquisition: {
    text: 'Calculate acquisition cost per channel from real spend and real orders, and pause any channel that cannot be measured.',
    pillars: ['marketing_intelligence', 'performance_intelligence'],
    measure: 'Blended acquisition cost',
  },
  retention: {
    text: 'Define one repeat-purchase measure and segment customers by whether they come back within a set window.',
    pillars: ['business_intelligence', 'performance_intelligence'],
    measure: 'Repeat purchase rate',
  },
  digital_presence: {
    text: 'Check that the site states what you sell, who it is for and how to buy, and measure whether visitors reach the buy step.',
    pillars: ['marketing_intelligence', 'performance_intelligence'],
    measure: 'Sessions reaching the buy step',
  },
  financial: {
    text: 'Bring revenue, gross margin and cash into one review you can repeat monthly from verified records.',
    pillars: ['performance_intelligence'],
    measure: 'Monthly margin review completed',
  },
  operations: {
    text: 'Map the repeated manual steps in one workflow and automate the single most time-consuming step first.',
    pillars: ['performance_intelligence'],
    measure: 'Hours removed from the workflow',
  },
  competitive: {
    text: 'Record what three named competitors charge and offer, from their own published material, and note where you differ.',
    pillars: ['business_intelligence'],
    measure: 'Competitors documented from primary sources',
  },
  governance: {
    text: 'Review the claims and notices your business publishes against the requirements listed in this report, and keep evidence for each claim.',
    pillars: ['governance_compliance'],
    measure: 'Claims with supporting evidence on file',
  },
};

/**
 * Recommendations are derived from dimensions that actually scored thin or
 * unverified. There is no generic upsell list: if nothing is weak, nothing is
 * recommended.
 */
function recommendationsFor(dimensions: Dimension[]): Recommendation[] {
  const weak = dimensions.filter((d) => d.band === 'thin' || d.band === 'unverified');
  const recommendations: Recommendation[] = [];

  for (const dimension of weak) {
    const action = RECOMMENDATION_ACTIONS[dimension.key];
    if (!action) continue;
    recommendations.push({
      id: `rec_${dimension.key}`,
      text: action.text,
      addresses: dimension.label,
      pillars: action.pillars,
      // The recommendation itself is Brandzy's judgement, whatever the underlying
      // dimension was based on.
      provenance: 'model_reasoning',
      measure: action.measure,
    });
    if (recommendations.length >= 5) break;
  }

  return recommendations;
}

export function buildDeterministicReport(input: BuildReportInput): DiscoveryReport {
  const isIdea = input.type === 'idea';
  const answers = isIdea
    ? IdeaAnswersSchema.parse(input.answers ?? {})
    : BusinessAnswersSchema.parse(input.answers ?? {});

  const dimensions = isIdea
    ? scoreDimensionsForIdea(answers as any)
    : scoreDimensionsForBusiness(answers as any);

  const evidenced = dimensions.filter((d) => d.basis !== 'unknown');
  const overall = evidenced.length
    ? Math.round(evidenced.reduce((sum, d) => sum + d.score, 0) / evidenced.length)
    : 0;
  const confidence: 'low' | 'moderate' | 'high' =
    evidenced.length >= 7 && overall >= 55 ? 'high' : evidenced.length >= 4 ? 'moderate' : 'low';

  const plannedGoals = goalLabels(input.goals, input.customGoal);
  const goalSummary = plannedGoals.length
    ? plannedGoals.join('; ')
    : 'No specific goal was selected, so this assessment is descriptive rather than directional.';

  const gapCandidates = input.goals
    .map((goal) => gapForGoal(goal, isIdea))
    .filter((value): value is string => Boolean(value));

  const unknowns: string[] = [];
  if (isIdea) {
    if (!(answers as any).industry) unknowns.push('Industry and market definition');
    if (!(answers as any).budget) unknowns.push('Starting budget and funding position');
    if (!(answers as any).customers) unknowns.push('Customer segment definition');
    unknowns.push('Demand evidence (interviews, pre-sales or waitlist data)');
    unknowns.push('Competitor pricing and positioning');
    unknowns.push('Market size');
  } else {
    if (!(answers as any).performance) unknowns.push('Revenue, margin and acquisition cost');
    if (!(answers as any).marketingChannels.length) unknowns.push('Marketing channel performance');
    if (!(answers as any).website) unknowns.push('Website and digital performance');
    unknowns.push('Competitor benchmarks');
    unknowns.push('Customer retention and cohort data');
  }

  const strengths: string[] = [];
  for (const dimension of dimensions.filter((d) => d.band === 'strong' || d.band === 'developing').slice(0, 4)) {
    strengths.push(`${dimension.label}: ${dimension.why}`);
  }
  if (strengths.length === 0) {
    strengths.push('A starting point exists: the questions answered here are already more context than most early decisions use.');
  }

  const gaps = [...gapCandidates];
  for (const dimension of dimensions.filter((d) => d.band === 'unverified' || d.band === 'thin').slice(0, 4)) {
    const line = dimension.why
      ? `${dimension.label}: ${dimension.why}`
      : `${dimension.label} has no supporting evidence yet.`;
    if (!gaps.some((g) => g.startsWith(dimension.label))) gaps.push(line);
  }
  if (gaps.length === 0) gaps.push('No major evidence gap was detected from the answers provided — verify before relying on that.');

  const providerNote = input.provider.aiUsed
    ? `Narrative assistance: ${input.provider.name}${input.provider.model ? ` (${input.provider.model})` : ''}. Scores, evidence labels and roadmap were produced by Brandzy's deterministic engine.`
    : 'No AI provider was used. This report is produced entirely by Brandzy\'s deterministic assessment engine from the information you provided.';

  const ideaAnswers = answers as ReturnType<typeof IdeaAnswersSchema.parse>;
  const businessAnswers = answers as ReturnType<typeof BusinessAnswersSchema.parse>;

  const sections: ReportSection[] = isIdea
    ? [
        {
          id: 'idea',
          title: 'Idea summary',
          narrative: ideaAnswers.idea
            ? `You are considering: ${clip(ideaAnswers.idea, 600)}`
            : 'No idea description was provided. If you are exploring, start from the problem you want to solve rather than a product name.',
          evidence: [
            {
              claim: ideaAnswers.idea ? 'Idea description supplied by you.' : 'Idea description is missing.',
              basis: ideaAnswers.idea ? 'user_input' : 'unknown',
            },
          ],
        },
        {
          id: 'customer_market',
          title: 'Customer and market assessment',
          narrative: [
            ideaAnswers.customers ? `Intended customer: ${clip(ideaAnswers.customers, 500)}` : 'No customer definition was supplied.',
            ideaAnswers.industry ? `Market: ${clip(ideaAnswers.industry, 120)}${ideaAnswers.location ? ` · ${clip(ideaAnswers.location, 120)}` : ''}` : 'No industry was supplied.',
            'No external market data was consulted for this assessment, so market size and growth are unknown rather than estimated.',
          ].join(' '),
          evidence: [
            { claim: 'Customer description', basis: ideaAnswers.customers ? 'user_input' : 'unknown' },
            { claim: 'Market size and demand level', basis: 'unknown', note: 'Not researched; no data source was used.' },
          ],
        },
        {
          id: 'business_model',
          title: 'Business-model assessment',
          narrative: [
            ideaAnswers.stage !== 'exploring' ? `Stage: ${ideaAnswers.stage.replace(/_/g, ' ')}.` : 'Stage is early or unstated.',
            ideaAnswers.budget ? `Stated budget: ${clip(ideaAnswers.budget, 80)}.` : 'No budget was stated.',
            ideaAnswers.resources ? `Resources: ${clip(ideaAnswers.resources, 400)}` : '',
            'Revenue, pricing and cost assumptions have not been tested against a market.',
          ]
            .filter(Boolean)
            .join(' '),
          evidence: [
            { claim: 'Model depends on untested pricing and demand.', basis: 'model_reasoning' },
            { claim: 'Break-even and margin', basis: 'unknown', note: 'No financial data was supplied.' },
          ],
        },
        {
          id: 'risks',
          title: 'Risks and assumptions',
          narrative:
            'The largest risk at this stage is building before demand is evidenced. Treat every customer belief here as a hypothesis and write down what would prove it wrong before spending.',
          evidence: [
            { claim: 'Demand is assumed, not demonstrated.', basis: 'model_reasoning' },
            { claim: 'Competitor response is unknown.', basis: 'unknown' },
          ],
        },
      ]
    : [
        {
          id: 'current_state',
          title: 'Current state',
          narrative: [
            `${[
              businessAnswers.name ? clip(businessAnswers.name, 80) : 'The business',
              businessAnswers.industry ? clip(businessAnswers.industry, 100) : '',
              businessAnswers.stage ? `${businessAnswers.stage.replace(/_/g, ' ')} stage` : '',
            ]
              .filter(Boolean)
              .join(' · ')}.`,
            businessAnswers.products ? `Products and services: ${clip(businessAnswers.products, 600)}.` : '',
            businessAnswers.customers ? `Customers: ${clip(businessAnswers.customers, 500)}.` : '',
          ]
            .filter(Boolean)
            .join(' '),
          evidence: [
            { claim: 'Business description', basis: businessAnswers.products || businessAnswers.customers ? 'user_input' : 'unknown' },
            { claim: 'Financial performance', basis: businessAnswers.performance ? 'user_input' : 'unknown' },
          ],
        },
        {
          id: 'marketing',
          title: 'Marketing and acquisition',
          narrative: businessAnswers.marketingChannels.length
            ? `Channels in use: ${businessAnswers.marketingChannels.map((c) => clip(c, 40)).join(', ')}. ${
                businessAnswers.performance
                  ? 'Performance detail was supplied but has not been independently verified.'
                  : 'No channel-level performance was supplied, so efficiency cannot be judged.'
              }`
            : 'No marketing channels were listed. Acquisition is effectively unreported in this assessment.',
          evidence: [
            {
              claim: 'Channel mix',
              basis: businessAnswers.marketingChannels.length ? 'user_input' : 'unknown',
            },
            {
              claim: 'Cost per acquisition by channel',
              basis: 'unknown',
              note: 'No ad or order data was supplied.',
            },
          ],
        },
        {
          id: 'operations',
          title: 'Operations and digital presence',
          narrative: [
            businessAnswers.website ? `Website recorded: ${clip(businessAnswers.website, 120)}.` : 'No website recorded.',
            businessAnswers.teamSize ? `Team size stated: ${clip(businessAnswers.teamSize, 40)}.` : 'Team size not stated.',
            businessAnswers.challenges ? `Stated challenges: ${clip(businessAnswers.challenges, 500)}` : 'No challenges were described.',
          ].join(' '),
          evidence: [
            { claim: 'Reported challenges', basis: businessAnswers.challenges ? 'user_input' : 'unknown' },
            { claim: 'Operational bottleneck severity', basis: 'estimate' },
          ],
        },
        {
          id: 'goal_gap',
          title: 'Goal-gap analysis',
          narrative: [
            `Desired position: ${goalSummary}.`,
            input.horizon ? `Time horizon: ${clip(input.horizon, 80)}.` : 'No time horizon was stated.',
            gapCandidates.length
              ? `The gap most directly in the way: ${gapCandidates.join(' ')}`
              : 'The selected goals are not yet tied to a measured gap, so the first step is measurement.',
          ].join(' '),
          evidence: [
            { claim: 'Desired position stated by you.', basis: 'user_input' },
            { claim: 'Capability gaps inferred from missing evidence.', basis: 'model_reasoning' },
          ],
        },
      ];

  return {
    version: input.version,
    type: input.type,
    generatedAt: new Date().toISOString(),
    headline: isIdea
      ? ideaAnswers.idea
        ? `Validate before you build: ${clip(ideaAnswers.idea, 72)}`
        : 'Start with the problem, not the product.'
      : businessAnswers.name
        ? `${clip(businessAnswers.name, 80)}: what the evidence supports today`
        : 'Your business, assessed on the evidence available',
    summary: isIdea
      ? `This assessment is based only on what you provided${ideaAnswers.idea ? ` about ${clip(ideaAnswers.idea, 120)}` : ''}. ${
          evidenced.length >= 5
            ? 'The idea is described clearly enough to test, but no demand evidence exists yet.'
            : 'The description is still thin, so the first priority is defining the problem and customer precisely.'
        } Nothing here predicts success, and no market, competitor or financial figures have been invented.`
      : `Assessed from your own description of ${businessAnswers.name ? clip(businessAnswers.name, 80) : 'the business'}. ${
          businessAnswers.performance
            ? 'You supplied some performance detail; it has not been independently verified.'
            : 'No quantified performance data was supplied, so conclusions are directional.'
        } No competitor, market-size or revenue figures have been fabricated.`,
    score: {
      overall,
      band: band(overall),
      confidence,
      dimensions,
    },
    currentState: {
      summary: isIdea
        ? `${evidenced.length} of ${dimensions.length} assessment dimensions had usable input. That is the honest basis for everything below.`
        : `${evidenced.length} of ${dimensions.length} dimensions were supported by something you provided; the rest are marked unknown rather than assumed.`,
      strengths: strengths.slice(0, 6),
      gaps: gaps.slice(0, 6),
    },
    desiredState: {
      summary: `Where you want the business to be: ${goalSummary}`,
      goals: plannedGoals,
      horizon: clip(input.horizon, 100) || 'No horizon stated',
    },
    sections,
    opportunities: isIdea
      ? [
          'Test a narrow version of the offer with people who already spend money on the problem.',
          'Use the wording customers use in interviews in your first landing page and price test.',
          'A measurable first step beats a complete plan: one offer, one audience, one decision rule.',
        ]
      : [
          businessAnswers.marketingChannels.length
            ? 'Measure cost per acquisition on your largest channel before increasing budget.'
            : 'Pick one channel and measure it before adding others.',
          businessAnswers.performance
            ? 'Tie reported performance to a specific decision so it changes what you do next.'
            : 'Establish a small, verifiable measurement baseline this month.',
          'Retire one activity that cannot be connected to a customer or an outcome.',
        ],
    risks: isIdea
      ? [
          'Building the full product before demand is evidenced.',
          'Mistaking encouraging conversations for willingness to pay.',
          'Underestimating the cost of the first ten paying customers.',
          'Regulatory or licensing requirements specific to the industry.',
        ]
      : [
          performanceMissing(businessAnswers.performance),
          'Improving tactics while the underlying measurement stays unreliable.',
          'Treating this assessment as a substitute for verified financial records.',
          'Making marketing claims that cannot be substantiated if challenged.',
        ],
    assumptions: [
      isIdea
        ? 'That the problem you described is felt often enough to pay for a solution.'
        : 'That the business description and any performance detail you supplied is accurate.',
      'That your target customer can be reached through channels you can afford.',
      providerNote,
    ],
    unknowns,
    validationExperiments: isIdea
      ? [
          'Run 8–12 problem interviews and record the words people use, not their opinions of your idea.',
          'Publish a priced offer and measure replies, bookings or deposits — not page views.',
          'Ask five people who fit the customer definition what they currently pay to solve this.',
          'Offer a manual version of the service to three customers before building software.',
        ]
      : [
          'Reconcile revenue, margin and acquisition cost into one sheet this week.',
          'Run one controlled change on the largest funnel drop-off with a comparison period.',
          'Ask ten recent customers what almost stopped them buying.',
          'Check your top three marketing claims against evidence you could show a regulator.',
        ],
    roadmap: isIdea
      ? ideaRoadmap(ideaAnswers, input.goals)
      : businessRoadmap(businessAnswers, input.goals),
    kpis: isIdea
      ? [
          'Problem interviews completed (target: 10)',
          'Prospects describing the problem unprompted',
          'Priced offers presented vs accepted',
          'Cost to acquire the first paying customer',
        ]
      : [
          'Revenue and gross margin (verified source)',
          'Cost per acquisition by channel',
          'Repeat purchase rate',
          'Conversion rate at the largest funnel step',
          'Progress against the selected goal',
        ],
    capabilities: capabilitySet(input.goals),
    recommendations: recommendationsFor(dimensions),
    ...(input.governance ? { governance: input.governance } : {}),
    ...(input.sourceUsage ? { sourceUsage: input.sourceUsage } : {}),
    provider: input.provider,
    disclaimer: isIdea
      ? 'This assessment reasons from the information you provided. It does not predict commercial success, and it contains no market-size, demand or competitor figures. Treat every finding as a hypothesis to test.'
      : 'This assessment reasons only from the information you provided. Figures you did not supply are marked unknown, not estimated. It is not financial, legal or tax advice.',
  };
}

function performanceMissing(performance: string): string {
  return performance
    ? 'Acting on performance detail that has not been independently verified.'
    : 'Operating without a measurement baseline, so improvements cannot be proven.';
}
