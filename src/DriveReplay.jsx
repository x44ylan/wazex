import { useEffect, useMemo, useRef, useState } from "react";
import { Play, Pause, RotateCcw } from "lucide-react";
import { projectRoutes } from "./replay-geometry.js";

export default function DriveReplay({
  account,
  drives,
  revision,
  demo,
  token,
  compact = false,
}) {
  const [width, height] = compact ? [600, 440] : [600, 310];
  const [source, setSource] = useState([]),
    [load, setLoad] = useState("loading"),
    [loadError, setLoadError] = useState("");
  const [phase, setPhase] = useState("ready"),
    [count, setCount] = useState(0);
  const [speed, setSpeed] = useState(() => {
    const value = Number(localStorage.getItem("wazex-replay-speed"));
    return [0.5, 1, 2, 4].includes(value) ? value : 1;
  });
  const paths = useRef([]),
    dot = useRef(null),
    progress = useRef(0),
    speedRef = useRef(speed);
  const ids = JSON.stringify(drives.map((d) => d.id).sort());
  const routes = useMemo(() => {
    const selected = new Set(JSON.parse(ids));
    return projectRoutes(
      source.filter((r) => selected.has(r.id)),
      width,
      height,
    );
  }, [source, ids, width, height]);
  useEffect(() => {
    setSource([]);
    setLoadError("");
    if (!account || demo || ids === "[]") {
      setLoad("empty");
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    setLoad("loading");
    (async () => {
      const selected = JSON.parse(ids);
      async function loadBatch(index) {
        const timeout = setTimeout(() => controller.abort(), 10000);
        try {
          const response = await fetch("/api/routes", {
            method: "POST",
            signal: controller.signal,
            headers: {
              "Content-Type": "application/json",
              "X-Wazex-Token": token || "",
            },
            body: JSON.stringify({
              account,
              ids: selected.slice(index, index + 200),
            }),
          });
          const data = await response.json().catch(() => null);
          if (!response.ok)
            throw new Error(
              data?.error || `Couldn’t load routes (HTTP ${response.status}).`,
            );
          if (!Array.isArray(data))
            throw new Error("The server returned unreadable routes.");
          return data;
        } finally {
          clearTimeout(timeout);
        }
      }
      // Overlap network latency without issuing the entire archive at once.
      // Preserve selection order even if later batches finish first.
      const batches = [];
      const batchCount = Math.ceil(selected.length / 200);
      let next = 0;
      async function worker() {
        while (!controller.signal.aborted && next < batchCount) {
          const batch = next++;
          batches[batch] = await loadBatch(batch * 200);
        }
      }
      await Promise.all(
        Array.from({ length: Math.min(4, batchCount) }, worker),
      );
      return batches.flat();
    })()
      .then((data) => {
        if (cancelled) return;
        setSource(data);
        setLoad("done");
      })
      .catch((error) => {
        if (cancelled) return;
        const timedOut = controller.signal.aborted;
        controller.abort();
        setLoadError(timedOut ? "Loading routes timed out." : error.message);
        setLoad("error");
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [account, revision, demo, ids, token]);
  useEffect(() => {
    setPhase("ready");
    setCount(routes.length);
    progress.current = 0;
  }, [routes]);
  useEffect(() => {
    speedRef.current = speed;
    localStorage.setItem("wazex-replay-speed", String(speed));
  }, [speed]);
  useEffect(() => {
    const hide = () => {
      if (document.hidden) setPhase((p) => (p === "playing" ? "paused" : p));
    };
    document.addEventListener("visibilitychange", hide);
    return () => document.removeEventListener("visibilitychange", hide);
  }, []);
  useEffect(() => {
    if (phase !== "playing") {
      if (phase === "ready" || phase === "done")
        paths.current.forEach((p) => {
          if (p) {
            p.style.opacity = ".38";
            p.style.strokeDasharray = "none";
            p.style.strokeDashoffset = "0";
          }
        });
      if (dot.current) dot.current.style.opacity = "0";
      return;
    }
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const duration = Math.max(12, Math.min(60, routes.length * 0.35)) * 1000;
    const lengths = paths.current.map((p) => p?.getTotalLength() || 0);
    let frame,
      last = null,
      shown = -1;
    const draw = (now) => {
      if (last !== null)
        progress.current +=
          (Math.min(now - last, 100) * speedRef.current) / duration;
      last = now;
      const position = Math.min(progress.current, 1) * routes.length,
        index = Math.floor(position),
        fraction = position - index;
      paths.current.forEach((p, i) => {
        if (!p) return;
        p.style.opacity = i < index ? ".38" : i === index ? "1" : "0";
        p.style.strokeDasharray =
          i === index ? `${lengths[i]} ${lengths[i]}` : "none";
        p.style.strokeDashoffset =
          i === index ? String(lengths[i] * (reduced ? 1 : 1 - fraction)) : "0";
      });
      if (dot.current && !reduced && index < routes.length) {
        const p = paths.current[index].getPointAtLength(
          lengths[index] * fraction,
        );
        dot.current.setAttribute("cx", p.x);
        dot.current.setAttribute("cy", p.y);
        dot.current.style.opacity = "1";
      }
      if (shown !== index) {
        shown = index;
        setCount(index);
      }
      if (progress.current >= 1) {
        setPhase("done");
        setCount(routes.length);
        return;
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [phase, routes]);
  const play = () => {
    if (phase === "ready" || phase === "done") {
      progress.current = 0;
      setCount(0);
    }
    setPhase(phase === "playing" ? "paused" : "playing");
  };
  if (demo) return null;
  const playIcon =
    phase === "playing" ? (
      <Pause size={16} />
    ) : phase === "done" ? (
      <RotateCcw size={16} />
    ) : (
      <Play size={16} />
    );
  const playLabel =
    phase === "playing" ? "Pause" : phase === "paused" ? "Continue" : "Replay";
  const speeds = [0.5, 1, 2, 4];
  const network = (
    <svg
      className="replay-network"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="Your saved routes, drawn in chronological order"
    >
      {routes.map((r, i) => (
        <path
          key={r.id}
          ref={(p) => {
            paths.current[i] = p;
          }}
          d={r.path}
          fill="none"
          stroke="currentColor"
          strokeWidth={compact ? 2 : 1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ opacity: 0.38 }}
        />
      ))}
      <circle ref={dot} r="3.5" fill="currentColor" style={{ opacity: 0 }} />
    </svg>
  );
  const counter = routes.length ? `${count} / ${routes.length} drives` : "";
  return (
    <section
      className={`panel drive-replay${compact ? " compact" : ""}`}
      aria-label="Your roads"
    >
      {!compact && (
        <div className="replay-heading">
          <h2>Your roads</h2>
          <span aria-live="polite">{counter}</span>
        </div>
      )}
      {routes.length ? (
        compact ? (
          <div className="replay-stage">
            {network}
            <span
              className="replay-count"
              data-visible={phase === "playing" || phase === "paused"}
              aria-live="polite"
            >
              {counter}
            </span>
            <button
              className="replay-play"
              onClick={play}
              aria-label={playLabel}
            >
              {playIcon}
            </button>
            <button
              type="button"
              className="replay-speed"
              aria-label={`Replay speed ${speed}×`}
              onClick={() =>
                setSpeed(speeds[(speeds.indexOf(speed) + 1) % speeds.length])
              }
            >
              {speed}×
            </button>
          </div>
        ) : (
          <>
            {network}
            <div className="replay-controls">
              <button className="replay-play" onClick={play}>
                {playIcon} <span>{playLabel}</span>
              </button>
              <div
                className="replay-speeds"
                role="group"
                aria-label="Replay speed"
              >
                {speeds.map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={speed === s}
                    onClick={() => setSpeed(s)}
                  >
                    {s}×
                  </button>
                ))}
              </div>
            </div>
          </>
        )
      ) : (
        <p
          className="replay-empty"
          role={load === "error" ? "alert" : undefined}
        >
          {load === "loading"
            ? "Loading your roads…"
            : load === "error"
              ? `${loadError} Refresh to try again.`
              : "Saved routes will appear here."}
        </p>
      )}
    </section>
  );
}
