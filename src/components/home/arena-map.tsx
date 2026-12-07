/**
 * The home page's picture (#429): a battle from above, drawn the way the lab's watch draws one (objectives, roads,
 * forests, both sides' units, what they see and what they aim at). Ours, not the game's art: plain SVG, no data.
 * Decorative: the page's text says everything it shows.
 */

const ACCENT = "#73dbff";
const ENEMY = "#ff6152";

type Shape = "square" | "circle" | "diamond";

function Unit({
  x,
  y,
  shape,
  color,
}: {
  x: number;
  y: number;
  shape: Shape;
  color: string;
}) {
  const r = 7;
  const common = { fill: color, stroke: "#050f17", strokeWidth: 2 };
  if (shape === "circle") return <circle cx={x} cy={y} r={r} {...common} />;
  if (shape === "diamond")
    return (
      <polygon
        points={`${x},${y - r * 1.3} ${x + r * 1.3},${y} ${x},${y + r * 1.3} ${x - r * 1.3},${y}`}
        {...common}
      />
    );
  return <rect x={x - r} y={y - r} width={r * 2} height={r * 2} {...common} />;
}

/** An arrow from a unit to what it aims at, stopping short of it. */
function Aim({
  from,
  to,
  color,
  dashed = false,
}: {
  from: [number, number];
  to: [number, number];
  color: string;
  dashed?: boolean;
}) {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const length = Math.hypot(dx, dy);
  const [ux, uy] = [dx / length, dy / length];
  const tip: [number, number] = [to[0] - ux * 13, to[1] - uy * 13];
  const base: [number, number] = [tip[0] - ux * 9, tip[1] - uy * 9];
  return (
    <g opacity="0.85">
      <line
        x1={from[0] + ux * 10}
        y1={from[1] + uy * 10}
        x2={base[0]}
        y2={base[1]}
        stroke={color}
        strokeWidth="1.5"
        strokeDasharray={dashed ? "5 4" : undefined}
      />
      <polygon
        points={`${tip[0]},${tip[1]} ${base[0] - uy * 5},${base[1] + ux * 5} ${base[0] + uy * 5},${base[1] - ux * 5}`}
        fill={color}
      />
    </g>
  );
}

const BLUE: { x: number; y: number; shape: Shape }[] = [
  { x: 246, y: 452, shape: "square" },
  { x: 280, y: 470, shape: "square" },
  { x: 214, y: 486, shape: "circle" },
  { x: 330, y: 438, shape: "circle" },
  { x: 402, y: 404, shape: "diamond" },
  { x: 150, y: 398, shape: "diamond" },
];
const RED: { x: number; y: number; shape: Shape }[] = [
  { x: 300, y: 178, shape: "square" },
  { x: 346, y: 160, shape: "circle" },
  { x: 258, y: 150, shape: "circle" },
  { x: 432, y: 236, shape: "square" },
];

