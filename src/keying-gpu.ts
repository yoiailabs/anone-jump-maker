import { ensureCanvasSize } from "./canvas-size.ts";
import {
  INK_DENSITY,
  PAPER_LIGHT,
  type PaperShade,
  PAPER_TONE,
  KEY_DESPILL_INNER,
  KEY_DESPILL_STRENGTH,
  KEY_GREEN_KILL,
  KEY_PARAMS,
  KEY_SAMPLE_COUNT,
  keySampleUvBottomLeft,
} from "./keying.ts";
import { rectToUvBottomLeft, type Rect } from "./layout.ts";

export type KeyingBackend = "webgl" | "cpu";

export type GpuKeyDebug = {
  context: "webgl2" | "webgl";
  renderer: string;
  vendor: string;
  software: boolean;
};

export type GpuKeyer = {
  canvas: HTMLCanvasElement;
  /** Preview HTML video or export RGBA canvas — both upload via texImage2D. */
  keyVideoBand: (
    source: TexImageSource,
    sourceWidth: number,
    sourceHeight: number,
    band: Rect,
    destW: number,
    destH: number,
    lighting?: PaperShade,
  ) => boolean;
  destroy: () => void;
  isLost: () => boolean;
  debug?: GpuKeyDebug;
};

/** WebGL can key preview video and the export RGBA canvas through the same texImage2D path. */
export function gpuKeyTexImageSource(source: CanvasImageSource): TexImageSource | null {
  if (typeof HTMLVideoElement !== "undefined" && source instanceof HTMLVideoElement) return source;
  if (typeof HTMLCanvasElement !== "undefined" && source instanceof HTMLCanvasElement) return source;
  if (typeof ImageBitmap !== "undefined" && source instanceof ImageBitmap) return source;
  if (typeof ImageData !== "undefined" && source instanceof ImageData) return source;
  if (typeof OffscreenCanvas !== "undefined" && source instanceof OffscreenCanvas) return source;
  if (typeof VideoFrame !== "undefined" && source instanceof VideoFrame) return source;
  return null;
}

export function isSoftwareWebGLRenderer(renderer: string, vendor = ""): boolean {
  const text = `${renderer} ${vendor}`.toLowerCase();
  return /swiftshader|llvmpipe|softpipe|software|microsoft basic render|mesa offscreen/.test(text);
}

export function pickKeyingBackend(keyer: GpuKeyer | null): KeyingBackend {
  return keyer ? "webgl" : "cpu";
}

/** Keep the GPU keyer only while the current frame uploaded and drew. */
export function shouldUseGpuFrame(keyer: GpuKeyer | null, frameOk: boolean): keyer is GpuKeyer {
  return keyer !== null && frameOk;
}

/** Destroy the GPU keyer only when the context is gone, not on a single missed frame. */
export function shouldDropGpuKeyer(lost: boolean): boolean {
  return lost;
}

export function gpuKeyUniforms(params = KEY_PARAMS) {
  return {
    tolerance: params.tolerance,
    softness: params.softness,
    darkProtect: params.darkProtect,
    greenBoost: params.greenBoost,
    greenSoft: params.greenSoft,
    greenKill: KEY_GREEN_KILL,
    despillInner: KEY_DESPILL_INNER,
    despillStrength: KEY_DESPILL_STRENGTH,
  };
}

