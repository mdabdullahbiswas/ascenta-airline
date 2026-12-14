// First-person 3D cabin: the viewer stands in the aisle of a real Ascenta
// cabin — curved fuselage shell with panelled walls, fabric and leather
// seats with stitched seams, headrests, armrests, tray tables and seatbelts,
// overhead bins with reading-light panels, and windows looking out on a
// moving sky, clouds and — beside the middle rows — the wing. The viewer
// can drag to look around, walk the aisle with on-screen buttons or keys,
// and tap a free seat to sit in it. Sitting and booking are the same
// action: a tapped seat is selected for booking through the parent, and
// the camera settles into it. If WebGL is unavailable the component
// reports failure and the parent keeps the 2D seat map as fallback.

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { Strings } from "./i18n";

export type CabinSeat = {
  id: string;
  row: number;
  col: string;
  cabinClass: "economy" | "business" | "first";
  price: number;
  status: "free" | "occupied" | "booked";
};

const COL_X: Record<string, number> = { A: -1.5, B: -1.0, C: -0.5, D: 0.5, E: 1.0, F: 1.5 };

function rowZ(row: number): number {
  // Extra pitch gaps at the class boundaries (after First and Business).
  return (row - 1) * 0.95 + (row > 2 ? 0.55 : 0) + (row > 5 ? 0.55 : 0);
}

type Rig = {
  yaw: number;
  pitch: number;
  pos: THREE.Vector3;
  mode: "walk" | "seat" | "anim";
  animTo: THREE.Vector3;
  animYaw: number;
  animPitch: number;
  animThen: "walk" | "seat";
};

