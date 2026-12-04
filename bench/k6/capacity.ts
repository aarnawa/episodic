// How much browsing one replica of everything can take: the same page views at rising rates,
// one step after another. The report picks the highest step that still kept the SLOs.
import type { Options, Scenario } from 'k6/options';
import { pageView } from './data.ts';
import { rate, saveAs, summaryTrendStats } from './lib.ts';

const steps = (__ENV.STEPS || '100,200,300,400,500,600,800').split(',').map(Number);
const SECONDS = Number(__ENV.STEP_SECONDS || 20);
const scenarios: Record<string, Scenario> = {};
const thresholds: Options['thresholds'] = {};
steps.forEach((step, i) => {
  const id = `at_${step}`;
  scenarios[id] = { ...rate(step, `${SECONDS}s`), startTime: `${i * (SECONDS + 5)}s`, gracefulStop: '5s' };
  // Always pass: they only make k6 report each step separately.
  thresholds[`http_req_duration{scenario:${id}}`] = ['p(95)>=0'];
  thresholds[`http_req_failed{scenario:${id}}`] = ['rate>=0'];
  thresholds[`http_reqs{scenario:${id}}`] = ['count>=0'];
  thresholds[`dropped_iterations{scenario:${id}}`] = ['count>=0'];
});
export const options: Options = { scenarios, thresholds, summaryTrendStats };
export default pageView;
export const handleSummary = saveAs('capacity');