export const KEYING_VERTEX_SHADER = `
attribute vec2 a_pos;
attribute vec2 a_uv;
varying vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

/** GLSL ES 1.00 — same math as `keyAlpha` / `despill` in 0–255 RGB. */
export const KEYING_FRAGMENT_SHADER = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

varying vec2 v_uv;
uniform sampler2D u_video;
uniform vec4 u_bandUv;
uniform vec2 u_keyUv[${KEY_SAMPLE_COUNT}];
uniform float u_tolerance;
uniform float u_softness;
uniform float u_darkProtect;
uniform float u_greenBoost;
uniform float u_greenSoft;
uniform float u_greenKill;
uniform float u_despillInner;
uniform float u_despillStrength;
uniform bool u_lighting;
uniform vec2 u_shade;

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

void main() {
  vec3 key = vec3(0.0);
  for (int i = 0; i < ${KEY_SAMPLE_COUNT}; i++) {
    key += texture2D(u_video, u_keyUv[i]).rgb;
  }
  key *= 1.0 / float(${KEY_SAMPLE_COUNT});

  vec2 texUv = u_bandUv.xy + v_uv * u_bandUv.zw;
  vec3 rgb = texture2D(u_video, texUv).rgb * 255.0;
  vec3 kc = key * 255.0;
  float dist = distance(rgb, kc);
  float alpha = clamp((dist - u_tolerance) / u_softness, 0.0, 1.0);
  float greenScreen = max(0.0, rgb.g - max(rgb.r, rgb.b));
  float greenKill = clamp((greenScreen - u_greenBoost) / u_greenSoft, 0.0, 1.0) * u_greenKill;
  alpha = min(alpha, 1.0 - greenKill);
  if (luma(rgb) < u_darkProtect) {
    alpha = 1.0;
  }
  float spill = 1.0 - clamp((dist - u_tolerance * u_despillInner) / (u_tolerance + u_softness), 0.0, 1.0);
  float t = spill * u_despillStrength;
  float y = luma(rgb);
  vec3 outRgb = rgb + (vec3(y) - rgb) * t;
  if (kc.g - max(kc.r, kc.b) > u_greenBoost) {
    outRgb.g = min(outRgb.g, max(outRgb.r, outRgb.b) + 2.0);
    float level = luma(outRgb);
    float chroma = max(outRgb.r, max(outRgb.g, outRgb.b)) - min(outRgb.r, min(outRgb.g, outRgb.b));
    const float black = ${INK_DENSITY.black}.0;
    const float paper = ${INK_DENSITY.paper}.0;
    float amount = max(0.0, min(level / black, (paper - level) / (paper - black))) * clamp((32.0 - chroma) / 20.0, 0.0, 1.0);
    float gold = clamp((min(outRgb.r, outRgb.g) - outRgb.b - 16.0) / 48.0, 0.0, 1.0);
    outRgb -= vec3(${INK_DENSITY.red}.0, ${INK_DENSITY.green}.0, ${INK_DENSITY.blue}.0) * amount;
    if (u_lighting) {
      float page = clamp((level - black) / (paper - black), 0.0, 1.0);
      float fill = ${PAPER_TONE.fill}.0 * clamp(level / black, 0.0, 1.0) + 2.0 * page;
      outRgb += vec3(fill + ${PAPER_TONE.rose}.0 * page, fill, fill) + vec3(${PAPER_TONE.gold.map(n => n.toFixed(1)).join(", ")}) * gold;
    }
  }
  if (u_lighting) {
    float d = dot(vec2(v_uv.x - .5, .5 - v_uv.y), u_shade);
    float lit = clamp(-d / .38, 0.0, 1.0);
    float tint = d > 0.0 ? ${PAPER_LIGHT.shadow} * clamp(d / .62, 0.0, 1.0) : ${PAPER_LIGHT.highlight} * lit;
    float bounce = ${PAPER_LIGHT.reflection}.0 * lit * clamp((outRgb.g - 96.0) / 96.0, 0.0, 1.0);
    outRgb = mix(outRgb, d > 0.0 ? vec3(25.0, 12.0, 40.0) : vec3(255.0, 221.0, 236.0), tint) + vec3(bounce);
  }
  gl_FragColor = vec4(outRgb / 255.0, alpha);
}
`;

type GL = WebGLRenderingContext | WebGL2RenderingContext;

const CONTEXT_ATTRS: WebGLContextAttributes = {
  alpha: true,
  premultipliedAlpha: false,
  antialias: false,
  depth: false,
  stencil: false,
  preserveDrawingBuffer: true,
  powerPreference: "high-performance",
  failIfMajorPerformanceCaveat: false,
};

