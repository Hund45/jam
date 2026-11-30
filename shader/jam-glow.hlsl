// jam glow: a Windows Terminal pixel shader (profile defaults, experimental.pixelShaderPath).
// jam draws one "data row" of cells whose background carries the music:
//   G = 3 and B in 240..251 mark a data cell; R = band level at that x (0..255); B - 240 = kick envelope (0..11).
// The shader finds that row, reads the levels across the width and paints a calm, slowly drifting glow behind
// the text. No data row (other tabs, or jam's footer scrolled out of view) = plain terminal.
// v3: reads Time, so Windows Terminal renders at the monitor refresh rate; soft text mask (no dark rims around
// anti-aliased letters); dither against banding in the dark gradients.

Texture2D shaderTexture;
SamplerState samplerState;

cbuffer PixelShaderSettings {
  float  Time;
  float  Scale;
  float2 Resolution;
  float4 Background;
};

#define TOL      (2.5 / 255.0)
#define STRENGTH 0.40            // overall glow: calm by default

// G = 3 + 16 * preset (0 calm, 1 aurora, 2 bloom, 3 ripple, 4 crt): jam's cells always have G & 15 == 3.
bool isTag(float c) { uint g = (uint)round(c * 255.0); return (g & 15u) == 3u && g < 80u; }
float presetOf(float3 c) { return (float)((uint)round(c.g * 255.0) >> 4); }
bool isData(float3 c) { return isTag(c.g) && c.b > 239.5 / 255.0 && c.b < 251.5 / 255.0; }
bool isMarker(float3 c) { return isTag(c.g) && abs(c.b - 238.0 / 255.0) < TOL; }
bool isOff(float3 c) { return isTag(c.g) && abs(c.b - 237.0 / 255.0) < TOL; }
bool isAny(float3 c) { return isData(c) || isMarker(c) || isOff(c); }
float kickOf(float3 c) { return saturate((c.b * 255.0 - 240.0) / 11.0); }

// warm (bass) -> rose -> violet -> teal (highs)
float3 palette(float x) {
  float3 a = float3(1.00, 0.46, 0.26), b = float3(0.96, 0.30, 0.56), c = float3(0.56, 0.36, 1.00), d = float3(0.28, 0.84, 0.82);
  x = saturate(x);
  if (x < 0.33) return lerp(a, b, x / 0.33);
  if (x < 0.66) return lerp(b, c, (x - 0.33) / 0.33);
  return lerp(c, d, (x - 0.66) / 0.34);
}

float hash(float2 p) { return frac(sin(dot(p, float2(12.9898, 78.233))) * 43758.5453); }
float vnoise(float2 p) {
  float2 i = floor(p), f = frac(p); f = f * f * (3.0 - 2.0 * f);
  return lerp(lerp(hash(i), hash(i + float2(1, 0)), f.x), lerp(hash(i + float2(0, 1)), hash(i + float2(1, 1)), f.x), f.y);
}
float fbm(float2 p) { return 0.55 * vnoise(p) + 0.3 * vnoise(p * 2.1 + 7.3) + 0.15 * vnoise(p * 4.3 + 2.9); }

// Audio is carried by the hidden data row in jam's footer, so the shader does not
// change the terminal background or force full-window repaints.
#define BASE float3(12.0 / 255.0, 12.0 / 255.0, 12.0 / 255.0)   // Campbell #0C0C0C

