// Plasma Globe by nimitz (twitter: @stormoid) - https://www.shadertoy.com/view/XsjXRm
// License: Creative Commons Attribution-NonCommercial-ShareAlike 3.0 Unported
// (https://creativecommons.org/licenses/by-nc-sa/3.0/). Contact the author for other licensing options.
//
// This file is an adaptation of that shader and is licensed under the same CC BY-NC-SA 3.0 terms (not under jam's
// PolyForm license). Changes from the original, for jam's /vibe "plasma" look in Windows Terminal:
//  - ported from GLSL to HLSL;
//  - the iChannel0 noise texture is replaced by procedural value noise (same role, different pattern);
//  - no mouse input; pixels whose view ray misses the globe skip the lightning (same image, much less work);
//  - 11 instead of 13 lightning arcs, to stay above 144 fps at 2560x1440 on an RTX 2070 SUPER (plasmalab: 8 arcs
//    and 28 instead of 35 march steps, trying for 288 fps);
//  - colours: the original palette, hue-rotated as a whole so it cycles slowly around the colour wheel;
//  - plasmalab variants (jam's colour experiments): 1 gas colours, 2 per-tentacle tint, 3 heat;
//  - returns the colour instead of writing fragColor (jam adds it behind the terminal text).
// jam joins this file in front of jam-glow.hlsl when /vibe loads the shader (lib/glow.cjs), so the two keep their
// own licenses.
#define JAM_LOOK_PLASMA 1

#define PG_NUM_RAYS 11.0   // the original uses 13 (and says ~25 looks best); 11 keeps 144 fps at 1440p
#define PG_VOLUMETRIC_STEPS 19
#define PG_MAX_ITER 35
#define PG_FAR 6.0

float3 pgHueRot(float3 c, float a) {                       // rotate a colour's hue (Rodrigues around (1,1,1))
  const float3 k = 0.57735027; float ca = cos(a);
  return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca);
}
// ---- jam colour variants (plasmalab): 1 gas colours, 2 per-tentacle tint, 3 heat --------------------------------
// Real plasma balls glow in the colour of their gas. core = near the centre and the glass, tip = the middle of an arc
// (the original's colour also follows the arc's id: low at core and glass, high in between).
static const float3 PG_GAS_CORE[5] = { float3(1.0, 0.25, 0.05), float3(0.55, 0.25, 1.0), float3(0.25, 0.45, 1.0), float3(0.55, 1.0, 0.55), float3(1.0, 0.3, 0.7) };
static const float3 PG_GAS_MID[5]  = { float3(1.0, 0.6, 0.3), float3(0.85, 0.55, 1.0), float3(0.6, 0.85, 1.0), float3(0.95, 1.0, 0.85), float3(0.6, 0.35, 1.0) };
//                                     neon               argon               xenon               krypton              neon+argon
float pgGasPhase(float time) { return time / 22.0; }      // one gas every 22 s: held, then a 6 s cross-fade
float3 pgGasMix(float id, float time, bool glass) {
  float g = pgGasPhase(time), f = smoothstep(0.72, 1.0, frac(g));
  int i0 = (int)fmod(floor(g), 5.0), i1 = (int)fmod(floor(g) + 1.0, 5.0);
  float s = saturate(id / 1.15);
  float3 c0 = glass ? PG_GAS_CORE[i0] : lerp(PG_GAS_CORE[i0], PG_GAS_MID[i0], s);
  float3 c1 = glass ? PG_GAS_CORE[i1] : lerp(PG_GAS_CORE[i1], PG_GAS_MID[i1], s);
  return lerp(c0, c1, f);
}
float3 pgHeat(float x) { x = max(x, 0.0); return saturate(float3(x * 1.6, (x - 0.25) * 1.4, (x - 0.7) * 1.6)); }   // deep red > orange > yellow > white-blue

