# Choose models for a night

Add either setting to your Casefile config. Both are optional.

```json
{
  "model": { "provider": "google", "model": "gemini-4-neon" },
  "caseModels": {
    "sample-123": { "provider": "openai", "model": "gpt-6.1" }
  }
}
```

A case override wins over the night model. Without either setting Casefile uses
Tirion’s existing defaults. Use short plain names for the Tirion Provider profile
(or built-in provider) and base model. Casefile warns about overrides for IDs
not in the backlog. It checks their selected model before starting any such
case that arrives later.

Run `tirion auth set google` (replace `google` with your provider) to keep the
API key in Tirion’s protected credential store, not in Casefile’s config.
Casefile asks Tirion to probe the selected connection before starting the night.
Model requests can cost money on the selected account.

Casefile saves the selection when a case starts and uses it for its report title
as well. Changing the config only affects cases that haven’t started. The crew
never changes models after a refusal, and a refusal during the investigation
ends the case without a retry.
