import type {
  TuiDispose,
  TuiPlugin,
  TuiPluginApi,
  TuiSlotPlugin,
} from "@opencode-ai/plugin/tui";
import type { Event } from "@opencode-ai/sdk/v2";
import { createElement, setProp, type JSX } from "@opentui/solid";
import { appendFile } from "node:fs/promises";
import { createSignal, type Accessor, type Setter } from "solid-js";

const PIPELINE_CONTROL_URL = "http://127.0.0.1:18766";
const OPENCODE_CONTROL_URL = "http://127.0.0.1:18767";
const OPENCODE_PROXY_HOST = "127.0.0.1";
const OPENCODE_PROXY_PORT = 18768;
const OPENCODE_PROXY_URL = `http://${OPENCODE_PROXY_HOST}:${OPENCODE_PROXY_PORT}`;
const SESSION_POLL_MS = 500;
const SERVICE_READY_TIMEOUT_MS = 180_000;
const SERVICE_READY_POLL_MS = 500;
const LOG_FILE =
  "/Users/alexdunne/adunne09/opencode-voice-agent/voice-plugin.log";
const SPEECH_LOG_FILE =
  "/Users/alexdunne/adunne09/opencode-voice-agent/speech-to-speech.log";
const OPENCODE_SSE_EVENT_TYPES = [
  "session.error",
  "message.updated",
  "message.part.updated",
  "message.part.delta",
] as const satisfies readonly Event["type"][];

type VoiceStatus =
  | { phase: "idle" }
  | { phase: "loading" }
  | { phase: "recording" }
  | { phase: "error"; message: string };

const idleStatus: VoiceStatus = { phase: "idle" };

async function log(message: string) {
  await appendFile(LOG_FILE, `${new Date().toISOString()} ${message}\n`).catch(
    () => {},
  );
}

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

type ClientWithConfig = {
  client?: {
    getConfig?: () => { baseUrl?: string; fetch?: typeof fetch };
  };
};

function opencodeBaseUrl(api: TuiPluginApi) {
  const baseUrl = (
    api.client as unknown as ClientWithConfig
  ).client?.getConfig?.().baseUrl;
  if (!baseUrl)
    throw new Error("Could not resolve opencode server URL from TUI client");
  return baseUrl;
}

function opencodeFetch(api: TuiPluginApi) {
  return (
    (api.client as unknown as ClientWithConfig).client?.getConfig?.().fetch ??
    fetch
  );
}

function sseEvent(data: unknown) {
  return `event: message\ndata: ${JSON.stringify(data)}\n\n`;
}

