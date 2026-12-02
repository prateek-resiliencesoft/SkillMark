"use client";

import { PreparingScreen } from "@/components/session/preparing-screen";
import { ProductLogo } from "@/components/ui/product-logo";
import { BrandWordmark } from "@/components/ui/brand-wordmark";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import type { InterviewContext } from "@/hooks/use-voice";
import { assessCameraFrame, photoQualityMessage } from "@/lib/camera-photo-quality";
import { getMicTestSamplePhrase } from "@/lib/i18n";
import { isMultiLanguage, type CandidateLanguage } from "@/lib/interview-language";
import { startInterviewVad, type InterviewVad } from "@/lib/voice/silero-vad-client";
import {
  evaluateMicTest,
  MIC_TEST_CHECK,
  micTestAudioSrc,
} from "@/lib/voice/mic-test-check";
import {
  getProctoringMode,
  getStoredScreenStream,
  setCameraSkipped,
  setProctoringMode,
  setStoredScreenStream,
  subscribeScreenStream,
} from "@/lib/media-stream-store";
import { requestInterviewScreenShare } from "@/lib/screen-share-request";
import { checkScreenShareSupport, screenShareErrorHelp } from "@/lib/screen-share";
import { ScreenSharePrompt, bindScreenStreamStop } from "@/components/session/screen-share-gate";
import { cn } from "@/lib/utils";
import {
    AlertCircle,
    AudioLines,
    Calendar,
    Camera,
    CheckCircle2,
    Clock,
    Loader2,
    Mic,
    Monitor,
    RefreshCw,
    ScreenShare,
    User,
    Volume2,
} from "lucide-react";
import { collectDeviceInfo } from "@/lib/device-info";
import { formatDateTime } from "@/lib/messaging/templates";
import { mediaErrorCode } from "@/lib/preflight";
import { PreflightProvider, usePreflightReport } from "@/hooks/use-preflight-tracker";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChatInterface } from "./chat-interface";
import { IntervieweeTourOverlay } from "./interviewee-tour-overlay";
import { IntervieweeTourProvider, useIntervieweeTour } from "./interviewee-tour-provider";
import { VoiceInterface } from "./voice-interface";

interface IntervieweeOnboardingProps {
  /** Lets the voice relay use the interview org's AI key for the mic test. */
  sessionId?: string;
  interviewTitle: string;
  interviewDescription?: string | null;
  questionCount: number;
  timeLimitMinutes?: number | null;
  language?: string;
  antiCheatingEnabled?: boolean;
  voiceEnabled?: boolean;
  chatEnabled?: boolean;
  aiName?: string;
  questionTypes?: string[];
  scheduledAt?: string | null;
  expiresAt?: string | null;
  /** Invite links are single-use: closing the tab or losing connection ends the interview. */
  oneTimeLink?: boolean;
  /** Invite token used to authorize pre-interview activity events. */
  inviteToken?: string;
  /** Multi-language interviews: the language the candidate chose ("en" | "hi"). */
  candidateLanguage?: CandidateLanguage | null;
  onLanguageChange?: (language: CandidateLanguage) => void;
  onComplete: () => void;
}