float2 pgRot(float2 v, float a) { float c = cos(a), s = sin(a); return float2(c * v.x - s * v.y, s * v.x + c * v.y); }
float pgHash(float n) { return frac(sin(n) * 43758.5453); }
float pgNoise1(float x) {                                   // was a 1D lookup in the noise texture
  x *= 2.56; float i = floor(x), f = frac(x); f = f * f * (3.0 - 2.0 * f);
  return lerp(pgHash(i * 17.13), pgHash((i + 1.0) * 17.13), f);
}
float pgNoise3(float3 p) {                                  // was the classic 2-channel texture trick
  float3 i = floor(p), f = frac(p); f = f * f * (3.0 - 2.0 * f);
  float n = i.x + i.y * 57.0 + i.z * 113.0;
  return lerp(lerp(lerp(pgHash(n), pgHash(n + 1.0), f.x), lerp(pgHash(n + 57.0), pgHash(n + 58.0), f.x), f.y),
              lerp(lerp(pgHash(n + 113.0), pgHash(n + 114.0), f.x), lerp(pgHash(n + 170.0), pgHash(n + 171.0), f.x), f.y), f.z);
}
float3 pgM3(float3 p) {                                     // p *= mat3(...) of the original (column-major)
  return float3(dot(p, float3(0.00, 0.80, 0.60)), dot(p, float3(-0.80, 0.36, -0.48)), dot(p, float3(-0.60, -0.48, 0.64)));
}
float pgFlow(float3 p, float t, float time) {
  float z = 2.0, rz = 0.0; float3 bp = p;
  [loop] for (float i = 1.0; i < 5.0; i++) {
    p += time * 0.1;
    rz += (sin(pgNoise3(p + t * 0.8) * 6.0) * 0.5 + 0.5) / z;
    p = lerp(bp, p, 0.6); z *= 2.0; p *= 2.01; p = pgM3(p);
  }
  return rz;
}
float pgSins(float x, float time) {
  float rz = 0.0, z = 2.0;
  [unroll] for (float i = 0.0; i < 3.0; i++) { rz += abs(frac(x * 1.4) - 0.5) / z; x *= 1.3; z *= 1.15; x -= time * 0.65 * z; }
  return rz;
}
float pgSegm(float3 p, float3 a, float3 b) {
  float3 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) * 0.5;
}
float3 pgPath(float i, float d, float time) {
  float3 en = float3(0.0, 0.0, 1.0);
  float sns2 = pgSins(d + i * 0.5, time) * 0.22, sns = pgSins(d + i * 0.6, time) * 0.21;
  en.xz = pgRot(en.xz, (pgHash(i * 10.569) - 0.5) * 6.2 + sns2);
  en.xy = pgRot(en.xy, (pgHash(i * 4.732) - 0.5) * 6.2 + sns);
  return en;
}
float2 pgMap(float3 p, float i, float time) {
  float lp = length(p);
  float3 en = pgPath(i, lp, time);
  float ins = smoothstep(0.11, 0.46, lp), outs = 0.15 + smoothstep(0.0, 0.15, abs(lp - 1.0));
  p *= ins * outs;
  return float2(pgSegm(p, 0.0, en) - 0.011, ins * outs);
}
float pgMarch(float3 ro, float3 rd, float startf, float maxd, float j, float time, int iters) {
  float h = 0.5, d = startf;
  [loop] for (int i = 0; i < iters; i++) {
    if (abs(h) < 0.001 || d > maxd) break;
    d += h * 1.2;
    h = pgMap(ro + rd * d, j, time).x;
  }
  return d;
}
float3 pgVmarch(float3 ro, float3 rd, float j, float3 orig, float time, int variant) {
  float3 p = ro, sum = 0.0;
  [loop] for (int i = 0; i < PG_VOLUMETRIC_STEPS; i++) {
    float2 r = pgMap(p, j, time);
    p += rd * 0.03;
    float lp = length(p);
    float3 col = sin(float3(1.05, 2.5, 1.52) * 3.94 + r.y) * 0.85 + 0.4;
    if (variant == 1) col = pgGasMix(r.y, time, false) * 1.25;          // jam: gas colours (core > mid of the arc)
    else if (variant == 2) col = pgHueRot(col, j * 2.39996 + time * 0.03);   // jam: each arc rotated by the golden angle
    col *= smoothstep(0.0, 0.015, -r.x);
    col *= smoothstep(0.04, 0.2, abs(lp - 1.1));
    col *= smoothstep(0.1, 0.34, lp);
    sum += abs(col) * 5.0 * (1.2 - pgNoise1(lp * 2.0 + j * 13.0 + time * 5.0) * 1.1) / (log(distance(p, orig) - 2.0) + 0.75);
  }
  return sum;
}
float2 pgSphere(float3 ro, float3 rd, float rad) {
  float b = dot(ro, rd), c = dot(ro, ro) - rad * rad, h = b * b - c;
  return h < 0.0 ? -1.0 : float2(-b - sqrt(h), -b + sqrt(h));
}

