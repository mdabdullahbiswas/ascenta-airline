// Real-time three.js hero: a stylized Ascenta jet banking gently over a
// night-sky starfield with drifting cloud sprites. Pure decoration behind
// the search panel — if WebGL is unavailable the hero gradient still
// carries the scene, so initialisation is fully guarded.

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

export function PlaneScene() {
  const mountRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    let renderer: THREE.WebGLRenderer | null = null;
    let raf = 0;
    let disposed = false;

    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      return;
    }
    if (!renderer) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    mount.appendChild(renderer.domElement);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x06122e, 0.028);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
    camera.position.set(6.8, 3.1, 11.5);
    camera.lookAt(1.2, 0.9, 0);

    scene.add(new THREE.HemisphereLight(0x9fd8ff, 0x0a1c44, 0.9));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(6, 9, 4);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x38bdf8, 1.4);
    rim.position.set(-8, 3, -6);
    scene.add(rim);

    // ------------------------------------------------------------- jet
    const jet = new THREE.Group();
    const livery = new THREE.MeshPhysicalMaterial({
      color: 0xdfe9ff,
      metalness: 0.55,
      roughness: 0.28,
      clearcoat: 0.6,
    });
    const navy = new THREE.MeshStandardMaterial({ color: 0x0e2a63, metalness: 0.4, roughness: 0.4 });
    const darkMetal = new THREE.MeshStandardMaterial({ color: 0x33415e, metalness: 0.9, roughness: 0.3 });

    const fuselage = new THREE.Mesh(new THREE.CapsuleGeometry(0.85, 5.6, 8, 24), livery);
    fuselage.rotation.z = Math.PI / 2;
    jet.add(fuselage);

    // Belly stripe in Ascenta navy.
    const stripe = new THREE.Mesh(new THREE.CapsuleGeometry(0.87, 5.2, 4, 24), navy);
    stripe.rotation.z = Math.PI / 2;
    stripe.scale.set(1, 0.32, 1);
    stripe.position.y = -0.52;
    jet.add(stripe);

    // Window band: a dark cheatline strip with individual lit windows
    // punched along it, like a real cabin at dusk.
    const windows = new THREE.Mesh(
      new THREE.BoxGeometry(4.6, 0.2, 1.74),
      new THREE.MeshStandardMaterial({ color: 0x0b1c3f, roughness: 0.25, metalness: 0.4 }),
    );
    windows.position.set(0.2, 0.28, 0);
    jet.add(windows);
    const winMat = new THREE.MeshStandardMaterial({ color: 0x201a08, emissive: 0xffca7a, emissiveIntensity: 1.8 });
    const winGeo = new THREE.CircleGeometry(0.055, 10);
    for (let i = 0; i < 15; i++) {
      for (const side of [1, -1]) {
        if (i % 5 === 3) continue; // a few dark windows, as on a real flight
        const win = new THREE.Mesh(winGeo, winMat);
        win.position.set(-1.85 + i * 0.29, 0.29, side * 0.878);
        if (side === -1) win.rotation.y = Math.PI;
        win.scale.set(1, 1.35, 1);
        jet.add(win);
      }
    }
    // Cockpit glazing.
    const cockpit = new THREE.Mesh(
      new THREE.BoxGeometry(0.34, 0.17, 0.9),
      new THREE.MeshPhysicalMaterial({ color: 0x0a1830, roughness: 0.08, metalness: 0.2, clearcoat: 1 }),
    );
    cockpit.position.set(3.32, 0.42, 0);
    jet.add(cockpit);
    // Roof antennas + a pulsing red beacon on the belly.
    const antennaMat = darkMetal;
    for (const ax of [1.4, -0.4, -1.9]) {
      const ant = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.22, 8), antennaMat);
      ant.position.set(ax, 0.92, 0);
      jet.add(ant);
    }
    const beaconMat = new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff2222, emissiveIntensity: 0.4 });
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 10), beaconMat);
    beacon.position.set(0.2, -0.82, 0);
    jet.add(beacon);

    // Swept wings from an extruded planform shape.
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 0);
    wingShape.lineTo(2.6, 0.55);
    wingShape.lineTo(3.4, 2.9);
    wingShape.lineTo(2.5, 3.0);
    wingShape.lineTo(0.4, 1.1);
    wingShape.lineTo(0, 1.0);
    wingShape.closePath();
    const wingGeo = new THREE.ExtrudeGeometry(wingShape, { depth: 0.09, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.03, bevelSegments: 1 });
    const navMats: THREE.MeshStandardMaterial[] = [];
    for (const side of [1, -1]) {
      const wing = new THREE.Mesh(wingGeo, livery);
      wing.rotation.x = Math.PI / 2;
      wing.scale.z = side;
      wing.position.set(-0.5, -0.15, 0);
      if (side === -1) wing.rotation.y = Math.PI;
      wing.position.z = side * 0.1;
      wing.castShadow = true;
      jet.add(wing);
      // Upturned winglet in navy at each tip.
      const winglet = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.5, 0.05), navy);
      winglet.position.set(1.95, 0.12, side * 3.0);
      winglet.rotation.z = -0.25;
      winglet.rotation.y = side * 0.5;
      jet.add(winglet);
      // Navigation light: red on the left wing, green on the right.
      const navMat = new THREE.MeshStandardMaterial({
        color: 0x111111,
        emissive: side === 1 ? 0x22ff66 : 0xff2222,
        emissiveIntensity: 2.6,
      });
      const nav = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 10), navMat);
      nav.position.set(1.95, -0.1, side * 3.05);
      jet.add(nav);
      navMats.push(navMat);
    }

    // Tail fin + stabilisers.
    const finShape = new THREE.Shape();
    finShape.moveTo(0, 0);
    finShape.lineTo(1.5, 0.2);
    finShape.lineTo(1.1, 1.7);
    finShape.lineTo(0.1, 1.7);
    finShape.closePath();
    const fin = new THREE.Mesh(
      new THREE.ExtrudeGeometry(finShape, { depth: 0.1, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 1 }),
      navy,
    );
    fin.position.set(-3.4, 0.55, -0.05);
    jet.add(fin);
    for (const side of [1, -1]) {
      const stab = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.07, 1.15), livery);
      stab.position.set(-3.3, 0.35, side * 0.6);
      stab.rotation.y = side * 0.35;
      jet.add(stab);
    }

    // Engines with glowing intakes.
    const glowMats: THREE.MeshStandardMaterial[] = [];
    for (const side of [1, -1]) {
      const engine = new THREE.Group();
      const nacelle = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.3, 1.15, 20), darkMetal);
      nacelle.rotation.z = Math.PI / 2;
      engine.add(nacelle);
      const glowMat = new THREE.MeshStandardMaterial({ color: 0x06122e, emissive: 0x38bdf8, emissiveIntensity: 2.4 });
      const intake = new THREE.Mesh(new THREE.CircleGeometry(0.28, 20), glowMat);
      intake.position.x = 0.59;
      intake.rotation.y = Math.PI / 2;
      engine.add(intake);
      glowMats.push(glowMat);
      engine.position.set(0.4, -0.75, side * 1.9);
      jet.add(engine);
    }

    jet.rotation.set(0.06, -0.5, 0.1);
    // Park the jet high and right of centre so it flies clear of the
    // headline and the search panel on both phone and desktop widths.
    const JET_BASE = { x: 2.3, y: 1.35 };
    jet.position.set(JET_BASE.x, JET_BASE.y, 0);
    scene.add(jet);

    // ------------------------------------------------------------- sky
    const starGeo = new THREE.BufferGeometry();
    const starCount = 420;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      starPos[i * 3] = (Math.random() - 0.5) * 90;
      starPos[i * 3 + 1] = (Math.random() - 0.5) * 46;
      starPos[i * 3 + 2] = -18 - Math.random() * 30;
    }
    starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
    const stars = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({ color: 0xcfe6ff, size: 0.14, transparent: true, opacity: 0.85, sizeAttenuation: true }),
    );
    scene.add(stars);

    // Soft round cloud sprites.
    const cloudCanvas = document.createElement("canvas");
    cloudCanvas.width = cloudCanvas.height = 128;
    const cctx = cloudCanvas.getContext("2d");
    if (cctx) {
      const grad = cctx.createRadialGradient(64, 64, 4, 64, 64, 62);
      grad.addColorStop(0, "rgba(190,220,255,0.55)");
      grad.addColorStop(1, "rgba(190,220,255,0)");
      cctx.fillStyle = grad;
      cctx.fillRect(0, 0, 128, 128);
    }
    const cloudTex = new THREE.CanvasTexture(cloudCanvas);
    const clouds: THREE.Sprite[] = [];
    for (let i = 0; i < 16; i++) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: cloudTex, transparent: true, opacity: 0.35 + Math.random() * 0.3, depthWrite: false }),
      );
      sprite.position.set((Math.random() - 0.5) * 42, -3.5 - Math.random() * 4.5, -4 - Math.random() * 14);
      const s = 7 + Math.random() * 9;
      sprite.scale.set(s, s * 0.42, 1);
      clouds.push(sprite);
      scene.add(sprite);
    }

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
      const t = clock.getElapsedTime();
      if (!reduced) {
        jet.position.y = JET_BASE.y + Math.sin(t * 0.7) * 0.22;
        jet.rotation.z = 0.1 + Math.sin(t * 0.45) * 0.045;
        jet.rotation.y = -0.5 + Math.sin(t * 0.3) * 0.07;
        for (const cloud of clouds) {
          cloud.position.x += 0.006;
          if (cloud.position.x > 26) cloud.position.x = -26;
        }
        const pulse = 2.2 + Math.sin(t * 5) * 0.5;
        for (const m of glowMats) m.emissiveIntensity = pulse;
        // Beacon flashes once a second; wingtip strobes double-blink.
        beaconMat.emissiveIntensity = Math.pow(Math.max(0, Math.sin(t * 3.4)), 8) * 5 + 0.3;
        const strobe = (t % 1.1) < 0.05 || ((t % 1.1) > 0.16 && (t % 1.1) < 0.21) ? 6 : 1.6;
        for (const m of navMats) m.emissiveIntensity = strobe;
      }
      try {
        renderer!.render(scene, camera);
      } catch {
        // A lost context must never take the page down with it.
        disposed = true;
      }
    };
    render();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      observer.disconnect();
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.Sprite) {
          obj.geometry?.dispose();
          const mat = obj.material as THREE.Material | THREE.Material[];
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else mat?.dispose();
        }
      });
      cloudTex.dispose();
      pmrem.dispose();
      renderer?.dispose();
      renderer?.domElement.remove();
    };
  }, []);

  return <div ref={mountRef} className="absolute inset-0" aria-hidden="true" />;
}
