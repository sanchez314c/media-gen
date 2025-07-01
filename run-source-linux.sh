#!/bin/bash
cd "$(dirname "$0")"

# Load API keys from BetterClaw .env if available
BETTERCLAW_ENV="/home/user/RAID/Development/Projects/portfolio/betterclaw/.env"
if [ -f "$BETTERCLAW_ENV" ]; then
    export GEMINI_API_KEY="$(grep '^GEMINI_API_KEY' "$BETTERCLAW_ENV" | cut -d= -f2 | tr -d '"')"
    export XAI_API_KEY="$(grep '^XAI_API_KEY' "$BETTERCLAW_ENV" | cut -d= -f2 | tr -d '"')"
fi

# Install deps if needed
if [ ! -d "node_modules" ]; then
    echo "Installing dependencies..."
    npm install
fi

# Launch Electron
npx electron . --no-sandbox "$@"
