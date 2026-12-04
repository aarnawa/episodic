// A finale airs: traffic jumps fivefold in ten seconds, holds, then drops. Pass: almost nothing
// fails during the spike, and reads are back under 300 ms afterwards.
import exec from 'k6/execution';
import type { Options } from 'k6/options';
import { pageView } from './data.ts';
import { saveAs, summaryTrendStats } from './lib.ts';

const base = Number(__ENV.BASE || 40);
const peak = Number(__ENV.PEAK || base * 5);
export const options: Options = {
  scenarios: {
    spike: {
      executor: 'ramping-arrival-rate',
      startRate: base,
      timeUnit: '1s',
      preAllocatedVUs: peak * 2,
      maxVUs: peak * 8,
      stages: [
        { target: base, duration: '30s' },
        { target: peak, duration: '10s' },
        { target: peak, duration: '40s' },
        { target: base, duration: '10s' },
        { target: base, duration: '40s' },
      ],
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{phase:before}': ['p(95)<300'],
    'http_req_duration{phase:peak}': ['p(95)<2000'],
    'http_req_duration{phase:after}': ['p(95)<300'],
    'http_req_failed{phase:peak}': ['rate<0.01'],
  },
  summaryTrendStats,
};
export default function spike(): void {
  const s = (Date.now() - exec.scenario.startTime) / 1000;
  // The ramps and the first ten seconds after them belong to no phase.
  exec.vu.tags.phase = s < 30 ? 'before' : s < 40 ? 'ramp' : s < 80 ? 'peak' : s < 100 ? 'ramp' : 'after';
  pageView();
}
export const handleSummary = saveAs('spike');
