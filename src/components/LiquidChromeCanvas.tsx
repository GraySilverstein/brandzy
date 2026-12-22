import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { coverUV } from '../lib/chrome-cover';

interface LiquidChromeCanvasProps {
  /** Called once after the first frame renders (parent pauses CSS drift). */
  onReady?: () => void;
  /** Called if WebGL/texture setup fails (parent keeps CSS fallback). */
  onUnavailable?: () => void;
}

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// ~11s broad cycle (2π / 0.57) with a slower fine-detail octave (~23s),
// so large folds migrate visibly while the composition stays recognizably
// the supplied image. A gentle travelling sweep moves highlights.
const FRAG = /* glsl */ `
  precision mediump float;
  varying vec2 vUv;
  uniform sampler2D uTex;
  uniform float uTime;
  uniform vec2 uScale;
  uniform vec2 uOffset;
  uniform float uAmp;

  void main() {
    vec2 uv = uOffset + vUv * uScale;
    float w1 = sin(uv.y * 9.0 + uTime * 0.57) * 0.62
             + sin(uv.y * 23.0 - uTime * 0.27) * 0.38;
    float w2 = cos(uv.x * 7.0 - uTime * 0.47) * 0.62
             + cos(uv.x * 19.0 + uTime * 0.23) * 0.38;
    vec2 duv = clamp(uv + vec2(w1, w2) * uAmp, vec2(0.001), vec2(0.999));
    vec3 col = texture2D(uTex, duv).rgb;
    float sweep = sin((vUv.x * 1.2 + vUv.y * 0.5) * 4.0 - uTime * 0.5);
    col *= 1.0 + sweep * 0.05;
    gl_FragColor = vec4(col, 1.0);
  }
`;

export const LiquidChromeCanvas: React.FC<LiquidChromeCanvasProps> = ({
  onReady,
  onUnavailable,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const onUnavailableRef = useRef(onUnavailable);
  onUnavailableRef.current = onUnavailable;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let renderer: THREE.WebGLRenderer | null = null;
    let rafId = 0;
    let running = true;
    let readyNotified = false;
    const notifyReady = () => {
      if (!readyNotified) {
        readyNotified = true;
        onReadyRef.current?.();
      }
    };

    const fail = () => {
      running = false;
      cancelAnimationFrame(rafId);
      onUnavailableRef.current?.();
    };

    let scene: THREE.Scene;
    let camera: THREE.OrthographicCamera;
    let material: THREE.ShaderMaterial;
    let texture: THREE.Texture;

    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: false,
        alpha: false,
        powerPreference: 'low-power',
        // Retain the last frame so the render output stays verifiable
        // (and debuggable) after presentation; negligible cost for one canvas.
        preserveDrawingBuffer: true,
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));

      scene = new THREE.Scene();
      camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      material = new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms: {
          uTex: { value: null },
          uTime: { value: 0 },
          uScale: { value: new THREE.Vector2(1, 1) },
          uOffset: { value: new THREE.Vector2(0, 0) },
          uAmp: { value: 0.035 },
        },
        depthTest: false,
        depthWrite: false,
      });
      scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material));
    } catch {
      fail();
      return;
    }

    const resize = () => {
      if (!renderer) return;
      renderer.setSize(window.innerWidth, window.innerHeight, false);
      const img = texture?.image as { width?: number; height?: number } | undefined;
      const iw = img?.width || window.innerWidth;
      const ih = img?.height || window.innerHeight;
      const fit = coverUV(iw, ih, window.innerWidth, window.innerHeight);
      (material.uniforms.uScale.value as THREE.Vector2).set(fit.scaleX, fit.scaleY);
      (material.uniforms.uOffset.value as THREE.Vector2).set(fit.offsetX, fit.offsetY);
    };

    // Preview override (?talos-motion=on) forces animation for verification
    // on systems with reduced-motion enabled; never linked in the UI.
    // It must also lift the CSS that hides the canvas under reduced motion,
    // otherwise the loop runs invisibly behind the frozen static layers.
    const forceMotion = new URLSearchParams(window.location.search).has('talos-motion');
    if (forceMotion) document.documentElement.classList.add('talos-motion-force');
    const prefersReducedMotion =
      !forceMotion && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const startTime = performance.now();
    let frames = 0;

    const renderFrame = (elapsedSeconds: number) => {
      material.uniforms.uTime.value = elapsedSeconds;
      renderer?.render(scene, camera);
      frames += 1;
      // Cheap liveness signal for verification (updated ~1/sec).
      if (canvas && frames % 60 === 0) canvas.dataset.frames = String(frames);
      notifyReady();
    };

    new THREE.TextureLoader().load(
      '/assets/chrome/liquid-chrome.png',
      (tex) => {
        if (!running || !renderer) return;
        texture = tex;
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.minFilter = THREE.LinearMipmapLinearFilter;
        material.uniforms.uTex.value = tex;
        resize();

        if (prefersReducedMotion) {
          // Static fallback: one representative frame, no loop.
          renderFrame(6.0);
          return;
        }

        const pastHero = () => window.scrollY > window.innerHeight * 1.5;
        // Adaptive quality: if sustained frame time exceeds ~26ms, step the
        // pixel ratio down once (1.5 → 1.25 → 1) to protect scroll/input.
        let overBudget = 0;
        let lastTick = performance.now();
        const loop = () => {
          if (!running) return;
          rafId = requestAnimationFrame(loop);
          if (document.hidden || pastHero()) {
            lastTick = performance.now();
            return;
          }
          const now = performance.now();
          const dt = now - lastTick;
          lastTick = now;
          if (dt > 26 && renderer) {
            overBudget += 1;
            if (overBudget >= 90) {
              overBudget = 0;
              const pr = renderer.getPixelRatio();
              if (pr > 1.01) {
                renderer.setPixelRatio(Math.max(1, pr - 0.25));
                resize();
              }
            }
          } else if (overBudget > 0) {
            overBudget = Math.max(0, overBudget - 2);
          }
          renderFrame((now - startTime) / 1000);
        };
        loop();
      },
      undefined,
      () => fail()
    );

    window.addEventListener('resize', resize);
    const onVisibility = () => resize();
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      running = false;
      document.documentElement.classList.remove('talos-motion-force');
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibility);
      texture?.dispose();
      material?.dispose();
      renderer?.dispose();
    };
  }, []);

  return <canvas ref={canvasRef} className="talos-liquid-chrome__webgl" aria-hidden="true" />;
};

export default LiquidChromeCanvas;
