Clone with submodules:

```
git clone --recurse-submodules git@github.com:adunne09/opencode-voice-agent.git
```

For an existing checkout:

```
git submodule update --init --recursive
```

For speaker-safe local barge-in, install SpeexDSP so the local audio streamer can cancel speaker echo before deciding whether the user interrupted:

```
brew install speexdsp
```

To debug voice-loop regressions, clear `voice-plugin.log` and `speech-to-speech.log`, run one short prompt, stop the loop, then summarize the run:

```
uv run python scripts/summarize_voice_loop.py ../speech-to-speech.log
```

The useful test prompt is: say only “Tell me a little about yourself.” If any later user transcript appears, it is speaker echo or playback tail being re-entered as STT.

```
uv run speech-to-speech \
  --mode local \
  --start_enabled \
  --device mps \
  --stt parakeet-tdt \
  --llm_backend responses-api \
  --model_name gpt-5.4-nano \
  --tts kokoro \
  --kokoro_device mps \
  --kokoro_voice bm_fable \
  --enable_live_transcription \
  --smart_turn \
  --stream_batch_sentences 1
```

```
uv run speech-to-speech \
  --mode local \
  --device mps \
  --stt parakeet-tdt \
  --llm_backend opencode \
  --model_name openai/gpt-5.5 \
  --opencode_base_url http://127.0.0.1:18768 \
  --opencode_control_port 18767 \
  --control_port 18766 \
  --tts qwen3 \
  --qwen3_tts_mlx_quantization 6bit \
  --enable_live_transcription \
  --smart_turn \
  --stream_batch_sentences 1
```
