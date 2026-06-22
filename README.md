# Conversell Backend

AI conversational sales agent backend for WooCommerce — built on [Convex](https://convex.dev).

## What is Conversell?

Conversell turns WooCommerce store visitors into customers with intelligent, timely product conversations. A proactive AI sales agent that:

- Engages visitors with product information and recommendations
- Answers questions about your catalog in natural language
- Guides users toward purchase decisions
- Learns from 21 behavioral signals (dwell, scroll confusion, rage clicks, price comparison, etc.)
- Integrates seamlessly with WooCommerce

**Live on WordPress.org**: [conversell](https://wordpress.org/plugins/conversell/)

## This Repository

This repo contains the **Convex backend** — the core engine. It does NOT include the WordPress plugin or the embeddable chat widget (those are separate repos).

### What's inside

| Area | Description |
|------|-------------|
| `convex/schema.ts` | Database schema |
| `convex/conversation/` | Prompt builder, persuasion engine, signal scoring, prohibition enforcement, LLM generators |
| `convex/rag/` | RAG pipeline: classifier, coordinator, executor, filter, reflection, router, sync, health |
| `convex/sessions.ts` | 21 behavioral signals + session state machine |
| `convex/stateMachine.ts` | Session lifecycle: idle → probing → active → paused → dismissed → resolved |
| `convex/http.ts` | HTTP endpoints: WooCommerce webhooks, Polar billing, chat API |
| `convex/lib/` | Shared utilities: A/B stats, PII sanitization, Polar billing, feature gates |
| `convex/eval/` | Prompt evaluation dataset + tests (fast & full modes) |
| `convex/migrations.ts` | Schema migrations (uses self-rescheduling pattern) |

## Prerequisites

- [Convex](https://convex.dev) account (free tier at [convex.dev/start](https://convex.dev/start))
- [OpenRouter](https://openrouter.ai) API key (free tier available — [openrouter.ai/keys](https://openrouter.ai/keys))
- Node.js 18+, npm 9+

## Quick Start

### 1. Clone & install

```bash
git clone git@github.com:mohamed-benoughidene/conversell-backend.git
cd conversell-backend
npm install
```

### 2. Create a Convex project

```bash
# Sign up at https://convex.dev/start, then create a new project
npx convex dev
```

This will:
- Open a browser to link your Convex account
- Create a deployment (e.g., `happy-goat-123.convex.cloud`)
- Generate types in `convex/_generated/`

Note the deployment URL — you'll need it later.

### 3. Set up environment

```bash
cp .env.local.example .env.local
```

Edit `.env.local` and add your OpenRouter API key:

```
OPENROUTER_API_KEY=sk-or-v1-your-key-here
```

### 4. Verify it works

```bash
npx vitest run
```

All tests should pass. The backend is ready.

## Deploy to Convex cloud

When you're ready to deploy your own instance:

```bash
npx convex deploy
```

Your functions will be live at `https://<your-project>.convex.site`.

You'll also need to set environment variables on your Convex deployment:

```bash
npx convex env set OPENROUTER_API_KEY sk-or-v1-...
npx convex env set POLAR_SANDBOX true   # remove for production billing
```

## What to explore

- Read `convex/conversation/promptBuilder.ts` — the core AI prompt template
- Read `convex/sessions.ts` — all 21 behavioral signals
- Read `convex/stateMachine.ts` — session lifecycle
- Run `npx vitest run convex/eval/fast.test.ts` — prompt quality evaluation
- Run `npx stryker run stryker.core.json` — mutation testing

## Tests

```bash
npx vitest run                     # all tests
npx vitest run convex/eval/fast.test.ts  # prompt eval (mocked LLM)
npx vitest run convex/eval/runFull.ts    # full eval (real LLM, needs API key)
```

## Architecture

Conversell uses a multi-stage conversation pipeline:

1. **Signal Collection** — 21 behavioral signals from the visitor session
2. **Classification** — Intent + persuasion strategy + product relevance
3. **Probe Decision** — State machine determines whether to engage
4. **Prompt Assembly** — Dynamic prompt with context, signals, history, prohibitions
5. **LLM Call** — DeepSeek V4 Flash via OpenRouter
6. **Response Processing** — CoT parsing, persuasion scoring, prohibition enforcement
7. **Session Update** — State transition, signal decay, re-engagement logic

## Related Repositories

- [conversell-wordpress](https://github.com/mohamed-benoughidene/conversell-wordpress) — WordPress plugin, chat widget, and admin dashboard
- [conversell-landing](https://github.com/mohamed-benoughidene/conversell-landing) — Marketing site at [conversell.tech](https://conversell.tech)

## License

**AGPLv3 OR Commercial** — See [LICENSE](./LICENSE) and [COMMERCIAL.md](./COMMERCIAL.md).