export function ArenaMap({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 600 600"
      className={className}
      aria-hidden
      focusable="false"
    >
      <defs>
        <pattern
          id="arena-grid"
          width="40"
          height="40"
          patternUnits="userSpaceOnUse"
        >
          <path
            d="M 40 0 L 0 0 0 40"
            fill="none"
            stroke={ACCENT}
            strokeOpacity="0.07"
            strokeWidth="1"
          />
        </pattern>
        {/* the map fades out at its edges into whatever is behind it */}
        <radialGradient id="arena-fade" cx="50%" cy="50%" r="50%">
          <stop offset="55%" stopColor="#fff" stopOpacity="1" />
          <stop offset="100%" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <mask id="arena-mask">
          <rect width="600" height="600" fill="url(#arena-fade)" />
        </mask>
      </defs>
      <g mask="url(#arena-mask)">
        <rect width="600" height="600" fill="#08151f" />
        <rect width="600" height="600" fill="url(#arena-grid)" />

        {/* forests, a river, the roads */}
        <path
          d="M60 250 Q90 200 150 215 Q190 240 170 290 Q120 320 75 300 Z"
          fill="#2f5c3f"
          fillOpacity="0.35"
        />
        <path
          d="M430 300 Q480 270 530 300 Q545 350 500 370 Q450 365 430 330 Z"
          fill="#2f5c3f"
          fillOpacity="0.35"
        />
        <path
          d="M380 90 Q420 60 470 80 Q480 120 440 135 Q395 130 380 90 Z"
          fill="#2f5c3f"
          fillOpacity="0.3"
        />
        <path
          d="M0 330 C 120 300, 200 360, 300 330 S 480 290, 600 320"
          fill="none"
          stroke="#2c6f9b"
          strokeOpacity="0.45"
          strokeWidth="9"
        />
        <path
          d="M300 600 L300 420 Q300 330 300 300 L300 0"
          fill="none"
          stroke="#3a4a58"
          strokeOpacity="0.7"
          strokeWidth="6"
        />
        <path
          d="M0 210 Q150 230 300 300 T600 420"
          fill="none"
          stroke="#3a4a58"
          strokeOpacity="0.55"
          strokeWidth="4"
        />
        {[
          [270, 280],
          [318, 276],
          [286, 318],
          [330, 322],
          [160, 172],
        ].map(([x, y]) => (
          <rect
            key={`${x}:${y}`}
            x={x! - 7}
            y={y! - 7}
            width="14"
            height="14"
            fill="#56606b"
            fillOpacity="0.55"
          />
        ))}

        {/* objectives: held by us, by them, and the contested one in the middle */}
        <circle
          cx="300"
          cy="300"
          r="52"
          fill={ACCENT}
          fillOpacity="0.06"
          stroke="#e6f5ff"
          strokeOpacity="0.55"
          strokeWidth="1.5"
          strokeDasharray="6 5"
        />
        <circle
          cx="300"
          cy="300"
          r="52"
          fill="none"
          stroke={ACCENT}
          strokeWidth="1.5"
          className="origin-center motion-safe:animate-pulse"
          style={{ transformBox: "fill-box" }}
        />
        <circle
          cx="150"
          cy="440"
          r="40"
          fill={ACCENT}
          fillOpacity="0.12"
          stroke={ACCENT}
          strokeOpacity="0.7"
          strokeWidth="1.5"
        />
        <circle
          cx="400"
          cy="170"
          r="40"
          fill={ENEMY}
          fillOpacity="0.12"
          stroke={ENEMY}
          strokeOpacity="0.7"
          strokeWidth="1.5"
        />
        <g
          fontFamily="ui-monospace, monospace"
          fontSize="12"
          letterSpacing="2"
          fill="#e6f5ff"
          fillOpacity="0.7"
        >
          <text x="300" y="242" textAnchor="middle">
            B · CONTESTED
          </text>
          <text x="150" y="494" textAnchor="middle">
            A
          </text>
          <text x="400" y="122" textAnchor="middle">
            C
          </text>
        </g>

        {/* what the scouts see */}
        <circle
          cx="402"
          cy="404"
          r="150"
          fill="none"
          stroke={ACCENT}
          strokeOpacity="0.35"
          strokeDasharray="3 5"
        />
        <circle
          cx="150"
          cy="398"
          r="120"
          fill="none"
          stroke={ACCENT}
          strokeOpacity="0.25"
          strokeDasharray="3 5"
        />

        {/* a contact: heard, not seen */}
        <circle
          cx="470"
          cy="250"
          r="34"
          fill={ENEMY}
          fillOpacity="0.07"
          stroke={ENEMY}
          strokeOpacity="0.6"
          strokeDasharray="4 4"
        />
        <text
          x="470"
          y="255"
          textAnchor="middle"
          fontFamily="ui-monospace, monospace"
          fontSize="14"
          fill={ENEMY}
          fillOpacity="0.8"
        >
          ?
        </text>

        {/* who aims at whom */}
        <Aim from={[280, 470]} to={[300, 178]} color={ACCENT} />
        <Aim from={[246, 452]} to={[258, 150]} color={ACCENT} />
        <Aim from={[432, 236]} to={[402, 404]} color={ENEMY} />
        <Aim from={[330, 438]} to={[470, 250]} color={ACCENT} dashed />

        {RED.map((unit) => (
          <g key={`r${unit.x}`}>
            <circle
              cx={unit.x}
              cy={unit.y}
              r="13"
              fill="none"
              stroke={ACCENT}
              strokeWidth="1.5"
              strokeOpacity="0.9"
            />
            <Unit {...unit} color={ENEMY} />
          </g>
        ))}
        {BLUE.map((unit) => (
          <Unit key={`b${unit.x}`} {...unit} color={ACCENT} />
        ))}
      </g>
    </svg>
  );
}
