import { splitRoute } from "./analytics.js";

// Only suggest links across short recording outages at highway speeds.
// Both headings must agree with the gap, and missing drives block a link.
export function estimatedGaps(drives, source) {
  const ordered = [...drives].sort((a, b) => a.start - b.start);
  const points = new Map(source.map((r) => [r.id, r.points]));
  const gaps = new Set();
  for (let i = 1; i < ordered.length; i++) {
    const prev = ordered[i - 1],
      next = ordered[i];
    const seconds = (next.start - prev.end) / 1000;
    if (!Number.isFinite(prev.end) || !(seconds > 0 && seconds <= 15 * 60))
      continue;
    const a = points.get(prev.id),
      b = points.get(next.id);
    if (!(a?.length >= 2 && b?.length >= 2)) continue;
    const from = a.at(-1),
      to = b[0];
    const cosLat = Math.cos(((from[1] + to[1]) * Math.PI) / 360);
    const dx = (to[0] - from[0]) * cosLat,
      dy = to[1] - from[1];
    const distance = Math.hypot(dx, dy);
    const km = distance * 111.195,
      kph = (km * 3600) / seconds;
    if (!(km >= 1 && kph >= 45 && kph <= 140)) continue;
    const aligned = (p, q) => {
      const x = (q[0] - p[0]) * cosLat,
        y = q[1] - p[1];
      return x * dx + y * dy > Math.SQRT1_2 * Math.hypot(x, y) * distance;
    };
    if (aligned(a.at(-2), from) && aligned(to, b[1])) gaps.add(next.id);
  }
  return gaps;
}

// All drives share one geographic projection; archived payloads remain untouched.
export function projectRoutes(routes, width = 600, height = 310) {
  const valid = routes
    .flatMap((route) =>
      splitRoute(route).map((line) => ({
        id: route.id,
        start: route.start,
        points: line.filter(
          (p) =>
            Array.isArray(p) &&
            Number.isFinite(p[0]) &&
            Number.isFinite(p[1]) &&
            Math.abs(p[0]) <= 180 &&
            Math.abs(p[1]) <= 85,
        ),
      })),
    )
    .filter((route) => route.points.length > 1)
    .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  if (!valid.length) return [];
  const mercator = ([lon, lat]) => [
    lon,
    (-Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 180) / Math.PI,
  ];
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  const projected = valid.map((route) => ({
    ...route,
    points: route.points.map((p) => {
      const [x, y] = mercator(p);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      return [x, y];
    }),
  }));
  const scale = Math.min(
    (width - 40) / Math.max(maxX - minX, 1e-8),
    (height - 40) / Math.max(maxY - minY, 1e-8),
  );
  const offsetX = (width - (maxX - minX) * scale) / 2,
    offsetY = (height - (maxY - minY) * scale) / 2;
  const screen = ([x, y]) => [
    ((x - minX) * scale + offsetX).toFixed(2),
    ((y - minY) * scale + offsetY).toFixed(2),
  ];
  return projected.map(({ id, start, points }) => ({
    id,
    start,
    first: screen(points[0]),
    last: screen(points.at(-1)),
    path: points
      .map((p, i) => `${i ? "L" : "M"}${screen(p).join(",")}`)
      .join(" "),
  }));
}
