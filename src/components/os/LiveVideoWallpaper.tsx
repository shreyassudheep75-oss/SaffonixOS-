import React, { useCallback, useEffect, useRef, useState } from 'react';
import { refreshDriveStreamUrl } from '../../lib/driveWallpapers';

interface LiveVideoWallpaperProps {
  src: string;
  fallbackSrc?: string;
  poster?: string;
  alt?: string;
  className?: string;
  preload?: 'auto' | 'metadata';
  onCodecError?: (message: string) => void;
}

function getDrivePrepareUrl(streamUrl: string): string | null {
  if (!streamUrl.startsWith('/api/drive/video/')) return null;
  return streamUrl.replace('/api/drive/video/', '/api/drive/prepare/');
}

export function LiveVideoWallpaper({
  src,
  fallbackSrc,
  poster,
  alt = 'Live Video Wallpaper',
  className = 'absolute inset-0 w-full h-full',
  preload = 'auto',
  onCodecError,
}: LiveVideoWallpaperProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [activeSrc, setActiveSrc] = useState<string>(src);
  const [streamReady, setStreamReady] = useState<boolean>(() => !getDrivePrepareUrl(src));
  const [retryToken, setRetryToken] = useState(0);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const [allFailed, setAllFailed] = useState(false);
  const retriesRef = useRef(0);
  const sessionRefreshedRef = useRef(false);

  useEffect(() => {
    setActiveSrc(src);
    setStreamReady(!getDrivePrepareUrl(src));
    setRetryToken(0);
    setVideoPlaying(false);
    setAllFailed(false);
    retriesRef.current = 0;
    sessionRefreshedRef.current = false;
  }, [src]);

  useEffect(() => {
    setPosterFailed(false);
  }, [poster]);

  // Wait for server-side Drive MP4 preparation before mounting <video>, auto-refreshing session on 401
  useEffect(() => {
    const prepareUrl = getDrivePrepareUrl(activeSrc);
    if (!prepareUrl) {
      setStreamReady(true);
      return;
    }

    let cancelled = false;
    let timer: number | null = null;
    let attempts = 0;

    const checkReady = async () => {
      try {
        const res = await fetch(prepareUrl);
        if (cancelled) return;
        if (res.status === 401 && !sessionRefreshedRef.current) {
          sessionRefreshedRef.current = true;
          const refreshed = await refreshDriveStreamUrl(activeSrc);
          if (!cancelled && refreshed) {
            setActiveSrc(refreshed);
            setStreamReady(false);
            return;
          }
        }
        if (res.status === 202 || res.status === 503) {
          attempts += 1;
          if (attempts < 75) {
            timer = window.setTimeout(() => void checkReady(), 1200);
          } else if (fallbackSrc && activeSrc !== fallbackSrc) {
            setActiveSrc(fallbackSrc);
          } else {
            setAllFailed(true);
            onCodecError?.('Video preparation timed out.');
          }
          return;
        }
        if (res.ok) {
          const data = (await res.json()) as { ready?: boolean };
          if (data.ready) {
            setStreamReady(true);
            return;
          }
          attempts += 1;
          if (attempts < 75) {
            timer = window.setTimeout(() => void checkReady(), 1200);
          }
          return;
        }
        if (fallbackSrc && activeSrc !== fallbackSrc) {
          setActiveSrc(fallbackSrc);
          return;
        }
        setAllFailed(true);
        onCodecError?.('Unable to stream Google Drive video.');
      } catch {
        if (cancelled) return;
        attempts += 1;
        if (attempts < 10) {
          timer = window.setTimeout(() => void checkReady(), 1500);
        } else if (fallbackSrc && activeSrc !== fallbackSrc) {
          setActiveSrc(fallbackSrc);
        } else {
          setAllFailed(true);
        }
      }
    };

    if (!streamReady) {
      void checkReady();
    }

    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [activeSrc, streamReady, fallbackSrc, onCodecError]);

  const ensurePlay = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = true;
    el.defaultMuted = true;
    el.playsInline = true;
    el.loop = true;
    if (el.paused && !el.ended) {
      void el.play().catch(() => {
        // Retry on next readiness event or user touch
      });
    }
  }, []);

  const attachVideoRef = useCallback((node: HTMLVideoElement | null) => {
    videoRef.current = node;
    if (node) {
      node.setAttribute('muted', '');
      node.setAttribute('playsinline', '');
      node.setAttribute('webkit-playsinline', '');
      node.setAttribute('autoplay', '');
      node.setAttribute('loop', '');
      node.muted = true;
      node.defaultMuted = true;
      node.playsInline = true;
      node.loop = true;
      void node.play().catch(() => {
        // Retry once data loads or user interacts
      });
    }
  }, []);

  useEffect(() => {
    if (!streamReady) return;
    ensurePlay();
    const retryTimer = videoPlaying
      ? null
      : window.setInterval(() => {
          const el = videoRef.current;
          if (!el) return;
          if (el.paused && el.readyState >= 2) {
            ensurePlay();
          }
          if (!el.paused && el.videoWidth > 0 && el.currentTime > 0) {
            setVideoPlaying(true);
          }
        }, 500);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        ensurePlay();
      }
    };
    const handleUnlock = () => {
      ensurePlay();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pointerdown', handleUnlock, { passive: true });
    window.addEventListener('touchstart', handleUnlock, { passive: true });
    return () => {
      if (retryTimer !== null) window.clearInterval(retryTimer);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pointerdown', handleUnlock);
      window.removeEventListener('touchstart', handleUnlock);
    };
  }, [activeSrc, streamReady, retryToken, videoPlaying, ensurePlay]);

  const handleVideoError = () => {
    if (getDrivePrepareUrl(activeSrc) && retriesRef.current < 5) {
      retriesRef.current += 1;
      setStreamReady(false);
      setVideoPlaying(false);
      setRetryToken((t) => t + 1);
      return;
    }
    if (fallbackSrc && activeSrc !== fallbackSrc) {
      setActiveSrc(fallbackSrc);
      setStreamReady(!getDrivePrepareUrl(fallbackSrc));
      setVideoPlaying(false);
      return;
    }
    setAllFailed(true);
    setVideoPlaying(false);
    onCodecError?.('Browser could not decode this video format.');
  };

  const handleLoadedData = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.videoWidth > 0 && el.videoHeight > 0) {
      ensurePlay();
    } else if (fallbackSrc && activeSrc !== fallbackSrc) {
      setActiveSrc(fallbackSrc);
      setStreamReady(!getDrivePrepareUrl(fallbackSrc));
    } else {
      setAllFailed(true);
      onCodecError?.('Video stream has no playable video track.');
    }
  };

  return (
    <div className={`isolate z-0 overflow-hidden bg-zinc-950 pointer-events-none select-none ${className}`}>
      {poster && !posterFailed && !videoPlaying && (
        <img
          src={poster}
          alt={alt}
          onError={() => setPosterFailed(true)}
          className="absolute inset-0 z-0 w-full h-full object-cover"
        />
      )}
      {!allFailed && streamReady && activeSrc && (
        <video
          ref={attachVideoRef}
          key={`${activeSrc}-${retryToken}`}
          src={activeSrc}
          autoPlay
          loop
          muted
          playsInline
          preload={preload}
          onLoadedMetadata={ensurePlay}
          onLoadedData={handleLoadedData}
          onCanPlay={ensurePlay}
          onPlaying={() => {
            const el = videoRef.current;
            if (el && el.videoWidth > 0) {
              setVideoPlaying(true);
            }
          }}
          onTimeUpdate={() => {
            const el = videoRef.current;
            if (el && el.currentTime > 0 && el.videoWidth > 0 && !videoPlaying) {
              setVideoPlaying(true);
            }
          }}
          onPause={() => {
            const el = videoRef.current;
            if (el && !el.ended && document.visibilityState === 'visible') {
              ensurePlay();
            }
          }}
          onError={handleVideoError}
          className="gpu-120 absolute inset-0 z-10 w-full h-full object-cover bg-transparent"
        />
      )}
    </div>
  );
}
