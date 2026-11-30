// jam glow: a Windows Terminal pixel shader (profile defaults, experimental.pixelShaderPath).
// jam draws one "data row" of cells whose background carries the music:
//   G = 3 and B in 240..251 mark a data cell; R = band level at that x (0..255); B - 240 = kick envelope (0..11).
// The shader finds that row, reads the levels across the width and paints a calm, slowly drifting glow behind
// the text. No data row (other tabs, or jam's footer scrolled out of view) = plain terminal.
// v3: reads Time, so Windows Terminal renders at the monitor refresh rate; soft text mask (no dark rims around
// anti-aliased letters); dither against banding in the dark gradients.

Texture2D shaderTexture : register(t0);
Texture2D image : register(t1);          // experimental.pixelShaderImagePath: shader/matrix-glyphs.png (matrix preset)
SamplerState samplerState;

cbuffer PixelShaderSettings {
  float  Time;
  float  Scale;
  float2 Resolution;
  float4 Background;
};

#define TOL      (2.5 / 255.0)
#define STRENGTH 0.40            // overall glow: calm by default

// G = 3 + 16 * preset (0 calm, 1 aurora, 2 bloom, 3 ripple, 4 crt, 5 matrix, 6 tunnel, 7 plasma, 8 warp, 9 fractal, 10 lava, 11 grid, 12 torus, 13 globe, 14 cubes, 15 helix; 16+ via the preset cell, B 252): jam's cells always have G & 15 == 3.
bool isTag(float c) { uint g = (uint)round(c * 255.0); return (g & 15u) == 3u; }
float presetOf(float3 c) { return (float)((uint)round(c.g * 255.0) >> 4); }
bool isData(float3 c) { return isTag(c.g) && c.b > 239.5 / 255.0 && c.b < 251.5 / 255.0; }
bool isMarker(float3 c) { return isTag(c.g) && abs(c.b - 238.0 / 255.0) < TOL; }
bool isOff(float3 c) { return isTag(c.g) && abs(c.b - 237.0 / 255.0) < TOL; }
bool isCount(float3 c) { return isTag(c.g) && abs(c.b - 253.0 / 255.0) < 0.6 / 255.0; }   // first cell: R = kick counter
bool isAge(float3 c) { return isTag(c.g) && abs(c.b - 254.0 / 255.0) < 0.6 / 255.0; }     // next cells: kick ages
bool isPresetCell(float3 c) { return isTag(c.g) && abs(c.b - 252.0 / 255.0) < 0.6 / 255.0; }   // R = full preset number
bool isAny(float3 c) { return isData(c) || isMarker(c) || isOff(c) || isCount(c) || isAge(c) || isPresetCell(c); }
float3 hue(float x) { return saturate(abs(frac(x + float3(0.0, 0.667, 0.333)) * 6.0 - 3.0) - 1.0); }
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

  // Full preset number (16+): jam's data row carries it in its 4th cell, marker rows in their first cell.
  float cw0 = 0.0;
  if (kind == 1.0) {
    [loop] for (int q9 = 1; q9 < 64; q9++) {
      if (!isCount(shaderTexture.SampleLevel(samplerState, float2((q9 + 0.5) * px.x, rowY), 0).rgb)) { cw0 = q9; break; }
    }
  }
  float3 pcell = shaderTexture.SampleLevel(samplerState, float2((kind == 1.0 ? cw0 * 3.5 : 0.5) * px.x, rowY), 0).rgb;
  if ((kind != 1.0 || cw0 > 0.0) && isPresetCell(pcell)) preset = round(pcell.r * 255.0);

  // ---- dancing text (16 wave, 17 bounce, 18 jelly, 19 swirl, 20 glitch): the terminal's own lines and letters
  // move. Each line / character cell is shifted as a whole, so letters stay crisp; the input band and the rows
  // under it never move. Time only, no audio.
  if (preset >= 16.0 && preset <= 20.0) {
    const float3 BANDC = float3(36.0, 37.0, 42.0) / 255.0;
    float cwT = (cw0 > 0.0 ? cw0 : 9.0 * max(Scale, 1.0)) * px.x;
    // the data row's top edge and height = the line grid
    float rTop = rowY, rBot = rowY;
    [loop] for (int u1 = 1; u1 < 80; u1++) {
      float y1 = rowY - u1 * px.y;
      if (!isAny(shaderTexture.SampleLevel(samplerState, float2(0.5, y1), 0).rgb)) break;
      rTop = y1;
    }
    [loop] for (int u2 = 1; u2 < 80; u2++) {
      float y2 = rowY + u2 * px.y;
      if (y2 >= 1.0 || !isAny(shaderTexture.SampleLevel(samplerState, float2(0.5, y2), 0).rgb)) break;
      rBot = y2;
    }
    float rowH = max(rBot - rTop + px.y, 8.0 * px.y);
    float top = rTop - 0.5 * px.y;                                  // exact upper edge of the data row
    float n = floor((top - tex.y) / rowH);                          // 0 = the line right above the data row
    float lineMid = top - (n + 0.5) * rowH;
    float3 edgeS = shaderTexture.SampleLevel(samplerState, float2(1.0 - 3.0 * px.x, lineMid), 0).rgb;
    bool live = tex.y < top && n >= 1.0 && distance(edgeS, BANDC) > 0.03;
    float c = floor(tex.x / cwT);
    float2 src = tex;
    float split = 0.0, clip = 1.0;
    float3 tint = 0.0;
    if (live) {
      if (preset == 16.0) {
        // wave: every line sways sideways a little later than the one above it, and the letters ride a soft
        // sine running along the line
        float sway = sin(Time * 1.4 - n * 0.42) * 1.1 * cwT;
        float cs = floor((tex.x - sway) / cwT);
        float bob = sin(Time * 2.2 - cs * 0.30 - n * 0.55) * 0.13 * rowH;
        src = float2(tex.x - sway, tex.y + bob);
        tint = hue(frac(cs * 0.015 + n * 0.04 - Time * 0.08));
      } else if (preset == 17.0) {
        // bounce: a stadium wave of hops runs diagonally through the text every few seconds
        float p = frac(Time * 0.32 - c * 0.022 - n * 0.05);
        float hop = p < 0.22 ? sin(p / 0.22 * 3.14159) : 0.0;
        src.y = tex.y + hop * hop * 0.30 * rowH;
        tint = hue(frac(Time * 0.05 + n * 0.03)) * hop;
      } else if (preset == 18.0) {
        // jelly: every letter squashes and stretches around its own centre, out of step with its neighbours
        float2 ctr = float2((c + 0.5) * cwT, lineMid);
        float k = sin(Time * 3.0 + c * 0.7 + n * 1.9) * 0.5 + sin(Time * 1.7 + c * 0.31) * 0.5;
        float2 sc = float2(1.0 - 0.14 * k, 1.0 + 0.18 * k);
        src = ctr + (tex - ctr) / sc;
        if (floor(src.x / cwT) != c) clip = 0.0;                    // stay inside the letter's own cell
        tint = hue(frac(c * 0.04 + n * 0.09 + Time * 0.03)) * saturate(abs(k));
      } else if (preset == 19.0) {
        // swirl: a slow vortex twists the middle of the screen back and forth
        float2 p = (tex - 0.5) * float2(aspect, 1.0);
        float r = length(p);
        float a = 0.30 * sin(Time * 0.35) * exp(-r * r * 5.0);
        float sa = sin(a), ca = cos(a);
        p = float2(ca * p.x - sa * p.y, sa * p.x + ca * p.y);
        src = p / float2(aspect, 1.0) + 0.5;
        tint = hue(frac(r * 0.8 - Time * 0.06)) * exp(-r * r * 4.0);
      } else {
        // glitch: now and then a line jumps sideways and splits into colour channels; every few seconds a burst
        float tick = floor(Time * 7.0);
        float burst = step(0.82, hash(float2(floor(Time * 0.6), 3.3))) * step(frac(Time * 0.6), 0.25);
        float g = hash(float2(n, tick));
        bool hit = g > lerp(0.94, 0.55, burst);
        float jump = hit ? (hash(float2(n + 7.0, tick)) - 0.5) * 8.0 * cwT : 0.0;
        src.x = tex.x - jump;
        split = (1.0 + (hit ? 3.0 : 0.0)) * px.x * max(Scale, 1.0);
        tint = hit ? lerp(float3(0.2, 1.0, 0.9), float3(1.0, 0.2, 0.8), hash(float2(n, tick + 1.0))) : 0.0;
      }
      if (preset != 19.0 && floor((top - src.y) / rowH) != n) clip = 0.0;   // never pull in the neighbouring line
    }
    float4 s0 = shaderTexture.SampleLevel(samplerState, src, 0);
    float3 sv = s0.rgb;
    if (split > 0.0) {
      sv.r = shaderTexture.SampleLevel(samplerState, src + float2(split, 0), 0).r;
      sv.b = shaderTexture.SampleLevel(samplerState, src - float2(split, 0), 0).b;
    }
    if (isAny(s0.rgb) || isAny(sv) || distance(s0.rgb, BANDC) < 0.03) sv = bgc;
    if (live && distance(col.rgb, BANDC) > 0.03) col.rgb = lerp(bgc, sv, clip);
    // letters pick up a soft colour; a calm glow rises from the bottom
    float textAmt = saturate(distance(col.rgb, bgc) * 2.5);
    col.rgb += (tint - 0.35 * dot(tint, 0.333)) * textAmt * dot(col.rgb, float3(0.3, 0.5, 0.2)) * 0.6;
    float m3 = 1.0 - smoothstep(0.015, 0.22, distance(col.rgb, bgc));
    float3 g3 = palette(frac(tex.x * 0.6 + Time * 0.02)) * exp(-h / 0.22) * 0.35 + palette(0.6) * 0.03;
    g3 *= STRENGTH * m3;
    g3 += (hash(pos.xy + frac(Time) * 61.0) - 0.5) / 255.0 * step(0.002, dot(g3, 1.0));
    col.rgb += g3;
    return col;
  }

  // ---- crt: an old monitor. Scanlines, a phosphor stripe mask, a fixed soft phosphor glow around the text, a
  // slow rolling bar, vignette. The music: the bass lifts the screen's brightness a touch, and every kick splits
  // the colour channels sideways for a moment (a bad-signal jolt), instead of blurring the text.
  if (preset == 4.0) {
    float split = (0.6 + 2.4 * kick) * px.x;
    float3 c3;
    c3.r = shaderTexture.SampleLevel(samplerState, tex + float2(split, 0), 0).r;
    c3.g = col.g;
    c3.b = shaderTexture.SampleLevel(samplerState, tex - float2(split, 0), 0).b;
    float3 halo = 0.0;
    [unroll] for (int j = 0; j < 8; j++) {
      float a = j * 0.785398;
      float3 s = shaderTexture.SampleLevel(samplerState, tex + float2(cos(a), sin(a)) * px * 2.0, 0).rgb;
      halo += isAny(s) ? 0.0 : max(s - bgc, 0.0);
    }
    c3 = isAny(c3) ? bgc : c3;
    c3 += halo / 8.0 * 0.25;                          // phosphor glow: constant, does not pump
    float sc = max(Scale, 1.0);
    float scan = 0.5 + 0.5 * cos(pos.y * 3.14159 / sc);                       // one dark line every 2 px
    float3 stripe = float3(1.0, 1.0, 1.0) + 0.06 * float3(cos(pos.x * 2.094), cos(pos.x * 2.094 - 2.094), cos(pos.x * 2.094 + 2.094));
    float roll = exp(-pow(frac(tex.y - Time * 0.06) - 0.5, 2.0) / 0.004);    // slow bright bar rolling down
    c3 += float3(0.20, 0.32, 0.26) * (0.025 + 0.03 * bass) * (0.6 + roll) * mask;   // tube glow
    c3 *= (0.80 + 0.20 * scan) * stripe * (0.97 + 0.06 * bass);
    float2 v = tex - 0.5;
    c3 *= 1.0 - 0.55 * dot(v, v);                    // vignette
    return float4(c3, col.a);
  }
  // ---- matrix: falling green glyph rain behind the text; each column's speed and tail follow its band ---------
  if (preset == 5.0) {
    if (mask <= 0.0) return col;
    float sc = max(Scale, 1.0);
    uint iw = 0, ih = 0;
    image.GetDimensions(iw, ih);
    bool atlas = iw >= 64u;                                     // the glyph image is configured
    float2 cs = float2(13.0, 21.0) * sc;                        // glyph cell size in px
    float2 cell = floor(pos.xy / cs), inC = frac(pos.xy / cs);
    float rows = Resolution.y / cs.y;
    float cx = (cell.x + 0.5) * cs.x / Resolution.x;            // this column's place in the spectrum
    float cl = 0.0;
    [unroll] for (int k4 = -1; k4 <= 1; k4++) {
      float3 s = shaderTexture.SampleLevel(samplerState, float2(saturate(cx + k4 * 0.015), rowY), 0).rgb;
      cl += isData(s) ? s.r : 0.3;
    }
    cl /= 3.0;
    // Movement never depends on the music (that made it look random): every column falls at its own constant
    // speed, one whole cell at a time like text in a terminal, and shows real little glyphs (digits and
    // katakana-like shapes, 3x5). The music only changes brightness: a column's band lights its trail, kicks
    // flash the leading glyphs.
    static const uint GLYPHS[14] = { 31599u, 11415u, 29671u, 29391u, 23497u, 31183u, 29330u, 31727u, 23370u, 29642u, 23118u, 29842u, 11949u, 20335u };
    float3 m = 0.0;
    [unroll] for (int layer = 0; layer < 2; layer++) {         // two drops per column, out of phase
      float seed = hash(float2(cell.x, 3.1 + layer * 17.0));
      if (hash(float2(cell.x, 9.7 + layer)) < 0.35) continue;    // not every column rains
      float speed = 5.0 + 9.0 * seed;                            // rows per second, fixed per column
      float span = rows * 1.6;
      float head = floor(frac(Time * speed / span + seed * 5.3 + layer * 0.5) * span - rows * 0.3);
      float dy = head - cell.y;                                  // >= 0: the head already passed this cell
      float tail = 8.0 + 10.0 * seed;
      if (dy < 0.0 || dy > tail) continue;
      float b = pow(saturate(1.0 - dy / tail), 1.6);
      float swap = floor(Time * (0.5 + 1.5 * hash(cell + 1.7)));     // a glyph changes now and then
      float bit = 0.0;
      if (atlas) {                                                   // real font glyphs (shader/matrix-glyphs.png)
        uint gi = (uint)(hash(cell * 1.31 + swap * 0.71 + layer) * 63.99);
        float2 a = float2(gi % 8u, gi / 8u);
        float2 auv = (a + float2(0.18 + inC.x * 0.64, 0.04 + inC.y * 0.92)) / 8.0;
        bit = image.SampleLevel(samplerState, auv, 0).r;
      } else {                                                       // fallback: built-in 3x5 glyphs
        float2 sub = floor(inC * float2(5.0, 7.0)) - 1.0;
        if (sub.x >= 0.0 && sub.x < 3.0 && sub.y >= 0.0 && sub.y < 5.0) {
          uint gi = (uint)(hash(cell * 1.31 + swap * 0.71 + layer) * 13.99);
          uint bitIx = (uint)((4.0 - sub.y) * 3.0 + (2.0 - sub.x));
          bit = (float)((GLYPHS[gi] >> bitIx) & 1u);
        }
      }
      float isHead = dy < 1.0 ? 1.0 : 0.0;
      float3 g = lerp(float3(0.10, 0.95, 0.35), float3(0.80, 1.00, 0.85), isHead);
      m += g * bit * b * (0.35 + 1.0 * cl) * (1.0 + isHead * (0.5 + 1.5 * kick));
    }
    m += float3(0.0, 0.10, 0.04) * bass * bass * exp(-h / 0.2);  // faint green floor glow
    col.rgb += m * STRENGTH * mask;
    return col;
  }
  // ---- ripple: every kick sends a ring of light out from the middle; the previous hit's ring keeps travelling, so
  // at most two show. jam's first data cells carry: kick counter (B 253), then the age of the last kick and of the
  // one before (B 254, 8 ms units), so ring motion is smooth. Each ring lies in its own tilted plane (3D ellipse,
  // near side brighter) and is built like light: a hot white core, a coloured halo, prism-split edges, an uneven
  // energy texture that breaks into sparks as it fades. It also bends what is behind it (a quick shockwave) and
  // letters it passes catch its colour for a moment.
  if (preset == 3.0) {
    float3 cc = shaderTexture.SampleLevel(samplerState, float2(0.5 * px.x, rowY), 0).rgb;
    float hit = isCount(cc) ? round(cc.r * 255.0) : 0.0;
    float cw = 0.0;
    [loop] for (int q0 = 1; q0 < 64; q0++) {
      if (!isCount(shaderTexture.SampleLevel(samplerState, float2((q0 + 0.5) * px.x, rowY), 0).rgb)) { cw = q0; break; }
    }
    float3 a1 = shaderTexture.SampleLevel(samplerState, float2((cw * 1.5) * px.x, rowY), 0).rgb;
    float3 a2 = shaderTexture.SampleLevel(samplerState, float2((cw * 2.5) * px.x, rowY), 0).rgb;
    bool ages = cw > 0.0 && isAge(a1);
    float age1 = ages ? a1.r * 255.0 * 0.008 : 9.0, age2 = ages ? a2.r * 255.0 * 0.008 : 9.0;
    float2 dv = float2((tex.x - 0.5) * aspect, h - 0.5);
    float2 radial = length(dv) > 1e-4 ? normalize(dv) : float2(0, 0);
    float3 light = 0.0, tint = 0.0;
    float push = 0.0;                                            // shockwave displacement (screen units)
    [unroll] for (int rr = 0; rr < 2; rr++) {
      float age = rr == 0 ? age1 : age2, hh = hit - rr;
      if (age > 2.0) continue;
      float3 rc = lerp(hue(frac(hh * 0.618034 + 0.05)), 1.0, 0.1);
      // Real 3D: the ring is a circle in a tilted plane 2 units in front of a perspective camera. Each pixel's
      // view ray is intersected with that plane, so the near side is bigger and thicker and the far side small,
      // thin and soft (depth of field). The plane tumbles slowly while the ring expands.
      const float F = 1.5, Z0 = 2.0;
      float th = hh * 2.39996 + age * 0.35;
      float tl = 0.45 + 0.7 * hash(float2(hh, 5.1)) + age * 0.22;
      float3 n = float3(sin(tl) * cos(th), sin(tl) * sin(th), -cos(tl));   // plane normal (faces the camera at tl 0)
      float3 d = normalize(float3(dv, F));                                 // this pixel's view ray
      float dn = dot(d, n), tHit = dot(float3(0, 0, Z0), n) / (abs(dn) > 1e-4 ? dn : 1e-4);
      if (tHit <= 0.0) continue;                                           // the plane is behind us here
      float3 P = d * tHit, L = P - float3(0, 0, Z0);
      float3 u = normalize(cross(n, float3(0, 0, 1)) + float3(1e-5, 0, 0)), v = cross(n, u);
      float dist = length(L), ang = atan2(dot(L, v), dot(L, u));
      float corner = length(float2(0.5 * aspect, 0.5));
      float rMax = min(1.15 * corner * Z0 / F, (Z0 - 0.4) / max(sin(tl), 0.05));   // never reaches the camera
      float tt = saturate(age / 2.0), radius = 0.02 + rMax * (1.0 - (1.0 - tt) * (1.0 - tt));
      float near = saturate(0.5 - (P.z - Z0) / max(radius * sin(tl) * 2.0, 0.05));   // 1 = nearest side
      float amp = exp(-age * 1.5) * (1.0 - exp(-age * 40.0)) * lerp(0.5, 1.25, near);
      float w = (0.02 + 0.05 * age) * (1.0 + 1.4 * (1.0 - near));        // far side: wider and softer
      float x = (dist - radius) / w;                            // signed distance across the ring, in widths
      float wScreen = w * F / P.z;                              // ring width as seen on screen
      // energy: uneven brightness along the ring; as it fades it breaks up into sparks
      float energy = 0.55 + 0.45 * vnoise(float2(ang * 6.0 + hh * 13.0, age * 2.0));
      float breakup = smoothstep(0.15 + 0.55 * age, 0.6 + 0.4 * age, vnoise(float2(ang * 14.0 + hh * 7.0, age * 3.0)) + 0.35);
      float spark = pow(saturate(vnoise(float2(ang * 70.0 + hh * 3.0, age * 6.0 + dist * 20.0))), 10.0) * 6.0 * smoothstep(0.1, 0.6, age);
      float shape = energy * lerp(1.0, breakup, saturate(age * 1.2)) * amp;
      // prism edge: red slightly outside, blue slightly inside
      float core = exp(-x * x * 6.0);
      float3 prism = float3(exp(-pow(x - 0.9, 2.0) * 2.0), exp(-x * x * 2.0), exp(-pow(x + 0.9, 2.0) * 2.0));
      float halo = exp(-x * x * 0.12) * 0.35;
      light += (float3(1, 1, 1) * core * 0.9 + rc * prism * 0.8 + rc * halo + rc * spark * exp(-x * x * 0.5)) * shape;
      tint += rc * exp(-x * x * 0.25) * amp;
      push += x * exp(-x * x * 0.5) * amp * wScreen * 0.35;     // pushes outward on the ring's leading edge
    }
    // shockwave: sample what is behind with a small outward offset
    float2 off = radial * push * float2(1.0 / aspect, -1.0);
    float4 bent = shaderTexture.SampleLevel(samplerState, tex + off, 0);
    if (isAny(bent.rgb)) bent.rgb = bgc;
    // jam's input band (a solid dark-grey block) must not wobble: bending its hard cell edges looked jaggy
    const float3 BANDC = float3(36.0, 37.0, 42.0) / 255.0;
    bool ui = distance(col.rgb, BANDC) < 0.03 || distance(bent.rgb, BANDC) < 0.03;
    if (!ui) col.rgb = lerp(col.rgb, bent.rgb, saturate(abs(push) * 400.0));
    // letters catch the ring's colour
    float textAmt = saturate(distance(col.rgb, bgc) * 2.5);
    col.rgb += tint * textAmt * dot(col.rgb, float3(0.3, 0.5, 0.2)) * 0.9;
    // the light itself (dimmer over text so it stays readable), plus a soft bass floor
    float m2 = isAny(raw.rgb) || distance(raw.rgb, BANDC) < 0.03 ? 1.0 : lerp(0.35, 1.0, mask);   // band = smooth light
    float3 g2 = light * m2 + palette(0.08) * bass * bass * exp(-h / 0.12) * 0.5 * mask;
    col.rgb += g2 * STRENGTH * 1.4;
    return col;
  }
  if (mask <= 0.0) return col;

  float cloud = fbm(float2(tex.x * 2.2 - Time * 0.03, h * 3.0 - Time * 0.05));   // slow nebula texture
  float3 glow = 0.0;

  if (preset == 1.0) {
    // ---- aurora: two soft curtains of vertical rays. Each has a slowly waving lower edge and fades upward; no
    // thin ribbon (that read as a snake). Louder = taller and brighter rays, bass = brighter, kick = a shimmer.
    [unroll] for (int a2 = 0; a2 < 2; a2++) {
      float o = a2 * 3.7;
      float edge = 0.30 + 0.10 * a2 + 0.14 * (fbm(float2(tex.x * 0.9 + o + Time * 0.025, o)) - 0.5);
      float d = h - edge;
      float reach = 0.18 + 0.35 * lvl + 0.10 * a2;
      float body = d > 0.0 ? exp(-d / reach) : exp(d * 18.0);               // fades up; soft underside
      float ray = vnoise(float2(tex.x * aspect * 40.0 + o + Time * 0.15, d * 1.2 - Time * 0.05));
      ray = 0.35 + 0.65 * ray * ray;                                         // vertical streaks
      float3 ac = a2 == 0 ? lerp(float3(0.15, 0.95, 0.55), float3(0.35, 0.55, 1.0), saturate(d * 2.0))
                          : lerp(float3(0.55, 0.30, 1.00), float3(0.95, 0.35, 0.70), saturate(d * 2.0));
      glow += ac * body * ray * (a2 == 0 ? 1.0 : 0.6);
    }
    glow *= (0.30 + 0.9 * lvl + 0.4 * bass) * (1.0 + 0.35 * kick);
  } else if (preset == 2.0) {
    // ---- bloom: flying through a field of glowing orbs. Each orb is born far away near the centre, small and
    // dim, and drifts toward us (perspective: x/z), growing and going out of focus until it passes the camera;
    // then it is reborn far away at a new spot. Flight speed is constant (music-driven speed makes motion jump);
    // the music drives each orb's size and brightness through its own band, and kicks pulse them all.
    float2 uv = float2((tex.x - 0.5) * aspect, 0.5 - tex.y);
    [loop] for (int k2 = 0; k2 < 22; k2++) {
      float sd = hash(float2(k2, 4.2));
      float t = Time * 0.22 + sd;                                 // one trip ~4.5 s, all orbs out of phase
      float cyc = floor(t), z = 1.0 - frac(t);                   // z: 1 = far, 0 = at the camera
      float zz = 0.06 + 1.4 * z;
      float2 lane = float2(hash(float2(k2, cyc + 0.5)) - 0.5, hash(float2(cyc + 3.3, k2)) - 0.5) * float2(1.6, 1.0);
      float2 p = lane / zz * 0.35;                                 // projected centre
      float fx = hash(float2(k2 * 1.7, cyc));                      // which part of the spectrum this orb hears
      float l = 0.0;
      [unroll] for (int k3 = -1; k3 <= 1; k3++) {
        float3 s = shaderTexture.SampleLevel(samplerState, float2(saturate(fx + k3 * 0.015), rowY), 0).rgb;
        l += isData(s) ? s.r : 0.3;
      }
      l /= 3.0;
      float r = (0.010 + 0.016 * l) / zz * (1.0 + 0.3 * kick);
      float2 dv = uv - p;
      float2 rd = length(p) > 1e-4 ? normalize(p) : float2(1, 0);   // round orbs (a motion-blur stretch looked like ellipses)
      float along = dot(dv, rd), across = dot(dv, float2(-rd.y, rd.x));
      float dd = (along * along + across * across) / (r * r);
      if (dd > 60.0) continue;
      float fade = smoothstep(1.0, 0.8, z) * smoothstep(0.0, 0.15, z);   // fade in far away, out as it passes
      float focus = saturate(z * 2.0);                                     // near = out of focus: softer core
      float core = exp(-dd * lerp(0.7, 2.5, focus));
      float halo = 1.0 / (1.0 + dd * 1.2) * smoothstep(60.0, 6.0, dd);
      float3 oc = palette(fx);
      glow += (lerp(oc, 1.0, 0.4 * focus) * core * lerp(0.6, 1.3, focus) + oc * halo * 0.35) * fade * (0.25 + 1.0 * l);
    }
  }
  // ---- 6..10: pure time effects (no audio yet), behind the text like the others ------------------------------
  float2 cuv = float2((tex.x - 0.5) * aspect, 0.5 - tex.y);    // centred, aspect-correct, y up
  if (preset == 6.0) {
    // tunnel: flying down an endless glowing tube; rings of light rush past, the tube slowly twists.
    float r = length(cuv), a = atan2(cuv.y, cuv.x);
    float depth = 0.25 / max(r, 0.02) + Time * 0.6;
    float tw = a / 6.28318 + Time * 0.03 + 0.15 * sin(depth * 0.3);
    float rings = pow(0.5 + 0.5 * cos(depth * 6.28318), 6.0);
    float ribs = pow(0.5 + 0.5 * cos(tw * 6.28318 * 8.0), 10.0);
    float fog = smoothstep(0.0, 0.35, r);                      // the far end fades into darkness
    glow = palette(frac(depth * 0.05)) * (rings * 0.9 + ribs * 0.5 + 0.12) * fog * 1.6;
  } else if (preset == 7.0) {
    // plasma: the classic demo-scene plasma, slow and soft.
    float2 p = cuv * 3.0;
    float v = sin(p.x + Time * 0.5) + sin(p.y * 1.3 - Time * 0.4) + sin((p.x + p.y) * 0.7 + Time * 0.3)
            + sin(length(p + float2(sin(Time * 0.2) * 2.0, cos(Time * 0.25) * 2.0)) * 1.5);
    glow = palette(frac(v * 0.125 + 0.5 + Time * 0.02)) * (0.55 + 0.25 * sin(v * 1.5)) * 1.2;
  } else if (preset == 8.0) {
    // warp: three layers of stars streaking out of the centre, hyperspace style.
    [unroll] for (int L = 0; L < 3; L++) {
      float z = frac(Time * 0.25 + L / 3.0);                   // each layer cycles from far to near
      float sc = lerp(18.0, 1.5, z);
      float2 g = cuv * sc + L * 7.31;
      float2 id = floor(g), f = frac(g) - 0.5;
      float2 o = float2(hash(id), hash(id + 3.7)) - 0.5;
      float d = length(f - o * 0.7);
      float star = smoothstep(0.08 * (0.3 + z), 0.0, d) * step(0.55, hash(id + L));
      float fade = smoothstep(0.0, 0.3, z) * smoothstep(1.0, 0.8, z);
      glow += lerp(float3(0.6, 0.7, 1.0), palette(hash(id * 1.7)), 0.4) * star * fade * 2.0;
    }
    glow += float3(0.15, 0.2, 0.4) * exp(-length(cuv) * 4.0) * 0.6;   // faint glow at the vanishing point
  } else if (preset == 9.0) {
    // fractal: an endless zoom into the Mandelbrot set (Seahorse Valley). One dive lasts ~45 s and goes ~25 000x
    // deep (about the limit of float precision), then cross-fades back to the start; the view turns slowly.
    float cyc = Time / 45.0, k = frac(cyc);
    float zoom = exp(-k * 10.0) * 1.6;
    float rot = Time * 0.02, cr = cos(rot), sr = sin(rot);
    float2 p = float2(cuv.x * cr - cuv.y * sr, cuv.x * sr + cuv.y * cr) * zoom;
    float2 c = float2(-0.743643887, 0.131825904) + p;
    float2 z = 0.0;
    float it = 0.0, maxIt = 80.0 + 120.0 * k;                  // deeper = more detail needed
    [loop] for (int n = 0; n < 200; n++) {
      if (n >= maxIt) break;
      z = float2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) + c;
      if (dot(z, z) > 256.0) break;
      it += 1.0;
    }
    float sm = it < maxIt ? it - log2(log2(dot(z, z))) + 4.0 : 0.0;
    float fade = smoothstep(0.0, 0.06, k) * smoothstep(1.0, 0.94, k);
    glow = it < maxIt ? palette(frac(sm * 0.02 + Time * 0.01)) * (0.35 + 0.65 * saturate(sm / 60.0)) * 1.2 * fade : 0.0;
  } else if (preset == 10.0) {
    // lava: soft metaballs drifting and merging, lit from inside.
    float field = 0.0;
    [unroll] for (int m2 = 0; m2 < 7; m2++) {
      float sd = m2 * 1.37;
      float2 c = float2(sin(Time * (0.11 + 0.02 * m2) + sd) * 0.7 * aspect * 0.5, sin(Time * (0.07 + 0.015 * m2) + sd * 2.1) * 0.38);
      float rr = 0.09 + 0.04 * sin(sd * 3.0);
      field += rr * rr / max(dot(cuv - c, cuv - c), 1e-4);
    }
    float blob = smoothstep(0.9, 1.4, field);
    float rim = smoothstep(0.55, 0.9, field) * (1.0 - blob);
    glow = lerp(palette(0.05), palette(0.25), saturate(field - 1.0)) * blob * 0.9 + palette(0.1) * rim * 0.5;
  } else if (preset == 11.0) {
    // grid: synthwave valley. A neon grid floor rushes toward you between gridded hills that rise on both sides;
    // a striped sun sets behind a far mountain ridge and is mirrored on the floor; stars twinkle, a shooting star
    // now and then; the camera sways gently.
    float2 v = cuv + float2(0.035 * sin(Time * 0.21), 0.0);
    float hor = 0.06 + 0.008 * sin(Time * 0.17);
    float3 d = float3(v.x, v.y - hor, 1.0);
    // Wide open floor 0.35 below the eye, stretching to the horizon (an infinite valley pinched into a slit).
    const float W = 1e9, EYE = 0.35;
    float t = d.y < 0.0 ? -EYE / d.y : -1.0;
    float3 sky = 0.0;
    // sky: deep gradient, stars, shooting star
    sky += lerp(float3(0.35, 0.05, 0.35), float3(0.02, 0.0, 0.08), saturate((v.y - hor) * 2.5)) * 0.5;
    // round, anti-aliased stars: one per lucky cell, at a random spot inside it, a pixel or two wide
    float2 sg = v * 90.0, sc = floor(sg);
    float2 spos = float2(hash(sc + 11.0), hash(sc + 23.0)) * 0.7 + 0.15;
    float sd = length(frac(sg) - spos) / 90.0;
    float srad = px.y * max(Scale, 1.0) * (0.6 + 1.0 * hash(sc + 5.0));
    float tw = 0.5 + 0.5 * sin(Time * (1.0 + 3.0 * hash(sc + 2.0)) + hash(sc) * 40.0);
    sky += float3(0.85, 0.85, 1.0) * step(0.965, hash(sc)) * exp(-sd * sd / (srad * srad)) * (0.4 + 0.6 * tw) * saturate((v.y - hor) * 6.0);
    // shooting star: a smooth tapering streak with a soft round head, fading in and out
    float ss = floor(Time / 7.0), sph = frac(Time / 7.0);
    float2 s0 = float2((hash(float2(ss, 1.0)) - 0.5) * aspect, 0.3 + 0.15 * hash(float2(ss, 2.0)));
    float2 sdir = normalize(float2(hash(float2(ss, 3.0)) > 0.5 ? -1.0 : 1.0, -0.35));
    float2 rel = v - (s0 + sdir * sph * 1.2);
    float along2 = dot(rel, -sdir), across2 = dot(rel, float2(-sdir.y, sdir.x));
    float life = sph < 0.25 ? sin(sph / 0.25 * 3.14159) : 0.0;
    float sw = px.y * max(Scale, 1.0) * lerp(1.6, 0.4, saturate(along2 / 0.18));          // thick at the head, thin tail
    float tail = saturate(1.0 - along2 / 0.18); tail *= tail * smoothstep(-0.004, 0.004, along2);
    float head = exp(-dot(rel, rel) / pow(px.y * max(Scale, 1.0) * 2.2, 2.0));
    sky += float3(1.0, 0.9, 1.0) * (exp(-across2 * across2 / (sw * sw)) * tail * 1.4 + head * 1.6) * life;
    sky += float3(0.8, 0.5, 1.0) * exp(-dot(rel, rel) / 0.0004) * 0.25 * life;              // faint glow around the head
    // sun with moving stripes, halo
    float2 sp = v - float2(0.0, hor + 0.17);
    float sunR = 0.19, sl = length(sp);
    float stripes = step(0.0, sin((v.y + Time * 0.02) * 95.0) + (sp.y + 0.02) * 22.0);
    float3 sunCol = lerp(float3(1.0, 0.15, 0.55), float3(1.0, 0.85, 0.3), saturate(sp.y / sunR * 0.5 + 0.5));
    sky += sunCol * smoothstep(sunR, sunR - 0.004, sl) * stripes * 1.3;
    sky += float3(1.0, 0.3, 0.6) * exp(-max(sl - sunR, 0.0) * 9.0) * 0.35;
    // far mountain ridge in front of the sun: dark fill with a neon edge
    // Mountains on the horizon: two ranges, tall at the sides and low in the middle so the sun shows; neon
    // wireframe (contour lines + ribs) on dark rock, the near range brighter.
    [unroll] for (int mr = 1; mr >= 0; mr--) {                 // far range first, near range drawn over it
      float side = smoothstep(0.05, 0.75, abs(v.x));
      float hgt = (0.03 + 0.20 * side) * (mr == 0 ? 1.0 : 0.7);
      float rx = v.x * (mr == 0 ? 2.6 : 4.0) + mr * 7.0;
      float ridge = hor + hgt * (0.35 + 0.65 * fbm(float2(rx, 1.3 + mr)));
      if (v.y < ridge && v.y > hor - 0.002) {
        float u = (v.y - hor) / max(ridge - hor, 1e-3);           // 0 at the foot, 1 at the crest
        float contour = 1.0 - smoothstep(0.0, 0.08, abs(frac(u * 5.0) - 0.5) * 2.0 - 0.0);
        float rib = 1.0 - smoothstep(0.0, 0.12, abs(frac(rx * 3.0) - 0.5) * 2.0);
        float3 mc = mr == 0 ? float3(0.95, 0.25, 1.0) : float3(0.35, 0.45, 1.0);
        float edge = exp(-(ridge - v.y) * 260.0);
        sky = float3(0.03, 0.0, 0.06) + mc * (edge * 0.9 + (contour * 0.25 + rib * 0.15) * u) * (mr == 0 ? 1.0 : 0.6);
      }
    }
    glow = sky;
    if (t > 0.0) {
      float3 P = d * t;
      float wall = saturate((abs(P.x) - W) * 1.5);
      float2 g = float2(P.x * 1.6, P.z * 1.6 + Time * 2.4);           // grid coordinates (rushing toward us)
      if (wall > 0.0) g.x = lerp(g.x, (P.y + EYE) * 3.0 * sign(P.x) + P.x * 1.6, wall);   // lines climb the hills
      float2 fw = max(fwidth(g), 1e-4);
      float2 gd = abs(frac(g + 0.5) - 0.5);
      float2 core = 1.0 - smoothstep(0.0, fw * 1.4, gd);
      float2 halo = exp(-gd / (fw * 5.0 + 0.015)) * 0.35;
      float ln = max(core.x, core.y) + max(halo.x, halo.y);
      float fog = exp(-t * 0.075);
      float3 lc = lerp(float3(1.0, 0.2, 0.8), float3(0.25, 0.85, 1.0), saturate(t * 0.05));
      lc = lerp(lc, float3(0.7, 0.3, 1.0), wall * 0.6);
      float3 ground = float3(0.06, 0.0, 0.1) * fog;                     // dark floor, not see-through
      // the sun mirrored on the floor: a shimmering vertical streak
      float refl = exp(-abs(v.x) * 7.0 * (0.4 + 0.15 * t)) * smoothstep(0.2, 0.9, 0.5 + 0.5 * sin(t * 4.0 - Time * 2.0)) * exp(-t * 0.08) * 0.6;   // broad, broken shimmer
      glow = ground + lc * ln * fog * 1.3 + sunCol * refl * 0.45;
      glow += float3(0.6, 0.1, 0.5) * exp(-abs(v.y - hor) * 30.0) * 0.25;   // horizon haze
    }
  } else if (preset == 12.0) {
    // torus: a glowing ring donut tumbling in space (raymarched; volumetric glow from how close each ray passes).
    float3 ro = float3(0, 0, -3.2), rd = normalize(float3(cuv, 1.6));
    float a = Time * 0.35, b = Time * 0.23;
    float acc = 0.0, t = 0.0, hitT = -1.0;
    [loop] for (int s = 0; s < 48; s++) {
      float3 p = ro + rd * t;
      p.yz = float2(p.y * cos(a) - p.z * sin(a), p.y * sin(a) + p.z * cos(a));
      p.xz = float2(p.x * cos(b) - p.z * sin(b), p.x * sin(b) + p.z * cos(b));
      float2 q = float2(length(p.xz) - 1.1, p.y);
      float dd = length(q) - 0.18 - 0.04 * sin(atan2(p.z, p.x) * 6.0 + Time * 2.0);
      acc += 0.012 / (0.02 + dd * dd);
      if (dd < 0.002) { hitT = t; break; }
      t += max(dd * 0.8, 0.02);
      if (t > 7.0) break;
    }
    glow = palette(frac(Time * 0.03 + 0.2)) * acc * 0.035 + (hitT > 0.0 ? palette(frac(Time * 0.03 + 0.6)) * 0.6 : 0.0);
  } else if (preset == 13.0) {
    // globe: a rotating sphere of light dots, the back side faint through the front (x-ray look).
    float R = 0.42;
    float2 p = cuv;
    float r2 = dot(p, p);
    if (r2 < R * R) {
      float zf = sqrt(R * R - r2);
      [unroll] for (int side = 0; side < 2; side++) {
        float3 s = float3(p, side == 0 ? -zf : zf) / R;        // front (toward us) and back
        float rot = Time * 0.25;
        s.xz = float2(s.x * cos(rot) - s.z * sin(rot), s.x * sin(rot) + s.z * cos(rot));
        s.yz = float2(s.y * cos(0.35) - s.z * sin(0.35), s.y * sin(0.35) + s.z * cos(0.35));
        float lat = asin(clamp(s.y, -1.0, 1.0)), lon = atan2(s.z, s.x);
        float2 g = float2(lon / 6.28318 * 48.0, lat / 3.14159 * 24.0);
        float2 f = frac(g) - 0.5;
        float dotv = smoothstep(0.22, 0.05, length(f * float2(max(cos(lat), 0.15), 1.0)));
        float w = side == 0 ? 1.0 : 0.25;
        glow += palette(frac(lat / 3.14159 + 0.5 + Time * 0.02)) * dotv * w * 1.4;
      }
      glow += float3(0.2, 0.3, 0.6) * pow(saturate(sqrt(r2) / R), 6.0) * 0.6;   // rim light
    }
    glow += float3(0.2, 0.3, 0.6) * exp(-abs(sqrt(r2) - R) * 30.0) * 0.4;
  } else if (preset == 14.0) {
    // cubes: flying through an endless field of slowly spinning glowing cubes (raymarched, repeated space).
    float3 ro = float3(0.0, 0.0, Time * 1.2), rd = normalize(float3(cuv, 1.3));
    float rr2 = Time * 0.1;
    rd.xy = float2(rd.x * cos(rr2) - rd.y * sin(rr2), rd.x * sin(rr2) + rd.y * cos(rr2));
    float t = 0.0, acc = 0.0, edge = 0.0;
    [loop] for (int s = 0; s < 56; s++) {
      float3 p = ro + rd * t;
      float3 cell = floor(p / 3.0);
      float3 q = (frac(p / 3.0) - 0.5) * 3.0;
      float sp = Time * 0.5 + hash(cell.xy + cell.z) * 6.28;
      q.xy = float2(q.x * cos(sp) - q.y * sin(sp), q.x * sin(sp) + q.y * cos(sp));
      q.xz = float2(q.x * cos(sp * 0.7) - q.z * sin(sp * 0.7), q.x * sin(sp * 0.7) + q.z * cos(sp * 0.7));
      float3 bq = abs(q) - 0.35;
      float dd = length(max(bq, 0.0)) + min(max(bq.x, max(bq.y, bq.z)), 0.0);
      acc += 0.006 / (0.01 + dd * dd) * exp(-t * 0.12);
      if (dd < 0.002) { edge = exp(-t * 0.12); break; }
      t += max(dd * 0.9, 0.03);
      if (t > 24.0) break;
    }
    glow = palette(frac(t * 0.03 + Time * 0.02)) * (acc * 0.03 + edge * 0.5);
  } else if (preset == 15.0) {
    // helix: a DNA double helix turning in 3D across the window, beads and rungs lit by depth.
    float x = cuv.x * 3.0, ph = x * 2.2 + Time * 0.8;
    float A = 0.22;
    [unroll] for (int k5 = 0; k5 < 2; k5++) {
      float a5 = ph + k5 * 3.14159;
      float y = sin(a5) * A, z = cos(a5);                       // z: +1 near, -1 far
      float depth = 0.5 + 0.5 * z;
      float d = abs(cuv.y - y);
      float strand = exp(-d * d / (0.0004 + 0.0006 * depth)) * lerp(0.25, 1.0, depth);
      float bead = smoothstep(0.35, 0.0, abs(frac(x * 2.0) - 0.5)) * strand;
      glow += (k5 == 0 ? palette(0.15) : palette(0.75)) * (strand * 0.7 + bead * 0.8);
    }
    float rung = smoothstep(0.08, 0.0, abs(frac(x * 2.0) - 0.5));
    float ys = sin(ph) * A;
    float inside = step(abs(cuv.y), abs(ys)) * rung;
    glow += palette(0.45) * inside * 0.35 * (0.6 + 0.4 * cos(ph));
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
