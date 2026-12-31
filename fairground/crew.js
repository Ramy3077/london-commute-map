// The eight people: a colour, a shape and a letter each, so that nobody has to be
// told apart by colour alone. Colours were chosen by search to stay apart under
// protanopia, deuteranopia and tritanopia; tests/fairground.test.js holds that.

export const CREW = [
  { color: "#f96d47", shape: "circle" }, { color: "#69c1fc", shape: "square" },
  { color: "#f3f290", shape: "triangle" }, { color: "#b163b9", shape: "diamond" },
  { color: "#a1fffb", shape: "hexagon" }, { color: "#bfca9f", shape: "cross" },
  { color: "#9e9e9e", shape: "pentagon" }, { color: "#588cff", shape: "star" },
];
const poly = (n, r, turn = 0, inner = 0) => {
  const pts = [], k = inner ? n * 2 : n;
  for (let i = 0; i < k; i++) {
    const a = -Math.PI / 2 + turn + i * 2 * Math.PI / k, q = inner && i % 2 ? inner : r;
    pts.push([q * Math.cos(a), q * Math.sin(a)]);
  }
  return pts;
};
// Outlines on a 32-unit box centred on 0,0.
export const SHAPES = {
  circle: poly(28, 13.5), square: [[-12, -12], [12, -12], [12, 12], [-12, 12]],
  triangle: [[0, -15.5], [15.5, 12], [-15.5, 12]], diamond: poly(4, 16),
  hexagon: poly(6, 14.5, Math.PI / 6), pentagon: poly(5, 15),
  cross: [[-6, -15], [6, -15], [6, -6], [15, -6], [15, 6], [6, 6], [6, 15], [-6, 15], [-6, 6], [-15, 6], [-15, -6], [-6, -6]],
  star: poly(5, 17, 0, 9.5),
};
export const badge = (i, letter, cls = "") => {
  const { color, shape } = CREW[i];
  return `<svg class="${cls}" viewBox="-17 -17 34 34" aria-hidden="true"><path d="M${SHAPES[shape].map(p => p.map(v => v.toFixed(1)).join(" ")).join("L")}Z" fill="${color}" stroke="#0a2220" stroke-width="1.5" stroke-linejoin="round"/><text y="${shape === "triangle" ? 8.5 : 5.2}" text-anchor="middle" font-family="Figtree,sans-serif" font-weight="800" font-size="14.5" fill="#0a2220">${letter}</text></svg>`;
};