export function CabinScene(props: {
  seats: CabinSeat[];
  selected: Set<string>;
  seatedId: string | null;
  onSit: (id: string | null) => void;
  onToggle: (seat: CabinSeat) => void;
  t: Strings;
  routeLabel: string;
  flightNo: string;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  const seatsRef = useRef(props.seats);
  const selectedRef = useRef(props.selected);
  const callbacksRef = useRef({ onToggle: props.onToggle, onSit: props.onSit });
  const rigRef = useRef<Rig | null>(null);
  const yawTapRef = useRef<(delta: number) => void>(() => {});
  const flagsRef = useRef({ f: false, b: false, l: false, r: false });
  const highlightRef = useRef(new Map<string, THREE.Mesh>());
  const seatPosRef = useRef(new Map<string, { x: number; z: number }>());
  const prevSeatedRef = useRef<string | null>(null);

  useEffect(() => {
    seatsRef.current = props.seats;
    selectedRef.current = props.selected;
    callbacksRef.current = { onToggle: props.onToggle, onSit: props.onSit };
  });

  // Selection glow follows the parent's selected set.
  useEffect(() => {
    for (const [id, mesh] of highlightRef.current) mesh.visible = props.selected.has(id);
  }, [props.selected, props.seats]);

  // Sit / stand camera moves when the seated seat changes.
  useEffect(() => {
    const rig = rigRef.current;
    const prev = prevSeatedRef.current;
    prevSeatedRef.current = props.seatedId;
    if (!rig) return;
    if (props.seatedId) {
      const p = seatPosRef.current.get(props.seatedId);
      if (!p) return;
      rig.mode = "anim";
      rig.animTo.set(p.x * 0.9, 1.18, p.z + 0.18);
      rig.animYaw = 0;
      rig.animPitch = -0.07;
      rig.animThen = "seat";
    } else if (prev) {
      const p = seatPosRef.current.get(prev);
      rig.mode = "anim";
      rig.animTo.set(0, 1.55, (p?.z ?? rig.pos.z) + 0.5);
      rig.animYaw = rig.yaw;
      rig.animPitch = 0;
      rig.animThen = "walk";
    }
  }, [props.seatedId]);

  // Hold-to-move flags clear on any pointer release.
  useEffect(() => {
    const clear = () => {
      flagsRef.current = { f: false, b: false, l: false, r: false };
    };
    window.addEventListener("pointerup", clear);
    window.addEventListener("pointercancel", clear);
    return () => {
      window.removeEventListener("pointerup", clear);
      window.removeEventListener("pointercancel", clear);
    };
  }, []);

  const seatsKey = props.seats.map((s) => s.id).join(",");
  const { routeLabel, flightNo } = props;

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || seatsRef.current.length === 0) return;
    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    } catch {
      setFailed(true);
      return;
    }
    if (!renderer) {
      setFailed(true);
      return;
    }
    let raf = 0;
    let disposed = false;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // The cabin is static — seats never move — so the shadow map is baked
    // once on the first frame instead of re-rendering every frame.
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    renderer.domElement.style.touchAction = "pan-y";
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0a1830);
    scene.fog = new THREE.Fog(0x0a1830, 26, 58);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

    const seats = seatsRef.current;
    const maxRow = Math.max(...seats.map((s) => s.row));
    const cabinBack = rowZ(maxRow) + 2.4;
    const cabinFront = -2.6;

    const camera = new THREE.PerspectiveCamera(68, 1, 0.05, 90);
    const rig: Rig = {
      yaw: 0,
      pitch: -0.1,
      pos: new THREE.Vector3(0, 1.55, Math.min(9.5, cabinBack - 3)),
      mode: "walk",
      animTo: new THREE.Vector3(),
      animYaw: 0,
      animPitch: 0,
      animThen: "walk",
    };
    rigRef.current = rig;
    yawTapRef.current = (delta: number) => {
      if (rig.mode !== "anim") rig.yaw += delta;
    };

    // ------------------------------------------------------------ lights
    // Warm cabin wash + a cool "sun through the windows" key light that
    // casts soft shadows down the aisle, like daylight at altitude.
    scene.add(new THREE.HemisphereLight(0xd6e9ff, 0x2a2118, 0.55));
    const sun = new THREE.DirectionalLight(0xfff3dd, 1.5);
    sun.position.set(7, 5.5, 3);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.left = -14;
    sun.shadow.camera.right = 14;
    sun.shadow.camera.top = 14;
    sun.shadow.camera.bottom = -14;
    sun.shadow.camera.near = 0.5;
    sun.shadow.camera.far = 40;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    sun.target.position.set(0, 0.6, (cabinFront + cabinBack) / 2);
    scene.add(sun, sun.target);
    const fill = new THREE.DirectionalLight(0x9fd8ff, 0.35);
    fill.position.set(-5, 3, -6);
    scene.add(fill);
    for (let i = 0; i < 2; i++) {
      const p = new THREE.PointLight(0xffe9c4, 7, 14, 1.7);
      p.position.set(0, 1.98, cabinFront + ((cabinBack - cabinFront) * (i + 0.5)) / 2);
      scene.add(p);
    }

    // ------------------------------------------------------------ textures
    const disposables: { dispose: () => void }[] = [];
    const canvasTex = (c: HTMLCanvasElement, srgb = true) => {
      const tex = new THREE.CanvasTexture(c);
      if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      disposables.push(tex);
      return tex;
    };
    const newCanvas = (w: number, h: number) => {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      return c;
    };

    // Woven seat fabric with contrast stitching along both edges.
    const makeFabric = (base: string, weave: string, stitch: string) => {
      const c = newCanvas(256, 256);
      const g = c.getContext("2d");
      if (g) {
        g.fillStyle = base;
        g.fillRect(0, 0, 256, 256);
        for (let y = 0; y < 256; y += 4) {
          g.fillStyle = y % 8 === 0 ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.09)";
          g.fillRect(0, y, 256, 2);
        }
        for (let x = 0; x < 256; x += 4) {
          g.fillStyle = x % 8 === 0 ? "rgba(255,255,255,0.045)" : "rgba(0,0,0,0.05)";
          g.fillRect(x, 0, 2, 256);
        }
        g.fillStyle = weave;
        for (let i = 0; i < 900; i++) {
          g.globalAlpha = 0.05 + Math.random() * 0.06;
          g.fillRect(Math.random() * 256, Math.random() * 256, 3, 1.4);
        }
        g.globalAlpha = 1;
        g.strokeStyle = stitch;
        g.lineWidth = 2.4;
        g.setLineDash([8, 5]);
        for (const x of [16, 240]) {
          g.beginPath();
          g.moveTo(x, 6);
          g.lineTo(x, 250);
          g.stroke();
        }
        for (const y of [16, 240]) {
          g.beginPath();
          g.moveTo(6, y);
          g.lineTo(250, y);
          g.stroke();
        }
        g.setLineDash([]);
      }
      const tex = canvasTex(c);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      return tex;
    };

    // Pebbled leather grain with creases, for First and Business.
    const makeLeather = (base: string, stitch: string) => {
      const c = newCanvas(256, 256);
      const g = c.getContext("2d");
      if (g) {
        g.fillStyle = base;
        g.fillRect(0, 0, 256, 256);
        for (let i = 0; i < 5200; i++) {
          g.fillStyle = Math.random() > 0.5 ? "rgba(255,255,255,0.055)" : "rgba(0,0,0,0.075)";
          g.beginPath();
          g.arc(Math.random() * 256, Math.random() * 256, 0.6 + Math.random() * 1.5, 0, Math.PI * 2);
          g.fill();
        }
        g.strokeStyle = "rgba(0,0,0,0.10)";
        g.lineWidth = 1.1;
        for (let i = 0; i < 9; i++) {
          g.beginPath();
          const y = Math.random() * 256;
          g.moveTo(0, y);
          g.bezierCurveTo(80, y + 7, 170, y - 7, 256, y + 3);
          g.stroke();
        }
        g.strokeStyle = stitch;
        g.lineWidth = 2.4;
        g.setLineDash([8, 5]);
        for (const x of [15, 241]) {
          g.beginPath();
          g.moveTo(x, 6);
          g.lineTo(x, 250);
          g.stroke();
        }
        g.setLineDash([]);
        const sheen = g.createLinearGradient(0, 0, 256, 256);
        sheen.addColorStop(0, "rgba(255,255,255,0.10)");
        sheen.addColorStop(0.5, "rgba(255,255,255,0)");
        sheen.addColorStop(1, "rgba(0,0,0,0.10)");
        g.fillStyle = sheen;
        g.fillRect(0, 0, 256, 256);
      }
      const tex = canvasTex(c);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      return tex;
    };

    // Diamond-quilted premium leather: puffy diamond cells, deep button
    // tufts, gold contrast stitching and a soft sheen — the signature
    // luxury seat finish for First, Business and premium Economy.
    const makeQuilted = (base: string, dark: string, stitch: string) => {
      const c = newCanvas(256, 256);
      const g = c.getContext("2d");
      if (g) {
        g.fillStyle = base;
        g.fillRect(0, 0, 256, 256);
        const cell = 64;
        // Puffy diamond cells with radial highlight per cell.
        for (let row = -1; row < 5; row++) {
          for (let col = -1; col < 5; col++) {
            const cx = col * cell + (row % 2 === 0 ? 0 : cell / 2);
            const cy = row * cell;
            const grad = g.createRadialGradient(cx, cy, 2, cx, cy, cell * 0.72);
            grad.addColorStop(0, "rgba(255,255,255,0.22)");
            grad.addColorStop(0.55, "rgba(255,255,255,0.02)");
            grad.addColorStop(1, "rgba(0,0,0,0.28)");
            g.fillStyle = grad;
            g.beginPath();
            g.moveTo(cx, cy - cell / 2);
            g.lineTo(cx + cell / 2, cy);
            g.lineTo(cx, cy + cell / 2);
            g.lineTo(cx - cell / 2, cy);
            g.closePath();
            g.fill();
          }
        }
        // Leather grain over the quilting.
        for (let i = 0; i < 3800; i++) {
          g.fillStyle = Math.random() > 0.5 ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.06)";
          g.beginPath();
          g.arc(Math.random() * 256, Math.random() * 256, 0.5 + Math.random() * 1.3, 0, Math.PI * 2);
          g.fill();
        }
        // Diamond stitch lines in gold.
        g.strokeStyle = stitch;
        g.lineWidth = 2.2;
        g.setLineDash([7, 4]);
        for (let d = -256; d < 512; d += cell) {
          g.beginPath();
          g.moveTo(d, 0);
          g.lineTo(d + 256, 256);
          g.stroke();
          g.beginPath();
          g.moveTo(d + 256, 0);
          g.lineTo(d, 256);
          g.stroke();
        }
        g.setLineDash([]);
        // Shadow seams along the same diagonals + button tufts.
        g.strokeStyle = dark;
        g.lineWidth = 1;
        g.globalAlpha = 0.35;
        for (let d = -256; d < 512; d += cell) {
          g.beginPath();
          g.moveTo(d + 2, 0);
          g.lineTo(d + 258, 256);
          g.stroke();
          g.beginPath();
          g.moveTo(d + 258, 0);
          g.lineTo(d + 2, 256);
          g.stroke();
        }
        g.globalAlpha = 1;
        g.fillStyle = "rgba(0,0,0,0.38)";
        for (let row = 0; row <= 4; row++) {
          for (let col = 0; col <= 4; col++) {
            const bx = col * cell + (row % 2 === 0 ? 0 : cell / 2);
            const by = row * cell;
            g.beginPath();
            g.arc(bx, by, 3.2, 0, Math.PI * 2);
            g.fill();
            g.fillStyle = "rgba(255,215,130,0.55)";
            g.beginPath();
            g.arc(bx - 0.8, by - 0.8, 1.1, 0, Math.PI * 2);
            g.fill();
            g.fillStyle = "rgba(0,0,0,0.38)";
          }
        }
        const sheen = g.createLinearGradient(0, 0, 256, 256);
        sheen.addColorStop(0, "rgba(255,255,255,0.10)");
        sheen.addColorStop(0.5, "rgba(255,255,255,0)");
        sheen.addColorStop(1, "rgba(0,0,0,0.12)");
        g.fillStyle = sheen;
        g.fillRect(0, 0, 256, 256);
      }
      const tex = canvasTex(c);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      return tex;
    };

    // Cabin carpet: deep navy pile with a fine fleck pattern.
    const makeCarpet = () => {
      const c = newCanvas(256, 256);
      const g = c.getContext("2d");
      if (g) {
        g.fillStyle = "#152a56";
        g.fillRect(0, 0, 256, 256);
        const flecks = ["#2c4a86", "#0e1e40", "#3d5f9e", "#c9973f"];
        for (let i = 0; i < 2600; i++) {
          g.fillStyle = flecks[Math.floor(Math.random() * flecks.length)] ?? "#2c4a86";
          g.globalAlpha = 0.16 + Math.random() * 0.2;
          g.fillRect(Math.random() * 256, Math.random() * 256, 2.2, 1.2);
        }
        g.globalAlpha = 1;
      }
      const tex = canvasTex(c);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(3, 26);
      return tex;
    };

    // Aisle runner with a woven border stripe.
    const makeRunner = () => {
      const c = newCanvas(128, 256);
      const g = c.getContext("2d");
      if (g) {
        g.fillStyle = "#1d3a75";
        g.fillRect(0, 0, 128, 256);
        for (let i = 0; i < 900; i++) {
          g.fillStyle = Math.random() > 0.5 ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.08)";
          g.fillRect(Math.random() * 128, Math.random() * 256, 2, 1.2);
        }
        g.fillStyle = "#c9973f";
        g.fillRect(7, 0, 2.5, 256);
        g.fillRect(118, 0, 2.5, 256);
        g.fillStyle = "rgba(255,255,255,0.35)";
        g.fillRect(13, 0, 1, 256);
        g.fillRect(113, 0, 1, 256);
      }
      const tex = canvasTex(c);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(1, 22);
      return tex;
    };

    // Panelled cabin wall: off-white composite with seams and a fine grain.
    const makeWall = () => {
      const c = newCanvas(256, 256);
      const g = c.getContext("2d");
      if (g) {
        g.fillStyle = "#d9e1ef";
        g.fillRect(0, 0, 256, 256);
        for (let i = 0; i < 1600; i++) {
          g.fillStyle = Math.random() > 0.5 ? "rgba(255,255,255,0.06)" : "rgba(30,50,90,0.045)";
          g.fillRect(Math.random() * 256, Math.random() * 256, 1.6, 1.6);
        }
        g.fillStyle = "rgba(40,60,100,0.20)";
        g.fillRect(0, 0, 1.6, 256);
        g.fillRect(128, 0, 1.2, 256);
        g.fillStyle = "rgba(255,255,255,0.5)";
        g.fillRect(2, 0, 1, 256);
        const grad = g.createLinearGradient(0, 0, 0, 256);
        grad.addColorStop(0, "rgba(255,255,255,0.10)");
        grad.addColorStop(1, "rgba(20,35,70,0.10)");
        g.fillStyle = grad;
        g.fillRect(0, 0, 256, 256);
      }
      const tex = canvasTex(c);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(14, 1);
      return tex;
    };

    // Seatback entertainment screen: route map like a real IFE display.
    const makeScreenTexture = (title: string, sub: string) => {
      const c = newCanvas(256, 160);
      const g = c.getContext("2d");
      if (g) {
        const bg = g.createLinearGradient(0, 0, 0, 160);
        bg.addColorStop(0, "#0d2a5c");
        bg.addColorStop(1, "#071633");
        g.fillStyle = bg;
        g.fillRect(0, 0, 256, 160);
        g.strokeStyle = "rgba(120,180,255,0.25)";
        g.lineWidth = 1;
        for (let x = 0; x < 256; x += 32) {
          g.beginPath();
          g.moveTo(x, 0);
          g.lineTo(x, 160);
          g.stroke();
        }
        for (let y = 0; y < 160; y += 32) {
          g.beginPath();
          g.moveTo(0, y);
          g.lineTo(256, y);
          g.stroke();
        }
        g.strokeStyle = "#38bdf8";
        g.lineWidth = 3;
        g.beginPath();
        g.moveTo(28, 118);
        g.quadraticCurveTo(128, 26, 228, 100);
        g.stroke();
        g.fillStyle = "#ffb020";
        g.beginPath();
        g.arc(28, 118, 6, 0, Math.PI * 2);
        g.arc(228, 100, 6, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = "#ffffff";
        g.beginPath();
        g.arc(150, 62, 4, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = "#eef3ff";
        g.font = "bold 25px sans-serif";
        g.textAlign = "center";
        g.fillText(title, 128, 34);
        g.font = "bold 19px sans-serif";
        g.fillStyle = "#9fd8ff";
        g.fillText(sub, 128, 148);
      }
      return canvasTex(c);
    };
    const screenTex = makeScreenTexture("ASCENTA", routeLabel);
    const bigScreenTex = makeScreenTexture(flightNo, routeLabel);

    // Sky seen through a window: layered clouds, sun glow, and — for the
    // rows beside the wing — the wing itself with its engine and winglet.
    const makeSky = (withWing: boolean) => {
      const c = newCanvas(256, 320);
      const g = c.getContext("2d");
      if (g) {
        const grad = g.createLinearGradient(0, 0, 0, 320);
        grad.addColorStop(0, "#2b74d6");
        grad.addColorStop(0.45, "#79b6f2");
        grad.addColorStop(0.78, "#cfeaff");
        grad.addColorStop(1, "#f4faff");
        g.fillStyle = grad;
        g.fillRect(0, 0, 256, 320);
        const sun = g.createRadialGradient(208, 42, 4, 208, 42, 90);
        sun.addColorStop(0, "rgba(255,252,230,0.95)");
        sun.addColorStop(0.25, "rgba(255,244,200,0.45)");
        sun.addColorStop(1, "rgba(255,244,200,0)");
        g.fillStyle = sun;
        g.fillRect(0, 0, 256, 320);
        // Distant cloud layer.
        const puff = (cx: number, cy: number, s: number, alpha: number) => {
          g.fillStyle = `rgba(255,255,255,${alpha})`;
          for (const [dx, dy, r] of [[-26, 4, 15], [0, -4, 21], [26, 3, 16], [8, 8, 18], [-12, 9, 14]] as const) {
            g.beginPath();
            g.arc(cx + dx * s, cy + dy * s, r * s, 0, Math.PI * 2);
            g.fill();
          }
          g.fillStyle = `rgba(160,190,230,${alpha * 0.35})`;
          g.beginPath();
          g.ellipse(cx, cy + 12 * s, 40 * s, 8 * s, 0, 0, Math.PI * 2);
          g.fill();
        };
        puff(52, 208, 0.9, 0.75);
        puff(196, 238, 1.15, 0.85);
        puff(120, 282, 1.3, 0.95);
        puff(228, 150, 0.6, 0.55);
        puff(30, 120, 0.55, 0.5);
        if (withWing) {
          // Wing sweeping out from the lower-left, engine slung beneath.
          const wingGrad = g.createLinearGradient(0, 190, 0, 320);
          wingGrad.addColorStop(0, "#e8eef7");
          wingGrad.addColorStop(0.55, "#aebdd2");
          wingGrad.addColorStop(1, "#7186a3");
          g.fillStyle = wingGrad;
          g.beginPath();
          g.moveTo(0, 268);
          g.lineTo(150, 216);
          g.lineTo(246, 200);
          g.lineTo(252, 214);
          g.lineTo(120, 258);
          g.lineTo(0, 306);
          g.closePath();
          g.fill();
          g.fillStyle = "rgba(40,60,95,0.35)";
          g.fillRect(30, 258, 190, 3);
          g.fillRect(52, 246, 160, 2.4);
          // Engine nacelle + intake.
          g.fillStyle = "#8fa2bd";
          g.beginPath();
          g.ellipse(120, 268, 30, 13, -0.12, 0, Math.PI * 2);
          g.fill();
          g.fillStyle = "#1b2a44";
          g.beginPath();
          g.ellipse(146, 264, 10.5, 10.5, 0, 0, Math.PI * 2);
          g.fill();
          g.fillStyle = "#5f7ca6";
          g.beginPath();
          g.arc(146, 264, 4, 0, Math.PI * 2);
          g.fill();
          // Winglet in Ascenta navy with an amber tip.
          g.fillStyle = "#0e2a63";
          g.beginPath();
          g.moveTo(238, 202);
          g.lineTo(252, 176);
          g.lineTo(258, 178);
          g.lineTo(252, 214);
          g.closePath();
          g.fill();
          g.fillStyle = "#ffb020";
          g.fillRect(249, 176, 7, 5);
        }
      }
      const tex = canvasTex(c);
      tex.wrapS = THREE.RepeatWrapping;
      return tex;
    };
    const skyTex = makeSky(false);
    const wingTex = makeSky(true);

    const exitCanvas = newCanvas(128, 40);
    const eg = exitCanvas.getContext("2d");
    if (eg) {
      eg.fillStyle = "#200606";
      eg.fillRect(0, 0, 128, 40);
      eg.fillStyle = "#ff6a5e";
      eg.font = "bold 27px sans-serif";
      eg.textAlign = "center";
      eg.fillText("EXIT", 64, 30);
    }
    const exitTex = canvasTex(exitCanvas);

    const fabricEconomy = makeQuilted("#14548f", "#0a2f52", "#d4af37");
    const fabricTaken = makeFabric("#4a5468", "#aebadd", "#8b98b5");
    const leatherBusiness = makeQuilted("#3b2566", "#1e1238", "#d4af37");
    const leatherFirst = makeQuilted("#7a4a12", "#3d2406", "#ffe9a8");

    // ------------------------------------------------------------ materials
    const wallTex = makeWall();
    const shellMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.82, metalness: 0.03, side: THREE.BackSide });
    const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.85, metalness: 0.03 });
    const floorMat = new THREE.MeshStandardMaterial({ map: makeCarpet(), roughness: 0.94, metalness: 0.02 });
    const runnerMat = new THREE.MeshStandardMaterial({ map: makeRunner(), roughness: 0.92 });
    const ledMat = new THREE.MeshBasicMaterial({ color: 0x54c8ff });
    const binMat = new THREE.MeshPhysicalMaterial({ color: 0xcdd8ea, roughness: 0.38, metalness: 0.06, clearcoat: 0.5, clearcoatRoughness: 0.4 });
    const binUnderMat = new THREE.MeshStandardMaterial({ color: 0x39496a, roughness: 0.65, metalness: 0.15 });
    const ceilLightMat = new THREE.MeshBasicMaterial({ color: 0xfff3da });
    const darkPlastic = new THREE.MeshStandardMaterial({ color: 0x232c42, roughness: 0.55, metalness: 0.2 });
    const shellBackMat = new THREE.MeshPhysicalMaterial({ color: 0x2a3350, roughness: 0.42, metalness: 0.1, clearcoat: 0.4, clearcoatRoughness: 0.5 });
    const trayMat = new THREE.MeshPhysicalMaterial({ color: 0xd7deeb, roughness: 0.35, metalness: 0.05, clearcoat: 0.6, clearcoatRoughness: 0.35 });
    const metalMat = new THREE.MeshStandardMaterial({ color: 0xb9c4d6, roughness: 0.28, metalness: 0.9 });
    const frameMat = new THREE.MeshStandardMaterial({ color: 0xe6ecf6, roughness: 0.35, metalness: 0.25 });
    const beltMat = new THREE.MeshStandardMaterial({ color: 0x27324e, roughness: 0.85 });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xcfe8ff,
      transparent: true,
      opacity: 0.16,
      roughness: 0.05,
      metalness: 0,
      clearcoat: 1,
      clearcoatRoughness: 0.06,
    });
    const seatMats: Record<CabinSeat["cabinClass"], THREE.MeshPhysicalMaterial> = {
      first: new THREE.MeshPhysicalMaterial({ map: leatherFirst, roughness: 0.32, metalness: 0.05, clearcoat: 0.55, clearcoatRoughness: 0.35, sheen: 0.4, sheenColor: new THREE.Color(0xffd98a) }),
      business: new THREE.MeshPhysicalMaterial({ map: leatherBusiness, roughness: 0.36, metalness: 0.04, clearcoat: 0.45, clearcoatRoughness: 0.4, sheen: 0.3, sheenColor: new THREE.Color(0xc9b8ff) }),
      economy: new THREE.MeshPhysicalMaterial({ map: fabricEconomy, roughness: 0.5, metalness: 0.03, clearcoat: 0.3, clearcoatRoughness: 0.45, sheen: 0.25, sheenColor: new THREE.Color(0x9fd8ff) }),
    };
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xd4af37, roughness: 0.22, metalness: 1 });
    const goldBrightMat = new THREE.MeshStandardMaterial({ color: 0xffd766, roughness: 0.16, metalness: 1, emissive: 0x442c00, emissiveIntensity: 0.35 });
    const pillowMats: Record<CabinSeat["cabinClass"], THREE.MeshStandardMaterial> = {
      first: new THREE.MeshStandardMaterial({ color: 0xf5e6c8, roughness: 0.92 }),
      business: new THREE.MeshStandardMaterial({ color: 0xd8cfff, roughness: 0.92 }),
      economy: new THREE.MeshStandardMaterial({ color: 0xdbeafe, roughness: 0.92 }),
    };
    const blanketMats: Record<CabinSeat["cabinClass"], THREE.MeshStandardMaterial> = {
      first: new THREE.MeshStandardMaterial({ color: 0x8a1f2d, roughness: 0.96 }),
      business: new THREE.MeshStandardMaterial({ color: 0x2f1f5e, roughness: 0.96 }),
      economy: new THREE.MeshStandardMaterial({ color: 0x0f4c75, roughness: 0.96 }),
    };
    const takenMat = new THREE.MeshStandardMaterial({ map: fabricTaken, roughness: 0.9 });
    const screenMat = new THREE.MeshBasicMaterial({ map: screenTex });
    const screenBezelMat = new THREE.MeshStandardMaterial({ color: 0x0c1220, roughness: 0.35, metalness: 0.3 });
    const highlightMat = new THREE.MeshBasicMaterial({ color: 0xffb020, transparent: true, opacity: 0.85 });
    const curtainMat = new THREE.MeshStandardMaterial({
      color: 0x14607a,
      roughness: 0.95,
      transparent: true,
      opacity: 0.38,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    for (const m of [shellMat, wallMat, floorMat, runnerMat, binMat, binUnderMat, darkPlastic, frameMat, takenMat, curtainMat, shellBackMat, trayMat, beltMat, goldMat, goldBrightMat, ...Object.values(seatMats), ...Object.values(pillowMats), ...Object.values(blanketMats)]) {
      m.envMapIntensity = 0.45;
    }
    metalMat.envMapIntensity = 0.9;
    goldMat.envMapIntensity = 1.2;
    goldBrightMat.envMapIntensity = 1.2;

    // ------------------------------------------------------------ shell
    const cabinLen = cabinBack - cabinFront;
    const midZ = (cabinFront + cabinBack) / 2;
    const shell = new THREE.Mesh(new THREE.CylinderGeometry(1.95, 1.95, cabinLen, 36, 1, true), shellMat);
    shell.rotation.x = Math.PI / 2;
    shell.scale.set(1, 1, 0.78);
    shell.position.set(0, 0.95, midZ);
    scene.add(shell);

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(3.9, cabinLen), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, midZ);
    floor.receiveShadow = true;
    scene.add(floor);
    const runner = new THREE.Mesh(new THREE.PlaneGeometry(0.56, cabinLen), runnerMat);
    runner.rotation.x = -Math.PI / 2;
    runner.position.set(0, 0.006, midZ);
    runner.receiveShadow = true;
    scene.add(runner);
    for (const side of [-1, 1]) {
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.012, cabinLen), ledMat);
      led.position.set(side * 0.31, 0.009, midZ);
      scene.add(led);
    }

    // Bulkheads: front with door + big screen, plain tail wall.
    const front = new THREE.Mesh(new THREE.PlaneGeometry(3.9, 2.5), wallMat);
    front.position.set(0, 1.25, cabinFront);
    scene.add(front);
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.82, 1.95, 0.06), darkPlastic);
    door.position.set(0, 0.98, cabinFront + 0.04);
    scene.add(door);
    const bigScreenBezel = new THREE.Mesh(new THREE.BoxGeometry(1.47, 0.96, 0.04), screenBezelMat);
    bigScreenBezel.position.set(-1.15, 1.72, cabinFront + 0.03);
    scene.add(bigScreenBezel);
    const bigScreen = new THREE.Mesh(new THREE.PlaneGeometry(1.35, 0.84), new THREE.MeshBasicMaterial({ map: bigScreenTex }));
    bigScreen.position.set(-1.15, 1.72, cabinFront + 0.06);
    scene.add(bigScreen);
    const tail = new THREE.Mesh(new THREE.PlaneGeometry(3.9, 2.5), wallMat);
    tail.rotation.y = Math.PI;
    tail.position.set(0, 1.25, cabinBack);
    scene.add(tail);

    // Overhead bins: glossy shells with door seams, a dark PSU underside
    // carrying a warm reading-light dot at every row, and cove lighting.
    for (const side of [-1, 1]) {
      const bin = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.4, cabinLen - 1.2), binMat);
      bin.position.set(side * 1.42, 2.04, midZ);
      bin.rotation.z = side * -0.1;
      bin.castShadow = true;
      scene.add(bin);
      const under = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.04, cabinLen - 1.2), binUnderMat);
      under.position.set(side * 1.4, 1.83, midZ);
      scene.add(under);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.015, cabinLen - 1.2), ceilLightMat);
      strip.position.set(side * 1.08, 1.86, midZ);
      scene.add(strip);
      const seamGeo = new THREE.BoxGeometry(0.68, 0.012, 0.014);
      for (let z = cabinFront + 1.6; z < cabinBack - 0.8; z += 1.9) {
        const seam = new THREE.Mesh(seamGeo, binUnderMat);
        seam.position.set(side * 1.42, 1.86, z);
        scene.add(seam);
      }
    }
    const psuGeo = new THREE.CircleGeometry(0.021, 10);
    const rowsSeen = new Set<number>();
    for (const s of seats) rowsSeen.add(s.row);
    for (const row of rowsSeen) {
      const z = rowZ(row);
      for (const side of [-1, 1]) {
        const lamp = new THREE.Mesh(psuGeo, ceilLightMat);
        lamp.rotation.x = Math.PI / 2;
        lamp.position.set(side * 1.32, 1.806, z);
        scene.add(lamp);
      }
    }

    // Windows: sky disc (wing view beside the middle rows) behind real
    // glass, framed by a deep reveal ring and a shade rail on top.
    const winGeo = new THREE.CircleGeometry(0.21, 28);
    const ringGeo = new THREE.TorusGeometry(0.225, 0.02, 10, 32);
    const glassGeo = new THREE.CircleGeometry(0.205, 28);
    const skyMatPlain = new THREE.MeshBasicMaterial({ map: skyTex });
    const skyMatWing = new THREE.MeshBasicMaterial({ map: wingTex });
    for (const row of rowsSeen) {
      const z = rowZ(row);
      const overWing = row >= 6 && row <= 11;
      for (const side of [-1, 1]) {
        const grp = new THREE.Group();
        grp.position.set(side * 1.82, 1.42, z);
        grp.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
        const disc = new THREE.Mesh(winGeo, overWing ? skyMatWing : skyMatPlain);
        disc.scale.set(1, 1.3, 1);
        disc.position.z = -0.012;
        grp.add(disc);
        const ring = new THREE.Mesh(ringGeo, frameMat);
        ring.scale.set(1, 1.3, 1);
        ring.position.z = 0.012;
        grp.add(ring);
        const glass = new THREE.Mesh(glassGeo, glassMat);
        glass.scale.set(1, 1.3, 1);
        glass.position.z = 0.02;
        grp.add(glass);
        scene.add(grp);
      }
    }

    // Class divider curtains + EXIT signs.
    for (const boundary of [rowZ(2) + 0.78, rowZ(5) + 0.78]) {
      for (const side of [-1, 1]) {
        const curtain = new THREE.Mesh(new THREE.PlaneGeometry(1.58, 2.15, 12, 1), curtainMat);
        const posAttr = curtain.geometry.getAttribute("position");
        for (let i = 0; i < posAttr.count; i++) {
          const x = posAttr.getX(i);
          posAttr.setZ(i, Math.sin((x + 0.79) * 14) * 0.022);
        }
        posAttr.needsUpdate = true;
        curtain.geometry.computeVertexNormals();
        curtain.position.set(side * 1.06, 1.28, boundary);
        curtain.renderOrder = 2;
        scene.add(curtain);
      }
      for (const facing of [0, Math.PI]) {
        const sign = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.16), new THREE.MeshBasicMaterial({ map: exitTex }));
        sign.rotation.y = facing;
        sign.position.set(0, 2.24, boundary + (facing === 0 ? 0.02 : -0.02));
        scene.add(sign);
      }
    }

    // ------------------------------------------------------------ seats
    const cushionGeo = new THREE.BoxGeometry(0.46, 0.12, 0.45);
    const backGeo = new THREE.BoxGeometry(0.46, 0.62, 0.11);
    const backShellGeo = new THREE.BoxGeometry(0.48, 0.66, 0.035);
    const headGeo = new THREE.BoxGeometry(0.3, 0.17, 0.09);
    const headWingGeo = new THREE.BoxGeometry(0.07, 0.15, 0.1);
    const legGeo = new THREE.BoxGeometry(0.05, 0.36, 0.05);
    const armPostGeo = new THREE.BoxGeometry(0.045, 0.17, 0.045);
    const armPadGeo = new THREE.BoxGeometry(0.075, 0.05, 0.38);
    const trayGeo = new THREE.BoxGeometry(0.37, 0.44, 0.018);
    const bezelGeo = new THREE.BoxGeometry(0.38, 0.26, 0.02);
    const screenGeo = new THREE.PlaneGeometry(0.34, 0.22);
    const beltGeo = new THREE.BoxGeometry(0.4, 0.016, 0.055);
    const buckleGeo = new THREE.BoxGeometry(0.07, 0.025, 0.06);
    const highlightGeo = new THREE.BoxGeometry(0.54, 0.8, 0.05);
    // Premium seat extras: side bolsters, leg rest, pillow, folded blanket,
    // gold piping / trim and a plush top pad over the cushion.
    const bolsterGeo = new THREE.BoxGeometry(0.09, 0.14, 0.42);
    const topPadGeo = new THREE.BoxGeometry(0.44, 0.05, 0.43);
    const legRestGeo = new THREE.BoxGeometry(0.42, 0.09, 0.34);
    const legRestPadGeo = new THREE.BoxGeometry(0.4, 0.045, 0.32);
    const pillowGeo = new THREE.BoxGeometry(0.26, 0.2, 0.09);
    const pillowPipingGeo = new THREE.BoxGeometry(0.28, 0.22, 0.02);
    const blanketGeo = new THREE.BoxGeometry(0.34, 0.055, 0.3);
    const blanketFoldGeo = new THREE.BoxGeometry(0.34, 0.03, 0.1);
    const goldPipeGeo = new THREE.BoxGeometry(0.012, 0.012, 0.43);
    const goldBackTrimGeo = new THREE.BoxGeometry(0.47, 0.018, 0.018);
    const goldBadgeGeo = new THREE.BoxGeometry(0.1, 0.035, 0.012);
    const backBolsterGeo = new THREE.BoxGeometry(0.08, 0.52, 0.1);

    const raycastTargets: THREE.Mesh[] = [];
    highlightRef.current.clear();
    seatPosRef.current.clear();

    for (const seat of seats) {
      const x = COL_X[seat.col] ?? 0;
      const z = rowZ(seat.row);
      seatPosRef.current.set(seat.id, { x, z });
      const taken = seat.status !== "free";
      const mat = taken ? takenMat : seatMats[seat.cabinClass];
      const grp = new THREE.Group();
      grp.position.set(x, 0, z);
      // Wider, plusher seats by class: First widest, then Business, then
      // a noticeably wider-than-before Economy cushion.
      const widthScale = seat.cabinClass === "first" ? 1.22 : seat.cabinClass === "business" ? 1.14 : 1.06;
      const luxury = !taken;
      if (seat.cabinClass === "first") grp.scale.setScalar(1.12);
      else if (seat.cabinClass === "business") grp.scale.setScalar(1.05);

      // Metal seat legs.
      for (const lx of [-0.16, 0.16]) {
        const leg = new THREE.Mesh(legGeo, metalMat);
        leg.position.set(lx * widthScale, 0.18, -0.08);
        grp.add(leg);
      }

      // Cushion — wider, thicker, with a plush quilted top pad, raised
      // side bolsters and gold piping down both edges.
      const cushion = new THREE.Mesh(cushionGeo, mat);
      cushion.scale.set(widthScale, 1.35, 1.08);
      cushion.position.y = 0.47;
      cushion.castShadow = true;
      cushion.receiveShadow = true;
      cushion.userData.seatId = seat.id;
      grp.add(cushion);
      raycastTargets.push(cushion);
      if (luxury) {
        const topPad = new THREE.Mesh(topPadGeo, mat);
        topPad.scale.x = widthScale;
        topPad.position.set(0, 0.565, -0.01);
        topPad.castShadow = true;
        topPad.userData.seatId = seat.id;
        grp.add(topPad);
        raycastTargets.push(topPad);
        for (const bs of [-1, 1]) {
          const bolster = new THREE.Mesh(bolsterGeo, mat);
          bolster.position.set(bs * 0.235 * widthScale, 0.53, -0.01);
          bolster.rotation.z = bs * -0.12;
          bolster.castShadow = true;
          grp.add(bolster);
          const pipe = new THREE.Mesh(goldPipeGeo, goldMat);
          pipe.position.set(bs * 0.19 * widthScale, 0.575, -0.01);
          grp.add(pipe);
        }
        // Leg rest: padded, angled up in front of the cushion (longest
        // in First, shorter calf rest in Business, footrest in Economy).
        const legLen = seat.cabinClass === "first" ? 1 : seat.cabinClass === "business" ? 0.78 : 0.5;
        const legRest = new THREE.Mesh(legRestGeo, mat);
        legRest.scale.set(widthScale * 0.92, 1, legLen);
        legRest.position.set(0, 0.34, -0.36 - legLen * 0.1);
        legRest.rotation.x = 0.42;
        legRest.castShadow = true;
        grp.add(legRest);
        const legPad = new THREE.Mesh(legRestPadGeo, mat);
        legPad.scale.set(widthScale * 0.92, 1, legLen);
        legPad.position.set(0, 0.385, -0.36 - legLen * 0.1);
        legPad.rotation.x = 0.42;
        grp.add(legPad);
        // Folded blanket draped on the left of the cushion + a soft
        // pillow leaning on the backrest (gold-edged in First).
        const blanket = new THREE.Mesh(blanketGeo, blanketMats[seat.cabinClass]);
        blanket.scale.x = widthScale * 0.8;
        blanket.position.set(-0.1 * widthScale, 0.61, 0.02);
        blanket.rotation.set(0, 0.16, 0.04);
        blanket.castShadow = true;
        grp.add(blanket);
        const fold = new THREE.Mesh(blanketFoldGeo, goldMat);
        fold.scale.x = widthScale * 0.8;
        fold.position.set(-0.1 * widthScale, 0.645, -0.08);
        fold.rotation.set(0, 0.16, 0.04);
        grp.add(fold);
        const pillow = new THREE.Mesh(pillowGeo, pillowMats[seat.cabinClass]);
        pillow.position.set(0.09 * widthScale, 0.78, 0.17);
        pillow.rotation.set(-0.22, -0.18, 0.08);
        pillow.castShadow = true;
        grp.add(pillow);
        if (seat.cabinClass !== "economy") {
          const piping = new THREE.Mesh(pillowPipingGeo, goldBrightMat);
          piping.position.set(0.09 * widthScale, 0.78, 0.165);
          piping.rotation.set(-0.22, -0.18, 0.08);
          piping.scale.set(1, 1, 0.4);
          grp.add(piping);
        }
      }

      // Seatbelt across the cushion with a metal buckle (gold in First).
      const belt = new THREE.Mesh(beltGeo, beltMat);
      belt.scale.x = widthScale;
      belt.position.set(-0.02, 0.6, -0.05);
      belt.rotation.y = 0.28;
      grp.add(belt);
      const buckle = new THREE.Mesh(buckleGeo, seat.cabinClass === "first" && luxury ? goldBrightMat : metalMat);
      buckle.position.set(0.1, 0.605, -0.1);
      buckle.rotation.y = 0.28;
      grp.add(buckle);

      // Backrest + hard shell behind it — wider, with quilted side
      // bolsters and a gold trim line + badge across the top.
      const back = new THREE.Mesh(backGeo, mat);
      back.scale.set(widthScale, 1.06, 1.15);
      back.position.set(0, 0.82, 0.25);
      back.rotation.x = -0.1;
      back.castShadow = true;
      back.userData.seatId = seat.id;
      grp.add(back);
      raycastTargets.push(back);
      if (luxury) {
        for (const bs of [-1, 1]) {
          const bb = new THREE.Mesh(backBolsterGeo, mat);
          bb.position.set(bs * 0.21 * widthScale, 0.82, 0.21);
          bb.rotation.x = -0.1;
          grp.add(bb);
        }
        const trim = new THREE.Mesh(goldBackTrimGeo, goldMat);
        trim.scale.x = widthScale;
        trim.position.set(0, 1.13, 0.185);
        trim.rotation.x = -0.1;
        grp.add(trim);
        const badge = new THREE.Mesh(goldBadgeGeo, goldBrightMat);
        badge.position.set(0, 1.05, 0.178);
        badge.rotation.x = -0.1;
        grp.add(badge);
      }
      const backShell = new THREE.Mesh(backShellGeo, shellBackMat);
      backShell.position.set(0, 0.79, 0.315);
      backShell.rotation.x = -0.1;
      backShell.castShadow = true;
      grp.add(backShell);

      // IFE screen with bezel, set into the shell.
      const bezel = new THREE.Mesh(bezelGeo, screenBezelMat);
      bezel.position.set(0, 0.94, 0.338);
      bezel.rotation.x = -0.1;
      grp.add(bezel);
      const screen = new THREE.Mesh(screenGeo, screenMat);
      screen.position.set(0, 0.94, 0.35);
      screen.rotation.x = -0.1;
      grp.add(screen);

      // Folded tray table filling the lower seatback (its lower band reads
      // as the seat pocket on the shared tray panel).
      const tray = new THREE.Mesh(trayGeo, trayMat);
      tray.position.set(0, 0.53, 0.338);
      tray.rotation.x = -0.1;
      grp.add(tray);

      // Headrest with fold-out side wings — wider and thicker, gold
      // piping strip underneath in the premium classes.
      const head = new THREE.Mesh(headGeo, mat);
      head.scale.set(widthScale * 1.05, 1.15, 1.2);
      head.position.set(0, 1.2, 0.28);
      head.rotation.x = -0.1;
      head.castShadow = true;
      grp.add(head);
      for (const hs of [-1, 1]) {
        const wing = new THREE.Mesh(headWingGeo, mat);
        wing.scale.set(1, 1.15, 1.15);
        wing.position.set(hs * 0.185 * widthScale, 1.2, 0.26);
        wing.rotation.set(-0.1, hs * 0.5, 0);
        grp.add(wing);
      }
      if (luxury && seat.cabinClass !== "economy") {
        const headTrim = new THREE.Mesh(goldBackTrimGeo, goldMat);
        headTrim.scale.set(widthScale * 0.62, 0.8, 0.8);
        headTrim.position.set(0, 1.09, 0.24);
        headTrim.rotation.x = -0.1;
        grp.add(headTrim);
      }

      // Armrests on both sides: post + wide padded leather top with a
      // gold inlay strip on the premium classes.
      for (const as of [-1, 1]) {
        const post = new THREE.Mesh(armPostGeo, darkPlastic);
        post.position.set(as * 0.275 * widthScale, 0.57, 0.05);
        grp.add(post);
        const pad = new THREE.Mesh(armPadGeo, luxury ? mat : darkPlastic);
        pad.scale.set(1.25, 1.3, 1.05);
        pad.position.set(as * 0.275 * widthScale, 0.69, 0.02);
        pad.castShadow = true;
        grp.add(pad);
        if (luxury) {
          const inlay = new THREE.Mesh(goldPipeGeo, goldMat);
          inlay.scale.set(0.8, 0.8, 1);
          inlay.position.set(as * 0.275 * widthScale, 0.725, 0.02);
          grp.add(inlay);
        }
      }

      const highlight = new THREE.Mesh(highlightGeo, highlightMat);
      highlight.position.set(0, 0.82, 0.36);
      highlight.rotation.x = -0.1;
      highlight.visible = selectedRef.current.has(seat.id);
      grp.add(highlight);
      highlightRef.current.set(seat.id, highlight);
      scene.add(grp);
    }

    // ------------------------------------------------------------ input
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let dragState: { px: number; py: number; moved: boolean } | null = null;

    const onPointerDown = (e: PointerEvent) => {
      dragState = { px: e.clientX, py: e.clientY, moved: false };
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!dragState || rig.mode === "anim") return;
      const dx = e.clientX - dragState.px;
      const dy = e.clientY - dragState.py;
      if (Math.abs(e.clientX - dragState.px) + Math.abs(e.clientY - dragState.py) > 6) dragState.moved = true;
      if (dragState.moved) {
        rig.yaw -= dx * 0.0046;
        rig.pitch = Math.max(-1.15, Math.min(1.15, rig.pitch - dy * 0.0046));
        dragState.px = e.clientX;
        dragState.py = e.clientY;
      }
    };
    const onPointerUp = (e: PointerEvent) => {
      const wasDrag = dragState?.moved;
      dragState = null;
      if (wasDrag || rig.mode === "anim") return;
      const rect = renderer!.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObjects(raycastTargets, false)[0];
      const seatId = hit?.object.userData.seatId as string | undefined;
      if (!seatId) return;
      const seat = seatsRef.current.find((s) => s.id === seatId);
      if (!seat || seat.status !== "free") return;
      if (selectedRef.current.has(seat.id)) {
        callbacksRef.current.onToggle(seat);
        callbacksRef.current.onSit(null);
      } else {
        callbacksRef.current.onToggle(seat);
        callbacksRef.current.onSit(seat.id);
      }
    };
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("pointerup", onPointerUp);

    const keyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowUp" || e.key === "w" || e.key === "W") flagsRef.current.f = true;
      else if (e.key === "ArrowDown" || e.key === "s" || e.key === "S") flagsRef.current.b = true;
      else if (e.key === "ArrowLeft" || e.key === "a" || e.key === "A") flagsRef.current.l = true;
      else if (e.key === "ArrowRight" || e.key === "d" || e.key === "D") flagsRef.current.r = true;
      else return;
      e.preventDefault();
    };
    const keyUp = (e: KeyboardEvent) => {
      if (e.key === "ArrowUp" || e.key === "w" || e.key === "W") flagsRef.current.f = false;
      else if (e.key === "ArrowDown" || e.key === "s" || e.key === "S") flagsRef.current.b = false;
      else if (e.key === "ArrowLeft" || e.key === "a" || e.key === "A") flagsRef.current.l = false;
      else if (e.key === "ArrowRight" || e.key === "d" || e.key === "D") flagsRef.current.r = false;
    };
    mount.addEventListener("keydown", keyDown);
    mount.addEventListener("keyup", keyUp);

    const resize = () => {
      const w = mount.clientWidth || 1;
      const h = mount.clientHeight || 1;
      renderer!.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(mount);

    const clock = new THREE.Clock();
    const render = () => {
      if (disposed) return;
      raf = requestAnimationFrame(render);
      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.elapsedTime;
      const flags = flagsRef.current;

      if (rig.mode === "anim") {
        const k = 1 - Math.exp(-dt * 3.4);
        rig.pos.lerp(rig.animTo, k);
        let dy = rig.animYaw - rig.yaw;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        rig.yaw += dy * k;
        rig.pitch += (rig.animPitch - rig.pitch) * k;
        if (rig.pos.distanceTo(rig.animTo) < 0.02) {
          rig.pos.copy(rig.animTo);
          rig.mode = rig.animThen;
        }
      } else {
        if (flags.l) rig.yaw += dt * 1.5;
        if (flags.r) rig.yaw -= dt * 1.5;
        if (rig.mode === "walk" && (flags.f || flags.b)) {
          const dir = flags.f ? 1 : -1;
          const speed = 2.3 * dt * dir;
          rig.pos.x += -Math.sin(rig.yaw) * speed;
          rig.pos.z += -Math.cos(rig.yaw) * speed;
          rig.pos.x = Math.max(-0.18, Math.min(0.18, rig.pos.x));
          rig.pos.z = Math.max(cabinFront + 0.9, Math.min(cabinBack - 0.9, rig.pos.z));
        }
      }

      camera.position.copy(rig.pos);
      if (rig.mode === "seat" && !reduced) camera.position.y += Math.sin(t * 1.3) * 0.004;
      camera.rotation.order = "YXZ";
      camera.rotation.y = rig.yaw;
      camera.rotation.x = rig.pitch;
      camera.rotation.z = 0;
      highlightMat.opacity = 0.6 + 0.3 * Math.sin(t * 4);

      // The world outside drifts past: clouds slide slowly across the
      // windows and the wing bobs almost imperceptibly, as in flight.
      if (!reduced) {
        skyTex.offset.x = (t * 0.006) % 1;
        wingTex.offset.x = (t * 0.006) % 1;
        wingTex.offset.y = Math.sin(t * 0.6) * 0.008;
      }

      try {
        renderer!.render(scene, camera);
      } catch {
        disposed = true;
        setFailed(true);
      }
    };
    render();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      observer.disconnect();
      renderer!.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer!.domElement.removeEventListener("pointermove", onPointerMove);
      renderer!.domElement.removeEventListener("pointerup", onPointerUp);
      mount.removeEventListener("keydown", keyDown);
      mount.removeEventListener("keyup", keyUp);
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          const mat = obj.material as THREE.Material | THREE.Material[];
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else mat.dispose();
        }
      });
      for (const d of disposables) d.dispose();
      pmrem.dispose();
      renderer?.dispose();
      renderer?.domElement.remove();
      if (rigRef.current === rig) rigRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seatsKey, routeLabel, flightNo]);

  const t = props.t;
  const seated = props.seatedId !== null;
  const hold = (key: "f" | "b" | "l" | "r") => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      flagsRef.current[key] = true;
    },
    onPointerUp: () => (flagsRef.current[key] = false),
    onPointerLeave: () => (flagsRef.current[key] = false),
    onPointerCancel: () => (flagsRef.current[key] = false),
  });
  const btnCls =
    "pointer-events-auto flex h-12 items-center gap-1.5 rounded-full border border-white/25 bg-black/45 px-4 text-sm font-bold text-white backdrop-blur-md transition active:bg-black/70";

  if (failed) {
    return (
      <div className="grid h-full w-full place-items-center bg-[var(--surface)] p-6 text-center">
        <p className="text-sm text-[var(--dim)]">{t.cabinFallback}</p>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#0a1830]" tabIndex={0} aria-label={t.insideNow}>
      <div ref={mountRef} className="absolute inset-0" />
      <div className="pointer-events-none absolute left-3 top-3 rounded-full bg-black/45 px-3.5 py-1.5 text-xs font-bold text-white backdrop-blur-md">
        {seated ? `${t.seatedNow} · ${props.seatedId}` : t.insideNow}
      </div>
      <p className="pointer-events-none absolute right-3 top-3 hidden max-w-56 text-right text-[11px] font-medium leading-snug text-white/75 sm:block">
        {seated ? t.seatedHint : t.walkHint}
      </p>
      <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-end justify-center gap-2 p-3 pb-safe">
        {seated ? (
          <button type="button" onClick={() => props.onSit(null)} className={`${btnCls} bg-[var(--accent)] text-[var(--on-accent)]`}>
            ↑ {t.standUp}
          </button>
        ) : (
          <>
            <button type="button" aria-label={t.lookLeft} {...hold("l")} onClick={() => yawTapRef.current(0.45)} className={btnCls}>
              ◀ <span className="hidden sm:inline">{t.lookLeft}</span>
            </button>
            <button type="button" aria-label={t.moveForward} {...hold("f")} className={`${btnCls} bg-[var(--accent)] text-[var(--on-accent)]`}>
              ▲ {t.moveForward}
            </button>
            <button type="button" aria-label={t.moveBack} {...hold("b")} className={btnCls}>
              ▼ {t.moveBack}
            </button>
            <button type="button" aria-label={t.lookRight} {...hold("r")} onClick={() => yawTapRef.current(-0.45)} className={btnCls}>
              <span className="hidden sm:inline">{t.lookRight}</span> ▶
            </button>
          </>
        )}
      </div>
    </div>
  );
}