/** Multi-language interviews: candidate picks the language to start in. */
function LanguageChoice({
  value,
  onChange,
}: {
  value: CandidateLanguage | null;
  onChange: (language: CandidateLanguage) => void;
}) {
  const options: Array<{ value: CandidateLanguage; label: string }> = [
    { value: "en", label: "English" },
    { value: "hi", label: "Hindi" },
  ];
  return (
    <Card className="overflow-hidden">
      <CardContent className="space-y-3 p-5">
        <div>
          <p className="font-medium">Interview language</p>
          <p className="text-sm text-muted-foreground">
            Choose the language to start in. You can switch or mix Hindi and English at any time.
          </p>
        </div>
        <div className="flex gap-2" role="radiogroup" aria-label="Interview language">
          {options.map((o) => (
            <Button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={value === o.value}
              variant={value === o.value ? "default" : "outline"}
              onClick={() => onChange(o.value)}
            >
              {o.label}
            </Button>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

type OnboardingStep = "info" | "checklist" | "howItWorks";

const STEPS = [
  { key: "info" as const, label: "Interview Info" },
  { key: "checklist" as const, label: "Checklist" },
  { key: "enter" as const, label: "Start" },
];

function WelcomeIllustration() {
  return (
    <div className="border-b border-border/60 bg-muted/40">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/images/interview-tour-welcome.webp"
        alt="A candidate taking an interview on ResilienceSoft Interview"
        width={896}
        height={504}
        className="block aspect-video max-h-[34dvh] w-full object-cover"
      />
    </div>
  );
}

export function PreviewWrapper({
  onReady,
  children,
}: {
  onReady: () => void;
  children: React.ReactNode;
}) {
  const tour = useIntervieweeTour();
  const tourDone = tour?.finished ?? false;
  const [welcomed, setWelcomed] = useState(false);
  const showWelcome = !welcomed && !tour?.active && !tourDone;
  const readyFiredRef = useRef(false);

  const fireReady = useCallback(() => {
    if (readyFiredRef.current) return;
    readyFiredRef.current = true;
    onReady();
  }, [onReady]);

  const report = usePreflightReport();

  const handleStartTour = useCallback(() => {
    setWelcomed(true);
    report("tour", "shown");
    tour?.restart();
  }, [tour, report]);

  // Skipping the tour starts the interview straight away (still marks the tour as seen).
  const handleSkipTour = useCallback(() => {
    setWelcomed(true);
    report("tour", "skipped");
    tour?.skip();
    fireReady();
  }, [tour, fireReady, report]);

  // Finishing (or skipping mid-way through) the tour also starts the interview directly.
  useEffect(() => {
    if (tourDone) fireReady();
  }, [tourDone, fireReady]);

  return (
    <div className="relative flex h-[100dvh] flex-col bg-background">
      {children}

      {showWelcome && (
        <div className="absolute inset-0 z-[9997] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-2xl">
            <WelcomeIllustration />
            <div className="space-y-2 px-6 pb-6 pt-5 text-center sm:px-8">
              <h3 className="text-xl font-semibold">Welcome to your interview</h3>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Take a quick tour of the interview screen: voice controls,
                transcript, whiteboard and more, so you know where everything is.
              </p>
              <div className="flex items-stretch gap-3 pt-3">
                <Button
                  variant="ghost"
                  size="lg"
                  className="text-muted-foreground"
                  onClick={handleSkipTour}
                >
                  Skip for now
                </Button>
                <Button className="flex-1" size="lg" onClick={handleStartTour}>
                  Take a quick tour
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function StepIndicator({ current }: { current: OnboardingStep }) {
  const stepIdxMap: Record<OnboardingStep, number> = { info: 0, checklist: 1, howItWorks: 2 };
  const currentIdx = Math.min(stepIdxMap[current], STEPS.length - 1);

  return (
    <div className="flex items-center justify-center gap-2 py-6">
      {STEPS.map((step, idx) => {
        const isComplete = idx < currentIdx;
        const isCurrent = idx === currentIdx;

        return (
          <div key={step.key} className="flex items-center gap-2">
            {idx > 0 && (
              <div
                className={cn(
                  "h-px w-12 sm:w-20",
                  isComplete ? "bg-primary" : "bg-border"
                )}
              />
            )}
            <div className="flex items-center gap-2">
              <div
                className={cn(
                  "flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold",
                  isComplete
                    ? "bg-primary text-primary-foreground"
                    : isCurrent
                      ? "bg-primary text-primary-foreground"
                      : "border border-muted-foreground/30 text-muted-foreground"
                )}
              >
                {isComplete ? (
                  <CheckCircle2 className="h-4 w-4" />
                ) : (
                  idx + 1
                )}
              </div>
              <span
                className={cn(
                  "hidden text-sm sm:inline",
                  isCurrent
                    ? "font-medium text-foreground"
                    : isComplete
                      ? "text-foreground"
                      : "text-muted-foreground"
                )}
              >
                {step.label}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function CameraCheck({
  done,
  onDone,
}: {
  done: boolean;
  onDone: () => void;
}) {
  const report = usePreflightReport();
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);

  useEffect(() => {
    if (streaming && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
    }
  }, [streaming]);

  const startCamera = useCallback(async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
      });
      streamRef.current = stream;
      setPhoto(null);
      setStreaming(true);
      void report("camera_permission", "granted");
    } catch (err) {
      const code = mediaErrorCode(err);
      void report("camera_permission", "denied");
      void report("error", "error", { code, source: "camera" });
      setError(
        code === "permission_denied"
          ? "Camera permission was denied. Allow camera access for this site, then retry."
          : code === "device_not_found"
            ? "No camera was found. Connect a camera and retry."
            : "Unable to access camera. Please check permissions.",
      );
    }
  }, [report]);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setStreaming(false);
  }, []);

  const capture = useCallback(async () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || capturing) return;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const quality = assessCameraFrame(image.data);
    if (!quality.ok) {
      setError(photoQualityMessage(quality.reason));
      return;
    }
    setCapturing(true);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    stopCamera();
    setPhoto(dataUrl);
    setCameraSkipped(false);
    setError(null);
    await report("photo_captured", "done");
    setCapturing(false);
    onDone();
  }, [capturing, stopCamera, onDone, report]);

  const retake = useCallback(() => {
    setPhoto(null);
    setError(null);
    void startCamera();
  }, [startCamera]);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <Card className="overflow-hidden">
      <CardContent className="flex flex-col gap-5 p-5 sm:flex-row sm:items-start">
        <div className="flex flex-col items-center gap-2">
          <div className="relative h-36 w-44 overflow-hidden rounded-lg border-2 border-dashed border-muted-foreground/20 bg-muted/50">
            {photo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={photo}
                alt="Captured photo"
                className="h-full w-full object-cover"
              />
            ) : streaming ? (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="h-full w-full scale-x-[-1] object-cover"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-2">
                <User className="h-10 w-10 text-muted-foreground/30" />
                <span className="text-[11px] text-muted-foreground/50">
                  Keep your eyes on the camera
                </span>
              </div>
            )}
          </div>
          {!photo && !streaming && !done && (
            <Button size="sm" onClick={() => void startCamera()} className="w-full">
              <Camera className="mr-1.5 h-3.5 w-3.5" />
              Start Collecting
            </Button>
          )}
          {streaming && (
            <Button size="sm" onClick={() => void capture()} className="w-full" disabled={capturing}>
              {capturing ? "Saving…" : "Capture"}
            </Button>
          )}
          {photo && (
            <Button size="sm" variant="outline" onClick={retake} className="w-full">
              <RefreshCw className="mr-1 h-3 w-3" />
              Retake
            </Button>
          )}
        </div>

        <div className="flex-1 space-y-2">
          <p className="text-sm font-medium">
            Capture a clear face photo. Do not cover the camera or submit a black
            image — this step is required and cannot be skipped.
          </p>
          <p className="text-xs text-muted-foreground">
            Allow camera access when the browser asks, face the lens in good light,
            then capture.
          </p>
          {error && (
            <div className="flex items-center gap-1.5 rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
              <button type="button" className="ml-auto font-medium underline" onClick={() => void startCamera()}>
                Retry
              </button>
            </div>
          )}
          {!error && !photo && !streaming && !done && (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              Camera photo is required for this interview. There is no skip option.
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center self-start pt-0.5">
          {done ? (
            <span className="flex items-center gap-1.5 text-sm font-medium text-secondary-600 dark:text-secondary-400">
              <CheckCircle2 className="h-4 w-4" />
              Collect photo
            </span>
          ) : (
            <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <div className="h-4 w-4 rounded-full border-2" />
              Collect photo
            </span>
          )}
        </div>
      </CardContent>
      <canvas ref={canvasRef} className="hidden" />
    </Card>
  );
}

type MicPhase =
  | "idle"
  | "requesting"
  | "playing"
  | "listening"
  | "playback"
  | "analyzing"
  | "confirm";

const OUTPUT_SUSPENDED = "audio output suspended";

/**
 * Play a clip through an already-running AudioContext: the whole file is
 * fetched and decoded first, then started after a short silent lead-in, so a
 * waking speaker or Bluetooth headset can't swallow the first words.
 */
async function playClipWebAudio(ctx: AudioContext, src: string, cancelled: () => boolean): Promise<void> {
  const res = await fetch(src);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${src}`);
  const buffer = await ctx.decodeAudioData(await res.arrayBuffer());
  if (ctx.state !== "running") {
    await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 1_000))]);
    if ((ctx.state as AudioContextState) !== "running") throw new Error(OUTPUT_SUSPENDED);
  }
  if (cancelled()) return;
  await new Promise<void>((resolve) => {
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(ctx.destination);
    const leadIn = MIC_TEST_CHECK.playbackLeadInSec;
    const timer = setTimeout(() => resolve(), (leadIn + buffer.duration) * 1000 + 1_500);
    node.onended = () => {
      clearTimeout(timer);
      resolve();
    };
    node.start(ctx.currentTime + leadIn);
  });
}

/** Fallback: <audio>, started only once it can play through, after the same lead-in. */
function playClipElement(src: string, audioRef: { current: HTMLAudioElement | null }): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const audio = new Audio();
    audio.preload = "auto";
    audio.playbackRate = 1;
    audio.defaultPlaybackRate = 1;
    audio.volume = 1;
    audioRef.current = audio;
    let started = false;
    let settled = false;
    const finish = (err?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(loadTimer);
      audio.oncanplaythrough = null;
      audio.onended = null;
      audio.onerror = null;
      audio.onpause = null;
      if (err) reject(err);
      else resolve();
    };
    const start = () => {
      if (started) return;
      started = true;
      setTimeout(() => {
        if (audioRef.current !== audio) return finish(); // stopped meanwhile
        const p = audio.play();
        if (p && typeof p.then === "function") p.catch((err) => finish(err ?? new Error("play failed")));
      }, MIC_TEST_CHECK.playbackLeadInSec * 1000);
    };
    audio.oncanplaythrough = start;
    audio.onended = () => finish();
    audio.onpause = () => {
      if (!audio.ended) finish(); // Stop pressed
    };
    audio.onerror = () => finish(new Error(`Failed to play ${src}`));
    const loadTimer = setTimeout(start, 5_000);
    audio.src = src;
    audio.load();
  });
}

function describeMicError(err: unknown): string {
  const name = (err as { name?: string })?.name;
  if (name === "NotAllowedError" || name === "SecurityError")
    return "Microphone permission was denied. Allow microphone access for this site (lock icon in the address bar), then retry.";
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return "No microphone was found. Connect a microphone and retry.";
  if (name === "NotReadableError")
    return "Your microphone is in use by another app. Close it and retry.";
  return "Unable to access microphone. Please check permissions and retry.";
}

function MicCheck({
  done,
  onDone,
  language,
  sessionId,
}: {
  done: boolean;
  onDone: () => void;
  language?: string;
  sessionId?: string;
}) {
  const [phase, setPhase] = useState<MicPhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [level, setLevel] = useState(0);
  const [speechProgress, setSpeechProgress] = useState(0);
  const [speakerOk, setSpeakerOk] = useState(false);
  const [failMessage, setFailMessage] = useState<string | null>(null);
  const report = usePreflightReport();

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const vadRef = useRef<InterviewVad | null>(null);
  const recordChunksRef = useRef<Float32Array[]>([]);
  const recordSamplesRef = useRef(0);
  const speechMsRef = useRef(0);
  const speechRmsSumRef = useRef(0);
  const speechFramesRef = useRef(0);
  const noiseRmsSumRef = useRef(0);
  const noiseFramesRef = useRef(0);
  const peakRef = useRef(0);
  const vadSpeakingRef = useRef(false);
  const finishedRef = useRef(false);
  /** True only after the prompt ended: frames before that are not counted. */
  const countingRef = useRef(false);
  const listenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Bumped on every start / stop so a cancelled run never continues. */
  const runIdRef = useRef(0);

  const phaseRef = useRef<MicPhase>("idle");
  phaseRef.current = phase;

  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const languageRef = useRef(language);
  languageRef.current = language;
  const samplePhrase = getMicTestSamplePhrase(language);

  const stopMicCapture = useCallback(() => {
    countingRef.current = false;
    if (listenTimerRef.current) {
      clearTimeout(listenTimerRef.current);
      listenTimerRef.current = null;
    }
    const vad = vadRef.current;
    vadRef.current = null;
    if (vad) {
      void vad.pause().catch(() => {});
      void vad.destroy().catch(() => {});
    }
    if (micCtxRef.current) {
      micCtxRef.current.close().catch(() => {});
      micCtxRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    setLevel(0);
  }, []);

  const stopSpeaker = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  }, []);

  const stopAll = useCallback(() => {
    runIdRef.current += 1;
    stopSpeaker();
    stopMicCapture();
  }, [stopMicCapture, stopSpeaker]);

  const playRecordingPreview = useCallback(async () => {
    const chunks = recordChunksRef.current;
    if (!chunks.length) return;
    try {
      const total = recordSamplesRef.current;
      const merged = new Float32Array(total);
      let off = 0;
      for (const c of chunks) {
        merged.set(c, off);
        off += c.length;
      }
      // Cap preview ~4s
      const max = 16_000 * 4;
      const slice = merged.length > max ? merged.subarray(0, max) : merged;
      const ctx = new AudioContext({ sampleRate: 16_000 });
      audioCtxRef.current = ctx;
      if (ctx.state === "suspended") await ctx.resume().catch(() => {});
      const buf = ctx.createBuffer(1, slice.length, 16_000);
      buf.copyToChannel(slice, 0);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      setPhase("playback");
      await new Promise<void>((resolve) => {
        src.onended = () => resolve();
        src.start();
        setTimeout(resolve, (slice.length / 16_000) * 1000 + 200);
      });
      await ctx.close().catch(() => {});
      audioCtxRef.current = null;
    } catch {
      /* preview is optional */
    }
  }, []);

  const passTest = useCallback(async () => {
    setFailMessage(null);
    setError(null);
    stopMicCapture();
    await playRecordingPreview();
    setPhase("idle");
    await report("mic_check", "passed");
    onDoneRef.current();
  }, [playRecordingPreview, stopMicCapture, report]);

  const failTest = useCallback(
    (message: string) => {
      stopMicCapture();
      setFailMessage(message);
      setError(null);
      setPhase("confirm");
      void report("mic_check", "failed", { message });
    },
    [stopMicCapture, report],
  );

  /**
   * Open the mic and start reading levels right away (before the prompt plays),
   * so speech is caught the moment the prompt ends. Resolves once audio frames
   * are flowing. Silero VAD loads in the background; energy detection covers
   * the gap until it is ready.
   */
  const openMic = useCallback(async (runId: number) => {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        sampleRate: 16000,
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    if (runIdRef.current !== runId) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    micStreamRef.current = stream;

    const ctx = new AudioContext({ sampleRate: 16000 });
    micCtxRef.current = ctx;
    if (ctx.state === "suspended") await ctx.resume().catch(() => {});

    void startInterviewVad({
      getStream: async () => micStreamRef.current ?? stream,
      onSpeechStart: () => {
        vadSpeakingRef.current = true;
      },
      onSpeechEnd: () => {
        vadSpeakingRef.current = false;
      },
      // Follow each frame's probability so a misfire (e.g. the prompt's echo)
      // can't leave "speaking" stuck on.
      onSpeechProb: (p) => {
        vadSpeakingRef.current = p >= 0.5;
      },
    }).then((vad) => {
      if (!vad) return;
      if (runIdRef.current === runId && micStreamRef.current === stream) vadRef.current = vad;
      else {
        void vad.pause().catch(() => {});
        void vad.destroy().catch(() => {});
      }
    });

    // 1024-sample frames (64 ms) so the level bar and the speech count react fast.
    const workletCode = `
      class MicProcessor extends AudioWorkletProcessor {
        constructor() { super(); this._buf = new Float32Array(1024); this._pos = 0; }
        process(inputs) {
          const ch = inputs[0]?.[0];
          if (!ch) return true;
          for (let i = 0; i < ch.length; i++) {
            this._buf[this._pos++] = ch[i];
            if (this._pos >= 1024) {
              this.port.postMessage(this._buf);
              this._buf = new Float32Array(1024);
              this._pos = 0;
            }
          }
          return true;
        }
      }
      registerProcessor('mic-processor', MicProcessor);
    `;
    const source = ctx.createMediaStreamSource(stream);
    let firstFrame: () => void = () => {};
    const flowing = new Promise<void>((resolve) => {
      firstFrame = resolve;
    });
    const onChunk = (input: Float32Array) => {
      firstFrame();
      let sum = 0;
      let peak = 0;
      for (let i = 0; i < input.length; i++) {
        const v = input[i];
        sum += v * v;
        const a = Math.abs(v);
        if (a > peak) peak = a;
      }
      const rms = Math.sqrt(sum / input.length);
      setLevel(Math.min(1, rms * 8));
      // Only count after the prompt has finished (never the prompt's echo).
      if (!countingRef.current || finishedRef.current) return;
      if (rms > peakRef.current) peakRef.current = rms;

      // Keep a short recording for optional playback (max ~5s).
      if (recordSamplesRef.current < 16_000 * 5) {
        recordChunksRef.current.push(new Float32Array(input));
        recordSamplesRef.current += input.length;
      }

      const frameMs = (input.length / ctx.sampleRate) * 1000;
      const isSpeech = vadSpeakingRef.current || rms >= MIC_TEST_CHECK.minSpeechRms;
      if (isSpeech) {
        speechMsRef.current += frameMs;
        speechRmsSumRef.current += rms;
        speechFramesRef.current += 1;
        setSpeechProgress(Math.min(1, speechMsRef.current / MIC_TEST_CHECK.minSpeechMs));
      } else {
        noiseRmsSumRef.current += rms;
        noiseFramesRef.current += 1;
      }
      if (speechMsRef.current >= MIC_TEST_CHECK.minSpeechMs) finishListeningRef.current(false);
    };
    // AudioWorklet from an inline Blob URL; if the browser can't load it, use
    // a ScriptProcessor so the mic test still works.
    try {
      if (!ctx.audioWorklet) throw new Error("AudioWorklet not supported");
      const blob = new Blob([workletCode], { type: "application/javascript" });
      const workletUrl = URL.createObjectURL(blob);
      try {
        await ctx.audioWorklet.addModule(workletUrl);
      } finally {
        URL.revokeObjectURL(workletUrl);
      }
      const worklet = new AudioWorkletNode(ctx, "mic-processor");
      source.connect(worklet);
      // Do not connect to destination (avoids feedback / echo into speakers).
      worklet.port.onmessage = (e) => onChunk(e.data as Float32Array);
    } catch {
      const sp = ctx.createScriptProcessor(1024, 1, 1);
      source.connect(sp);
      // Chrome needs the node connected to run; output is silent (zeros).
      sp.connect(ctx.destination);
      sp.onaudioprocess = (ev) => {
        ev.outputBuffer.getChannelData(0).fill(0);
        onChunk(new Float32Array(ev.inputBuffer.getChannelData(0)));
      };
    }
    // Mic is "ready" once frames arrive (bounded wait; some devices start slowly).
    await Promise.race([flowing, new Promise((r) => setTimeout(r, 2_000))]);
  }, []);

  /** Decide with what was heard so far (on enough speech, or at the timeout). */
  const finishListening = useCallback(
    (final: boolean) => {
      if (finishedRef.current || !countingRef.current) return;
      finishedRef.current = true;
      countingRef.current = false;
      if (listenTimerRef.current) {
        clearTimeout(listenTimerRef.current);
        listenTimerRef.current = null;
      }
      const meanSpeech =
        speechFramesRef.current > 0 ? speechRmsSumRef.current / speechFramesRef.current : 0;
      const noiseFloor =
        noiseFramesRef.current > 0 ? noiseRmsSumRef.current / noiseFramesRef.current : undefined;
      const verdict = evaluateMicTest(
        {
          speechMs: speechMsRef.current,
          peakRms: peakRef.current,
          meanSpeechRms: meanSpeech,
          noiseFloorRms: noiseFloor,
        },
        { final },
      );
      setPhase("analyzing");
      if (verdict.pass) void passTest();
      else failTest(verdict.message);
    },
    [failTest, passTest],
  );
  const finishListeningRef = useRef(finishListening);
  finishListeningRef.current = finishListening;

  /** Prompt finished: count speech from this moment (mic is already open). */
  const beginListening = useCallback(() => {
    finishedRef.current = false;
    speechMsRef.current = 0;
    speechRmsSumRef.current = 0;
    speechFramesRef.current = 0;
    noiseRmsSumRef.current = 0;
    noiseFramesRef.current = 0;
    peakRef.current = 0;
    vadSpeakingRef.current = false; // drop any state left from the prompt audio
    recordChunksRef.current = [];
    recordSamplesRef.current = 0;
    setSpeechProgress(0);
    setFailMessage(null);
    countingRef.current = true;
    setPhase("listening");
    listenTimerRef.current = setTimeout(
      () => finishListeningRef.current(true),
      MIC_TEST_CHECK.listenTimeoutMs,
    );
  }, []);

  /**
   * Click → open the mic → play the prompt (fully loaded, after a short silent
   * lead-in on an already-running output) → listen.
   */
  const playSpeakerClip = useCallback(async () => {
    stopAll();
    const runId = ++runIdRef.current;
    setError(null);
    setFailMessage(null);
    setLevel(0);
    setSpeechProgress(0);

    // Create and resume the output context inside the click, so the browser
    // allows playback and the speaker / headset is awake before the prompt.
    let outCtx: AudioContext | null = null;
    try {
      outCtx = new AudioContext();
      audioCtxRef.current = outCtx;
      void outCtx.resume().catch(() => {});
    } catch {
      outCtx = null;
    }
    setPhase("requesting");

    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("unsupported");
      await openMic(runId);
      if (runIdRef.current !== runId) return;
      report("mic_permission", "granted");
    } catch (err) {
      if (runIdRef.current !== runId) return;
      const code = mediaErrorCode(err);
      report("mic_permission", "denied");
      report("error", "error", { code, source: "microphone" });
      setError(describeMicError(err));
      stopAll();
      setPhase("idle");
      return;
    }

    // Mobile browsers can suspend the output context while the mic permission
    // sheet is open — resume it right before playing the speaker prompt.
    if (outCtx && outCtx.state === "suspended") {
      await outCtx.resume().catch(() => {});
    }

    setPhase("playing");
    const lang = languageRef.current || "en";
    const sources = [micTestAudioSrc(lang, "mp3"), micTestAudioSrc(lang, "wav")];
    if (lang.toLowerCase().slice(0, 2) !== "en") sources.push(micTestAudioSrc("en", "mp3"), micTestAudioSrc("en", "wav"));

    let played = false;
    for (const src of sources) {
      if (runIdRef.current !== runId) return;
      try {
        if (outCtx) await playClipWebAudio(outCtx, src, () => runIdRef.current !== runId);
        else await playClipElement(src, audioRef);
        played = true;
        break;
      } catch (err) {
        if (runIdRef.current !== runId) return;
        // File missing or undecodable: try the next one. Output blocked: same clip via <audio>.
        if (!(err instanceof Error && err.message === OUTPUT_SUSPENDED)) continue;
        try {
          await playClipElement(src, audioRef);
          played = true;
          break;
        } catch {
          /* try the next file */
        }
      }
    }
    if (runIdRef.current !== runId) return;
    stopSpeaker();
    if (!played) {
      report("error", "error", { code: "speaker_failed", source: "speaker" });
      setError("Could not play the speaker test. Check your speakers or volume, then retry.");
      stopMicCapture();
      setPhase("idle");
      return;
    }
    setSpeakerOk(true);
    report("speaker_test", "played");
    beginListening();
  }, [beginListening, openMic, report, stopAll, stopMicCapture, stopSpeaker]);

  useEffect(() => {
    return () => {
      stopAll();
    };
  }, [stopAll]);

  // Unused sessionId kept for API parity with callers / future ASR.
  void sessionId;

  const isBusy =
    phase === "requesting" ||
    phase === "playing" ||
    phase === "listening" ||
    phase === "playback" ||
    phase === "analyzing";

  const MIC_BAR_WEIGHTS = [0.4, 0.7, 0.95, 0.8, 1.15, 0.8, 0.95, 0.7, 0.4];
  const SPEAKER_BAR_HEIGHTS = [6, 12, 16, 10, 18, 14, 8, 16, 12, 6];
  const isHearingVoice = phase === "listening" && level > 0.06;
  const step1Done =
    done ||
    speakerOk ||
    phase === "listening" ||
    phase === "analyzing" ||
    phase === "playback";

  return (
    <Card className="overflow-hidden">
      <CardContent className="flex flex-col gap-5 p-5 sm:flex-row sm:items-start">
        <div className="flex flex-col items-center gap-2.5 sm:w-44 sm:shrink-0">
          <div
            className={cn(
              "relative flex h-36 w-full max-w-[220px] flex-col items-center justify-center gap-2 overflow-hidden rounded-xl border-2 transition-colors sm:w-44",
              phase === "listening"
                ? "border-primary bg-primary/5"
                : done
                  ? "border-emerald-500/40 bg-emerald-500/5"
                  : "border-dashed border-muted-foreground/20 bg-muted/50",
            )}
          >
            {phase === "requesting" ? (
              <>
                <Loader2 className="h-9 w-9 animate-spin text-primary" />
                <span className="text-[11px] font-medium text-muted-foreground">
                  Starting mic...
                </span>
              </>
            ) : phase === "playing" ? (
              <>
                <Volume2 className="h-9 w-9 animate-pulse text-primary" />
                <div className="flex h-5 w-28 items-end justify-center gap-1">
                  {SPEAKER_BAR_HEIGHTS.map((h, i) => (
                    <div
                      key={i}
                      className="w-1.5 animate-pulse rounded-full bg-primary"
                      style={{
                        height: `${h}px`,
                        animationDelay: `${i * 75}ms`,
                      }}
                    />
                  ))}
                </div>
                <span className="text-[11px] font-medium text-primary">
                  Listen to prompt...
                </span>
              </>
            ) : phase === "listening" ? (
              <>
                <div className="relative flex h-12 w-12 items-center justify-center">
                  <span
                    className="absolute inset-0 rounded-full bg-primary/25 transition-transform duration-75"
                    style={{
                      transform: `scale(${1 + level * 0.75})`,
                      opacity: 0.35 + level * 0.65,
                    }}
                  />
                  <span className="relative flex h-10 w-10 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm">
                    <Mic className="h-5 w-5" />
                  </span>
                </div>
                {/* Live reactive mic waveform bars driven directly by mic level */}
                <div
                  className="flex h-6 w-32 items-end justify-center gap-1"
                  aria-label="Live microphone input"
                >
                  {MIC_BAR_WEIGHTS.map((w, i) => {
                    const barHeight = Math.max(
                      4,
                      Math.min(24, Math.round(4 + level * 22 * w)),
                    );
                    return (
                      <div
                        key={i}
                        className={cn(
                          "w-1.5 rounded-full transition-[height,background-color] duration-75",
                          isHearingVoice ? "bg-primary" : "bg-primary/40",
                        )}
                        style={{ height: `${barHeight}px` }}
                      />
                    );
                  })}
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-destructive" />
                  <span className="text-[11px] font-semibold text-primary">
                    {isHearingVoice ? "Hearing you..." : "Listening — speak now"}
                  </span>
                </div>
              </>
            ) : phase === "playback" || phase === "analyzing" ? (
              <>
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
                <span className="text-[11px] font-medium text-muted-foreground">
                  {phase === "playback" ? "Playing back..." : "Verifying voice..."}
                </span>
              </>
            ) : done ? (
              <>
                <CheckCircle2 className="h-9 w-9 text-emerald-500" />
                <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                  Mic working
                </span>
              </>
            ) : (
              <AudioLines
                className={cn(
                  "h-10 w-10 transition-colors",
                  isBusy ? "text-primary" : "text-muted-foreground/30",
                )}
              />
            )}
          </div>

          {phase === "idle" && !done && (
            <Button size="sm" onClick={() => void playSpeakerClip()} className="w-full max-w-[220px] sm:w-full">
              Test speaker &amp; mic
            </Button>
          )}
          {phase === "requesting" && (
            <Button size="sm" variant="outline" disabled className="w-full max-w-[220px] sm:w-full">
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              Opening mic...
            </Button>
          )}
          {phase === "playing" && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                stopAll();
                setPhase("idle");
              }}
              className="w-full max-w-[220px] sm:w-full"
            >
              Stop
            </Button>
          )}
          {phase === "listening" && (
            <Button size="sm" variant="outline" onClick={() => void playSpeakerClip()} className="w-full max-w-[220px] sm:w-full">
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              Start over
            </Button>
          )}
          {(phase === "analyzing" || phase === "playback") && (
            <Button size="sm" variant="outline" disabled className="w-full max-w-[220px] sm:w-full">
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              {phase === "playback" ? "Playing back..." : "Checking..."}
            </Button>
          )}
          {phase === "confirm" && !done && (
            <Button size="sm" onClick={() => void playSpeakerClip()} className="w-full max-w-[220px] sm:w-full">
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              Retry
            </Button>
          )}
        </div>

        <div className="flex-1 space-y-3">
          <div>
            <p className="text-sm font-medium">
              Test your speaker and microphone. This check is required and cannot
              be skipped.
            </p>
            {/* Clear 2-step flow indicator */}
            {!done && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium",
                    phase === "playing"
                      ? "bg-primary text-primary-foreground"
                      : step1Done
                        ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                        : "bg-muted text-muted-foreground",
                  )}
                >
                  {step1Done ? "✓" : "1."} Listen to prompt
                </span>
                <span className="text-muted-foreground">→</span>
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium",
                    phase === "listening"
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  2. Say the phrase
                </span>
              </div>
            )}
          </div>

          {phase === "listening" ? (
            <div className="space-y-2 rounded-lg border border-primary/40 bg-primary/10 p-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                <span className="h-2 w-2 animate-pulse rounded-full bg-destructive" />
                Speak now — say this out loud:
              </div>
              <p className="text-sm font-semibold leading-snug text-foreground">
                &ldquo;{samplePhrase}&rdquo;
              </p>
              <div className="space-y-1 pt-0.5">
                <div
                  className="h-1.5 w-full overflow-hidden rounded-full bg-primary/20"
                  aria-label="Voice capture progress"
                >
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-100"
                    style={{ width: `${Math.round(speechProgress * 100)}%` }}
                  />
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {isHearingVoice
                    ? "We hear you! Keep speaking until the bar fills."
                    : "Speak clearly into your microphone — the bars will move as you talk."}
                </p>
              </div>
            </div>
          ) : phase === "playing" ? (
            <div className="space-y-1 rounded-lg border border-border bg-muted/40 p-3">
              <p className="text-xs font-medium text-foreground">
                Listen to the short voice prompt first...
              </p>
              <p className="text-xs text-muted-foreground">
                When it finishes, you will be asked to say:{" "}
                <span className="font-medium text-foreground">
                  &ldquo;{samplePhrase}&rdquo;
                </span>
              </p>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              {phase === "idle" && !done && (
                <>
                  Tap &quot;Test speaker &amp; mic&quot; to hear a short prompt,
                  then say:{" "}
                  <span className="font-medium text-foreground">
                    &ldquo;{samplePhrase}&rdquo;
                  </span>
                </>
              )}
              {phase === "requesting" &&
                "Allow microphone access if prompted. Getting your mic ready..."}
              {phase === "playback" &&
                "Playing back what we captured from your mic..."}
              {phase === "analyzing" && "Checking your voice..."}
              {phase === "confirm" &&
                !done &&
                (failMessage || "We couldn't hear you clearly. Please retry.")}
              {done &&
                "Audio test passed. Your speaker and microphone are working."}
            </p>
          )}
          {error && (
            <div className="flex items-center gap-1.5 rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
              <button
                type="button"
                className="ml-auto font-medium underline"
                onClick={() => void playSpeakerClip()}
              >
                Retry
              </button>
            </div>
          )}
          {!error && phase === "idle" && !done && (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              Microphone test is required for this interview. There is no skip option.
            </p>
          )}
          {speakerOk && !done && phase === "listening" && (
            <p className="text-[11px] text-muted-foreground">Speaker clip played.</p>
          )}
        </div>

        <div className="flex shrink-0 items-center self-start pt-0.5">
          {done ? (
            <span className="flex items-center gap-1.5 text-sm font-medium text-secondary-600 dark:text-secondary-400">
              <CheckCircle2 className="h-4 w-4" />
              Microphone
            </span>
          ) : (
            <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <div className="h-4 w-4 rounded-full border-2" />
              Microphone
            </span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function ScreenCheck({
  done,
  onDone,
  onLost,
}: {
  done: boolean;
  onDone: () => void;
  onLost?: () => void;
}) {
  const report = usePreflightReport();
  const [errorKind, setErrorKind] = useState<"denied" | "not_entire" | "unsupported" | "failed" | null>(null);
  const [thumbnail, setThumbnail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [isSupported, setIsSupported] = useState(true);
  const [mobileProctorFallback, setMobileProctorFallback] = useState(false);
  const [fallbackRecorded, setFallbackRecorded] = useState(false);
  const [fallbackSaveError, setFallbackSaveError] = useState(false);
  const onDoneRef = useRef(onDone);
  const onLostRef = useRef(onLost);
  useEffect(() => { onDoneRef.current = onDone; }, [onDone]);
  useEffect(() => { onLostRef.current = onLost; }, [onLost]);

  const captureThumbnail = useCallback(async (stream: MediaStream) => {
    const videoEl = document.createElement("video");
    videoEl.srcObject = stream;
    videoEl.muted = true;
    videoEl.playsInline = true;
    await videoEl.play().catch(() => {});
    await new Promise((r) => setTimeout(r, 300));
    const canvas = document.createElement("canvas");
    canvas.width = videoEl.videoWidth;
    canvas.height = videoEl.videoHeight;
    canvas.getContext("2d")?.drawImage(videoEl, 0, 0);
    if (canvas.width > 0 && canvas.height > 0) setThumbnail(canvas.toDataURL("image/jpeg", 0.7));
    videoEl.srcObject = null;
  }, []);

  useEffect(() => {
    const supported = checkScreenShareSupport();
    setIsSupported(supported);
    if (!supported) {
      setProctoringMode("MOBILE_BROWSER_PROCTOR");
      setMobileProctorFallback(true);
    } else if (getProctoringMode() === "MOBILE_BROWSER_PROCTOR") {
      setMobileProctorFallback(true);
    }
  }, []);

  const recordMobileProctorMode = useCallback(async () => {
    setFallbackSaveError(false);
    setProctoringMode("MOBILE_BROWSER_PROCTOR");
    const saved = await report("screen_share", "skipped", {
      reason: "unsupported",
      proctoringMode: "MOBILE_BROWSER_PROCTOR",
    });
    if (saved) {
      setFallbackRecorded(true);
      onDoneRef.current();
    } else {
      setFallbackSaveError(true);
    }
  }, [report]);

  useEffect(() => {
    if (!mobileProctorFallback || done || fallbackRecorded) return;
    void recordMobileProctorMode();
  }, [mobileProctorFallback, done, fallbackRecorded, recordMobileProctorMode]);

  useEffect(() => {
    return subscribeScreenStream(() => {
      if (!getStoredScreenStream()) {
        setThumbnail(null);
        onLostRef.current?.();
      }
    });
  }, []);

  // Re-sync if an entire-screen share is already live (e.g. returning via "Back to device checks").
  useEffect(() => {
    if (done) return;
    const existing = getStoredScreenStream();
    if (!existing) return;
    let cancelled = false;
    void (async () => {
      bindScreenStreamStop(existing, () => {
        void report("screen_share", "stopped");
      });
      await captureThumbnail(existing);
      const saved = await report("screen_share", "started");
      if (!cancelled && saved && getStoredScreenStream() === existing) {
        onDoneRef.current();
      } else if (!cancelled && !saved) {
        setErrorKind("failed");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [done, captureThumbnail, report]);

  const requestShare = useCallback(async () => {
    setBusy(true);
    setErrorKind(null);
    // If Chrome is already sharing from an earlier attempt and only the server
    // report failed, re-sync without forcing a second screen-share picker.
    const existing = getStoredScreenStream();
    if (errorKind === "failed" && existing) {
      bindScreenStreamStop(existing, () => {
        void report("screen_share", "stopped");
      });
      const saved = await report("screen_share", "started");
      setBusy(false);
      if (!saved) {
        setErrorKind("failed");
        return;
      }
      onDone();
      return;
    }

    const result = await requestInterviewScreenShare();
    if (!result.ok) {
      setBusy(false);
      if (result.kind === "mobile_fallback") {
        setProctoringMode("MOBILE_BROWSER_PROCTOR");
        setMobileProctorFallback(true);
        return;
      }
      setErrorKind(result.kind);
      if (result.kind === "denied" || result.kind === "failed") {
        void report("screen_share", "denied");
        void report("error", "error", { code: result.kind, source: "screen" });
      } else if (result.kind === "unsupported") {
        void report("error", "error", { code: "unsupported", source: "screen" });
      }
      return;
    }

    const stream = result.stream;
    setProctoringMode("FULL_SCREEN_SHARE");
    const prev = getStoredScreenStream();
    await captureThumbnail(stream);
    setStoredScreenStream(stream);
    if (prev && prev !== stream) prev.getTracks().forEach((t) => t.stop());
    bindScreenStreamStop(stream, () => {
      void report("screen_share", "stopped");
    });
    // Await so /api/session/start can see screen_share/started (avoids race → "Could not start").
    const saved = await report("screen_share", "started", { proctoringMode: "FULL_SCREEN_SHARE" });
    setBusy(false);
    if (!saved) {
      setErrorKind("failed");
      return;
    }
    onDone();
  }, [errorKind, captureThumbnail, onDone, report]);

  if (mobileProctorFallback || !isSupported) {
    return (
      <Card className="overflow-hidden">
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:p-5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400">
            <CheckCircle2 className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">Mobile Browser Mode (Tab/Focus Proctoring Active)</p>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-3 w-3" />
                {done ? "Ready" : "Activating…"}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              Screen sharing is not available on this mobile browser. Strict browser-level proctoring (tab/app switch,
              focus loss, split-screen, camera pause, and clipboard lock) will run automatically during the interview.
            </p>
            {fallbackSaveError && (
              <div className="pt-1">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-10 w-full sm:h-9 sm:w-auto"
                  onClick={() => void recordMobileProctorMode()}
                >
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                  Retry setup
                </Button>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    );
  }

  if (errorKind === "unsupported") {
    return <ScreenSharePrompt forceUnsupported />;
  }

  return (
    <Card className="overflow-hidden">
      <CardContent className="flex flex-col gap-5 p-5 sm:flex-row sm:items-start">
        <div className="flex flex-col items-center gap-2">
          <div className="relative flex h-36 w-44 items-center justify-center overflow-hidden rounded-lg border-2 border-dashed border-muted-foreground/20 bg-muted/50">
            {thumbnail ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={thumbnail}
                alt="Screen capture preview"
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex flex-col items-center gap-2">
                <ScreenShare className="h-10 w-10 text-muted-foreground/30" />
                <span className="text-[11px] text-muted-foreground/50">
                  Entire screen
                </span>
              </div>
            )}
          </div>
          {!done && (
            <Button size="sm" onClick={() => void requestShare()} className="w-full" disabled={busy}>
              <Monitor className="mr-1.5 h-3.5 w-3.5" />
              {errorKind ? "Retry" : "Share Screen"}
            </Button>
          )}
        </div>

        <div className="flex-1 space-y-2">
          <p className="text-sm font-medium">
            Entire-screen sharing is required and cannot be skipped.
          </p>
          <p className="text-xs text-muted-foreground">
            After clicking &quot;Share Screen&quot;, select{" "}
            <span className="font-medium text-foreground">
              &quot;Entire Screen&quot;
            </span>{" "}
            (not a window or tab) and click &quot;Share&quot;. Canceling the prompt or
            stopping share blocks the interview until you share again.
          </p>
          {errorKind && (
            <div className="flex items-start gap-1.5 rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{screenShareErrorHelp(errorKind)}</span>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center self-start pt-0.5">
          {done ? (
            <span className="flex items-center gap-1.5 text-sm font-medium text-secondary-600 dark:text-secondary-400">
              <CheckCircle2 className="h-4 w-4" />
              Screen Capture
            </span>
          ) : (
            <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <div className="h-4 w-4 rounded-full border-2" />
              Screen Capture
            </span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export function IntervieweeOnboarding(props: IntervieweeOnboardingProps) {
  return (
    <PreflightProvider token={props.inviteToken} sessionId={props.sessionId}>
      <OnboardingBody {...props} />
    </PreflightProvider>
  );
}

function OnboardingBody({
  sessionId,
  interviewTitle,
  interviewDescription,
  questionCount,
  timeLimitMinutes,
  language,
  antiCheatingEnabled = false,
  voiceEnabled = false,
  chatEnabled = false,
  aiName = "ResilienceSoft Interview",
  questionTypes = [],
  scheduledAt,
  expiresAt,
  oneTimeLink = false,
  candidateLanguage = null,
  onLanguageChange,
  onComplete,
}: IntervieweeOnboardingProps) {
  const multiLanguage = isMultiLanguage(language);
  /** Mic test and preview follow the chosen language in multi-language interviews. */
  const effectiveLanguage = multiLanguage ? (candidateLanguage ?? "en") : language;
  const report = usePreflightReport();
  const [step, setStep] = useState<OnboardingStep>("info");
  const [agreed, setAgreed] = useState(false);

  const [cameraDone, setCameraDone] = useState(false);
  const [micDone, setMicDone] = useState(false);
  const [screenDone, setScreenDone] = useState(false);
  const [starting, setStarting] = useState(false);
  const completingRef = useRef(false);

  useEffect(() => {
    return subscribeScreenStream(() => {
      if (getProctoringMode() !== "MOBILE_BROWSER_PROCTOR" && !getStoredScreenStream()) {
        setScreenDone(false);
      }
    });
  }, []);

  const allChecksDone = cameraDone && micDone && screenDone && (!multiLanguage || !onLanguageChange || !!candidateLanguage);

  const handleComplete = useCallback(async () => {
    if (!cameraDone || !micDone || !screenDone) {
      setStep("checklist");
      return;
    }
    const mobileProctor =
      getProctoringMode() === "MOBILE_BROWSER_PROCTOR" || !checkScreenShareSupport();
    if (!mobileProctor && !getStoredScreenStream()) {
      setScreenDone(false);
      setStep("checklist");
      return;
    }
    if (completingRef.current) return;
    completingRef.current = true;
    setStarting(true);
    // Re-confirm screen_share preflight right before /api/session/start so any earlier
    // transient failure or Tour delay cannot leave the server seeing a stale stop.
    if (mobileProctor) {
      setProctoringMode("MOBILE_BROWSER_PROCTOR");
      await report("screen_share", "skipped", {
        proctoringMode: "MOBILE_BROWSER_PROCTOR",
        reason: "unsupported_mobile_browser",
      });
    } else {
      await report("screen_share", "started");
      if (!getStoredScreenStream()) {
        completingRef.current = false;
        setStarting(false);
        setScreenDone(false);
        setStep("checklist");
        return;
      }
    }
    // Invite links record interview_started server-side after /api/session/start passes preflight.
    if (!oneTimeLink) {
      void report("interview_started", "done");
    }
    onComplete();
  }, [cameraDone, micDone, screenDone, onComplete, report, oneTimeLink]);

  const [inAppBrowser, setInAppBrowser] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  useEffect(() => {
    setInAppBrowser(!!collectDeviceInfo()?.isInAppBrowser);
  }, []);

  const copyCurrentUrl = useCallback(async () => {
    if (typeof window === "undefined") return;
    try {
      await navigator.clipboard.writeText(window.location.href);
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      /* ignore */
    }
  }, []);

  const inAppBanner = inAppBrowser ? (
    <div className="mx-auto mt-3 w-full max-w-2xl px-4 sm:px-6">
      <div className="flex flex-col gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            You opened this interview inside an in-app browser, which can block microphone, camera, or screen sharing.
            Copy the link and open it in Safari or Chrome.
          </span>
        </div>
        <Button type="button" size="sm" variant="outline" className="h-9 shrink-0" onClick={() => void copyCurrentUrl()}>
          {linkCopied ? "Copied" : "Copy link"}
        </Button>
      </div>
    </div>
  ) : null;

  const header = (
    <header className="sticky top-0 z-50 flex min-h-14 items-center border-b bg-card px-4 pt-[env(safe-area-inset-top)] sm:px-6">
      <div className="flex items-center gap-1">
        <ProductLogo size={28} className="shrink-0 sm:hidden" />
        <BrandWordmark height={36} className="hidden sm:inline-flex" />
      </div>
    </header>
  );

  if (step === "info") {
    return (
      <div className="flex min-h-[100dvh] flex-col bg-muted/30">
        {header}
        {inAppBanner}
        <StepIndicator current="info" />
        <div className="mx-auto w-full max-w-2xl flex-1 px-4 pb-8 sm:px-6">
          <Card>
            <CardContent className="p-4 sm:p-6">
              <h2 className="text-lg font-semibold">{interviewTitle}</h2>

              <div className="mt-4 flex gap-6 text-sm">
                <div>
                  <span className="font-medium">Description</span>
                  <p className="mt-1 text-muted-foreground">
                    {interviewDescription || "No additional description."}
                  </p>
                </div>
              </div>

              <div className="mt-2 text-sm text-muted-foreground">
                {questionCount} questions &middot;{" "}
                {timeLimitMinutes
                  ? `${timeLimitMinutes} min`
                  : "No time limit"}
              </div>

              {(scheduledAt || expiresAt) && (
                <div className="mt-4 rounded-lg border border-primary/20 bg-primary/5 p-3 text-xs space-y-1.5">
                  {scheduledAt && (
                    <div className="flex items-center gap-1.5 font-medium text-primary">
                      <Calendar className="h-3.5 w-3.5" />
                      <span>Scheduled for: {formatDateTime(scheduledAt)}</span>
                    </div>
                  )}
                  {expiresAt && (
                    <div className="flex items-center gap-1.5 text-muted-foreground">
                      <Clock className="h-3.5 w-3.5" />
                      <span>Link valid until: {formatDateTime(expiresAt)}</span>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {oneTimeLink && (
            <Card className="mt-4 border-destructive/40">
              <CardContent className="space-y-3 p-4 sm:p-6">
                <h3 className="font-semibold text-destructive">
                  Important: this link works only once
                </h3>
                <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">
                  Once you start, this interview cannot be paused, restarted or reopened.
                </div>
                <ul className="list-inside list-disc space-y-2 text-sm text-muted-foreground">
                  <li>
                    Your interview link is valid for <span className="font-medium text-foreground">one attempt only</span>.
                    After the interview ends, the link expires and cannot be opened again.
                  </li>
                  <li>
                    If you <span className="font-medium text-foreground">get disconnected from the internet</span>,
                    close this tab, or refresh the page, your link will expire and the
                    interview will be over.
                  </li>
                  <li>
                    Keep your laptop connected to a <span className="font-medium text-foreground">stable internet
                    connection that will not drop</span> (and plugged in to power) for the whole interview.
                  </li>
                </ul>
              </CardContent>
            </Card>
          )}

          <Card className="mt-4">
            <CardContent className="space-y-3 p-4 sm:p-6">
              <h3 className="font-semibold">Integrity Notices</h3>
              <div className="rounded-md bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
                Before the interview can start you must complete every device check.
                There is no skip option — even when anti-cheat monitoring is off.
              </div>
              <ol className="list-inside list-decimal space-y-2 text-sm text-muted-foreground">
                <li>
                  <span className="font-medium text-foreground">Clear face photo (required):</span>{" "}
                  Capture a clear photo of your face. Do not cover the camera or
                  submit a black/blank image.
                </li>
                <li>
                  <span className="font-medium text-foreground">Microphone test (required):</span>{" "}
                  Pass the speaker and microphone check so we can hear you.
                </li>
                <li>
                  <span className="font-medium text-foreground">Entire screen share (required):</span>{" "}
                  Share your whole screen (not a window or tab). Canceling or
                  stopping share blocks the interview until you share again.
                </li>
                <li>
                  To ensure that the interview runs properly, please use the
                  latest version of Chrome.
                </li>
                <li>
                  After completing your answers, please make sure that you have
                  submitted them to all questions. Otherwise it will affect your
                  results.
                </li>
                {antiCheatingEnabled ? (
                  <>
                    <li>
                      <span className="font-medium text-foreground">Tab switching and focus tracking:</span>{" "}
                      Leaving the interview page or switching to another window will
                      be automatically detected and recorded. If you leave more
                      than{" "}
                      <span className="font-medium text-primary">3</span> times,
                      your session will be flagged for review.
                    </li>
                    <li>
                      <span className="font-medium text-foreground">External paste blocked:</span>{" "}
                      Pasting content from outside the interview page is not
                      allowed. You can copy and paste freely within the page.
                    </li>
                    <li>
                      <span className="font-medium text-foreground">Multiple screen detection:</span>{" "}
                      The system will detect if you have multiple monitors connected.
                      Please unplug or turn off additional screens before starting.
                    </li>
                  </>
                ) : (
                  <li>
                    Before the interview starts, please shut down any software or
                    web page with ads, message pop-ups. Please do not leave the
                    interview page during the whole process.
                  </li>
                )}
              </ol>
            </CardContent>
          </Card>

          <div className="sticky bottom-0 -mx-4 mt-6 flex flex-col items-center gap-3 border-t bg-muted/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur sm:static sm:mx-0 sm:gap-4 sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={agreed}
                onCheckedChange={(v) => setAgreed(v === true)}
              />
              {oneTimeLink
                ? "I understand this link works only once, and I agree to the above notices and guidelines"
                : "I agree to the above notice and interview guidelines"}
            </label>
            <Button
              disabled={!agreed}
              onClick={() => {
                report("consent_accepted", "done");
                setStep("checklist");
              }}
              className="h-11 w-40 sm:h-10"
            >
              Next
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (starting) {
    return <PreparingScreen />;
  }

  if (step === "howItWorks") {
    const mode = voiceEnabled ? "voice" : "chat";

    const mockContext: InterviewContext = {
      title: interviewTitle,
      aiName: aiName ?? "ResilienceSoft Interview",
      aiTone: "professional",
      language: language ?? "en-US",
      candidateLanguage: effectiveLanguage,
      followUpDepth: "medium",
      questions: Array.from({ length: questionCount }, (_, i) => ({
        text: `Question ${i + 1}`,
        type: questionTypes?.[i] ?? "OPEN_ENDED",
        order: i,
      })),
    };

    return (
      <IntervieweeTourProvider mode={mode}>
        <PreviewWrapper onReady={handleComplete}>
          {mode === "voice" ? (
            <VoiceInterface
              sessionId="__preview__"
              interviewId="__preview__"
              interviewTitle={interviewTitle}
              aiName={aiName ?? "ResilienceSoft Interview"}
              questionCount={questionCount}
              interviewContext={mockContext}
              durationMinutes={timeLimitMinutes ?? undefined}
              chatEnabled={chatEnabled}
              onComplete={() => {}}
              preview
            />
          ) : (
            <ChatInterface
              sessionId="__preview__"
              interview={{
                id: "__preview__",
                title: interviewTitle,
                aiName: aiName ?? "ResilienceSoft Interview",
                mode: "CHAT",
                questions: mockContext.questions.map((q, i) => ({
                  id: `preview-q-${i}`,
                  text: q.text,
                  type: q.type,
                })),
              }}
              durationMinutes={timeLimitMinutes ?? undefined}
              onComplete={() => {}}
              preview
            />
          )}
        </PreviewWrapper>
        <IntervieweeTourOverlay />
      </IntervieweeTourProvider>
    );
  }

  return (
    <div className="flex min-h-[100dvh] flex-col bg-muted/30">
      {header}
      {inAppBanner}
      <StepIndicator current="checklist" />
      <div className="mx-auto w-full max-w-2xl flex-1 space-y-4 px-4 pb-8">
        {multiLanguage && onLanguageChange && (
          <LanguageChoice value={candidateLanguage} onChange={onLanguageChange} />
        )}
        <CameraCheck done={cameraDone} onDone={() => setCameraDone(true)} />
        <MicCheck done={micDone} onDone={() => setMicDone(true)} language={effectiveLanguage} sessionId={sessionId} />
        <ScreenCheck done={screenDone} onDone={() => setScreenDone(true)} onLost={() => setScreenDone(false)} />

        <div className="sticky bottom-0 -mx-4 flex items-center justify-center gap-3 border-t bg-muted/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:px-0 sm:pb-0 sm:pt-4 sm:backdrop-blur-none">
          <Button variant="outline" className="h-11 flex-1 sm:h-10 sm:flex-none" onClick={() => setStep("info")}>
            Back
          </Button>
          <Button className="h-11 flex-1 sm:h-10 sm:flex-none" disabled={!allChecksDone} onClick={() => setStep("howItWorks")}>
            Next
          </Button>
        </div>
        <p className="text-center text-xs text-muted-foreground">
          Clear photo, microphone test, and entire-screen share are all required — none can be skipped.
        </p>
      </div>
    </div>
  );
}
