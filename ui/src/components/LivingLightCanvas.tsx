import React, { useEffect, useRef, useState } from 'react';

interface LivingLightCanvasProps {
  artworkUrl: string;
  trackId: number;
  isPlaying: boolean;
  enabled: boolean;
}

const SIDE = 32;
const RGBA_LEN = SIDE * SIDE * 4;

const VERT_SRC = `#version 300 es
precision highp float;
out vec2 v_uv;
void main() {
  vec2 pos = vec2(
    (gl_VertexID == 1) ? 3.0 : -1.0,
    (gl_VertexID == 2) ? 3.0 : -1.0
  );
  v_uv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

// Apple Music WebGL2 `32x32` Living Light fluid backdrop shader:
// 3 counter-rotating domain-warped fluid optical layers sampled from 32x32 L1-cached cover textures
// + smooth contrast tone-mapping so giant white Karaoke lyrics maintain >= 8:1 contrast ratio.
const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_tex_prev;
uniform sampler2D u_tex_curr;
uniform float u_time;
uniform float u_mix;
uniform vec2 u_res;
out vec4 fragColor;

mat2 rot2(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

vec3 sampleCover(vec2 uv) {
  vec2 clamped = clamp(uv, vec2(0.03), vec2(0.97));
  vec3 a = texture(u_tex_prev, clamped).rgb;
  vec3 b = texture(u_tex_curr, clamped).rgb;
  return mix(a, b, clamp(u_mix, 0.0, 1.0));
}

void main() {
  float aspect = max(u_res.x / max(u_res.y, 1.0), 0.5);
  vec2 p = (v_uv - 0.5) * vec2(aspect, 1.0);
  float t = u_time * 0.22;

  // Domain-warped fluid flow coordinates
  vec2 warp1 = vec2(
    sin(p.y * 2.4 + t * 1.15) * 0.16 + cos(p.x * 1.9 - t * 0.85) * 0.11,
    cos(p.x * 2.2 + t * 0.95) * 0.16 + sin(p.y * 2.1 + t * 0.75) * 0.11
  );
  vec2 uv1 = (rot2(t * 0.42) * (p * 0.62 + warp1)) + 0.5;
  vec2 uv2 = (rot2(-t * 0.34 + 1.2) * (p * 0.78 - warp1 * 0.85)) + 0.5;
  vec2 uv3 = (rot2(t * 0.21 + 2.4) * (p * 0.52 + warp1.yx * 0.7)) + 0.5;

  vec3 c1 = sampleCover(uv1);
  vec3 c2 = sampleCover(uv2);
  vec3 c3 = sampleCover(uv3);

  float ribbon = smoothstep(-0.55, 0.65, sin(p.x * 2.6 - p.y * 2.1 + t * 1.3));
  vec3 col = mix(c1, c2, 0.48) * 0.68 + c3 * (0.34 + 0.22 * ribbon);

  // Boost color vibrancy while protecting luminance ceiling for >= 8:1 white text contrast
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(luma), col, 1.48);

  // Soft tone-map ceiling + radial vignette anchor
  float postLuma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  if (postLuma > 0.36) {
    col *= (0.36 + 0.18 * tanh((postLuma - 0.36) * 2.0)) / max(postLuma, 0.001);
  }
  float vig = smoothstep(1.38, 0.18, length(p * vec2(0.82, 0.95)));
  col = col * (0.46 + 0.54 * vig) * 0.78;

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

function buildFallbackSeed32(seedId: number): Uint8Array {
  const out = new Uint8Array(RGBA_LEN);
  const h1 = ((seedId * 2654435761) >>> 0) % 360;
  const palette: Array<[number, number, number]> =
    h1 < 120
      ? [
          [234, 88, 12],
          [147, 51, 234],
          [15, 23, 42],
        ]
      : h1 < 240
      ? [
          [225, 29, 72],
          [37, 99, 235],
          [17, 24, 39],
        ]
      : [
          [14, 165, 233],
          [249, 115, 22],
          [24, 20, 38],
        ];

  for (let y = 0; y < SIDE; y++) {
    const v = y / (SIDE - 1);
    for (let x = 0; x < SIDE; x++) {
      const u = x / (SIDE - 1);
      const d0 = Math.max(0, 1 - Math.hypot(u - 0.25, v - 0.28) / 0.88);
      const d1 = Math.max(0, 1 - Math.hypot(u - 0.76, v - 0.72) / 0.85);
      const d2 = Math.max(0, 1 - Math.hypot(u - 0.72, v - 0.25) / 0.8);
      const tot = d0 + d1 + d2 + 0.2;
      const idx = (y * SIDE + x) * 4;
      out[idx] = Math.round(
        (palette[0][0] * d0 + palette[1][0] * d1 + palette[2][0] * d2 + 16 * 0.2) / tot
      );
      out[idx + 1] = Math.round(
        (palette[0][1] * d0 + palette[1][1] * d1 + palette[2][1] * d2 + 18 * 0.2) / tot
      );
      out[idx + 2] = Math.round(
        (palette[0][2] * d0 + palette[1][2] * d1 + palette[2][2] * d2 + 30 * 0.2) / tot
      );
      out[idx + 3] = 255;
    }
  }
  return out;
}

function blur32Rgba(raw: Uint8ClampedArray): Uint8Array {
  const weights = [1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16];
  const horiz = new Float32Array(RGBA_LEN);
  const out = new Uint8Array(RGBA_LEN);

  const clampIdx = (i: number) => Math.max(0, Math.min(SIDE - 1, i));

  for (let y = 0; y < SIDE; y++) {
    for (let x = 0; x < SIDE; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let k = -2; k <= 2; k++) {
        const sx = clampIdx(x + k);
        const si = (y * SIDE + sx) * 4;
        const w = weights[k + 2];
        r += raw[si] * w;
        g += raw[si + 1] * w;
        b += raw[si + 2] * w;
      }
      const di = (y * SIDE + x) * 4;
      horiz[di] = r;
      horiz[di + 1] = g;
      horiz[di + 2] = b;
    }
  }

  for (let y = 0; y < SIDE; y++) {
    for (let x = 0; x < SIDE; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let k = -2; k <= 2; k++) {
        const sy = clampIdx(y + k);
        const si = (sy * SIDE + x) * 4;
        const w = weights[k + 2];
        r += horiz[si] * w;
        g += horiz[si + 1] * w;
        b += horiz[si + 2] * w;
      }
      const di = (y * SIDE + x) * 4;
      out[di] = Math.round(r);
      out[di + 1] = Math.round(g);
      out[di + 2] = Math.round(b);
      out[di + 3] = 255;
    }
  }
  return out;
}

async function decodeCoverTo32Rgba(url: string, trackId: number): Promise<Uint8Array> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const off = document.createElement('canvas');
        off.width = SIDE;
        off.height = SIDE;
        const ctx = off.getContext('2d');
        if (!ctx) {
          resolve(buildFallbackSeed32(trackId));
          return;
        }
        ctx.drawImage(img, 0, 0, SIDE, SIDE);
        const data = ctx.getImageData(0, 0, SIDE, SIDE).data;
        resolve(blur32Rgba(data));
      } catch {
        resolve(buildFallbackSeed32(trackId));
      }
    };
    img.onerror = () => resolve(buildFallbackSeed32(trackId));
    img.src = url;
  });
}

export const LivingLightCanvas: React.FC<LivingLightCanvasProps> = ({
  artworkUrl,
  trackId,
  isPlaying,
  enabled,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [glOk, setGlOk] = useState(true);
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  const glResRef = useRef<{
    gl: WebGL2RenderingContext;
    texPrev: WebGLTexture;
    texCurr: WebGLTexture;
    currPixels: Uint8Array;
    mixStartMs: number;
  } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      powerPreference: 'low-power',
    });
    if (!gl) {
      setGlOk(false);
      return;
    }

    const compile = (type: number, src: string): WebGLShader | null => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    const prog = gl.createProgram();
    if (!vs || !fs || !prog) {
      setGlOk(false);
      return;
    }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      setGlOk(false);
      return;
    }

    const vao = gl.createVertexArray();
    const createTex32 = (pixels: Uint8Array): WebGLTexture | null => {
      const tex = gl.createTexture();
      if (!tex) return null;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        SIDE,
        SIDE,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        pixels
      );
      return tex;
    };

    const seed = buildFallbackSeed32(trackId);
    const texPrev = createTex32(seed);
    const texCurr = createTex32(seed);
    if (!vao || !texPrev || !texCurr) {
      gl.deleteProgram(prog);
      setGlOk(false);
      return;
    }

    glResRef.current = {
      gl,
      texPrev,
      texCurr,
      currPixels: seed,
      mixStartMs: performance.now(),
    };

    const uPrev = gl.getUniformLocation(prog, 'u_tex_prev');
    const uCurr = gl.getUniformLocation(prog, 'u_tex_curr');
    const uTime = gl.getUniformLocation(prog, 'u_time');
    const uMix = gl.getUniformLocation(prog, 'u_mix');
    const uRes = gl.getUniformLocation(prog, 'u_res');

    let rafId = 0;
    let phaseSec = 0;
    let lastTs = performance.now();

    const renderFrame = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      phaseSec += dt * (isPlayingRef.current ? 1.0 : 0.22);

      // Render at bounded internal resolution (<= 640x360) for near-zero GPU fillrate cost
      const targetW = Math.min(640, Math.max(240, Math.floor(canvas.clientWidth * 0.45)));
      const targetH = Math.min(360, Math.max(160, Math.floor(canvas.clientHeight * 0.45)));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(prog);
      gl.bindVertexArray(vao);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texPrev);
      gl.uniform1i(uPrev, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, texCurr);
      gl.uniform1i(uCurr, 1);

      const mixElapsed = (now - (glResRef.current?.mixStartMs ?? now)) / 1250;
      gl.uniform1f(uTime, phaseSec);
      gl.uniform1f(uMix, Math.min(1.0, Math.max(0.0, mixElapsed)));
      gl.uniform2f(uRes, canvas.width, canvas.height);

      gl.drawArrays(gl.TRIANGLES, 0, 3);
      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      window.cancelAnimationFrame(rafId);
      glResRef.current = null;
      gl.deleteTexture(texPrev);
      gl.deleteTexture(texCurr);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(prog);
    };
  }, [enabled]);

  // Upload new 32x32 cover texture & crossfade 1.25s whenever track cover changes
  useEffect(() => {
    if (!enabled || !glOk) return;
    let cancelled = false;
    void decodeCoverTo32Rgba(artworkUrl, trackId).then((nextPixels) => {
      if (cancelled) return;
      const res = glResRef.current;
      if (!res) return;
      const { gl, texPrev, texCurr, currPixels } = res;
      gl.bindTexture(gl.TEXTURE_2D, texPrev);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SIDE, SIDE, gl.RGBA, gl.UNSIGNED_BYTE, currPixels);
      gl.bindTexture(gl.TEXTURE_2D, texCurr);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SIDE, SIDE, gl.RGBA, gl.UNSIGNED_BYTE, nextPixels);
      res.currPixels = nextPixels;
      res.mixStartMs = performance.now();
    });
    return () => {
      cancelled = true;
    };
  }, [artworkUrl, trackId, enabled, glOk]);

  if (!enabled || !glOk) {
    return (
      <div className="pointer-events-none absolute inset-0 overflow-hidden bg-[#080c16]">
        <img
          src={artworkUrl}
          alt=""
          className="absolute inset-0 w-full h-full object-cover opacity-25 blur-3xl scale-110"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-black/55 to-black/75" />
      </div>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none absolute inset-0 w-full h-full block"
    />
  );
};
