# ClipCraft Studio

A browser-native video editor built from scratch in TypeScript using WebCodecs, Web Audio API, a deterministic Zod-validated JSON scene graph, and a Model Context Protocol (MCP) server for agentic timeline editing.

## Live Demo
- Deployed Web Studio (`apps/web`): https://clipcraft-studio-orcin.vercel.app
- All video decoding, compositing, audio scheduling, and H.264 `.mp4` export execute client-side in Chromium browsers (zero server-side FFmpeg).

## Architecture

ClipCraft Studio is organized as a Bun monorepo:

- **`packages/timeline-schema` (`@clipcraft/timeline-schema`)** — Zod v4 scene graph schema and pure deterministic reducers (`splitClip`, `rippleDelete`) with unit tests.
- **`packages/media-engine` (`@clipcraft/media-engine`)** — Client-side WebCodecs/WebAudio compositor featuring split decode paths (`getSample()` for paused scrubbing, sequential `samples()` streaming with explicit `.close()` cleanup for smooth playback), keyframe interpolation, kinetic captions, and `OffscreenCanvas` `.mp4` export.
- **`apps/web`** — Next.js 16 studio UI with a decoupled `requestAnimationFrame` render loop (`playheadRef`) throttled to avoid React re-render overhead on the live JSON scene graph inspector.
- **`apps/mcp-server` (`@clipcraft/mcp-server`)** — Local `stdio` MCP server exposing `get_timeline`, `split_clip`, `ripple_delete`, `add_kinetic_caption`, and `add_punch_zoom` so AI agents (Claude Code, Cursor, MCP Inspector) mutate the timeline deterministically.

## Run Locally (Including MCP Agent Control)

> Note: The deployed Vercel preview runs the full browser editor client-side. Because `apps/mcp-server` communicates over `stdio` and `/api/project` uses in-memory dev state, run the studio locally to test live MCP tool calls.

### 1. Run Schema Unit Tests
```bash
cd packages/timeline-schema
bun test
```

### 2. Start the Web Studio
```bash
bun install
bun --filter web dev
```
Open `http://localhost:3000` in Chrome/Edge and import a local `.mp4`.

### 3. Connect the MCP Server (Terminal 2)
```bash
cd apps/mcp-server
bunx @modelcontextprotocol/inspector bun run src/index.ts
```
Connect in the Inspector UI, open **Tools**, and invoke `add_kinetic_caption`, `add_punch_zoom`, or `ripple_delete` to watch the browser timeline update live.
