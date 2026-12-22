# Live provider evaluation — opt-in runbook

Hermetic CI (`npx vitest run --dir server/tests`) never touches Tavily,
Sarvam, Gemini or OpenRouter: `vite.config.ts` neutralizes ambient keys and
the live suites skip unless `LIVE_EVAL=1` with explicit key variables.

## Running

```bash
# Tavily: search availability + extract + deterministic pipeline invariants
LIVE_EVAL=1 LIVE_TAVILY_KEY=<key> npx vitest run --fileParallelism=false \
  --dir server/tests server/tests/live-eval-tavily.test.ts

# Sarvam: transcription availability + adapter contract
LIVE_EVAL=1 LIVE_SARVAM_KEY=<key> npx vitest run --fileParallelism=false \
  --dir server/tests server/tests/live-eval-sarvam.test.ts
```

Rules: keys come from the environment only — never commit them, never print
them (suites log presence + latency only). Do not run against production
data; inputs are fixed and versioned (`live.1`).

## Reading a report

Separate the four layers explicitly:

1. **Provider operational success** — call succeeded, latency recorded.
   `AVAILABILITY` lines are outages/quota/auth issues, never quality findings.
2. **Retrieval/transcription quality** — result counts, date-metadata rate,
   extraction yield. Compare across runs of the same `live.1` inputs.
3. **Downstream Brain reasoning** — pipeline invariants over live retrieval
   (provenance complete, tiers respected, contradictions preserved).
4. **End-to-end usefulness** — human judgment call; one green run proves
   nothing general. Record query, date, model, latency, cost.

## Ground-truth protocol (follow-up work)

- **Tavily quality**: add dated, manually verified expectation sets per
  `live.1` query (expected entities, expected contradicting pair) and assert
  structurally, not textually.
- **Sarvam quality**: record short Hindi / code-switched fixtures (16kHz
  WAV + verified transcript + speaker metadata, consent on file), then add a
  WER harness comparing `transcribeAudio` output per fixture. The current
  tone-WAV check covers availability only, by design.
