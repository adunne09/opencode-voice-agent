# Agent Notes

## Repository Shape
- This repo is a Bun/TypeScript OpenCode TUI plugin; the plugin entrypoint is `src/index.ts` and `package.json` exports `./src/index.ts` for both `.` and `./tui`.
- Local OpenCode source is available at `~/adunne09/opencode/` when plugin API or TUI behavior needs source-level investigation.
- Local OpenCode data, including the database, lives under `~/.local/share/opencode/`.
- `speech-to-speech/` is a Git submodule, not vendored code. Commit changes inside that repo first, then stage the updated submodule pointer in this parent repo.
- Clone/setup must include submodules: `git submodule update --init --recursive` for existing checkouts.

## Plugin And Backend Contract
- The plugin launches `uv run speech-to-speech` with `cwd` set to `./speech-to-speech`; root commands do not install or run the Python package.
- Ports are part of the local contract: pipeline control is `127.0.0.1:18766`, OpenCode session control is `127.0.0.1:18767`, and the plugin's OpenCode proxy is `127.0.0.1:18768`.
- `src/index.ts` expects speech-to-speech to expose `GET/PUT /pipeline/enabled`, `GET /audio/devices`, `GET/PUT /audio/settings`, and `GET/PUT /opencode/session`.
- The OpenCode backend in the submodule lives in `speech-to-speech/src/speech_to_speech/LLM/opencode_language_model.py`; the pipeline control API is `speech-to-speech/src/speech_to_speech/pipeline/control_server.py`.
- The plugin synthesizes OpenCode SSE events at `/event` from the TUI event bus before forwarding other requests to the real OpenCode server.

## Commands
- Root TypeScript check: `bun run typecheck`.
- There is no root test, lint, or format script beyond `typecheck`; do not assume `npm test` exists.
- Submodule setup: run `uv sync --group dev` from `speech-to-speech/`.
- Submodule CI-equivalent checks from `speech-to-speech/`: `uv run ruff check src/ tests/`, `uv run ruff format --check src/ tests/`, `uv run mypy src/`, `uv run pytest tests/ -x -q`.
- Focused submodule tests use pytest paths, for example `uv run pytest tests/test_audio_devices.py tests/test_local_audio_streamer.py`.
- Full submodule pytest in CI downloads NLTK `punkt_tab` first: `uv run python -c "import nltk; nltk.download('punkt_tab')"`.

## Local Runtime Notes
- The plugin command is Mac/MPS-oriented by default (`--device mps`, Parakeet TDT STT, Kokoro TTS, OpenCode LLM backend).
- Voice toggling and settings depend on the speech-to-speech control servers being ready; port conflicts on `18766`, `18767`, or `18768` will break startup.
- Voice logs are written to `voice-plugin.log` and `speech-to-speech.log` in this repo path as configured in `src/index.ts`.
