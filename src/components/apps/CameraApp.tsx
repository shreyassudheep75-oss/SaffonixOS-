import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  FlipHorizontal,
  Grid3X3,
  RefreshCw,
  Square,
  Timer,
  Upload,
  Video,
  ZoomIn,
} from 'lucide-react';

export interface CameraCapturePayload {
  kind: 'image' | 'video';
  blob: Blob;
  mimeType: string;
  extension: string;
}

interface CameraAppProps {
  onSaveCapture: (capture: CameraCapturePayload) => Promise<void> | void;
}

type CaptureMode = 'photo' | 'video';
type TargetFps = 24 | 30 | 60;
type LensFacing = 'environment' | 'user';
type TimerOption = 0 | 3 | 5;

const ZOOM_PRESETS = [1, 2, 3, 5] as const;

function formatTimer(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function selectRecorderMimeType(hasAudio: boolean): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = hasAudio
    ? [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
        'video/mp4',
      ]
    : [
        'video/webm;codecs=vp9',
        'video/webm;codecs=vp8',
        'video/webm',
        'video/mp4',
      ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return '';
}

function describeCameraError(err: unknown): string {
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return 'Camera requires a secure HTTPS connection.';
  }
  if (err instanceof DOMException || err instanceof Error) {
    switch (err.name) {
      case 'NotAllowedError':
      case 'PermissionDeniedError':
        return 'Camera permission denied. Allow camera access in browser settings and retry.';
      case 'NotFoundError':
      case 'DevicesNotFoundError':
        return 'No camera hardware detected on this device.';
      case 'NotReadableError':
      case 'TrackStartError':
        return 'Camera is currently busy in another app or tab.';
      case 'OverconstrainedError':
      case 'ConstraintNotSatisfiedError':
        return 'Selected camera does not support the requested resolution or frame rate.';
      case 'SecurityError':
        return 'Camera access is blocked by browser permissions.';
      default:
        return err.message || 'Unable to start camera stream.';
    }
  }
  return 'No active camera device available.';
}

function drawCoverVideo(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  mirror: boolean,
  zoomFactor: number
) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh || dw <= 0 || dh <= 0) return;

  const srcAspect = vw / vh;
  const dstAspect = dw / dh;

  let sx = 0;
  let sy = 0;
  let sw = vw;
  let sh = vh;

  if (srcAspect > dstAspect) {
    sw = vh * dstAspect;
    sx = (vw - sw) / 2;
  } else {
    sh = vw / dstAspect;
    sy = (vh - sh) / 2;
  }

  const safeZoom = Math.max(1, zoomFactor);
  if (safeZoom > 1) {
    const zw = sw / safeZoom;
    const zh = sh / safeZoom;
    sx += (sw - zw) / 2;
    sy += (sh - zh) / 2;
    sw = zw;
    sh = zh;
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(dx, dy, dw, dh);
  ctx.clip();
  if (mirror) {
    ctx.translate(dx + dw, dy);
    ctx.scale(-1, 1);
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, dw, dh);
  } else {
    ctx.drawImage(video, sx, sy, sw, sh, dx, dy, dw, dh);
  }
  ctx.restore();
}

