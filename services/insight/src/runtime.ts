import { EventPublisher } from '@episodic/events';
import {
  createDatabase,
  createLogger,
  createRedis,
  initMetrics,
  InternalAuth,
  loadConfig,
  ServiceClient,
} from '@episodic/service-kit';
import { createQueue } from './background.ts';
import { DailyBudget } from './budget.ts';
import { Config, env } from './config.ts';
import * as schema from './db/schema.ts';
import type { GeneratorDeps } from './generator.ts';
import { ClaudeProvider } from './providers/claude.ts';
import { PreviewProvider } from './providers/preview.ts';
import { DEFAULT_THRESHOLDS } from './scopes.ts';
import { httpSources } from './sources.ts';

/** Connections and collaborators shared by the API and worker entry points. */
export function createRuntime(role: 'api' | 'worker') {
  const config = loadConfig(Config, env());
  const name = role === 'api' ? config.SERVICE_NAME : `${config.SERVICE_NAME}-worker`;
  initMetrics(name);
  const logger = createLogger({ service: name, level: config.LOG_LEVEL, pretty: config.LOG_PRETTY });
  const database = createDatabase({ url: config.DATABASE_URL, schema, max: config.DATABASE_POOL_MAX, applicationName: name });
  const redis = createRedis(config.REDIS_URL, { name });
  const auth = new InternalAuth(config.INTERNAL_JWT_SECRET, config.SERVICE_NAME);
  const client = (target: string, baseUrl: string) => new ServiceClient({ target, baseUrl, auth, logger });
  const { queue, close: closeQueue } = createQueue(redis);
  const thresholds = { ...DEFAULT_THRESHOLDS, minInputs: config.AI_MIN_INPUTS };

  const generator: GeneratorDeps = {
    db: database.db,
    events: new EventPublisher({ redis, producer: config.SERVICE_NAME, logger }),
    logger,
    sources: httpSources({
      discussion: client('discussion', config.DISCUSSION_URL),
      journal: client('journal', config.JOURNAL_URL),
      catalog: client('catalog', config.CATALOG_URL),
    }),
    preview: new PreviewProvider(),
    claude: config.ANTHROPIC_API_KEY
      ? new ClaudeProvider({
          apiKey: config.ANTHROPIC_API_KEY,
          model: config.AI_MODEL,
          effort: config.AI_EFFORT,
          fallbacks: config.AI_FALLBACKS,
        })
      : null,
    budget: new DailyBudget(redis, config.AI_DAILY_BUDGET_USD),
    thresholds,
    maxInputPosts: config.AI_MAX_INPUT_POSTS,
    maxInputReviews: 60,
    minCitationValidity: config.AI_MIN_CITATION_VALIDITY,
  };
  logger.info({ provider: generator.claude ? `claude (${config.AI_MODEL})` : 'preview' }, 'overview provider');
  return { config, logger, database, redis, auth, queue, closeQueue, thresholds, generator };
}