// tex: 0..1 screen position (y down), aspect: width / height, t: seconds. Returns the globe's light (0 = none).
// rays / iters: how many lightning arcs and march steps (the reference: 11 and 35; plasmalab: 8 and 28 for 288 fps).
float3 plasmaGlobeQ(float2 tex, float aspect, float t, int variant, float rays, int iters) {
  float time = t * 1.1;
  float2 p = float2(tex.x - 0.5, 0.5 - tex.y); p.x *= aspect;
  float3 ro = float3(0.0, 0.0, 5.0), rd = normalize(float3(p * 0.7, -1.5));
  ro.xz = pgRot(ro.xz, time * 0.4); rd.xz = pgRot(rd.xz, time * 0.4);
  ro.xy = pgRot(ro.xy, time * 0.3); rd.xy = pgRot(rd.xy, time * 0.3);
  float3 bro = ro, brd = rd, col = 0.0;
  // The arcs live inside the unit globe and every ray's rotation is about its centre: a view ray that misses a
  // slightly larger sphere cannot see any of them, so it skips the 13 marches (most of a wide terminal).
  if (pgSphere(bro, brd, 1.08).x > 0.0) {
    [loop] for (float j = 1.0; j < rays + 1.0; j++) {
      float a = (time * 0.1 + ((j + 1.0) * 5.1)) * j * 0.25;
      ro = bro; rd = brd;
      ro.xy = pgRot(ro.xy, a); rd.xy = pgRot(rd.xy, a);
      ro.xz = pgRot(ro.xz, a); rd.xz = pgRot(rd.xz, a);
      float rz = pgMarch(ro, rd, 2.5, PG_FAR, j, time, iters);
      if (rz >= PG_FAR) continue;
      col = max(col, pgVmarch(ro + rz * rd, rd, j, bro, time, variant));
    }
  }
  float2 sph = pgSphere(bro, brd, 1.0);
  if (sph.x > 0.0) {
    float3 pos = bro + brd * sph.x, pos2 = bro + brd * sph.y;
    float nz = -log(abs(pgFlow(reflect(brd, pos) * 1.2, time, time) - 0.01));
    float nz2 = -log(abs(pgFlow(reflect(brd, pos2) * 1.2, -time, time) - 0.01));
    float3 gf = float3(0.12, 0.12, 0.5), gb = float3(0.55, 0.2, 0.55);
    if (variant == 1) { float3 gc = pgGasMix(0.0, time, true); gf = gc * 0.35; gb = lerp(gc, 1.0, 0.3) * 0.5; }   // glass in the gas colour
    col += (0.1 * nz * nz * gf + 0.05 * nz2 * nz2 * gb) * 0.8;
  }
  // jam: the original colours, slowly cycled as a whole: the finished colour is rotated around the grey axis, so
  // white stays white and the core-to-tip gradient and the glass keep their original relationship (~36 s per turn).
  if (variant == 3) return pgHeat(dot(col * 1.3, float3(0.3, 0.5, 0.2)));   // jam: heat - brightness as temperature
  if (variant != 0) return col * 1.3;
  return max(pgHueRot(col * 1.3, time * 0.025 * 6.2831853), 0.0);
}
float3 plasmaGlobeV(float2 tex, float aspect, float t, int variant) { return plasmaGlobeQ(tex, aspect, t, variant, 8.0, 28); }   // plasmalab
float3 plasmaGlobe(float2 tex, float aspect, float t) { return plasmaGlobeQ(tex, aspect, t, 0, PG_NUM_RAYS, PG_MAX_ITER); }
