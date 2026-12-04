import { Redis, type RedisOptions } from 'ioredis';
import { redisDuration } from './metrics.ts';

export type { Redis };

/** A Redis connection whose commands are timed into `redis_command_duration_seconds`. */
export function createRedis(url: string, opts: RedisOptions & { name: string; instrument?: boolean }): Redis {
  const { name, instrument = true, ...rest } = opts;
  const redis = new Redis(url, { connectionName: name, lazyConnect: false, ...rest });
  redis.on('error', () => {
    /* surfaced through readiness and command failures */
  });
  if (instrument) {
    const send = redis.sendCommand.bind(redis);
    redis.sendCommand = ((command: { name: string }, stream?: unknown) => {
      const end = redisDuration.startTimer({ command: command.name.toLowerCase() });
      const result = send(command as never, stream as never) as unknown;
      if (result && typeof (result as Promise<unknown>).then === 'function') {
        (result as Promise<unknown>).then(
          () => end(),
          () => end(),
        );
      } else {
        end();
      }
      return result;
    }) as typeof redis.sendCommand;
  }
  return redis;
}
