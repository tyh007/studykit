#!/bin/bash
# Gives both local W7 test accounts (docker project studykit-w5, backend on
# localhost:3001) the same AI profile and makes it the chat and summary
# default. Reads the accounts from .env.w7-test (git-ignored). The key is
# typed without echo and sent only to the local backend, which stores it
# encrypted. Ends with a one-word real chat, so a wrong model name shows.
# Run it yourself in a terminal: bash scripts/dev/set-test-ai-key.sh
set -euo pipefail
ENV_FILE="$(cd "$(dirname "$0")/../.." && pwd)/.env.w7-test"
API="http://localhost:3001/api"
# shellcheck disable=SC1090
source "$ENV_FILE"

read -r -p "Provider id (e.g. deepseek, openai, anthropic, moonshot, zhipu, dashscope, openrouter): " PROVIDER
read -r -p "Model name (e.g. deepseek-chat): " MODEL
read -r -s -p "API key (hidden): " KEY; echo

for EMAIL in "$W7_ANA_EMAIL" "$W7_BEN_EMAIL"; do
  TOKEN=$(jq -n --arg e "$EMAIL" --arg p "$W7_PASSWORD" '{email:$e,password:$p}' \
    | curl -sf "$API/auth/login" -H 'content-type: application/json' -d @- | jq -r .token)
  PROFILE=$(jq -n --arg pr "$PROVIDER" --arg m "$MODEL" --arg k "$KEY" '{name:"Test AI",provider:$pr,model:$m,apiKey:$k}' \
    | curl -s "$API/literature/ai/profiles" -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' -d @-)
  ID=$(echo "$PROFILE" | jq -r '.profile.id // empty')
  if [ -z "$ID" ]; then echo "Could not create the profile: $(echo "$PROFILE" | jq -r .error)"; exit 1; fi
  jq -n --arg id "$ID" '{chatProfileId:$id,summaryProfileId:$id}' \
    | curl -sf -X PATCH "$API/literature/ai/task-defaults" -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' -d @- >/dev/null
  # A real one-word chat, so a wrong model name shows up here (listing models does not catch it).
  TEST=$(curl -s "$API/literature/ai/chat" -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
    -d '{"messages":[{"role":"user","content":"Reply with one word: ok"}],"maxTokens":20}')
  echo "Account $(echo "$EMAIL" | cut -c1-3)…: profile set, test chat: $(echo "$TEST" | jq -c '{model: .profile.model, ok: (.message != null), error}')"
done
