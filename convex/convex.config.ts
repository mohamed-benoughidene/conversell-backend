import { defineComponent } from 'convex/server';
import rateLimiter from '@convex-dev/rate-limiter/convex.config';
import rag from '@convex-dev/rag/convex.config';
import migrations from '@convex-dev/migrations/convex.config';
import polar from '@convex-dev/polar/convex.config.js';

const app = defineComponent('app');
app.use(rateLimiter);
app.use(rag);
app.use(migrations);
app.use(polar);

export default app;
