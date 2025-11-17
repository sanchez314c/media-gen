# Media Gen - Changelog

## [0.3.0] - 2026-03-12 01:45 UTC
### Added
- `src/index.html` - Full Neo-Noir Glass Monitor UI with Generate, Projects, Settings views, About/Settings modals, segment timeline sidebar, video player, toast notifications, first-frame upload zone, segment card editor
- `src/renderer.js` - Complete UI logic with state management, segment CRUD, generation pipeline control, video playback with segment navigation, project save/load, settings persistence, IPC event wiring, toast notification system

## [0.2.0] - 2026-03-12 21:25 UTC
### Added
- `src/providers/base-provider.js` - Abstract base class with abort support, fetch helper, sleep-with-abort
- `src/providers/veo-provider.js` - Google Veo 3.1 provider (predictLongRunning + polling + download)
- `src/providers/grok-provider.js` - xAI Grok Imagine Video provider (submit + poll + download)
- `src/providers/provider-registry.js` - Map-based registry with getProvider, listProviders, getConfiguredProviders
- `src/services/ffmpeg-service.js` - extractLastFrame, stitchSegments (copy + re-encode fallback), probeVideo, generateThumbnail, checkFfmpeg
- `src/services/generation-engine.js` - EventEmitter-based multi-segment pipeline with abort, last-frame carry, prompt composition
- `src/services/project-service.js` - Save/load/list/delete projects to ~/.media-gen/projects/ as JSON
- `src/services/prompt-service.js` - 8 built-in style templates + user template CRUD via electron-store + composePrompt

## [0.1.0] - 2026-03-12 21:20 UTC
### Added
- Initial project scaffold
- Google Veo 3.1 provider with first-frame seeding and multi-segment chaining
- xAI Grok Imagine Video provider
- Cross-provider relay mode (chain segments across different providers)
- First-frame image upload for character continuity
- Multi-segment generation with automatic last-frame extraction
- FFmpeg stitching with stream-copy and re-encode fallback
- Neo-Noir Glass Monitor design system UI
- Project save/resume
- Prompt templates with base style + per-segment composition
- Built-in video player with segment navigation
- Real-time generation progress tracking
