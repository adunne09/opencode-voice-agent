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
  --local_audio_input_device 4 \
  --local_audio_output_device 2 \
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
  --local_audio_input_device 4 \
  --local_audio_output_device 2 \
  --stream_batch_sentences 1
```
