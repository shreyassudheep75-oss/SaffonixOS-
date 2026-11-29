/**
 * Event-driven Device Motion & Orientation Accelerator (Zero UI, Zero Idle Loops).
 * - Accelerates CSS animations & transitions (`--anim-scale`) when device motion/acceleration occurs.
 * - Updates 3D button tilt & sunlight reflection angle strictly from actual device tilt/motion,
 *   then stops completely when the device comes to rest.
 */

export function startMotionSunlightEngine(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  const root = document.documentElement;
  const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  if (reducedMotionQuery?.matches) {
    root.style.setProperty('--anim-scale', '1');
    return () => {};
  }

  let decayRafId = 0;
  let lastTick = 0;

  let accelEnergy = 0; // 0..1 from real devicemotion / angular velocity
  let targetTiltX = 0; // -1..1
  let targetTiltY = 0; // -1..1
  let currentTiltX = 0;
  let currentTiltY = 0;
  let prevBeta: number | null = null;
  let prevGamma: number | null = null;

  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

  const applyCssVars = () => {
    // Accelerate animations smoothly up to ~3x faster during real device motion
    const animScale = clamp(1 - accelEnergy * 0.68, 0.32, 1);

    const sunX = clamp(36 - currentTiltX * 32, 10, 90);
    const sunY = clamp(16 - currentTiltY * 22, 6, 84);
    const sunAngle = (152 + currentTiltX * 26 - currentTiltY * 12).toFixed(1);
    const sunGlint = (0.14 + accelEnergy * 0.16 + Math.abs(currentTiltX) * 0.06).toFixed(3);

    const tiltRx = (1.8 - currentTiltY * 3.2).toFixed(2);
    const tiltRy = (currentTiltX * 3.6).toFixed(2);
    const shadowDx = (-currentTiltX * 3.2).toFixed(2);

    root.style.setProperty('--anim-scale', animScale.toFixed(3));
    root.style.setProperty('--sun-x', `${sunX.toFixed(1)}%`);
    root.style.setProperty('--sun-y', `${sunY.toFixed(1)}%`);
    root.style.setProperty('--sun-angle', `${sunAngle}deg`);
    root.style.setProperty('--sun-glint', sunGlint);
    root.style.setProperty('--motion-accel', accelEnergy.toFixed(3));
    root.style.setProperty('--tilt-rx', `${tiltRx}deg`);
    root.style.setProperty('--tilt-ry', `${tiltRy}deg`);
    root.style.setProperty('--shadow-dx', `${shadowDx}px`);
  };

  const scheduleSettleTick = () => {
    if (decayRafId !== 0) return;
    lastTick = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTick) / 1000));
      lastTick = now;

      const follow = 1 - Math.exp(-18 * dt);
      currentTiltX += (targetTiltX - currentTiltX) * follow;
      currentTiltY += (targetTiltY - currentTiltY) * follow;
      accelEnergy *= Math.exp(-4.5 * dt);
      if (accelEnergy < 0.005) accelEnergy = 0;

      applyCssVars();

      const settled =
        accelEnergy === 0 &&
        Math.abs(targetTiltX - currentTiltX) < 0.004 &&
        Math.abs(targetTiltY - currentTiltY) < 0.004;

      if (settled) {
        currentTiltX = targetTiltX;
        currentTiltY = targetTiltY;
        applyCssVars();
        decayRafId = 0;
      } else {
        decayRafId = window.requestAnimationFrame(step);
      }
    };
    decayRafId = window.requestAnimationFrame(step);
  };

  const onDeviceOrientation = (e: DeviceOrientationEvent) => {
    if (typeof e.gamma !== 'number' || typeof e.beta !== 'number') return;
    if (!Number.isFinite(e.gamma) || !Number.isFinite(e.beta)) return;

    targetTiltX = clamp(e.gamma / 40, -1, 1);
    targetTiltY = clamp((e.beta - 35) / 40, -1, 1);

    if (prevGamma !== null && prevBeta !== null) {
      const angularDelta = Math.hypot(e.gamma - prevGamma, e.beta - prevBeta);
      if (angularDelta > 0.3) {
        accelEnergy = clamp(accelEnergy + angularDelta * 0.055, 0, 1);
      }
    }
    prevGamma = e.gamma;
    prevBeta = e.beta;
    scheduleSettleTick();
  };

  const onDeviceMotion = (e: DeviceMotionEvent) => {
    const acc = e.acceleration;
    const accG = e.accelerationIncludingGravity;
    const rot = e.rotationRate;

    let mag = 0;
    if (
      acc &&
      typeof acc.x === 'number' &&
      typeof acc.y === 'number' &&
      typeof acc.z === 'number'
    ) {
      mag = Math.hypot(acc.x, acc.y, acc.z);
    } else if (
      accG &&
      typeof accG.x === 'number' &&
      typeof accG.y === 'number' &&
      typeof accG.z === 'number'
    ) {
      mag = Math.abs(Math.hypot(accG.x, accG.y, accG.z) - 9.81);
      if (prevGamma === null) {
        targetTiltX = clamp(-accG.x / 7.5, -1, 1);
        targetTiltY = clamp((accG.y - 4.5) / 7.5, -1, 1);
      }
    }

    if (
      rot &&
      typeof rot.alpha === 'number' &&
      typeof rot.beta === 'number' &&
      typeof rot.gamma === 'number'
    ) {
      const rotMag = Math.hypot(rot.alpha, rot.beta, rot.gamma) / 130;
      mag = Math.max(mag, rotMag * 4.5);
    }

    if (mag > 0.22) {
      accelEnergy = clamp(accelEnergy + mag * 0.08, 0, 1);
      scheduleSettleTick();
    }
  };

  // Transparently unlock iOS 13+ motion/orientation permissions on first tap (zero UI)
  let permissionRequested = false;
  const unlockIosSensorsOnGesture = () => {
    if (permissionRequested) return;
    permissionRequested = true;
    const devMotion = window.DeviceMotionEvent as
      | (typeof DeviceMotionEvent & { requestPermission?: () => Promise<string> })
      | undefined;
    const devOrient = window.DeviceOrientationEvent as
      | (typeof DeviceOrientationEvent & { requestPermission?: () => Promise<string> })
      | undefined;

    if (devMotion && typeof devMotion.requestPermission === 'function') {
      void devMotion.requestPermission().catch(() => {});
    }
    if (devOrient && typeof devOrient.requestPermission === 'function') {
      void devOrient.requestPermission().catch(() => {});
    }
    window.removeEventListener('pointerdown', unlockIosSensorsOnGesture, true);
  };

  applyCssVars();
  window.addEventListener('deviceorientation', onDeviceOrientation, { passive: true });
  window.addEventListener('devicemotion', onDeviceMotion, { passive: true });
  window.addEventListener('pointerdown', unlockIosSensorsOnGesture, { capture: true, passive: true });

  return () => {
    if (decayRafId !== 0) window.cancelAnimationFrame(decayRafId);
    window.removeEventListener('deviceorientation', onDeviceOrientation);
    window.removeEventListener('devicemotion', onDeviceMotion);
    window.removeEventListener('pointerdown', unlockIosSensorsOnGesture, true);
  };
}