export function createGpuKeyer(): GpuKeyer | null {
  if (typeof document === "undefined") return null;
  try {
    const canvas = document.createElement("canvas");
    canvas.className = "gpu-keyer";
    const gl = getWebGLContext(canvas);
    if (!gl) return null;

    const debug = readGpuDebug(gl);
    const program = linkProgram(gl, KEYING_VERTEX_SHADER, KEYING_FRAGMENT_SHADER);
    if (!program) return null;

    const aPos = gl.getAttribLocation(program, "a_pos");
    const aUv = gl.getAttribLocation(program, "a_uv");
    const uVideo = gl.getUniformLocation(program, "u_video");
    const uLighting = gl.getUniformLocation(program, "u_lighting");
    const uShade = gl.getUniformLocation(program, "u_shade");
    const uBandUv = gl.getUniformLocation(program, "u_bandUv");
    const uKeyUv = gl.getUniformLocation(program, "u_keyUv[0]");
    const uTolerance = gl.getUniformLocation(program, "u_tolerance");
    const uSoftness = gl.getUniformLocation(program, "u_softness");
    const uDarkProtect = gl.getUniformLocation(program, "u_darkProtect");
    const uGreenBoost = gl.getUniformLocation(program, "u_greenBoost");
    const uGreenSoft = gl.getUniformLocation(program, "u_greenSoft");
    const uGreenKill = gl.getUniformLocation(program, "u_greenKill");
    const uDespillInner = gl.getUniformLocation(program, "u_despillInner");
    const uDespillStrength = gl.getUniformLocation(program, "u_despillStrength");
    if (
      aPos < 0 ||
      aUv < 0 ||
      !uVideo ||
      !uLighting ||
      !uShade ||
      !uBandUv ||
      !uKeyUv ||
      !uTolerance ||
      !uSoftness ||
      !uDarkProtect ||
      !uGreenBoost ||
      !uGreenSoft ||
      !uGreenKill ||
      !uDespillInner ||
      !uDespillStrength
    ) {
      return null;
    }

    const buffer = gl.createBuffer();
    const texture = gl.createTexture();
    if (!buffer || !texture) return null;

    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([
        -1, -1, 0, 0, 1, -1, 1, 0, -1, 1, 0, 1, 1, 1, 1, 1,
      ]),
      gl.STATIC_DRAW,
    );

    gl.useProgram(program);
    gl.uniform1i(uVideo, 0);
    const uniforms = gpuKeyUniforms();
    gl.uniform1f(uTolerance, uniforms.tolerance);
    gl.uniform1f(uSoftness, uniforms.softness);
    gl.uniform1f(uDarkProtect, uniforms.darkProtect);
    gl.uniform1f(uGreenBoost, uniforms.greenBoost);
    gl.uniform1f(uGreenSoft, uniforms.greenSoft);
    gl.uniform1f(uGreenKill, uniforms.greenKill);
    gl.uniform1f(uDespillInner, uniforms.despillInner);
    gl.uniform1f(uDespillStrength, uniforms.despillStrength);

    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);

    let lost = false;
    canvas.addEventListener(
      "webglcontextlost",
      () => {
        lost = true;
      },
      false,
    );

    const isLost = () => lost || gl.isContextLost();

    const keyVideoBand = (
      source: TexImageSource,
      sourceWidth: number,
      sourceHeight: number,
      band: Rect,
      destW: number,
      destH: number,
      lighting?: PaperShade,
    ): boolean => {
      if (isLost()) {
        lost = true;
        return false;
      }
      const vw = sourceWidth;
      const vh = sourceHeight;
      if (!(vw > 0) || !(vh > 0) || destW < 1 || destH < 1) return false;

      const resized = ensureCanvasSize(canvas, destW, destH);
      if (resized) gl.viewport(0, 0, destW, destH);

      try {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      } catch {
        return false;
      }

      const bandUv = rectToUvBottomLeft(band, vw, vh);
      gl.useProgram(program);
      gl.uniform1i(uLighting, lighting ? 1 : 0);
      if (lighting) gl.uniform2f(uShade, lighting.x, lighting.y);
      gl.uniform4f(uBandUv, bandUv[0], bandUv[1], bandUv[2], bandUv[3]);
      gl.uniform2fv(uKeyUv, keySampleUvBottomLeft(destW, destH, bandUv));

      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(aUv);
      gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 16, 8);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (gl.isContextLost()) {
        lost = true;
        return false;
      }
      return true;
    };

    const destroy = () => {
      lost = true;
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      canvas.width = 0;
      canvas.height = 0;
    };

    return { canvas, keyVideoBand, destroy, isLost, debug };
  } catch {
    return null;
  }
}

function getWebGLContext(canvas: HTMLCanvasElement): GL | null {
  const names = ["webgl2", "webgl", "experimental-webgl"] as const;
  for (const name of names) {
    const gl = canvas.getContext(name, CONTEXT_ATTRS);
    if (gl) return gl as GL;
  }
  return null;
}

function readGpuDebug(gl: GL): GpuKeyDebug {
  const infoExt = gl.getExtension("WEBGL_debug_renderer_info");
  const vendor = infoExt ? String(gl.getParameter(infoExt.UNMASKED_VENDOR_WEBGL) ?? "") : "";
  const renderer = infoExt
    ? String(gl.getParameter(infoExt.UNMASKED_RENDERER_WEBGL) ?? "")
    : String(gl.getParameter(gl.RENDERER) ?? "");
  const isWebgl2 =
    typeof WebGL2RenderingContext === "function" && gl instanceof WebGL2RenderingContext;
  const context: GpuKeyDebug["context"] = isWebgl2 ? "webgl2" : "webgl";
  return {
    context,
    renderer,
    vendor,
    software: isSoftwareWebGLRenderer(renderer, vendor),
  };
}

function linkProgram(gl: GL, vertexSrc: string, fragmentSrc: string): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertexSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSrc);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

function compileShader(gl: GL, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}
