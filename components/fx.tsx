"use client";

import { Mail, Send, Sparkles, Users, Zap, Bot } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * App-wide pointer effects, mounted once in the shell:
 *  - a soft light that follows the cursor
 *  - a spotlight on whichever glass card is under the cursor (sets --mx / --my)
 *  - a ripple on primary buttons
 */
export function GlobalEffects() {
  const glowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (prefersReducedMotion()) return;
    let frame = 0;
    let x = -999;
    let y = -999;
    let lastCard: HTMLElement | null = null;

    const paint = () => {
      frame = 0;
      glowRef.current?.style.setProperty("--cx", `${x}px`);
      glowRef.current?.style.setProperty("--cy", `${y}px`);
    };

    const onMove = (event: PointerEvent) => {
      x = event.clientX;
      y = event.clientY;
      if (!frame) frame = requestAnimationFrame(paint);
      const target = event.target as Element | null;
      const card = target?.closest?.(".rounded-2xl.bg-white, .rounded-3xl.bg-white, .fx-card") as HTMLElement | null;
      if (card) {
        const rect = card.getBoundingClientRect();
        card.style.setProperty("--mx", `${event.clientX - rect.left}px`);
        card.style.setProperty("--my", `${event.clientY - rect.top}px`);
      }
      if (lastCard && lastCard !== card) {
        lastCard.style.removeProperty("--mx");
        lastCard.style.removeProperty("--my");
      }
      lastCard = card;
    };

    const onDown = (event: PointerEvent) => {
      const button = (event.target as Element | null)?.closest?.(".bg-blue-700, .bg-slate-900") as HTMLElement | null;
      if (!button || (button as HTMLButtonElement).disabled) return;
      const rect = button.getBoundingClientRect();
      const size = Math.max(rect.width, rect.height);
      const ripple = document.createElement("span");
      ripple.className = "ripple";
      ripple.style.width = ripple.style.height = `${size}px`;
      ripple.style.left = `${event.clientX - rect.left - size / 2}px`;
      ripple.style.top = `${event.clientY - rect.top - size / 2}px`;
      button.appendChild(ripple);
      window.setTimeout(() => ripple.remove(), 750);
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return <div ref={glowRef} className="cursor-glow" aria-hidden />;
}

/** Fixed animated background: aurora blobs, stars, moving 3D grid floor and film grain. */
export function SceneBackground() {
  return (
    <div className="scene-bg" aria-hidden>
      <div className="blob blob-a" />
      <div className="blob blob-b" />
      <div className="blob blob-c" />
      <div className="stars" />
      <div className="grid-floor" />
      <div className="grain" />
    </div>
  );
}

/** Card that tilts in 3D towards the cursor, with a moving glare. Children with class "pop" float above it. */
export function Tilt({
  children,
  className = "",
  max = 10,
  style,
}: {
  children: ReactNode;
  className?: string;
  max?: number;
  style?: CSSProperties;
}) {
  const ref = useRef<HTMLDivElement>(null);

  function onMove(event: React.PointerEvent<HTMLDivElement>) {
    const element = ref.current;
    if (!element || event.pointerType === "touch" || prefersReducedMotion()) return;
    const rect = element.getBoundingClientRect();
    const px = (event.clientX - rect.left) / rect.width;
    const py = (event.clientY - rect.top) / rect.height;
    element.classList.add("is-tilting");
    element.style.transform = `perspective(900px) rotateX(${(0.5 - py) * max}deg) rotateY(${(px - 0.5) * max}deg) translateZ(0)`;
    element.style.setProperty("--gx", `${px * 100}%`);
    element.style.setProperty("--gy", `${py * 100}%`);
  }

  function onLeave() {
    const element = ref.current;
    if (!element) return;
    element.classList.remove("is-tilting");
    element.style.transform = "";
  }

  return (
    <div ref={ref} onPointerMove={onMove} onPointerLeave={onLeave} className={`tilt relative ${className}`} style={style}>
      {children}
      <span className="tilt-glare" aria-hidden />
    </div>
  );
}

/** Animates a number from 0 to its value when it first appears / changes. */
export function CountUp({ value, duration = 1200 }: { value: number | null | undefined; duration?: number }) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);

  useEffect(() => {
    if (value === null || value === undefined) return;
    if (prefersReducedMotion()) {
      setShown(value);
      return;
    }
    const start = performance.now();
    const origin = from.current;
    let frame = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 4);
      setShown(Math.round(origin + (value - origin) * eased));
      if (t < 1) frame = requestAnimationFrame(step);
      else from.current = value;
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);

  if (value === null || value === undefined) return <>—</>;
  return <>{shown.toLocaleString()}</>;
}

/** 3D orbit hero: a glowing core with tilted rings carrying email/automation icons. */
export function OrbitScene({ size: maxSize = 340 }: { size?: number }) {
  // Shrink to fit narrow screens (phones), keeping some side margin.
  const [size, setSize] = useState(maxSize);
  useEffect(() => {
    const fit = () => setSize(Math.max(180, Math.min(maxSize, window.innerWidth - 56)));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [maxSize]);
  const satellites = [
    [Mail, Send],
    [Users, Sparkles],
    [Zap, Bot],
  ] as const;
  return (
    <div className="orbit-scene pointer-events-none select-none" style={{ width: size, height: size }} aria-hidden>
      <div className="orbit-stage" style={{ width: size, height: size }}>
        <div className="core-orb" style={{ width: size * 0.26, height: size * 0.26 }} />
        {satellites.map((icons, ring) => {
          const ringSize = size * (0.5 + ring * 0.22);
          return (
            <div key={ring} className={`orbit-ring r${ring + 1}`} style={{ width: ringSize, height: ringSize }}>
              {icons.map((Icon, index) => (
                <span
                  key={index}
                  className="sat"
                  style={{ transform: `rotateZ(${index * 180}deg) translateY(${-ringSize / 2 + 14}px) rotateX(-60deg)`, top: "50%", marginTop: -14 }}
                >
                  <Icon size={14} />
                </span>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Spinning 3D cube used as the logo mark. */
export function CubeLogo() {
  return (
    <div className="cube-wrap grid h-11 w-11 place-items-center" style={{ perspective: 400 }} aria-hidden>
      <div className="cube">
        <span />
        <span />
        <span />
        <span />
        <span />
        <span />
      </div>
    </div>
  );
}
