<!-- convex-ai-start -->
This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read `convex/_generated/ai/guidelines.md` first** for important guidelines on how to correctly use Convex APIs and patterns. The file contains rules that override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running `npx convex ai-files install`.
<!-- convex-ai-end -->

## Convex-Specific Notes

- Run tests: `npx vitest run --config vitest.config.ts` (edge-runtime environment)
- Schema in `schema.ts`, migrations in `migrations.ts`
- Plugins configured in `convex.config.ts`: rate-limiter, RAG, migrations, Polar
- `_generated/` files are auto-generated — never edit manually

## Key Architecture

- `lib/` — Shared utilities: `abStats.ts` (z-test), `sanitize.ts` (PII redaction), `polar.ts` (billing)
- `rag/` — Full RAG pipeline: classifier, coordinator, executor, filter, health, injector, reflection, router, sync
- `conversation/` — Prompt builder, CoT parser, persuasion, signal scoring, prohibition enforcement
- `http.ts` — All HTTP endpoints: WooCommerce webhooks, Polar webhooks, `/api/chat`, admin CRUD

## Patterns to Follow

- Dual-write messages: last 10 in `sessions.messages` (fast reads) + full history in `messages` table
- 21 behavioral signals tracked — see `sessions.ts` for `SIGNAL_TYPES` and `SIGNAL_KEY_MAP`
- State machine: idle → probing → active → paused → dismissed/resolved (no re-probing after dismissal)
- Migrations use self-rescheduling pattern (`ctx.scheduler.runAfter(0, ...)`) to avoid time limits
- Tests use `convex-test` with `import.meta.glob('./**/*.ts')` for module discovery
