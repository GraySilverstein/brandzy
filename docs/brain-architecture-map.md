# Brandzy Brain — architecture map (verified against implementation, Nov 2026)

Scope: everything that directly or indirectly affects Brain output. No
invented components; file paths are the reference.

## Execution pipeline

```
User input (4000 chars, chat API)
  → authenticateUser + enforceTenantBoundary (server session = identity)
  → ChatService.sendMessage
      → canonical profile (BusinessIntelligenceService.getCanonicalProfile)
      → historyText (Brandzy-owned SQLite, last 12 turns, 1500 chars each)
      → systemPrompt = role + grounding rules + profile JSON (3000 chars)
          + history + language directive
      → AIOrchestratorService.meteredCall (budget check, quota reservation,
          idempotency, per-org lock)
          → adapter.generateWithTools(message, toolDeclarations)
              → model proposes tool calls
              → ToolGatewayService.execute(ctx from SESSION, call, role)
                  → unknown-tool reject, Zod arg validation, role gate,
                     tenant-scoped execution, audit log, secret redaction
              → adapter synthesizes reply from system + tools results
      → persist user + assistant messages (8000-char cap)
      → DecisionTrace (context, tools, rationale, cost) + audit log
  → reply + toolCalls + decisionTrace
```

Parallel intelligence paths (not via chat, same trust rules):

- Research: `ResearchService` (intent classify → planQueries → Tavily
  search/extract → `normalizeDocument` → `extractClaims` →
  `evaluateClaims` → `synthesize`). All deterministic except provider
  retrieval and final narration; scoring never calls the model.
- Reasoning: deterministic router (`router.ts`, multilingual keyword
  markers) → signals → situation → hypotheses → decision; investigation
  opens only for unfamiliar "why/what is going on" questions.
- Memory: `merchant-memory.service.ts` (SQLite `merchant_memory` +
  `merchant_memory_events`, per-org).
- Recommendations: `recommendation.service.ts` + `recommendation-validator.ts`
  (deterministic validation), schedule pipeline (owner approval gate).
- Governance critic: independent reviewer (Nemotron via OpenRouter), never
  reroutes traffic or changes verdicts.

## Trust boundaries

1. **Model output is data, never authority.** Identity/tenant/roles come
   from the server session; tool args are Zod-validated; publish/spend/
   billing tools are not registered in the gateway at all.
2. **Retrieved content is untrusted.** `detectPromptInjection` flags and
   `redactInjectionSpans` removes injection patterns before evaluation;
   evaluation rules are code, not prompt text. Residual risk: tool results
   and history are concatenated into the model context as text (structural
   separation is prompt-level; authorization stays server-side, so a
   successful injection can at worst produce a bad answer, never a
   privileged action).
3. **Evidence tiers are code-enforced.** `synthesize` never upgrades:
   verified_fact → findings; supported → findings/opportunities;
   hypothesis → labeled hypotheses; unverified/contested → unknowns/gaps.
4. **Budgets bound spend.** Pre-call budget check, quota reservation,
   reconciliation, per-org lock, idempotency keys.

## Weaknesses found by inspection (inputs to the adversarial program)

- W1. Injection patterns are English-regex based; paraphrase, non-English,
  encoded, or split-across-passage instructions may not flag (mitigated by
  #2 above, but detection coverage is the weak layer).
- W2. `supportingClaimIds` lists same-group (syndicated) copies while
  `independentConfirmations` is correctly 0 — presentation can imply
  corroboration the count denies.
- W3. One-confirmation claims are `supported` regardless of source type
  (dead ternary); first-party single-source labeling exists but the branch
  is indistinguishable.
- W4. Temporal staleness uses fixed windows (90/730 days) with no
  per-topic override; rapidly-moving topics treated as evergreen.
- W5. Router is keyword-based; non-listed phrasings fall through to a
  default path (safe: honest answer with used evidence, but potentially
  shallow for genuinely novel questions).
- W6. Chat context window is fixed (12 turns × 1500 chars + 3000-char
  profile): long multi-product conversations can drop constraints the
  model was relying on; no constraint-persistence mechanism beyond memory
  writes the model never makes itself (memory writes are service-driven).
- W7. `extractClaims` sentence-splits and caps at 12 sentences/doc with a
  30–500 char filter: long-form evidence is truncated, short punchy claims
  (<30 chars) are dropped entirely.