function sseID() {
  return `voice_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

function startOpencodeEventStream(api: TuiPluginApi) {
  const encoder = new TextEncoder();
  const disposers: TuiDispose[] = [];
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let closed = false;

  const stream = new ReadableStream({
    start(controller) {
      const write = (event: unknown) => {
        if (closed) return;
        controller.enqueue(encoder.encode(sseEvent(event)));
      };

      write({ id: sseID(), type: "server.connected", properties: {} });
      for (const type of OPENCODE_SSE_EVENT_TYPES) {
        disposers.push(
          api.event.on(type, (event) => {
            const properties = event.properties as Record<string, unknown>;
            const part = properties.part as Record<string, unknown> | undefined;
            void log(
              `proxy SSE event type=${event.type} session=${String(properties.sessionID ?? "")} message=${String(properties.messageID ?? part?.messageID ?? "")} part=${String(properties.partID ?? part?.id ?? "")} partType=${String(part?.type ?? "")} field=${String(properties.field ?? "")}`,
            );
            write(event);
          }),
        );
      }
      heartbeat = setInterval(
        () => write({ id: sseID(), type: "server.heartbeat", properties: {} }),
        10_000,
      );
    },
    cancel() {
      closed = true;
      for (const dispose of disposers) void dispose();
      if (heartbeat) clearInterval(heartbeat);
      void log("proxy SSE disconnected");
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
      "x-content-type-options": "nosniff",
    },
  });
}

function command(api: TuiPluginApi) {
  return [
    "uv",
    "run",
    "speech-to-speech",
    "--mode",
    "local",
    "--device",
    "mps",
    "--stt",
    "parakeet-tdt",
    "--llm_backend",
    "opencode",
    "--model_name",
    "openai/gpt-5.5",
    "--opencode_base_url",
    OPENCODE_PROXY_URL,
    "--opencode_control_port",
    "18767",
    "--control_port",
    "18766",
    "--tts",
    "kokoro",
    "--kokoro_device",
    "mps",
    "--kokoro_voice",
    "bm_fable",
    "--enable_live_transcription",
    "--log_level",
    "debug",
    "--smart_turn",
    "--local_audio_input_device",
    "4",
    "--local_audio_output_device",
    "2",
    "--stream_batch_sentences",
    "1",
  ];
}

function startOpencodeProxy(api: TuiPluginApi) {
  const server = Bun.serve({
    hostname: OPENCODE_PROXY_HOST,
    port: OPENCODE_PROXY_PORT,
    fetch: async (request) => {
      const incoming = new URL(request.url);
      if (request.method === "GET" && incoming.pathname === "/event") {
        void log(
          `proxy ${request.method} ${incoming.pathname}${incoming.search} -> synthesized TUI event stream`,
        );
        return startOpencodeEventStream(api);
      }
      const target = new URL(
        incoming.pathname + incoming.search,
        opencodeBaseUrl(api),
      );
      void log(
        `proxy ${request.method} ${incoming.pathname}${incoming.search} -> ${target.toString()}`,
      );
      try {
        const response = await opencodeFetch(api)(new Request(target, request));
        void log(
          `proxy response ${request.method} ${incoming.pathname} status=${response.status} content-type=${response.headers.get("content-type") ?? ""}`,
        );
        return response;
      } catch (error) {
        void log(
          `proxy error ${request.method} ${incoming.pathname}: ${error instanceof Error ? error.stack : String(error)}`,
        );
        throw error;
      }
    },
  });
  void log(
    `started opencode proxy url=${OPENCODE_PROXY_URL} target=${opencodeBaseUrl(api)}`,
  );
  api.lifecycle.onDispose(() => server.stop(true));
}

function currentSessionID(api: TuiPluginApi) {
  if (api.route.current.name !== "session") return;
  const sessionID = api.route.current.params?.sessionID;
  return typeof sessionID === "string" ? sessionID : undefined;
}

function targetSession(api: TuiPluginApi) {
  const current = currentSessionID(api);
  if (current) return { id: current, navigate: false };
}

async function json<Value>(url: string, init?: RequestInit) {
  const response = await fetch(url, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...init?.headers,
    },
  });
  if (!response.ok)
    throw new Error(
      `${init?.method ?? "GET"} ${url} failed: ${response.status}`,
    );
  return (await response.json()) as Value;
}

async function isVoiceEnabled() {
  return (
    await json<{ enabled: boolean }>(`${PIPELINE_CONTROL_URL}/pipeline/enabled`)
  ).enabled;
}

async function setVoiceEnabled(enabled: boolean) {
  const result = await json<{ enabled: boolean }>(
    `${PIPELINE_CONTROL_URL}/pipeline/enabled`,
    {
      method: "PUT",
      body: JSON.stringify({ enabled }),
    },
  );
  await log(`pipeline enabled=${result.enabled}`);
  return result;
}

async function setOpencodeSession(sessionID: string | null) {
  const result = await json<{ session_id: string | null }>(
    `${OPENCODE_CONTROL_URL}/opencode/session`,
    {
      method: "PUT",
      body: JSON.stringify({ session_id: sessionID }),
    },
  );
  await log(`opencode session=${result.session_id ?? "cleared"}`);
}

async function maybeSpeechSessionID() {
  const result = await json<{ session_id: string | null }>(
    `${OPENCODE_CONTROL_URL}/opencode/session`,
  );
  return result.session_id;
}

async function messageCount(api: TuiPluginApi, sessionID: string) {
  const result = await api.client.session.messages(
    { sessionID },
    { throwOnError: true },
  );
  return result.data.length;
}

async function serviceReady() {
  try {
    await isVoiceEnabled();
    await json<{ session_id: string | null }>(
      `${OPENCODE_CONTROL_URL}/opencode/session`,
    );
    return true;
  } catch {
    return false;
  }
}

async function waitForServiceReady() {
  const started = Date.now();
  while (Date.now() - started < SERVICE_READY_TIMEOUT_MS) {
    if (await serviceReady()) return;
    await sleep(SERVICE_READY_POLL_MS);
  }
  throw new Error("speech-to-speech control API did not become ready");
}

function pipeToLog(stream: unknown, label: string) {
  if (!(stream instanceof ReadableStream)) return;
  void (async () => {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return;
      await appendFile(
        SPEECH_LOG_FILE,
        decoder.decode(chunk.value, { stream: true }),
      ).catch(() => {});
    }
  })().catch((error) =>
    log(
      `${label} log pipe error=${error instanceof Error ? error.message : String(error)}`,
    ),
  );
}

function startSpeechToSpeech(api: TuiPluginApi) {
  let subprocess: Bun.Subprocess | undefined;
  let exited = false;
  let starting: Promise<void> | undefined;

  const ensureStarted = async () => {
    if (await serviceReady()) return;
    if (api.lifecycle.signal.aborted)
      throw new Error("plugin disposed before speech-to-speech was ready");
    if (!starting) {
      starting = (async () => {
        if (subprocess && !exited) {
          await waitForServiceReady();
          return;
        }
        exited = false;
        const argv = command(api);
        await log(
          `starting speech-to-speech baseUrl=${OPENCODE_PROXY_URL} command=${argv.join(" ")}`,
        );
        await appendFile(
          SPEECH_LOG_FILE,
          `\n${new Date().toISOString()} starting speech-to-speech\n`,
        ).catch(() => {});
        subprocess = Bun.spawn(argv, {
          cwd: "/Users/alexdunne/adunne09/speech-to-speech",
          stdout: "pipe",
          stderr: "pipe",
          stdin: "ignore",
          env: { ...Bun.env, PYTHONUNBUFFERED: "1" },
        });
        pipeToLog(subprocess.stdout, "stdout");
        pipeToLog(subprocess.stderr, "stderr");
        void subprocess.exited.then((code) => {
          exited = true;
          void log(`speech-to-speech exited code=${code}`);
        });
        await waitForServiceReady();
        await log(`speech-to-speech ready baseUrl=${OPENCODE_PROXY_URL}`);
      })().finally(() => {
        starting = undefined;
      });
    }
    await starting;
  };

  void ensureStarted().catch((error) =>
    log(
      `start error=${error instanceof Error ? error.message : String(error)}`,
    ),
  );

  api.lifecycle.onDispose(() => {
    subprocess?.kill();
  });

  return ensureStarted;
}

function voiceIndicator(status: Accessor<VoiceStatus>): TuiSlotPlugin {
  return {
    order: 20,
    slots: {
      home_prompt_right() {
        return indicator(status);
      },
      session_prompt_right() {
        return indicator(status);
      },
    },
  };
}

function indicator(status: Accessor<VoiceStatus>) {
  if (status().phase === "loading") {
    const element = createElement("text");
    setProp(element, "fg", "#e5c07b");
    setProp(element, "content", "voice loading");
    return element as unknown as JSX.Element;
  }
  if (status().phase !== "recording") return null;
  const element = createElement("text");
  setProp(element, "fg", "#ff5f5f");
  setProp(element, "content", "REC voice");
  return element as unknown as JSX.Element;
}

async function refreshStatus(setStatus: Setter<VoiceStatus>) {
  setStatus(
    (await isVoiceEnabled().catch(() => false))
      ? { phase: "recording" }
      : idleStatus,
  );
}

const tui: TuiPlugin = async (api) => {
  startOpencodeProxy(api);
  const ensureSpeechToSpeech = startSpeechToSpeech(api);
  const [status, setStatus] = createSignal<VoiceStatus>(idleStatus);
  api.slots.register(voiceIndicator(status));
  void refreshStatus(setStatus);

  let lastSessionID: string | undefined;
  let pendingAutoNavigate:
    | { sessionID?: string; fromSessionID?: string; messageCount: number }
    | undefined;

  const maybeAutoNavigate = async () => {
    if (!pendingAutoNavigate) return;
    const routeSessionID = currentSessionID(api);
    if (
      api.route.current.name !== "home" &&
      routeSessionID !== pendingAutoNavigate.fromSessionID
    )
      return;
    if (!(await isVoiceEnabled().catch(() => false))) {
      pendingAutoNavigate = undefined;
      return;
    }
    const pendingSessionID =
      pendingAutoNavigate.sessionID ?? (await maybeSpeechSessionID());
    if (!pendingSessionID) return;
    if (
      (await messageCount(api, pendingSessionID)) <=
      pendingAutoNavigate.messageCount
    )
      return;
    const sessionID = pendingSessionID;
    pendingAutoNavigate = undefined;
    await log(`auto navigate session=${sessionID}`);
    api.route.navigate("session", { sessionID });
  };

  const syncSession = async () => {
    await maybeAutoNavigate();
    const enabled = await isVoiceEnabled().catch(() => false);
    const sessionID = currentSessionID(api);
    if (!sessionID) {
      if (lastSessionID && enabled) {
        await setOpencodeSession(null);
        pendingAutoNavigate = { messageCount: 0 };
        await log("pending auto navigate session=pending");
      }
      lastSessionID = undefined;
      return;
    }
    if (sessionID === lastSessionID) return;
    lastSessionID = sessionID;
    if (enabled && (await messageCount(api, sessionID)) === 0) {
      await setOpencodeSession(null);
      pendingAutoNavigate = { fromSessionID: sessionID, messageCount: 0 };
      await log(`pending auto navigate from blank session=${sessionID}`);
      return;
    }
    pendingAutoNavigate = undefined;
    if (enabled) await setOpencodeSession(sessionID);
  };

  const interval = setInterval(() => {
    void syncSession().catch(() => {});
  }, SESSION_POLL_MS);
  api.lifecycle.onDispose(() => clearInterval(interval));

  api.keymap.registerLayer({
    commands: [
      {
        namespace: "palette",
        name: "voice.toggle",
        title: "Toggle voice agent",
        desc: "Toggle voice agent mode",
        slashName: "voice",
        run: async () => {
          try {
            await log("voice.toggle invoked");
            setStatus({ phase: "loading" });
            await ensureSpeechToSpeech();
            const session = targetSession(api);
            if (session) {
              await log(
                `target session=${session.id} navigate=${session.navigate}`,
              );
              await setOpencodeSession(session.id);
              lastSessionID = session.id;
            }
            const enabled = await isVoiceEnabled();
            await log(`pipeline before=${enabled}`);
            const result = await setVoiceEnabled(!enabled);
            setStatus(result.enabled ? { phase: "recording" } : idleStatus);
            pendingAutoNavigate =
              result.enabled && !session ? { messageCount: 0 } : undefined;
            if (pendingAutoNavigate)
              await log("pending auto navigate session=pending");
          } catch (error) {
            setStatus({
              phase: "error",
              message: error instanceof Error ? error.message : String(error),
            });
            await log(
              `voice.toggle error=${error instanceof Error ? error.stack : String(error)}`,
            );
          }
        },
      },
    ],
  });
};

export default {
  id: "opencode-voice-plugin",
  tui,
};