export function CameraApp({ onSaveCapture }: CameraAppProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const recordCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);

  const recTimerRef = useRef<number | null>(null);
  const countdownTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const attemptIdRef = useRef(0);
  const mountedRef = useRef(true);
  const onSaveCaptureRef = useRef(onSaveCapture);
  onSaveCaptureRef.current = onSaveCapture;

  const [mode, setMode] = useState<CaptureMode>('photo');
  const [activeFacing, setActiveFacing] = useState<LensFacing>('user');
  const [targetFps, setTargetFps] = useState<TargetFps>(30);
  const [actualFps, setActualFps] = useState<number | null>(null);
  const [resolutionLabel, setResolutionLabel] = useState('');

  const [zoom, setZoom] = useState(1);
  const [hardwareZoomRange, setHardwareZoomRange] = useState<{ min: number; max: number } | null>(
    null
  );
  const [mirrorFront, setMirrorFront] = useState(true);
  const [showGrid, setShowGrid] = useState(false);
  const [timerSeconds, setTimerSeconds] = useState<TimerOption>(0);
  const [countdownLeft, setCountdownLeft] = useState<number | null>(null);

  const [starting, setStarting] = useState(true);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [shutterFlash, setShutterFlash] = useState(false);
  const [statusToast, setStatusToast] = useState<string | null>(null);

  // Refs synced for canvas render loop & capture callbacks
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const targetFpsRef = useRef(targetFps);
  targetFpsRef.current = targetFps;
  const mirrorFrontRef = useRef(mirrorFront);
  mirrorFrontRef.current = mirrorFront;
  const activeFacingRef = useRef(activeFacing);
  activeFacingRef.current = activeFacing;
  const hardwareZoomRangeRef = useRef(hardwareZoomRange);
  hardwareZoomRangeRef.current = hardwareZoomRange;

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setStatusToast(msg);
    toastTimerRef.current = window.setTimeout(() => setStatusToast(null), 2400);
  }, []);

  const stopMicStream = useCallback(() => {
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
  }, []);

  const stopAllStreams = useCallback(() => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    recorderRef.current = null;

    if (recTimerRef.current) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    if (countdownTimerRef.current) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    setCountdownLeft(null);
    setRecording(false);
    setRecordingSeconds(0);
    stopMicStream();

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, [stopMicStream]);

  const attachVideoRef = useCallback((node: HTMLVideoElement | null) => {
    videoRef.current = node;
    if (node) {
      node.muted = true;
      node.defaultMuted = true;
      node.playsInline = true;
      if (streamRef.current && node.srcObject !== streamRef.current) {
        node.srcObject = streamRef.current;
        void node.play().catch(() => undefined);
      }
    }
  }, []);

  const openStream = useCallback(
    async (constraintsList: MediaStreamConstraints[]): Promise<MediaStream> => {
      let lastErr: unknown;
      for (const constraints of constraintsList) {
        try {
          return await navigator.mediaDevices.getUserMedia(constraints);
        } catch (err) {
          lastErr = err;
          if (
            err instanceof DOMException &&
            (err.name === 'NotAllowedError' ||
              err.name === 'PermissionDeniedError' ||
              err.name === 'SecurityError')
          ) {
            throw err;
          }
          if (
            err instanceof DOMException &&
            (err.name === 'NotReadableError' || err.name === 'TrackStartError')
          ) {
            await new Promise((r) => window.setTimeout(r, 200));
          }
        }
      }
      throw lastErr;
    },
    []
  );

  const inspectHardwareZoom = useCallback((stream: MediaStream) => {
    const track = stream.getVideoTracks()[0];
    const caps = (track?.getCapabilities?.() ?? {}) as MediaTrackCapabilities & {
      zoom?: { min?: number; max?: number };
    };
    if (
      caps.zoom &&
      typeof caps.zoom.min === 'number' &&
      typeof caps.zoom.max === 'number' &&
      caps.zoom.max > caps.zoom.min
    ) {
      setHardwareZoomRange({ min: caps.zoom.min, max: caps.zoom.max });
    } else {
      setHardwareZoomRange(null);
    }
  }, []);

  const startCameras = useCallback(async () => {
    const attemptId = ++attemptIdRef.current;
    stopAllStreams();
    setStarting(true);
    setCameraError(null);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        typeof window !== 'undefined' && !window.isSecureContext
          ? 'Camera requires HTTPS to access live video.'
          : 'Camera API is not supported in this browser.'
      );
      setStarting(false);
      return;
    }

    await new Promise((r) => window.setTimeout(r, 120));
    if (!mountedRef.current || attemptId !== attemptIdRef.current) return;

    const fps = targetFpsRef.current;
    const fpsConstraint = { ideal: fps, max: 60 };
    const facing = activeFacingRef.current;

    try {
      const stream = await openStream([
        {
          video: {
            facingMode: facing,
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: fpsConstraint,
          },
          audio: false,
        },
        { video: { facingMode: facing, frameRate: fpsConstraint }, audio: false },
        { video: { facingMode: facing }, audio: false },
        { video: true, audio: false },
      ]);

      if (!mountedRef.current || attemptId !== attemptIdRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      const s = track?.getSettings?.();
      if (s?.width && s?.height) {
        setResolutionLabel(`${s.width}×${s.height}`);
      }
      inspectHardwareZoom(stream);

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
    } catch (err: unknown) {
      if (!mountedRef.current || attemptId !== attemptIdRef.current) return;
      setCameraError(describeCameraError(err));
    } finally {
      if (mountedRef.current && attemptId === attemptIdRef.current) {
        setStarting(false);
      }
    }
  }, [inspectHardwareZoom, openStream, stopAllStreams]);

  useEffect(() => {
    mountedRef.current = true;
    void startCameras();
    return () => {
      mountedRef.current = false;
      attemptIdRef.current += 1;
      stopAllStreams();
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, [startCameras, stopAllStreams, activeFacing]);

  // Apply Zoom
  const applyZoom = useCallback(async (nextZoom: number) => {
    const clamped = Math.max(1, Math.min(8, Math.round(nextZoom * 10) / 10));
    setZoom(clamped);
    zoomRef.current = clamped;

    const track = streamRef.current?.getVideoTracks()[0];
    const hw = hardwareZoomRangeRef.current;
    if (track?.applyConstraints && hw) {
      const targetHw = Math.max(hw.min, Math.min(hw.max, clamped));
      try {
        await track.applyConstraints({
          advanced: [{ zoom: targetHw } as MediaTrackConstraintSet],
        });
      } catch {
        // Digital zoom handles full range
      }
    }
  }, []);

  const handleChangeFps = useCallback(
    async (nextFps: TargetFps) => {
      if (recording) return;
      setTargetFps(nextFps);
      targetFpsRef.current = nextFps;

      const track = streamRef.current?.getVideoTracks()[0];
      if (track?.applyConstraints) {
        try {
          await track.applyConstraints({ frameRate: { ideal: nextFps, max: 60 } });
        } catch {
          // ignore
        }
      }
    },
    [recording]
  );

  // Measure FPS
  useEffect(() => {
    if (cameraError || starting) {
      setActualFps(null);
      return;
    }
    let cancelled = false;
    let frameCount = 0;
    let windowStart = performance.now();
    let vfcHandle = 0;
    let rafHandle = 0;
    const vid = videoRef.current as
      | (HTMLVideoElement & {
          requestVideoFrameCallback?: (cb: (now: number) => void) => number;
          cancelVideoFrameCallback?: (handle: number) => void;
        })
      | null;

    if (vid && typeof vid.requestVideoFrameCallback === 'function') {
      const onFrame = (now: number) => {
        if (cancelled) return;
        frameCount += 1;
        const elapsed = now - windowStart;
        if (elapsed >= 750) {
          setActualFps(Math.min(60, Math.round((frameCount * 1000) / elapsed)));
          frameCount = 0;
          windowStart = now;
        }
        vfcHandle = vid.requestVideoFrameCallback!(onFrame);
      };
      vfcHandle = vid.requestVideoFrameCallback(onFrame);
    } else {
      const tick = (now: number) => {
        if (cancelled) return;
        frameCount += 1;
        const elapsed = now - windowStart;
        if (elapsed >= 750) {
          const trackFps = streamRef.current?.getVideoTracks()[0]?.getSettings?.().frameRate;
          setActualFps(
            typeof trackFps === 'number' && trackFps > 0
              ? Math.min(60, Math.round(trackFps))
              : Math.min(60, Math.round((frameCount * 1000) / elapsed))
          );
          frameCount = 0;
          windowStart = now;
        }
        rafHandle = window.requestAnimationFrame(tick);
      };
      rafHandle = window.requestAnimationFrame(tick);
    }

    return () => {
      cancelled = true;
      if (vid && vfcHandle && typeof vid.cancelVideoFrameCallback === 'function') {
        try {
          vid.cancelVideoFrameCallback(vfcHandle);
        } catch {
          // ignore
        }
      }
      if (rafHandle) window.cancelAnimationFrame(rafHandle);
    };
  }, [cameraError, starting, activeFacing]);

  const getEffectiveDigitalZoom = useCallback(() => {
    const z = zoomRef.current;
    const hw = hardwareZoomRangeRef.current;
    if (!hw) return z;
    const appliedHw = Math.max(hw.min, Math.min(hw.max, z));
    return Math.max(1, z / Math.max(1, appliedHw));
  }, []);

  const drawFrameToRecordCanvas = useCallback(
    (canvas: HTMLCanvasElement) => {
      const video = videoRef.current;
      if (!video || video.videoWidth === 0 || video.videoHeight === 0) return false;

      const ctx = canvas.getContext('2d');
      if (!ctx) return false;

      const targetW = 1280;
      const targetH = 720;
      if (canvas.width !== targetW) canvas.width = targetW;
      if (canvas.height !== targetH) canvas.height = targetH;

      ctx.fillStyle = '#09090b';
      ctx.fillRect(0, 0, targetW, targetH);

      const digitalZoom = getEffectiveDigitalZoom();
      const facing =
        streamRef.current?.getVideoTracks()[0]?.getSettings?.().facingMode ?? activeFacingRef.current;
      const mirror = facing === 'user' && mirrorFrontRef.current;

      drawCoverVideo(ctx, video, 0, 0, targetW, targetH, mirror, digitalZoom);
      return true;
    },
    [getEffectiveDigitalZoom]
  );

  useEffect(() => {
    if (!recording) return;
    if (zoom <= 1) return;

    let rafId = 0;
    let lastDraw = 0;
    const loop = (now: number) => {
      const interval = 1000 / targetFpsRef.current;
      if (now - lastDraw >= interval * 0.85) {
        lastDraw = now;
        if (recordCanvasRef.current) {
          drawFrameToRecordCanvas(recordCanvasRef.current);
        }
      }
      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [recording, zoom, drawFrameToRecordCanvas]);

  const executePhotoCapture = useCallback(async () => {
    const offscreen = document.createElement('canvas');
    const ok = drawFrameToRecordCanvas(offscreen);
    if (!ok) {
      setCameraError('Camera frame is not ready yet. Please try again.');
      return;
    }

    setShutterFlash(true);
    if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => setShutterFlash(false), 180);

    offscreen.toBlob(
      (blob) => {
        if (!blob) return;
        void Promise.resolve(
          onSaveCaptureRef.current({
            kind: 'image',
            blob,
            mimeType: 'image/jpeg',
            extension: 'jpg',
          })
        )
          .then(() => showToast('Photo saved to Gallery'))
          .catch(() => showToast('Failed to save photo'));
      },
      'image/jpeg',
      0.94
    );
  }, [drawFrameToRecordCanvas, showToast]);

  const startOrStopRecording = useCallback(async () => {
    if (recording) {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          if (recorderRef.current.state === 'recording') {
            recorderRef.current.requestData();
          }
        } catch {
          // ignore
        }
        recorderRef.current.stop();
      }
      if (recTimerRef.current) {
        window.clearInterval(recTimerRef.current);
        recTimerRef.current = null;
      }
      setRecording(false);
      return;
    }

    const stream = streamRef.current;
    if (!stream || typeof MediaRecorder === 'undefined') {
      setCameraError('Video recording is not supported in this browser.');
      return;
    }

    stopMicStream();
    let micTracks: MediaStreamTrack[] = [];
    if (navigator.mediaDevices?.getUserMedia) {
      try {
        const mic = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        micStreamRef.current = mic;
        micTracks = mic.getAudioTracks();
      } catch {
        micTracks = [];
      }
    }

    const hasAudio = micTracks.length > 0;
    const mimeType = selectRecorderMimeType(hasAudio);
    const videoBitsPerSecond =
      targetFpsRef.current >= 60 ? 6_500_000 : targetFpsRef.current >= 30 ? 4_000_000 : 2_600_000;

    let videoSourceStream: MediaStream = stream;
    if (zoomRef.current > 1 && recordCanvasRef.current && typeof recordCanvasRef.current.captureStream === 'function') {
      drawFrameToRecordCanvas(recordCanvasRef.current);
      videoSourceStream = recordCanvasRef.current.captureStream(targetFpsRef.current);
    }

    const combinedStream = new MediaStream([...videoSourceStream.getVideoTracks(), ...micTracks]);

    let recorder: MediaRecorder;
    try {
      recorder = mimeType
        ? new MediaRecorder(combinedStream, { mimeType, videoBitsPerSecond })
        : new MediaRecorder(combinedStream, { videoBitsPerSecond });
    } catch {
      try {
        recorder = mimeType ? new MediaRecorder(videoSourceStream, { mimeType }) : new MediaRecorder(videoSourceStream);
        stopMicStream();
      } catch {
        stopMicStream();
        setCameraError('Could not initialize video recorder in this browser.');
        return;
      }
    }

    recordedChunksRef.current = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        recordedChunksRef.current.push(ev.data);
      }
    };

    recorder.onerror = () => {
      stopMicStream();
      if (recTimerRef.current) {
        window.clearInterval(recTimerRef.current);
        recTimerRef.current = null;
      }
      setRecording(false);
      showToast('Recording failed');
    };

    recorder.onstop = () => {
      stopMicStream();
      const chunks = recordedChunksRef.current;
      recordedChunksRef.current = [];
      if (chunks.length === 0) return;
      const finalMime = recorder.mimeType || mimeType || 'video/webm';
      const ext = finalMime.includes('mp4') ? 'mp4' : 'webm';
      const blob = new Blob(chunks, { type: finalMime });
      void Promise.resolve(
        onSaveCaptureRef.current({
          kind: 'video',
          blob,
          mimeType: finalMime,
          extension: ext,
        })
      )
        .then(() => showToast('Video saved to Gallery'))
        .catch(() => showToast('Failed to save video'));
    };

    recorderRef.current = recorder;
    recorder.start(250);
    setRecording(true);
    setRecordingSeconds(0);
    recTimerRef.current = window.setInterval(() => {
      setRecordingSeconds((s) => s + 1);
    }, 1000);
  }, [drawFrameToRecordCanvas, recording, showToast, stopMicStream]);

  const handleShutterTrigger = () => {
    if (cameraError || starting) return;
    if (recording) {
      void startOrStopRecording();
      return;
    }
    if (countdownLeft !== null) {
      if (countdownTimerRef.current) {
        window.clearInterval(countdownTimerRef.current);
        countdownTimerRef.current = null;
      }
      setCountdownLeft(null);
      return;
    }

    const triggerNow = () => {
      if (mode === 'photo') void executePhotoCapture();
      else void startOrStopRecording();
    };

    if (timerSeconds > 0) {
      let rem: number = timerSeconds;
      setCountdownLeft(rem);
      countdownTimerRef.current = window.setInterval(() => {
        rem -= 1;
        if (rem <= 0) {
          if (countdownTimerRef.current) {
            window.clearInterval(countdownTimerRef.current);
            countdownTimerRef.current = null;
          }
          setCountdownLeft(null);
          triggerNow();
        } else {
          setCountdownLeft(rem);
        }
      }, 1000);
      return;
    }

    triggerNow();
  };

  const handleFallbackFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const isVideo = file.type.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/i.test(file.name);
    const extMatch = /\.([a-z0-9]+)$/i.exec(file.name);
    const extension = extMatch ? extMatch[1].toLowerCase() : isVideo ? 'mp4' : 'jpg';
    try {
      await onSaveCaptureRef.current({
        kind: isVideo ? 'video' : 'image',
        blob: file,
        mimeType: file.type || (isVideo ? 'video/mp4' : 'image/jpeg'),
        extension,
      });
      showToast(isVideo ? 'Video saved to Gallery' : 'Photo saved to Gallery');
    } catch {
      showToast('Failed to save capture');
    }
  };

  const cycleTimer = () => {
    setTimerSeconds((prev) => (prev === 0 ? 3 : prev === 3 ? 5 : 0));
  };

  const effectiveDigitalZoom = getEffectiveDigitalZoom();
  const mirrorPrimaryPreview = activeFacing === 'user' && mirrorFront;

  return (
    <div className="h-full flex flex-col bg-zinc-950 text-zinc-100 select-none overflow-y-auto overflow-x-hidden">
      <canvas
        ref={recordCanvasRef}
        className="fixed left-0 top-0 w-1 h-1 opacity-[0.001] pointer-events-none -z-10"
      />

      {/* Top Cinema Control Strip */}
      <header className="px-2.5 @sm:px-4 py-1.5 @sm:py-2 border-b border-zinc-800/90 bg-zinc-950 flex flex-wrap items-center justify-between gap-1.5 @sm:gap-2 shrink-0">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => setShowGrid((g) => !g)}
            title="Composition Grid"
            aria-label="Toggle Grid"
            className={`h-8 w-8 rounded-[3px] border flex items-center justify-center cursor-pointer ${
              showGrid
                ? 'bg-amber-500/20 border-amber-500 text-amber-400'
                : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-100'
            }`}
          >
            <Grid3X3 size={14} />
          </button>

          <button
            type="button"
            disabled={recording}
            onClick={cycleTimer}
            title="Shutter Timer"
            className={`h-8 px-2.5 rounded-[3px] border text-[11px] font-mono flex items-center gap-1 cursor-pointer disabled:opacity-50 ${
              timerSeconds > 0
                ? 'bg-amber-500/20 border-amber-500 text-amber-400 font-semibold'
                : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-100'
            }`}
          >
            <Timer size={13} />
            <span>{timerSeconds > 0 ? `${timerSeconds}s` : 'Off'}</span>
          </button>

          <button
            type="button"
            onClick={() => setMirrorFront((m) => !m)}
            title="Mirror Front Camera"
            aria-label="Mirror Front Camera"
            className={`h-8 w-8 rounded-[3px] border flex items-center justify-center cursor-pointer ${
              mirrorFront
                ? 'bg-zinc-800 border-zinc-600 text-zinc-100'
                : 'bg-zinc-900 border-zinc-800 text-zinc-500'
            }`}
          >
            <FlipHorizontal size={14} />
          </button>
        </div>

        <div className="flex items-center gap-2">
          {!cameraError && !starting && (
            <div className="hidden @md:flex items-center gap-2 text-[11px] font-mono tabular-nums text-zinc-400">
              {resolutionLabel && <span>{resolutionLabel}</span>}
              {actualFps !== null && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-emerald-400 font-semibold">{actualFps} FPS</span>
                </>
              )}
            </div>
          )}

          <div className="flex items-center gap-1">
            {([24, 30, 60] as TargetFps[]).map((fps) => (
              <button
                key={fps}
                type="button"
                disabled={recording}
                onClick={() => void handleChangeFps(fps)}
                className={`h-7 px-2 text-[11px] font-mono font-semibold rounded-[3px] border cursor-pointer disabled:opacity-50 ${
                  targetFps === fps
                    ? 'bg-emerald-500 border-emerald-400 text-zinc-950'
                    : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {fps}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Live Viewfinder Canvas */}
      <div
        onWheel={(e) => {
          if (cameraError || starting) return;
          const delta = e.deltaY < 0 ? 0.2 : -0.2;
          void applyZoom(zoom + delta);
        }}
        className="flex-1 min-h-[160px] relative overflow-hidden bg-black flex items-center justify-center"
      >
        <div className="relative w-full h-full min-h-0 min-w-0 overflow-hidden bg-black">
          <video
            ref={attachVideoRef}
            autoPlay
            playsInline
            muted
            onLoadedMetadata={() => {
              void videoRef.current?.play().catch(() => undefined);
            }}
            style={{
              transform: `${mirrorPrimaryPreview ? 'scaleX(-1) ' : ''}scale(${effectiveDigitalZoom})`,
            }}
            className="w-full h-full object-cover transition-transform duration-100 ease-out block"
          />
        </div>

        {/* Rule of Thirds Grid */}
        {showGrid && !cameraError && !starting && (
          <div className="pointer-events-none absolute inset-0 z-10">
            <div className="absolute inset-y-0 left-1/3 w-px bg-white/25" />
            <div className="absolute inset-y-0 left-2/3 w-px bg-white/25" />
            <div className="absolute inset-x-0 top-1/3 h-px bg-white/25" />
            <div className="absolute inset-x-0 top-2/3 h-px bg-white/25" />
          </div>
        )}

        {/* Live Zoom Badge */}
        {zoom > 1.01 && !cameraError && !starting && (
          <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 px-2.5 py-0.5 bg-black/75 border border-amber-500/60 rounded-[3px] text-[11px] font-mono tabular-nums text-amber-400 z-20">
            {zoom.toFixed(1)}×
          </div>
        )}

        {/* Timer Countdown Overlay */}
        {countdownLeft !== null && (
          <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-black/35">
            <div className="w-24 h-24 rounded-full border-2 border-amber-400 bg-black/75 flex items-center justify-center text-4xl font-bold font-mono tabular-nums text-amber-400">
              {countdownLeft}
            </div>
          </div>
        )}

        {/* Recording Live Indicator */}
        {recording && (
          <div className="absolute top-3.5 left-1/2 -translate-x-1/2 px-3 py-1 bg-red-600/95 border border-red-400 rounded-[3px] flex items-center gap-2 text-xs font-mono tabular-nums font-semibold z-20 shadow-lg">
            <span className="w-2 h-2 bg-white rounded-full animate-pulse" />
            <span>{formatTimer(recordingSeconds)}</span>
          </div>
        )}

        {/* Saved Feedback Toast */}
        {statusToast && !recording && (
          <div className="absolute top-3.5 left-1/2 -translate-x-1/2 px-3 py-1 bg-zinc-950/95 border border-emerald-500/70 text-emerald-400 rounded-[3px] text-xs font-medium z-20 whitespace-nowrap">
            {statusToast}
          </div>
        )}

        {shutterFlash && (
          <div className="absolute inset-0 bg-white pointer-events-none z-30" />
        )}

        {starting && !cameraError && (
          <div className="absolute inset-0 flex items-center justify-center bg-zinc-950/90 text-xs text-zinc-400 z-20">
            Initializing optics...
          </div>
        )}

        {cameraError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-3 @sm:p-6 bg-zinc-950/95 text-center z-30 overflow-y-auto">
            <div className="w-12 h-12 rounded-[3px] border border-zinc-800 bg-zinc-900 flex items-center justify-center">
              <Camera size={22} className="text-amber-400" />
            </div>
            <p className="text-xs @sm:text-sm text-zinc-300 max-w-xs leading-relaxed">{cameraError}</p>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => void startCameras()}
                className="h-9 px-4 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950 rounded-[3px] cursor-pointer whitespace-nowrap"
              >
                Retry Camera
              </button>
              <button
                type="button"
                onClick={() => uploadInputRef.current?.click()}
                className="h-9 px-4 text-xs font-semibold border border-zinc-700 hover:border-amber-500 bg-zinc-900 text-zinc-100 rounded-[3px] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Upload size={13} />
                <span>Device Camera / Upload</span>
              </button>
            </div>
            <input
              ref={uploadInputRef}
              type="file"
              accept="image/*,video/*"
              capture="environment"
              className="hidden"
              onChange={(e) => void handleFallbackFileUpload(e)}
            />
          </div>
        )}
      </div>

      {/* Interactive Zoom Bar */}
      <div className="px-2.5 @sm:px-5 py-1.5 @sm:py-2 border-t border-zinc-800/80 bg-zinc-950 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5">
          <ZoomIn size={13} className="text-amber-400 shrink-0" />
          <div className="flex items-center gap-1">
            {ZOOM_PRESETS.map((preset) => {
              const active = Math.abs(zoom - preset) < 0.05;
              return (
                <button
                  key={preset}
                  type="button"
                  disabled={Boolean(cameraError) || starting}
                  onClick={() => void applyZoom(preset)}
                  className={`h-7 px-2 @sm:px-2.5 text-[11px] font-mono tabular-nums font-semibold rounded-[3px] border cursor-pointer disabled:opacity-40 ${
                    active
                      ? 'bg-amber-500 border-amber-400 text-zinc-950'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                  }`}
                >
                  {preset}×
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex-1 min-w-[120px] max-w-xs flex items-center gap-2">
          <input
            type="range"
            min={1}
            max={8}
            step={0.1}
            value={zoom}
            disabled={Boolean(cameraError) || starting}
            aria-label="Camera zoom"
            onChange={(e) => void applyZoom(Number(e.target.value))}
            className="flex-1 accent-amber-500 cursor-pointer"
          />
          <span className="w-10 text-right text-[11px] font-mono tabular-nums text-amber-400 font-semibold">
            {zoom.toFixed(1)}×
          </span>
        </div>
      </div>

      {/* Bottom Shutter & Capture Controls */}
      <footer className="px-2.5 @sm:px-5 py-2 @sm:py-3 border-t border-zinc-800 bg-zinc-950 flex items-center justify-between gap-2 @sm:gap-3 shrink-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={recording}
            onClick={() => setMode('photo')}
            className={`h-8 @sm:h-9 px-2.5 @sm:px-3 text-xs font-semibold rounded-[3px] border flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap ${
              mode === 'photo'
                ? 'bg-amber-500 border-amber-400 text-zinc-950'
                : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:text-white'
            }`}
          >
            <Camera size={13} />
            <span>Photo</span>
          </button>
          <button
            type="button"
            disabled={recording}
            onClick={() => setMode('video')}
            className={`h-8 @sm:h-9 px-2.5 @sm:px-3 text-xs font-semibold rounded-[3px] border flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap ${
              mode === 'video'
                ? 'bg-amber-500 border-amber-400 text-zinc-950'
                : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:text-white'
            }`}
          >
            <Video size={13} />
            <span>Video</span>
          </button>
        </div>

        {/* Center Shutter / Record Button */}
        <button
          type="button"
          disabled={Boolean(cameraError) || starting}
          onClick={handleShutterTrigger}
          aria-label={
            mode === 'photo'
              ? 'Capture photo'
              : recording
                ? 'Stop recording'
                : 'Start recording'
          }
          className={`w-12 h-12 @sm:w-14 @sm:h-14 rounded-full border-2 flex items-center justify-center cursor-pointer disabled:opacity-40 shrink-0 ${
            mode === 'video'
              ? recording
                ? 'border-red-400 bg-red-600 text-white'
                : 'border-zinc-300 bg-red-600 hover:bg-red-500 text-white'
              : 'border-amber-400 bg-white hover:bg-zinc-100 text-zinc-950'
          }`}
        >
          {mode === 'video' ? (
            recording ? (
              <Square size={18} fill="currentColor" />
            ) : (
              <span className="w-5 h-5 bg-white rounded-full" />
            )
          ) : (
            <span className="w-6 h-6 rounded-full border-2 border-zinc-950" />
          )}
        </button>

        {/* Switch Front / Back Camera */}
        <button
          type="button"
          disabled={recording}
          onClick={() => setActiveFacing((f) => (f === 'user' ? 'environment' : 'user'))}
          title="Switch Front / Back Camera"
          className="h-8 @sm:h-9 px-2.5 @sm:px-3 border border-zinc-700 hover:border-amber-500 bg-zinc-900 text-zinc-200 rounded-[3px] flex items-center gap-1.5 text-xs font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <RefreshCw size={13} />
          <span className="hidden @sm:inline">
            {activeFacing === 'user' ? 'Front' : 'Back'}
          </span>
        </button>
      </footer>
    </div>
  );
}