float4 main(float4 pos : SV_POSITION, float2 tex : TEXCOORD) : SV_TARGET {
  float4 col = shaderTexture.Sample(samplerState, tex);
  float2 px = 1.0 / Resolution;
  float3 bgc = Background.rgb;

  // Find the lowest jam row on screen: scan up from the bottom in 5 px steps at the centre column (same for every
  // pixel, cached). A data row carries live music. A marker row (jam's spacer lines while /vibe is on) = this is jam
  // scrolled back: show the calm ambient layer instead of switching off. An off row (/vibe off) = no glow.
  float rowY = -1.0, kind = 0.0;                     // kind: 1 data, 2 ambient marker, 3 off
  [loop] for (int i = 0; i < 600; i++) {
    float y = 1.0 - (i * 5 + 2) * px.y;
    if (y <= 0.0) break;
    float3 s = shaderTexture.SampleLevel(samplerState, float2(0.5, y), 0).rgb;
    if (isData(s)) { rowY = y; kind = 1.0; break; }
    if (isMarker(s)) { rowY = y; kind = 2.0; break; }
    if (isOff(s)) { rowY = y; kind = 3.0; break; }
  }
  if (kind == 0.0) return col;
  if (isAny(col.rgb)) col.rgb = bgc;                 // jam's data and marker cells are never shown as such (the data row was visible)
  if (kind == 3.0) return col;

  // Slow drift: the glow is sampled slightly sideways along a noise field, so it flows instead of standing still.
  float drift = (fbm(float2(tex.x * 3.0, tex.y * 2.0 + Time * 0.07)) - 0.5) * 0.06;

  // Level under this x, blurred sideways so bands melt together; plus the bass and the kick.
  float lvl = 0.0, wsum = 0.0;
  [unroll] for (int k = -6; k <= 6; k++) {
    float w = exp(-k * k / 14.0);
    float3 s = shaderTexture.SampleLevel(samplerState, float2(saturate(tex.x + drift + k * 0.018), rowY), 0).rgb;
    if (isData(s)) { lvl += s.r * w; wsum += w; }
  }
  lvl = wsum > 0.0 ? lvl / wsum : 0.0;
  float bass = 0.0, bn = 0.0;
  [unroll] for (int b = 0; b < 4; b++) {
    float3 s = shaderTexture.SampleLevel(samplerState, float2(0.03 + b * 0.05, rowY), 0).rgb;
    if (isData(s)) { bass += s.r; bn += 1.0; }
  }
  bass = bn > 0.0 ? bass / bn : 0.0;
  float kick = kickOf(shaderTexture.SampleLevel(samplerState, float2(0.5, rowY), 0).rgb);
  if (kind == 2.0) {                                 // ambient: a fixed, calm "medium" glow that just drifts
    lvl = 0.32 + 0.12 * fbm(float2(tex.x * 2.5 + Time * 0.02, 1.7));
    bass = 0.3; kick = 0.0;
  }
  float4 raw = shaderTexture.Sample(samplerState, tex);
  bool self = isAny(raw.rgb);
  float preset = presetOf(shaderTexture.SampleLevel(samplerState, float2(0.5, rowY), 0).rgb);
  bool amb = kind == 2.0;

  // Soft mask: 1 on pure background, fading to 0 on text and UI; anti-aliased glyph edges get a partial glow
  // instead of a dark rim.
  float mask = self ? 1.0 : 1.0 - smoothstep(0.015, 0.22, distance(col.rgb, bgc));
  float h = 1.0 - tex.y;                             // 0 at the bottom edge, 1 at the top
  float aspect = Resolution.x / Resolution.y;

  // ---- crt: scanlines + a soft halo around the text, breathing faintly with the bass -------------------------
  if (preset == 4.0) {
    float3 halo = 0.0;
    [unroll] for (int j = 0; j < 8; j++) {
      float a = j * 0.785398;
      float2 o = float2(cos(a), sin(a)) * px * (2.5 + 1.5 * bass);
      float3 s = shaderTexture.SampleLevel(samplerState, tex + o, 0).rgb;
      halo += isAny(s) ? 0.0 : max(s - bgc, 0.0);
    }
    col.rgb += halo / 8.0 * (0.35 + 0.35 * bass + 0.3 * kick);
    float scan = 0.5 + 0.5 * sin(pos.y * 3.14159 / max(Scale, 1.0) * 1.0);
    float bars = 0.012 * (0.5 + bass) * exp(-h / 0.6);
    col.rgb += palette(0.55 + 0.15 * sin(Time * 0.1)) * bars * mask;
    col.rgb *= 0.93 + 0.07 * scan;
    float2 v = tex - 0.5;
    col.rgb *= 1.0 - 0.35 * dot(v, v);              // vignette
    return col;
  }
  if (mask <= 0.0) return col;

  float cloud = fbm(float2(tex.x * 2.2 - Time * 0.03, h * 3.0 - Time * 0.05));   // slow nebula texture
  float3 glow = 0.0;

  if (preset == 1.0) {
    // ---- aurora: green/violet curtains hanging in the upper half, swaying with the mids, brighter with bass ----
    float sway = fbm(float2(tex.x * 1.6 + Time * 0.04, Time * 0.03)) - 0.5;
    float band = 0.62 + 0.18 * sway + 0.06 * sin(tex.x * 7.0 + Time * 0.3);
    float fold = 0.5 + 0.5 * sin(tex.x * 38.0 + 6.0 * fbm(float2(tex.x * 4.0, Time * 0.08)));
    float curtain = exp(-pow((h - band) / (0.10 + 0.12 * lvl), 2.0)) * (0.35 + 0.65 * fold);
    float rays = exp(-max(h - band, 0.0) * 6.0) * step(band, h) * fold * 0.5;   // rays fading upward
    float3 ac = lerp(float3(0.20, 0.95, 0.55), float3(0.55, 0.35, 1.00), saturate(h * 1.3 - 0.35 + 0.3 * sway));
    glow = ac * (curtain + rays) * (0.35 + 0.9 * lvl + 0.5 * bass) * (1.0 + 0.4 * kick);
    glow += float3(0.10, 0.35, 0.30) * bass * bass * exp(-h / 0.15) * 0.6;   // faint ground light
  } else if (preset == 2.0) {
    // ---- bloom: soft round lights, one per region of the spectrum, swelling with their band and on kicks -------
    [unroll] for (int k2 = 0; k2 < 6; k2++) {
      float fx = (k2 + 0.5) / 6.0;
      float2 c = float2(fx + 0.06 * sin(Time * 0.11 + k2 * 2.1), 0.25 + 0.4 * (0.5 + 0.5 * sin(Time * 0.07 + k2 * 1.7)));
      float l = 0.0;
      [unroll] for (int k3 = -2; k3 <= 2; k3++) {
        float3 s = shaderTexture.SampleLevel(samplerState, float2(saturate(fx + k3 * 0.02), rowY), 0).rgb;
        l += isData(s) ? s.r : 0.35;
      }
      l /= 5.0;
      float r = 0.07 + 0.14 * l + 0.05 * kick;
      float2 d = float2((tex.x - c.x) * aspect, h - c.y);
      glow += palette(fx) * exp(-dot(d, d) / (r * r)) * (0.25 + 1.1 * l);
    }
    glow *= 0.8 + 0.4 * cloud;
  } else if (preset == 3.0) {
    // ---- ripple: every kick sends a ring out from the bottom centre (the kick envelope decays = the ring grows) -
    float2 d = float2((tex.x - 0.5) * aspect, h + 0.05);
    float dist = length(d);
    float radius = (1.0 - kick) * 1.6 * aspect * 0.5 + 0.05;
    float ring = exp(-pow((dist - radius) / (0.035 + 0.05 * (1.0 - kick)), 2.0)) * kick;
    float ring2 = exp(-pow((dist - radius * 0.6) / 0.05, 2.0)) * kick * kick * 0.5;
    float base = lvl * exp(-h / (0.05 + 0.25 * lvl)) * (0.8 + 0.4 * cloud);   // low, calm spectrum underneath
    glow = palette(0.15 + 0.6 * saturate(dist / aspect)) * (ring + ring2) * 1.4 + palette(tex.x + drift) * base;
    glow += palette(0.08) * bass * bass * exp(-h / 0.12) * 0.5;
  }
  if (preset >= 1.0) {
    glow *= STRENGTH * mask;
    glow += (hash(pos.xy + frac(Time) * 61.0) - 0.5) / 255.0 * step(0.002, dot(glow, 1.0));
    col.rgb += glow;
    return col;
  }

  // 1. Bass: one wide warm field breathing up from the whole bottom edge, softly clouded.
  float bassGlow = bass * bass * exp(-h / (0.08 + 0.35 * bass)) * (0.75 + 0.5 * cloud);
  // 2. Spectrum: soft columns in each band's colour, louder = taller, drifting with the cloud.
  float colGlow = lvl * exp(-h / (0.06 + 0.45 * lvl)) * (0.8 + 0.4 * cloud);
  // 3. Highs: fine shimmer over the treble side, twinkling with time.
  float twinkle = vnoise(tex * Resolution / 4.0 + Time * 3.0);
  float shimmer = smoothstep(0.55, 1.0, tex.x) * lvl * twinkle * exp(-h / (0.12 + 0.4 * lvl)) * 0.3;
  // 4. Kick: a soft bloom that lifts the whole glow for a moment.
  float bloom = 1.0 + 0.6 * kick;

  glow = (palette(0.08) * bassGlow * 0.8 + palette(tex.x + drift) * (colGlow + shimmer)) * bloom;
  glow += palette(0.5) * kick * 0.05 * exp(-h / 0.5);  // faint whole-screen lift on kicks
  glow *= STRENGTH * mask;
  glow += (hash(pos.xy + frac(Time) * 61.0) - 0.5) / 255.0 * step(0.002, dot(glow, 1.0));   // dither
  col.rgb += glow;
  return col;
}
