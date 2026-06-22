import { RateLimiter, SECOND } from '@convex-dev/rate-limiter';
import { components } from './_generated/api';

export const rateLimiter = new RateLimiter(components.rateLimiter, {
  reportSignalPerType: {
    kind: 'fixed window',
    period: 5 * SECOND,
    rate: 1,
    capacity: 2,
  },
  reportSignalPerSession: {
    kind: 'fixed window',
    period: 10 * SECOND,
    rate: 5,
    capacity: 10,
  },
  sendMessage: {
    kind: 'fixed window',
    period: SECOND,
    rate: 10,
  },
});
