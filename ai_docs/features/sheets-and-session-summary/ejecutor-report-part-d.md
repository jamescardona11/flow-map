# Part D: runs on the Claude login, no API key, no default dollar limit

Commit 4ea5ae7 (feat/link-session-from-app, local). Continues ejecutor-report.md.

## Checklist
- [x] D1 the run env has no ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN nor CLAUDE_CODE_OAUTH_TOKEN when a local login exists and no external route is on. Red seen: the three keys left in the env. Real check (unmocked, dummy key set, run by me): `claude auth status` with the cleaned env says claude.ai; without the fix it says api_key.
- [x] D2 no budget chosen means no limit (drain_once and the second attempt of `_update`); a chosen budget above 0 still stops. Red seen: (0, False) != (1, False) and 2 != 3.
- [x] D3 the app default budget is 0. Red seen: budgetUsd 10.

## Evidence
- Run by me: skill tests 110 OK with the API key set in the shell; vitest 136 passed; the real auth check above.
- Run by the executor, not by me: viewer-check 55 PASS (the viewer change is a one-line input title).

## Deviations
- An existing test (`..._is_given_up_at_once_...`) counted all subprocess calls. With my approval it now counts only the `-p` calls. The test file fingerprint changed once, on purpose.
- The executor added a guard: no login check when none of the three keys is in the env.
- Two lines of ai_docs/live-session-maps.md were corrected.

## Not verified
- A full real update run on the subscription (not launched: it would use quota).
- That a future `claude auth status` keeps the name "claude.ai". If it changes, the keys are kept and the API is billed again, silently.

## Decisions taken
- ~/.zshenv not touched (the person commented the key out).
- agentbridge was read, not used: it is a Node library, the drainer is Python, and the app and the skill do not import each other.
