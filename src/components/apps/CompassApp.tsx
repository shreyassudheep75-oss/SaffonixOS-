import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Compass,
  Crosshair,
  LocateFixed,
  Lock,
  LockOpen,
  Navigation,
  RotateCcw,
} from 'lucide-react';

type SensorMode = 'live' | 'permission-needed' | 'manual';

interface GeoCoords {
  latitude: number;
  longitude: number;
  accuracy: number;
  altitude: number | null;
}

const CARDINALS_16 = [
  'N',
  'NNE',
  'NE',
  'ENE',
  'E',
  'ESE',
  'SE',
  'SSE',
  'S',
  'SSW',
  'SW',
  'WSW',
  'W',
  'WNW',
  'NW',
  'NNW',
] as const;

const CARDINALS_FULL: Record<string, string> = {
  N: 'North',
  NNE: 'North-Northeast',
  NE: 'Northeast',
  ENE: 'East-Northeast',
  E: 'East',
  ESE: 'East-Southeast',
  SE: 'Southeast',
  SSE: 'South-Southeast',
  S: 'South',
  SSW: 'South-Southwest',
  SW: 'Southwest',
  WSW: 'West-Southwest',
  W: 'West',
  WNW: 'West-Northwest',
  NW: 'Northwest',
  NNW: 'North-Northwest',
};

function normalizeDeg(deg: number): number {
  const mod = deg % 360;
  return mod < 0 ? mod + 360 : mod;
}

function getCardinalShort(deg: number): string {
  const idx = Math.round(normalizeDeg(deg) / 22.5) % 16;
  return CARDINALS_16[idx];
}

function formatBearing(deg: number): string {
  return `${String(Math.round(normalizeDeg(deg)) % 360).padStart(3, '0')}°`;
}

function signedDeltaDeg(fromDeg: number, toDeg: number): number {
  const diff = ((toDeg - fromDeg + 540) % 360) - 180;
  return Math.round(diff);
}

function formatLatLng(value: number, posHem: string, negHem: string): string {
  const hem = value >= 0 ? posHem : negHem;
  const abs = Math.abs(value);
  const d = Math.floor(abs);
  const mFloat = (abs - d) * 60;
  const m = Math.floor(mFloat);
  const s = ((mFloat - m) * 60).toFixed(1);
  return `${d}°${String(m).padStart(2, '0')}'${s}" ${hem}`;
}

export function CompassApp() {
  const [magneticHeading, setMagneticHeading] = useState<number>(0);
  const [sensorMode, setSensorMode] = useState<SensorMode>('manual');
  const [northRef, setNorthRef] = useState<'magnetic' | 'true'>('magnetic');
  const [declinationDeg, setDeclinationDeg] = useState<number>(0);
  const [lockedBearing, setLockedBearing] = useState<number | null>(null);
  const [tilt, setTilt] = useState<{ pitch: number; roll: number }>({ pitch: 0, roll: 0 });
  const [gps, setGps] = useState<GeoCoords | null>(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);

  const dialRef = useRef<SVGSVGElement | null>(null);
  const draggingRef = useRef(false);
  const sensorCleanupRef = useRef<(() => void) | null>(null);

  const attachSensorListener = useCallback(() => {
    const handleOrientation = (event: DeviceOrientationEvent) => {
      const evWithWebkit = event as DeviceOrientationEvent & {
        webkitCompassHeading?: number;
      };

      let heading: number | null = null;
      if (
        typeof evWithWebkit.webkitCompassHeading === 'number' &&
        Number.isFinite(evWithWebkit.webkitCompassHeading)
      ) {
        heading = normalizeDeg(evWithWebkit.webkitCompassHeading);
      } else if (typeof event.alpha === 'number' && Number.isFinite(event.alpha)) {
        if (event.absolute || event.type === 'deviceorientationabsolute') {
          heading = normalizeDeg(360 - event.alpha);
        }
      }

      if (heading !== null) {
        setSensorMode('live');
        setMagneticHeading(heading);
      }

      if (
        typeof event.beta === 'number' &&
        typeof event.gamma === 'number' &&
        Number.isFinite(event.beta) &&
        Number.isFinite(event.gamma)
      ) {
        setTilt({
          pitch: Math.max(-45, Math.min(45, Math.round(event.beta))),
          roll: Math.max(-45, Math.min(45, Math.round(event.gamma))),
        });
      }
    };

    window.addEventListener('deviceorientationabsolute', handleOrientation as EventListener);
    window.addEventListener('deviceorientation', handleOrientation);

    return () => {
      window.removeEventListener('deviceorientationabsolute', handleOrientation as EventListener);
      window.removeEventListener('deviceorientation', handleOrientation);
    };
  }, []);

  useEffect(() => {
    const devOrientation = window.DeviceOrientationEvent as
      | (typeof DeviceOrientationEvent & { requestPermission?: () => Promise<string> })
      | undefined;

    if (devOrientation && typeof devOrientation.requestPermission === 'function') {
      setSensorMode('permission-needed');
      return () => {
        sensorCleanupRef.current?.();
        sensorCleanupRef.current = null;
      };
    }

    sensorCleanupRef.current?.();
    const cleanup = attachSensorListener();
    sensorCleanupRef.current = cleanup;
    return () => {
      cleanup();
      if (sensorCleanupRef.current === cleanup) {
        sensorCleanupRef.current = null;
      }
    };
  }, [attachSensorListener]);

  const handleRequestSensorPermission = async () => {
    const devOrientation = window.DeviceOrientationEvent as
      | (typeof DeviceOrientationEvent & { requestPermission?: () => Promise<string> })
      | undefined;
    if (!devOrientation || typeof devOrientation.requestPermission !== 'function') return;
    try {
      const state = await devOrientation.requestPermission();
      if (state === 'granted') {
        setSensorMode('live');
        sensorCleanupRef.current?.();
        sensorCleanupRef.current = attachSensorListener();
      } else {
        setSensorMode('manual');
      }
    } catch {
      setSensorMode('manual');
    }
  };

  const handleLocateGps = () => {
    if (!('geolocation' in navigator)) {
      setGpsError('Geolocation is unavailable in this browser.');
      return;
    }
    setGpsLoading(true);
    setGpsError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGps({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy),
          altitude:
            typeof pos.coords.altitude === 'number' && Number.isFinite(pos.coords.altitude)
              ? Math.round(pos.coords.altitude)
              : null,
        });
        setGpsLoading(false);
      },
      (err) => {
        setGpsError(err.message || 'Location access denied.');
        setGpsLoading(false);
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 15000 }
    );
  };

  const displayHeading = useMemo(() => {
    const raw =
      northRef === 'true'
        ? normalizeDeg(magneticHeading + declinationDeg)
        : normalizeDeg(magneticHeading);
    return raw;
  }, [magneticHeading, northRef, declinationDeg]);

  const cardinalShort = getCardinalShort(displayHeading);
  const cardinalFull = CARDINALS_FULL[cardinalShort] ?? cardinalShort;
  const bearingDelta =
    lockedBearing !== null ? signedDeltaDeg(displayHeading, lockedBearing) : null;

  // Interactive pointer drag on the compass dial for desktop calibration / manual rotation
  const updateHeadingFromPointer = (clientX: number, clientY: number) => {
    const svg = dialRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const angleRad = Math.atan2(clientX - cx, -(clientY - cy));
    const deg = normalizeDeg((angleRad * 180) / Math.PI);
    setMagneticHeading(
      northRef === 'true' ? normalizeDeg(deg - declinationDeg) : deg
    );
  };

  const majorTicks = useMemo(() => {
    const items: Array<{
      deg: number;
      isCardinal: boolean;
      isThirty: boolean;
      isTen: boolean;
      label?: string;
    }> = [];
    for (let deg = 0; deg < 360; deg += 2) {
      const isCardinal = deg % 90 === 0;
      const isThirty = deg % 30 === 0;
      const isTen = deg % 10 === 0;
      let label: string | undefined;
      if (deg === 0) label = 'N';
      else if (deg === 90) label = 'E';
      else if (deg === 180) label = 'S';
      else if (deg === 270) label = 'W';
      else if (isThirty) label = String(deg);
      items.push({ deg, isCardinal, isThirty, isTen, label });
    }
    return items;
  }, []);

  const levelBubbleX = Math.max(-18, Math.min(18, (tilt.roll / 45) * 18));
  const levelBubbleY = Math.max(-18, Math.min(18, (tilt.pitch / 45) * 18));

  return (
    <div className="h-full flex flex-col bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 select-none overflow-y-auto overflow-x-hidden">
      {/* Top Instrument Bar */}
      <div className="px-3.5 py-2.5 border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-6 h-6 bg-amber-500 text-zinc-950 rounded-[2px] flex items-center justify-center shrink-0">
            <Compass size={14} />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-bold tracking-tight truncate">Precision Compass</div>
            <div className="text-[10px] font-mono text-zinc-500 dark:text-zinc-400 truncate">
              {sensorMode === 'live'
                ? 'Sensor Live · Magnetometer'
                : sensorMode === 'permission-needed'
                  ? 'Motion Sensor Permission Required'
                  : 'Manual Dial · Drag or Slide to Orient'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {sensorMode === 'permission-needed' && (
            <button
              type="button"
              onClick={() => void handleRequestSensorPermission()}
              className="h-7 px-2.5 bg-amber-500 hover:bg-amber-400 text-zinc-950 text-[11px] font-semibold rounded-[2px] cursor-pointer whitespace-nowrap"
            >
              Enable Sensor
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              setNorthRef((prev) => (prev === 'magnetic' ? 'true' : 'magnetic'))
            }
            className={`h-7 px-2.5 text-[11px] font-mono font-semibold border rounded-[2px] cursor-pointer whitespace-nowrap ${
              northRef === 'true'
                ? 'bg-zinc-900 dark:bg-amber-500 text-white dark:text-zinc-950 border-zinc-900 dark:border-amber-500'
                : 'bg-zinc-50 dark:bg-zinc-950 border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:border-amber-500'
            }`}
          >
            {northRef === 'true' ? 'True N' : 'Mag N'}
          </button>
          <button
            type="button"
            onClick={handleLocateGps}
            disabled={gpsLoading}
            className="h-7 px-2.5 text-[11px] font-medium border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:border-amber-500 rounded-[2px] flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <LocateFixed size={12} className="text-amber-500" />
            <span>{gpsLoading ? 'Locating...' : 'GPS'}</span>
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 @sm:p-4 flex flex-col items-center justify-between gap-3 @sm:gap-4">
        {/* Primary Heading Readout */}
        <div className="w-full max-w-md flex items-end justify-between border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3.5 @sm:px-4 py-2.5 @sm:py-3 rounded-[2px]">
          <div>
            <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              {northRef === 'true' ? 'True Heading' : 'Magnetic Heading'}
            </div>
            <div className="flex items-baseline gap-2.5 mt-0.5">
              <span className="text-2xl @sm:text-4xl font-bold font-mono tabular-nums tracking-tight">
                {formatBearing(displayHeading)}
              </span>
              <span className="text-lg font-bold font-mono text-amber-600 dark:text-amber-400">
                {cardinalShort}
              </span>
            </div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
              {cardinalFull}
            </div>
          </div>

          <div className="text-right space-y-1">
            {lockedBearing !== null ? (
              <>
                <div className="text-[10px] font-mono uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                  Target {formatBearing(lockedBearing)}
                </div>
                <div className="text-sm font-bold font-mono tabular-nums">
                  {bearingDelta === 0
                    ? 'ON COURSE'
                    : bearingDelta! > 0
                      ? `TURN +${bearingDelta}° R`
                      : `TURN ${bearingDelta}° L`}
                </div>
              </>
            ) : (
              <div className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 tabular-nums">
                Pitch {tilt.pitch}° · Roll {tilt.roll}°
              </div>
            )}
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setLockedBearing((prev) =>
                    prev === null ? Math.round(displayHeading) % 360 : null
                  )
                }
                className={`h-7 px-2.5 text-[11px] font-semibold border rounded-[2px] flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                  lockedBearing !== null
                    ? 'bg-emerald-500 text-zinc-950 border-emerald-400'
                    : 'bg-zinc-50 dark:bg-zinc-950 border-zinc-300 dark:border-zinc-700 hover:border-amber-500'
                }`}
              >
                {lockedBearing !== null ? <Lock size={11} /> : <LockOpen size={11} />}
                <span>{lockedBearing !== null ? 'Unlock' : 'Lock Bearing'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* SVG Precision Compass Rose */}
        <div className="relative flex items-center justify-center w-full max-w-[180px] @sm:max-w-[260px] aspect-square shrink-0">
          {/* Fixed Top Lubber Marker */}
          <div className="absolute -top-1 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center pointer-events-none">
            <div className="w-0.5 h-4 bg-red-600 dark:bg-amber-400" />
          </div>

          <svg
            ref={dialRef}
            viewBox="0 0 320 320"
            onPointerDown={(e) => {
              draggingRef.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              updateHeadingFromPointer(e.clientX, e.clientY);
            }}
            onPointerMove={(e) => {
              if (!draggingRef.current) return;
              updateHeadingFromPointer(e.clientX, e.clientY);
            }}
            onPointerUp={(e) => {
              draggingRef.current = false;
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
            }}
            className="w-full h-full cursor-grab active:cursor-grabbing touch-none drop-shadow-sm"
          >
            {/* Outer Housing Ring */}
            <circle
              cx="160"
              cy="160"
              r="152"
              className="fill-white dark:fill-zinc-900 stroke-zinc-300 dark:stroke-zinc-700"
              strokeWidth="2"
            />
            <circle
              cx="160"
              cy="160"
              r="142"
              className="fill-zinc-50 dark:fill-zinc-950 stroke-zinc-200 dark:stroke-zinc-800"
              strokeWidth="1"
            />

            {/* Rotating Compass Card */}
            <g
              style={{
                transform: `rotate(${-displayHeading}deg)`,
                transformOrigin: '160px 160px',
                transition: draggingRef.current ? 'none' : 'transform 120ms linear',
              }}
            >
              {/* Locked Bearing Marker on Compass Rose */}
              {lockedBearing !== null && (
                <g
                  style={{
                    transform: `rotate(${lockedBearing}deg)`,
                    transformOrigin: '160px 160px',
                  }}
                >
                  <polygon
                    points="160,18 153,31 167,31"
                    className="fill-emerald-500"
                  />
                  <line
                    x1="160"
                    y1="31"
                    x2="160"
                    y2="122"
                    className="stroke-emerald-500/55"
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                  />
                </g>
              )}

              {/* Graduated 360-degree Ticks */}
              {majorTicks.map((tick) => {
                const rad = ((tick.deg - 90) * Math.PI) / 180;
                const outerR = 140;
                const innerR = tick.isCardinal
                  ? 121
                  : tick.isThirty
                    ? 125
                    : tick.isTen
                      ? 130
                      : 135;
                const x1 = 160 + outerR * Math.cos(rad);
                const y1 = 160 + outerR * Math.sin(rad);
                const x2 = 160 + innerR * Math.cos(rad);
                const y2 = 160 + innerR * Math.sin(rad);

                const textR = 107;
                const tx = 160 + textR * Math.cos(rad);
                const ty = 160 + textR * Math.sin(rad);

                const isNorth = tick.deg === 0;

                return (
                  <g key={tick.deg}>
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      className={
                        isNorth
                          ? 'stroke-red-600 dark:stroke-red-500'
                          : tick.isCardinal
                            ? 'stroke-amber-600 dark:stroke-amber-400'
                            : tick.isTen
                              ? 'stroke-zinc-600 dark:stroke-zinc-300'
                              : 'stroke-zinc-300 dark:stroke-zinc-700'
                      }
                      strokeWidth={tick.isCardinal ? 2.4 : tick.isTen ? 1.5 : 0.9}
                    />
                    {tick.label && (
                      <text
                        x={tx}
                        y={ty}
                        textAnchor="middle"
                        dominantBaseline="central"
                        transform={`rotate(${tick.deg}, ${tx}, ${ty})`}
                        className={`font-mono ${
                          isNorth
                            ? 'fill-red-600 dark:fill-red-500 text-[15px] font-extrabold'
                            : tick.isCardinal
                              ? 'fill-zinc-900 dark:fill-zinc-100 text-[13px] font-bold'
                              : 'fill-zinc-500 dark:fill-zinc-400 text-[10px] font-semibold'
                        }`}
                      >
                        {tick.label}
                      </text>
                    )}
                  </g>
                );
              })}

              {/* Compass Star Cross */}
              <polygon
                points="160,42 167,153 160,160 153,153"
                className="fill-red-600 dark:fill-red-500"
              />
              <polygon
                points="160,278 167,167 160,160 153,167"
                className="fill-zinc-300 dark:fill-zinc-700"
              />
              <polygon
                points="278,160 167,153 160,160 167,167"
                className="fill-zinc-400/70 dark:fill-zinc-600/80"
              />
              <polygon
                points="42,160 153,153 160,160 153,167"
                className="fill-zinc-400/70 dark:fill-zinc-600/80"
              />
            </g>

            {/* Fixed Center Spirit Level & Crosshair */}
            <circle
              cx="160"
              cy="160"
              r="34"
              className="fill-white/90 dark:fill-zinc-900/95 stroke-zinc-300 dark:stroke-zinc-700"
              strokeWidth="1.5"
            />
            <line
              x1="136"
              y1="160"
              x2="184"
              y2="160"
              className="stroke-zinc-300 dark:stroke-zinc-700"
              strokeWidth="1"
            />
            <line
              x1="160"
              y1="136"
              x2="160"
              y2="184"
              className="stroke-zinc-300 dark:stroke-zinc-700"
              strokeWidth="1"
            />
            <circle
              cx={160 + levelBubbleX}
              cy={160 + levelBubbleY}
              r="7"
              className="fill-amber-500/80 stroke-amber-600 dark:stroke-amber-300"
              strokeWidth="1"
            />
            <circle
              cx="160"
              cy="160"
              r="11"
              fill="none"
              className="stroke-zinc-400 dark:stroke-zinc-500"
              strokeWidth="1"
            />
          </svg>
        </div>

        {/* Manual Dial Slider & Declination Controls */}
        <div className="w-full max-w-md space-y-2.5">
          <div className="p-3 border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 rounded-[2px] space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold flex items-center gap-1.5">
                <Navigation size={12} className="text-amber-500" />
                Dial Heading Calibration
              </span>
              <button
                type="button"
                onClick={() => setMagneticHeading(0)}
                className="text-[11px] font-mono text-zinc-500 hover:text-amber-500 flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw size={10} />
                Reset 000°
              </button>
            </div>
            <input
              type="range"
              min={0}
              max={359}
              step={1}
              value={Math.round(magneticHeading) % 360}
              onChange={(e) => setMagneticHeading(Number(e.target.value))}
              aria-label="Compass heading slider"
              className="w-full accent-amber-500 cursor-pointer"
            />
            <div className="flex items-center justify-between gap-3 pt-1 border-t border-zinc-100 dark:border-zinc-800 text-[11px]">
              <span className="text-zinc-500 dark:text-zinc-400">
                Magnetic Declination ({declinationDeg >= 0 ? `+${declinationDeg}° E` : `${declinationDeg}° W`})
              </span>
              <input
                type="range"
                min={-25}
                max={25}
                step={1}
                value={declinationDeg}
                onChange={(e) => setDeclinationDeg(Number(e.target.value))}
                aria-label="Magnetic declination offset"
                className="w-32 accent-amber-500 cursor-pointer"
              />
            </div>
          </div>

          {/* GPS Telemetry Card */}
          <div className="p-3 border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 rounded-[2px]">
            <div className="flex items-center justify-between text-[11px] font-semibold mb-1.5">
              <span className="flex items-center gap-1.5">
                <Crosshair size={12} className="text-amber-500" />
                Coordinates &amp; Elevation
              </span>
              {gps && (
                <span className="font-mono text-[10px] text-emerald-600 dark:text-emerald-400 tabular-nums">
                  ±{gps.accuracy}m
                </span>
              )}
            </div>
            {gpsError ? (
              <div className="text-[11px] text-red-500">{gpsError}</div>
            ) : gps ? (
              <div className="grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums">
                <div className="p-1.5 bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-[2px]">
                  <div className="text-[10px] text-zinc-500">LAT</div>
                  <div>{formatLatLng(gps.latitude, 'N', 'S')}</div>
                </div>
                <div className="p-1.5 bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-[2px]">
                  <div className="text-[10px] text-zinc-500">LON</div>
                  <div>{formatLatLng(gps.longitude, 'E', 'W')}</div>
                </div>
                {gps.altitude !== null && (
                  <div className="col-span-2 p-1.5 bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-[2px] flex items-center justify-between">
                    <span className="text-[10px] text-zinc-500">ALTITUDE</span>
                    <span>{gps.altitude} m</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Press GPS above to fetch live coordinates and altitude.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
