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
// Always jam's clock, never the terminal's Time (smooth mode removed 2026-12-05): a shader that reads Time makes
// Windows Terminal redraw at the monitor rate in EVERY tab it is loaded in, even one that draws nothing (70% GPU on
// a 2070 Super in a plain tab). Without it a tab redraws only when its content changes.
#ifndef JAM_CLOCK
#define JAM_CLOCK 1
#endif
#ifdef JAM_CLOCK
// /vibe eco: the looks animate from jam's clock (3 cells in its data row) instead of the terminal's Time. A shader
// that reads Time makes Windows Terminal redraw at the monitor rate (143 Hz); without it the terminal redraws only
// when jam updates its row (~60 Hz). Full screen 2560x1440 on a 2070 Super: bloom 51% -> 20% (2026-12-04).
static float gTime = 0.0;
#define Time gTime
#endif

// The live data row's span in uv (top, bottom), one pixel line wider on each side: the terminal blends the row's
// edge lines with its neighbours, so they are not jam's exact colours, stayed visible as a slim spectrum line and
// bounce moved it like text (2026-12-04). Set once the row is found; (-1, -1) = none.
static float2 gRow = float2(-1.0, -1.0);
#define TOL      (2.5 / 255.0)
#define STRENGTH 0.40            // overall glow: calm by default
#ifndef LAB_VARIANT
#define LAB_VARIANT 1            // plasmalab / alienlab experiment; jam writes the chosen one into the live copy
#endif

// G = 3 + 16 * preset (0 calm, 1 aurora, 2 bloom, 3 ripple, 4 crt, 5 matrix, 6 tunnel, 7 plasma, 8 warp, 9 fractal, 10 shrooms, 11 grid, 12 dmt, 13 acid, 14 cubes, 15 ayahuasca; 16+ via the preset cell, B 252): jam's cells always have G & 15 == 3.
bool isTag(float c) { uint g = (uint)round(c * 255.0); return (g & 15u) == 3u; }
float presetOf(float3 c) { return (float)((uint)round(c.g * 255.0) >> 4); }
bool isData(float3 c) { return isTag(c.g) && c.b > 239.5 / 255.0 && c.b < 251.5 / 255.0; }
bool isMarker(float3 c) { return isTag(c.g) && abs(c.b - 238.0 / 255.0) < 0.6 / 255.0; }   // exact: 237 (off) must not pass as 238
bool isOff(float3 c) { return isTag(c.g) && abs(c.b - 237.0 / 255.0) < 0.6 / 255.0; }
bool isCount(float3 c) { return isTag(c.g) && abs(c.b - 253.0 / 255.0) < 0.6 / 255.0; }   // first cell: R = kick counter
bool isAge(float3 c) { return isTag(c.g) && abs(c.b - 254.0 / 255.0) < 0.6 / 255.0; }     // next cells: kick ages
bool isPresetCell(float3 c) { return isTag(c.g) && abs(c.b - 252.0 / 255.0) < 0.6 / 255.0; }   // R = full preset number
bool isSig(float3 c) { return isTag(c.g) && c.b > 254.5 / 255.0; }   // cells 6-8: snare age, hat age, bass tone level
bool isClock(float3 c) { return isTag(c.g) && abs(c.b - 239.0 / 255.0) < 0.6 / 255.0; }   // cells 9-11: jam's clock, R = byte 0..2
bool isAny(float3 c) { return isData(c) || isMarker(c) || isOff(c) || isCount(c) || isAge(c) || isPresetCell(c) || isSig(c) || isClock(c); }
// How many whole steps from p0 (inside a run of jam cells) stay inside the run, up to maxN - 1. Binary search: 7
// dependent reads instead of a 1 px walk of up to maxN. The walks (row edges, cell width) waited on one texture read
// after another for every pixel and were ~90% of every look's GPU cost (2026-12-04, 2070 Super at 1440p/143 Hz).
// Assumes one edge within maxN steps (jam's rows and cells are solid runs). mode: 0 data, 1 any jam cell, 2 count.
int runLen(float2 p0, float2 step, int maxN, int mode) {
  int lo = 0, hi = maxN;
  [unroll] for (int i = 0; i < 7; i++) {
    int mid = (lo + hi) >> 1;
    float2 q = p0 + step * mid;
    float3 c = shaderTexture.SampleLevel(samplerState, q, 0).rgb;
    bool inside = q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0 && (mode == 0 ? isData(c) : mode == 1 ? isAny(c) : isCount(c));
    if (mid > lo) { if (inside) lo = mid; else hi = mid; }
  }
  return lo;
}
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

// palette for a value that keeps growing: runs there and back (0..1..0), so it never jumps from teal to orange
float3 wpal(float x) { return palette(abs(frac(x * 0.5) * 2.0 - 1.0)); }
float hash(float2 p) { return frac(sin(dot(p, float2(12.9898, 78.233))) * 43758.5453); }
float vnoise(float2 p) {
  float2 i = floor(p), f = frac(p); f = f * f * (3.0 - 2.0 * f);
  return lerp(lerp(hash(i), hash(i + float2(1, 0)), f.x), lerp(hash(i + float2(0, 1)), hash(i + float2(1, 1)), f.x), f.y);
}
float fbm(float2 p) { return 0.55 * vnoise(p) + 0.3 * vnoise(p * 2.1 + 7.3) + 0.15 * vnoise(p * 4.3 + 2.9); }

// jam's input band (solid dark grey): text effects never move it or pull it in
#define BANDK (float3(36.0, 37.0, 42.0) / 255.0)
float3 tsamp(float2 uv, float3 bgc) {
  // exactly one pixel, never a blend: a blend of jam's blue marker cells with their neighbours no longer reads
  // as a marker and leaked as blue ghost dots
  uv = (floor(uv * Resolution) + 0.5) / Resolution;
  if (uv.y > gRow.x && uv.y < gRow.y) return bgc;    // jam's data row and its blended edge lines are never text
  float3 s = shaderTexture.SampleLevel(samplerState, uv, 0).rgb;
  return isAny(s) ? bgc : s;
}
// Is the row at y part of jam's prompt box? Raw samples (tsamp maps the band grey to background, so it can never
// see it) at 9 spots across the row; at least 3 must be band-grey. One spot was not enough: a thin grey glyph
// (a message's left bar) made 2-pixel strips count as band, and those stayed black (the dark lines).
bool bandRow(float y) {
  int n = 0;
  [loop] for (int i = 0; i < 9; i++)
    if (distance(shaderTexture.SampleLevel(samplerState, float2(0.06 + i * 0.11, y), 0).rgb, BANDK) < 0.03) n++;
  return n >= 3;
}
// The line grid: x = exact top edge of jam's data row, y = line height (whole pixels; any error adds up per line).
float2 lineGrid(float rowY, float2 px) {
  float rTop = rowY - runLen(float2(0.5, rowY), float2(0, -px.y), 80, 1) * px.y;
  float rBot = rowY + runLen(float2(0.5, rowY), float2(0, px.y), 80, 1) * px.y;
  return float2(rTop - 0.5 * px.y, max(round((rBot - rTop) / px.y) + 1.0, 8.0) * px.y);
}
// Smooth version for moving letters: blends the 4 nearest pixels itself, each checked on its own (a hidden jam
// cell counts as background), so bent letters stay soft instead of scattering into stray specks.
float3 tsampL(float2 uv, float3 bgc) {
  float2 p = uv * Resolution - 0.5, f = frac(p), b = (floor(p) + 0.5) / Resolution, d = 1.0 / Resolution;
  float3 a = tsamp(b, bgc), c = tsamp(b + float2(d.x, 0), bgc), e = tsamp(b + float2(0, d.y), bgc), g = tsamp(b + d, bgc);
  return lerp(lerp(a, c, f.x), lerp(e, g, f.x), f.y);
}
// The background colour of the character cell under uv (jam's panels are grey, the gaps black): its four corners
// vote, the colour most of them share wins, so a letter (or its ClearType fringe) touching a corner cannot
// fool it. Moving text moves only the letters' difference from this, so backgrounds stay put, no holes.
float3 cellBg(float2 uv, float top, float rowH, float cwT, float2 px, float3 bgc) {
  float x0 = floor(uv.x / cwT) * cwT;
  float y0 = top - (floor((top - uv.y) / rowH) + 1.0) * rowH;
  float3 c0 = tsamp(float2(x0 + 0.75 * px.x, y0 + 0.75 * px.y), bgc);
  float3 c1 = tsamp(float2(x0 + cwT - 0.75 * px.x, y0 + 0.75 * px.y), bgc);
  float3 c2 = tsamp(float2(x0 + 0.75 * px.x, y0 + rowH - 0.75 * px.y), bgc);
  float3 c3 = tsamp(float2(x0 + cwT - 0.75 * px.x, y0 + rowH - 0.75 * px.y), bgc);
  // the darkest corner that another corner agrees with (a glyph can cover two corners, e.g. a half-block bar,
  // but in a dark theme it is brighter than the background); no agreement: the darkest corner
  float3 m = c0; float best = 9.0, any = 9.0;
  float l0 = dot(c0, 1.0), l1 = dot(c1, 1.0), l2 = dot(c2, 1.0), l3 = dot(c3, 1.0);
  bool g0 = distance(c0, c1) < 0.01 || distance(c0, c2) < 0.01 || distance(c0, c3) < 0.01;
  bool g1 = distance(c1, c0) < 0.01 || distance(c1, c2) < 0.01 || distance(c1, c3) < 0.01;
  bool g2 = distance(c2, c0) < 0.01 || distance(c2, c1) < 0.01 || distance(c2, c3) < 0.01;
  bool g3 = distance(c3, c0) < 0.01 || distance(c3, c1) < 0.01 || distance(c3, c2) < 0.01;
  if (g0 && l0 < best) { best = l0; m = c0; }
  if (g1 && l1 < best) { best = l1; m = c1; }
  if (g2 && l2 < best) { best = l2; m = c2; }
  if (g3 && l3 < best) { best = l3; m = c3; }
  if (best < 9.0) return m;
  m = l0 < l1 ? c0 : c1;
  m = dot(m, 1.0) < l2 ? m : c2;
  return dot(m, 1.0) < l3 ? m : c3;
}

// Audio is carried by the hidden data row in jam's footer, so the shader does not
// change the terminal background or force full-window repaints.
#define BASE float3(12.0 / 255.0, 12.0 / 255.0, 12.0 / 255.0)   // Campbell #0C0C0C

// ---- alien (preset 24): "Alien skin" by mrange (Shadertoy wtBcRW, CC0 / public domain), a warped-FBM height field
// lit by two lights (https://iquilezles.org/articles/warp). Ported with 6 instead of 8 base octaves and a 3-tap normal.
float2 akRot(float2 p, float a) { float c = cos(a), s = sin(a); return float2(c * p.x + s * p.y, -s * p.x + c * p.y); }
float akHash(float2 co) { return frac(sin(dot(co, float2(12.9898, 58.233))) * 13758.5453); }
float akOnoise(float2 x) { x *= 0.5; float a = sin(x.x), b = sin(x.y); return lerp(a, b, 0.5 + 0.5 * sin(6.2831853 * tanh(a * b + a + b))); }
float akVnoise(float2 x) {
  float2 i = floor(x), w = frac(x), u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0);
  float a = akHash(i), b = akHash(i + float2(1, 0)), c = akHash(i + float2(0, 1)), d = akHash(i + float2(1, 1));
  return a + (b - a) * u.x + (c - a) * u.y + (d - c + a - b) * u.x * u.y;
}
float akFbm(float2 p, int mx) {
  float2 op = p; float h = 0.0, d = 0.0, a = 1.0;
  [loop] for (int i = 0; i < mx; i++) { h += a * akOnoise(p); d += a; a *= 0.45; p = akRot((p - float2(1.23, 1.5)) * 2.03, 1.2); }
  return lerp(h / d, -0.5 * h / d, pow(saturate(akVnoise(0.9 * op)), 0.25));
}
float akHeight(float2 p, float t, float wob, int oct) {
  float a = 0.005 * t;
  p += 5.0 * float2(cos(a), sin(sqrt(0.5) * a)); p = p * 2.0 + 13.0;
  float2 v = akRot(float2(akFbm(p, oct), akFbm(p + 0.7, oct)), 1.0 + t * 0.1 + wob);
  float2 vv = akRot(float2(akFbm(p + 3.7 * v, 3), akFbm(p - 2.7 * v.yx + 0.7, 3)), -1.0 + t * 0.2315 - 0.6 * wob);
  return 0.4 * tanh(3.0 * akFbm(p + 1.4 * vv, 3)) / 3.0;
}
// The same skin with fewer octaves (about half the cost): the large shapes only, for alienlab's extra samples
// (thickness toward the light, shadow march). Smooth, so the shadows and the glow-through never sparkle.
float akHeightLo(float2 p, float t) {
  float a = 0.005 * t;
  p += 5.0 * float2(cos(a), sin(sqrt(0.5) * a)); p = p * 2.0 + 13.0;
  float2 v = akRot(float2(akFbm(p, 2), akFbm(p + 0.7, 2)), 1.0 + t * 0.1);
  float2 vv = akRot(float2(akFbm(p + 3.7 * v, 2), akFbm(p - 2.7 * v.yx + 0.7, 2)), -1.0 + t * 0.2315);
  return 0.4 * tanh(3.0 * akFbm(p + 1.4 * vv, 2)) / 3.0;
}

// ---- bloom's orbs (bloom 2 and bloomlab 28). Where orb k is now: its screen position p, depth z (1 far .. 0 at
// the camera) and trip number. bloomlab keeps this flight exactly; only the orbs' look and their hit glow change.
float2 bloomOrb(int k, out float z, out float cyc) {
  float t = Time * 0.34 + (k + 0.5 * hash(float2(k, 4.2))) / 24.0;
  cyc = floor(t); z = 1.0 - frac(t);
  float zz = 0.05 + 1.4 * z;
  // golden-angle directions (each orb ~137.5 deg from the last), turned a bit every trip; never out of the very centre
  float ang = k * 2.39996 + cyc * 1.7 + hash(float2(k, cyc)) * 0.6;
  float rad = 0.35 + 0.65 * sqrt(hash(float2(cyc + 1.1, k)));
  float2 lane = float2(cos(ang) * 0.8, sin(ang) * 0.5) * rad;
  return lane / zz * 0.35;                                                    // smooth flight: audio never moves an orb
}
// bloomlab: colours by part (4, 5): kick magenta-red, snare cyan-white, hat gold, bass violet (+ pink for speed lines)
static const float3 BL_PART[5] = { float3(1.0, 0.12, 0.4), float3(0.4, 0.95, 1.0), float3(1.0, 0.75, 0.2), float3(0.55, 0.2, 1.0), float3(1.0, 0.35, 0.75) };
static const float3 BL_L = float3(-0.5, 0.6, 0.62);                          // key light: upper left, toward you
static const float3 BL_H = float3(-0.278, 0.334, 0.901);                     // half vector of BL_L and the view

float4 main(float4 pos : SV_POSITION, float2 tex : TEXCOORD) : SV_TARGET {
  float4 col = shaderTexture.Sample(samplerState, tex);
  float2 px = 1.0 / Resolution;
  float3 bgc = Background.rgb;

  // Find the lowest jam row on screen: scan up from the bottom at the centre column. A data row carries live music. A
  // marker row (jam's spacer lines while /vibe is on) = this is jam scrolled back: show the calm ambient layer instead
  // of switching off. An off row (/vibe off) = no glow.
  // Every pixel repeats this scan (a pixel shader cannot share it), so it must stay short: 9 px steps (rows are
  // taller) over the bottom 20% only: jam's footer data row and its latest lines are there. With no jam row on
  // screen (a plain tab, or vibe on without audio) every pixel runs the whole scan for nothing: whole height at 5 px
  // = 576 reads and a 2070 Super at 90%; bottom 60% = 192 reads, still 26 points of 31% (2026-12-04, measured).
  float rowY = -1.0, kind = 0.0;                     // kind: 1 data, 2 ambient marker, 3 off
  // Four rows per round: their 8 reads are independent, so the GPU overlaps them instead of waiting on one read
  // after another; the checks still go bottom-up, so the result is the same. This scan was the largest shared cost
  // of every look (2026-12-04: one read per round sat at 25-40% of a 2070 Super on its own).
  // A fixed 360 px from the bottom, not a share of the height: jam's row sits a fixed number of lines up (~200 px),
  // so 20% of a half-height window missed it and the row showed as a bar (2026-12-04).
  int scanN = (int)(min(Resolution.y, 360.0) / 9.0);
  [loop] for (int i = 0; i < scanN && kind == 0.0; i += 4) {
    float3 s[4], s0[4];
    [unroll] for (int j = 0; j < 4; j++) {
      float yj = 1.0 - ((i + j) * 9 + 2) * px.y;
      s[j] = shaderTexture.SampleLevel(samplerState, float2(0.5, yj), 0).rgb;
      // every jam line printed while /vibe glows carries a preset cell in its first column (long answers have no
      // spacer marker for screens): also ambient. Checked after the centre, so an off row still wins on its own row.
      s0[j] = shaderTexture.SampleLevel(samplerState, float2(2.5 * px.x, yj), 0).rgb;
    }
    [unroll] for (int k = 0; k < 4; k++) {
      float y = 1.0 - ((i + k) * 9 + 2) * px.y;
      if (kind != 0.0 || y <= 0.0 || i + k >= scanN) break;
      if (isData(s[k])) { rowY = y; kind = 1.0; }
      else if (isOff(s[k])) { rowY = y; kind = 3.0; }
      else if (isMarker(s[k]) || isPresetCell(s0[k])) { rowY = y; kind = 2.0; }
    }
  }
  // No live row on screen (scrolled back, or a resize left old copies of it in the scrollback): still hide jam cells.
  if (kind == 0.0) { if (isAny(col.rgb)) col.rgb = bgc; return col; }
  rowY = (floor(rowY / px.y) + 0.5) * px.y;          // a pixel centre: on the edge, colours blend and checks miss
  if (kind == 1.0) {
    // Read the data row at its vertical middle. The scan above steps 5 px from the window's bottom edge, so where it
    // first hits the row depends on the window height: after a snap it could hit the row's last pixel line, where
    // the terminal blends it with the row below - still "data", but the cell width read there came out wrong and
    // the glow stopped reacting (one more prompt line moved the row and it worked again). Walk to the row's top
    // and bottom (1 px steps, centre column) and use the middle.
    float top = rowY - runLen(float2(0.5, rowY), float2(0, -px.y), 48, 0) * px.y;
    float bot = rowY + runLen(float2(0.5, rowY), float2(0, px.y), 8, 0) * px.y;
    rowY = (floor(0.5 * (top + bot) / px.y) + 0.5) * px.y;
    gRow = float2(top - 1.5 * px.y, bot + 1.5 * px.y);
  }
  // Cell width: the data row's first cell (kick counter) spans [0, cw0) px. Needed for the clock before any animation.
  float cw0 = 0.0;
  if (kind == 1.0) {
    int run = runLen(float2(0.5 * px.x, rowY), float2(px.x, 0), 64, 2);
    cw0 = run < 63 ? run + 1.0 : 0.0;
  }
#ifdef JAM_CLOCK
  if (kind == 1.0 && cw0 > 0.0) {                    // 24-bit count of 4 ms steps since jam started (wraps after ~18 h)
    float3 c0 = shaderTexture.SampleLevel(samplerState, float2(cw0 * 9.5 * px.x, rowY), 0).rgb;
    float3 c1 = shaderTexture.SampleLevel(samplerState, float2(cw0 * 10.5 * px.x, rowY), 0).rgb;
    float3 c2 = shaderTexture.SampleLevel(samplerState, float2(cw0 * 11.5 * px.x, rowY), 0).rgb;
    if (isClock(c0) && isClock(c1) && isClock(c2))
      gTime = (round(c0.r * 255.0) + round(c1.r * 255.0) * 256.0 + round(c2.r * 255.0) * 65536.0) * 0.004;
  }
#endif
  if (isAny(col.rgb) || (tex.y > gRow.x && tex.y < gRow.y)) col.rgb = bgc;   // jam's data and marker cells are never shown as such (the data row was visible)
  if (kind == 3.0) return col;
  // jam's prompt box (the band-grey rows you type in) is a clean zone in every preset: no glow, no tint, nothing
  // moves. White text on grey showed every bit of light and noise. A band row is band-grey at the right edge.
  if (bandRow((floor(tex.y / px.y) + 0.5) * px.y)) return col;

  // Slow drift: the glow is sampled slightly sideways along a noise field, so it flows instead of standing still.
  float drift = (fbm(float2(tex.x * 3.0, tex.y * 2.0 + Time * 0.07)) - 0.5) * 0.06;

  // Level under this x, blurred sideways so bands melt together; plus the bass and the kick.
  float lvl = 0.0, wsum = 0.0;
  [loop] for (int k = -6; k <= 6; k++) {
    float w = exp(-k * k / 14.0);
    float3 s = shaderTexture.SampleLevel(samplerState, float2(saturate(tex.x + drift + k * 0.018), rowY), 0).rgb;
    if (isData(s)) { lvl += s.r * w; wsum += w; }
  }
  lvl = wsum > 0.0 ? lvl / wsum : 0.0;
  float bass = 0.0, bn = 0.0;
  [loop] for (int b = 0; b < 4; b++) {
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
  float3 pcell = shaderTexture.SampleLevel(samplerState, float2((kind == 1.0 ? cw0 * 3.5 : 0.5) * px.x, rowY), 0).rgb;
  if ((kind != 1.0 || cw0 > 0.0) && isPresetCell(pcell)) preset = round(pcell.r * 255.0);
#ifdef FIXED_PRESET
  preset = FIXED_PRESET;
#endif

  // ---- moving text: 16 wave, 17 bounce, 18 jelly, 20 glitch, and the trips 10 shrooms, 12 dmt, 13 acid,
  // 15 ayahuasca, 19 mescaline. The terminal's own text is resampled through one smooth warp field, so letters
  // bend and morph instead of tearing at cell edges (glitch is the one that cuts on purpose). The input band and
  // everything under it stay still; the warp fades in over 1.5 lines above it. Time only, no audio.
  bool trip = preset == 10.0 || preset == 12.0 || preset == 13.0 || preset == 15.0 || preset == 19.0;
  if (trip || preset == 16.0 || preset == 17.0 || preset == 18.0 || preset == 20.0) {
    float cwT = (cw0 > 0.0 ? cw0 : 9.0 * max(Scale, 1.0)) * px.x;
    // the data row's top edge and height = the line grid
    float rTop = rowY - runLen(float2(0.5, rowY), float2(0, -px.y), 80, 1) * px.y;
    float rBot = rowY + runLen(float2(0.5, rowY), float2(0, px.y), 80, 1) * px.y;
    float rowH = max(round((rBot - rTop) / px.y) + 1.0, 8.0) * px.y;   // whole pixels: any error adds up line by line
    float top = rTop - 0.5 * px.y;                                  // exact upper edge of the data row
    float fixN = 1.0;                                               // lines above the data row that stay still
    [loop] for (int nb = 0; nb < 8; nb++) {
      if (bandRow(top - (nb + 0.5) * rowH)) fixN = nb + 1.0;
    }
    float ux = tex.x / cwT, uy = (top - tex.y) / rowH;              // cell / line coordinates (lines count upward)
    float w = smoothstep(fixN, fixN + 1.5, uy);
    float T = Time;
    float2 cv = float2((tex.x - 0.5) * aspect, 0.5 - tex.y);        // centred, aspect-correct, y up
    float r = length(cv), ang = atan2(cv.y, cv.x);
    float2 su = float2(ux, uy);                                     // where this pixel's content comes from
    float2 poff = 0.0;                                              // extra offset in screen units
    float zoomS = 1.0, split = 0.0, trails = 0.0, bounceL = 0.0;
    float hitL = 0.0; float3 hitC = 0.0;                            // acid: music hits that light up the text
    float3 tint = 0.0, bgv = wpal(tex.x * 0.6 + T * 0.02) * exp(-h / 0.22) * 0.35 + palette(0.6) * 0.03;
    if (preset == 16.0) {
      // wave: each line sways a moment after the one above it; letters ride a soft sine along the line
      su -= float2(0.6 * sin(T * 1.4 - uy * 0.42), 0.12 * sin(T * 2.2 - ux * 0.30 - uy * 0.55));
      tint = hue(frac(ux * 0.015 + uy * 0.04 - T * 0.08));
    } else if (preset == 17.0) {
      // bounce: a hop ripples along each line from left to right; every line keeps to itself (own timing, no
      // diagonal wave across lines). Done below, line by line.
      bounceL = 1.0;
    } else if (preset == 18.0) {
      // jelly: every letter squashes and stretches around its own middle; zero at the cell edges, so no seams
      float k = 0.5 * sin(T * 3.0 + ux * 0.7 + uy * 1.9) + 0.5 * sin(T * 1.7 + ux * 0.31);
      su.x += k * 0.16 * sin(6.2832 * ux) / 6.2832;
      su.y -= k * 0.22 * sin(6.2832 * uy) / 6.2832;
      tint = hue(frac(ux * 0.04 + uy * 0.09 + T * 0.03)) * abs(k);
    } else if (preset == 20.0) {
      // glitch, subtle: a rare line slips a little and fringes; a short burst now and then
      float tick = floor(T * 5.0);
      float burst = step(0.9, hash(float2(floor(T * 0.4), 3.3))) * step(frac(T * 0.4), 0.12);
      float n = floor(uy);
      bool hit = hash(float2(n, tick)) > lerp(0.988, 0.85, burst);
      su.x -= hit ? (hash(float2(n + 7.0, tick)) - 0.5) * 3.0 : 0.0;
      split = hit ? 1.5 * px.x * max(Scale, 1.0) : 0.0;
      tint = hit ? lerp(float3(0.2, 1.0, 0.9), float3(1.0, 0.2, 0.8), hash(float2(n, tick + 1.0))) * 0.5 : 0.0;
      bgv *= 0.6;
    } else if (preset == 10.0) {
      // shrooms: the walls breathe and the text flows like it is drawn on water; earthy colours crawl in veins
      zoomS = 1.0 + 0.015 * sin(T * 0.7);
      float fx = fbm(float2(ux * 0.06 + T * 0.05, uy * 0.12 - T * 0.08)) - 0.5;
      float fy = fbm(float2(ux * 0.06 - 3.1, uy * 0.12 + T * 0.06 + 5.0)) - 0.5;
      su += float2(fx * 0.9, fy * 0.4);
      float2 q = cv * 2.0;
      float a = fbm(q + T * 0.03), b = fbm(q * 1.7 + a * 2.0 - T * 0.04);
      float3 earth = lerp(float3(0.9, 0.45, 0.15), float3(0.15, 0.75, 0.65), b);
      float veins = exp(-abs(frac(b * 7.0 - T * 0.05) - 0.5) * 18.0);
      bgv = lerp(earth, hue(frac(b * 1.5 + T * 0.03)), 0.4) * (0.25 + 0.6 * veins) * 0.9;
      tint = hue(frac(b + T * 0.02));
    } else if (preset == 12.0) {
      // dmt: an endless kaleidoscope tunnel of jewel lattices; the text pulses toward the centre with prism edges
      zoomS = 1.0 + 0.02 * sin(T * 0.9);
      split = (0.6 + 0.6 * sin(T * 1.3)) * px.x * max(Scale, 1.0);
      su.y -= 0.06 * sin(ux * 0.5 + T * 2.0);
      float seg = 6.2832 / 8.0;
      float a2 = abs(frac(ang / seg + T * 0.02) - 0.5) * seg;
      float z = log(max(r, 1e-3)) * 2.5 - T * 0.35;
      float2 kp = float2(a2 * 2.5, z);
      float cells = abs(sin(kp.x * 3.0 + sin(kp.y * 3.14159) * 1.5)) * abs(cos(kp.y * 3.14159));
      float gem = smoothstep(0.7, 1.0, cells);
      float lattice = exp(-abs(frac(kp.x * 1.5 + kp.y) - 0.5) * 14.0) + exp(-abs(frac(kp.x * 1.5 - kp.y) - 0.5) * 14.0);
      bgv = hue(frac(z * 0.15 + a2 * 0.4 + T * 0.03)) * (0.2 + 0.8 * gem + 0.35 * lattice) * smoothstep(0.0, 0.2, r) * 0.9;
      bgv += float3(1.0, 0.85, 1.0) * exp(-r * r * 40.0) * 0.6;
      tint = hue(frac(z * 0.1 + T * 0.05));
    } else if (preset == 13.0) {
      // acid: the text drifts in slow waves and leaves rainbow tracers; rainbow contour lines flow behind it
      su -= float2(0.35 * sin(T * 0.9 + uy * 0.3), 0.1 * sin(T * 1.7 + ux * 0.2));
      trails = 1.0;
      float f = fbm(cv * 1.5 + T * 0.02) * 5.0 + r * 2.0 - T * 0.15;
      float band = smoothstep(0.32, 0.5, abs(frac(f) - 0.5));
      bgv = 0.0;                                                    // text only: no background art
      tint = hue(frac(ux * 0.02 - T * 0.1));
      // the slowly morphing contour lines (invisible themselves) multiply the text they cross with their colour
      float cline = smoothstep(0.38, 0.5, abs(frac(f) - 0.5));
      hitC = hue(frac(f * 0.25));
      hitL = cline * 0.6;
      
    } else if (preset == 15.0) {
      // ayahuasca: lines slide like a serpent; glowing vines with scales coil behind a faint woven pattern
      su.x -= 0.5 * sin(uy * 0.55 - T * 1.1 + sin(ux * 0.04 + T * 0.3));
      su.y -= 0.08 * sin(ux * 0.35 - T * 1.8);
      bgv = 0.0;
      [loop] for (int s4 = 0; s4 < 4; s4++) {
        float y0 = 0.28 * sin(cv.x * 2.0 * (1.0 + 0.3 * s4) + T * (0.4 + 0.1 * s4) + s4 * 1.7) + (s4 - 1.5) * 0.15;
        float dd = abs(cv.y - y0);
        float body = exp(-dd * dd / 0.0012);
        float scales = 0.6 + 0.4 * sin(cv.x * 90.0 - T * 2.0) * sin(dd * 300.0);
        bgv += lerp(float3(0.1, 0.9, 0.45), float3(0.6, 0.2, 1.0), s4 / 3.0) * body * scales;
      }
      float weave = smoothstep(0.92, 1.0, abs(sin((cv.x + cv.y) * 24.0))) + smoothstep(0.92, 1.0, abs(sin((cv.x - cv.y) * 24.0)));
      bgv = bgv * 0.8 + float3(0.4, 0.15, 0.6) * weave * 0.12;
      tint = lerp(float3(0.2, 1.0, 0.5), float3(0.7, 0.3, 1.0), 0.5 + 0.5 * sin(uy * 0.4 - T));
    } else {
      // mescaline: slow rings breathe out from the centre through the text; warm desert diamonds like yarn art
      float dr = 0.005 * sin(r * 35.0 - T * 1.6);
      poff = (r > 1e-4 ? cv / r : float2(0, 0)) * dr * float2(1.0 / aspect, -1.0);
      float dm = abs(cv.x) + abs(cv.y);
      float bi = floor(dm * 6.0 - T * 0.12), bf = frac(dm * 6.0 - T * 0.12);
      float pick = hash(float2(bi, 4.0));
      float3 bc = pick < 0.25 ? float3(1.0, 0.5, 0.1) : pick < 0.5 ? float3(1.0, 0.2, 0.6) : pick < 0.75 ? float3(0.1, 0.8, 0.8) : float3(1.0, 0.85, 0.2);
      float edge = smoothstep(0.0, 0.08, bf) * smoothstep(1.0, 0.92, bf);
      float rays = 0.5 + 0.5 * cos(ang * 8.0 + T * 0.1);
      bgv = bc * edge * (0.35 + 0.25 * rays) * 0.9;
      tint = bc;
    }
    su = lerp(float2(ux, uy), su, w);
    float2 src = float2(su.x * cwT, top - su.y * rowH) + poff * w;
    src = 0.5 + (src - 0.5) / lerp(1.0, zoomS, w);
    float3 own = cellBg(tex, top, rowH, cwT, px, bgc), sb = cellBg(src, top, rowH, cwT, px, bgc);
    float3 sv = saturate(own + tsampL(src, bgc) - sb);
    if (split > 0.0 && w > 0.0) {
      sv.r = saturate(own.r + tsampL(src + float2(split * w, 0), bgc).r - sb.r);
      sv.b = saturate(own.b + tsampL(src - float2(split * w, 0), bgc).b - sb.b);
    }
    if (bounceL > 0.0) {
      // each line moves rigidly; a pixel shows whichever of the nearby lines now covers it (no clipping)
      float3 best = 0.0; float bestD = -1.0, bestH = 0.0;
      [loop] for (int mm = -1; mm <= 1; mm++) {
        float m = floor(uy) + mm;
        float p = frac(T * 0.3 - ux * 0.022 + hash(float2(m, 9.1)));
        float hp = p < 0.25 ? sin(p / 0.25 * 3.14159) : 0.0;
        hp = hp * hp * 0.35 * smoothstep(fixN, fixN + 1.5, m + 0.5);
        float sy = uy - hp;
        if (floor(sy) == m) {
          float2 sp = float2(tex.x, top - sy * rowH);
          float3 c = tsampL(sp, bgc) - cellBg(sp, top, rowH, cwT, px, bgc);   // the letter only
          float dd = dot(c, float3(0.3, 0.5, 0.2));                 // brighter = letter; dark fringes never win
          if (dd > bestD) { bestD = dd; best = c; bestH = hp; }
        }
      }
      sv = saturate(own + (bestD > 0.004 ? best : 0.0));
      tint = hue(frac(T * 0.05 + floor(uy) * 0.03)) * saturate(bestH * 3.0);
    }
    if (tex.y < top) col.rgb = sv;
    float m3 = 1.0 - smoothstep(0.015, 0.22, distance(col.rgb, bgc));
    if (trails > 0.0 && w > 0.0) {                                  // acid tracers: fading rainbow echoes
      float2 dir = float2(cos(T * 0.5), sin(T * 0.5)) * px * 2.0 * max(Scale, 1.0);
      float3 tr = 0.0;
      [loop] for (int k3 = 1; k3 <= 2; k3++) tr += max(tsampL(src - dir * k3, bgc) - cellBg(src - dir * k3, top, rowH, cwT, px, bgc), 0.0) * hue(frac(k3 * 0.3 + T * 0.1)) / (k3 * k3);
      col.rgb += tr * 0.25 * m3 * w;
    }
    // letters pick up a soft colour; the background art glows behind them
    // only real letters: compared with this cell's own background (grey panels are not text)
    float3 ink = max(col.rgb - own, 0.0);
    float textAmt = saturate(length(ink) * 2.5);
    col.rgb += (tint - 0.35 * dot(tint, 0.333)) * textAmt * dot(ink, float3(0.3, 0.5, 0.2)) * (trip ? 0.8 : 0.6) * max(w, 0.3);
    // a hit passing over letters lights them in its colour: multiplied by the colour and boosted
    if (hitL > 0.0) col.rgb = lerp(col.rgb, saturate(col.rgb * (0.4 + hitC * 1.9) + hitC * 0.12), saturate(hitL) * textAmt * max(w, 0.3));
    float3 g3 = bgv * STRENGTH * m3 * (trip ? lerp(0.35, 1.0, w) : 1.0);
    g3 += (hash(pos.xy + frac(Time) * 61.0) - 0.5) / 255.0 * step(0.002, dot(g3, 1.0));
    col.rgb += g3;
    return col;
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
    [loop] for (int k4 = -1; k4 <= 1; k4++) {
      float3 s = shaderTexture.SampleLevel(samplerState, float2(saturate(cx + k4 * 0.015), rowY), 0).rgb;
      cl += isData(s) ? s.r : 0.3;
    }
    cl /= 3.0;
    // the parts of the music (same cells as bloom): kick, snare, hat ages in seconds, bass tone level
    float mK = 9.0, mS = 9.0, mH = 9.0, mT = bass;
    if (kind == 1.0 && cw0 > 0.0) {
      float3 c1 = shaderTexture.SampleLevel(samplerState, float2(cw0 * 1.5 * px.x, rowY), 0).rgb;
      float3 c6 = shaderTexture.SampleLevel(samplerState, float2(cw0 * 6.5 * px.x, rowY), 0).rgb;
      float3 c7 = shaderTexture.SampleLevel(samplerState, float2(cw0 * 7.5 * px.x, rowY), 0).rgb;
      float3 c8 = shaderTexture.SampleLevel(samplerState, float2(cw0 * 8.5 * px.x, rowY), 0).rgb;
      if (isAge(c1)) mK = c1.r * 255.0 * 0.008;
      if (isSig(c6)) mS = c6.r * 255.0 * 0.008;
      if (isSig(c7)) mH = c7.r * 255.0 * 0.008;
      if (isSig(c8)) mT = c8.r;
    }
    float qK = exp(-mK * 6.0), qS = exp(-mS * 7.0), qH = exp(-mH * 12.0);
    // Movement never depends on the music (that made it look random): every column falls at its own constant
    // speed, one whole cell at a time like text in a terminal, and shows real little glyphs (digits and
    // katakana-like shapes, 3x5). The music only changes brightness: a column's band lights its trail, kicks
    // flash the leading glyphs.
    static const uint GLYPHS[14] = { 31599u, 11415u, 29671u, 29391u, 23497u, 31183u, 29330u, 31727u, 23370u, 29642u, 23118u, 29842u, 11949u, 20335u };
    float3 m = 0.0;
    [loop] for (int layer = 0; layer < 2; layer++) {         // two drops per column, out of phase
      float seed = hash(float2(cell.x, 3.1 + layer * 17.0));
      if (hash(float2(cell.x, 9.7 + layer)) < 0.35) continue;    // not every column rains
      float speed = 5.0 + 9.0 * seed;                            // rows per second, fixed per column
      float span = rows * 1.6;
      float head = floor(frac(Time * speed / span + seed * 5.3 + layer * 0.5) * span - rows * 0.3);
      float dy = head - cell.y;                                  // >= 0: the head already passed this cell
      float tail = (8.0 + 10.0 * seed) * (0.8 + 0.5 * mT);          // the bass line stretches the trails (brightness only)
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
      float spark = qH * step(0.85, hash(cell + floor(Time * 24.0) * 0.37));         // hat: a few trail glyphs sparkle
      g = lerp(g, float3(0.75, 1.0, 0.85), 0.35 * qS + 0.6 * spark);                // snare: the rain flashes pale for a beat
      m += g * bit * b * (0.35 + 1.0 * cl) * (1.0 + 0.5 * qS + 1.5 * spark) * (1.0 + isHead * (0.5 + 2.0 * qK));   // kick: heads flare
    }
    m += float3(0.0, 0.10, 0.04) * mT * mT * exp(-h / 0.2);  // faint green floor glow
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
    float cw = cw0;                                                 // cell width, found once above
    float3 a1 = shaderTexture.SampleLevel(samplerState, float2((cw * 1.5) * px.x, rowY), 0).rgb;
    float3 a2 = shaderTexture.SampleLevel(samplerState, float2((cw * 2.5) * px.x, rowY), 0).rgb;
    bool ages = cw > 0.0 && isAge(a1);
    float age1 = ages ? a1.r * 255.0 * 0.008 : 9.0, age2 = ages ? a2.r * 255.0 * 0.008 : 9.0;
    // 3rd and 4th last kicks (cells 4 and 5; older jam builds do not send them)
    float3 a3 = shaderTexture.SampleLevel(samplerState, float2((cw * 4.5) * px.x, rowY), 0).rgb;
    float3 a4 = shaderTexture.SampleLevel(samplerState, float2((cw * 5.5) * px.x, rowY), 0).rgb;
    float age3 = ages && isAge(a3) ? a3.r * 255.0 * 0.008 : 9.0, age4 = ages && isAge(a4) ? a4.r * 255.0 * 0.008 : 9.0;
    float2 dv = float2((tex.x - 0.5) * aspect, h - 0.5);
    float2 radial = length(dv) > 1e-4 ? normalize(dv) : float2(0, 0);
    float3 light = 0.0, tint = 0.0;
    float push = 0.0;                                            // shockwave displacement (screen units)
    [loop] for (int rr = 0; rr < 4; rr++) {
      float age = rr == 0 ? age1 : rr == 1 ? age2 : rr == 2 ? age3 : age4, hh = hit - rr;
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
    // a clean shift (no blend of shifted and unshifted text: that read as a noisy double image), smooth and
    // never pulling in jam's hidden cells
    // only the letters move: each cell keeps its own background (grey panel, black bar), so the wave never drags
    // a dark bar's edge through a line of text (the dark horizontal lines)
    float2 lg = lineGrid(rowY, px);
    float cwT3 = (cw > 0.0 ? cw : 9.0 * max(Scale, 1.0)) * px.x;
    float3 own3 = cellBg(tex, lg.x, lg.y, cwT3, px, bgc), sb3 = cellBg(tex + off, lg.x, lg.y, cwT3, px, bgc);
    float4 bent = float4(saturate(own3 + tsampL(tex + off, bgc) - sb3), col.a);
    // jam's input band (a solid dark-grey block) must not wobble: bending its hard cell edges looked jaggy
    const float3 BANDC = float3(36.0, 37.0, 42.0) / 255.0;
    // the whole input band stays still, letters included (whole band rows; a grey bar elsewhere moves normally)
    bool ui = bandRow((floor(tex.y / px.y) + 0.5) * px.y);
    if (!ui) col.rgb = bent.rgb;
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

  if (preset == 2.0 || preset == 28.0) {
    int bv = preset == 28.0 ? LAB_VARIANT : 0;                     // bloomlab variant; 0 = bloom itself
    // bloomlab: 1 glass (3D orbs), 2 pearl (3D + thin-film shimmer), 3 hit flare, 4 colours by part, 5 = 1 + 3 + 4
    bool g3d = bv == 1 || bv == 2 || bv == 5, flare = bv == 3 || bv == 5, mcol = bv == 4 || bv == 5;
    // ---- bloom: a warp flight through neon orbs. Each orb is born far away near the centre and rushes toward
    // you (perspective: x/z), growing until it passes the camera, then is reborn far away. Round, crisp orbs
    // (bright core, neon rim, small halo) with a thin trail pointing back to the vanishing point; faint speed
    // lines stream out behind them. Flight speed is constant; the music drives each orb's size and brightness
    // through its own band, and kicks pulse them all.
    float2 uv = float2((tex.x - 0.5) * aspect, 0.5 - tex.y);
    float3 neon[5] = { float3(1.0, 0.15, 0.6), float3(0.1, 0.9, 1.0), float3(0.55, 1.0, 0.15), float3(0.25, 0.4, 1.0), float3(0.75, 0.2, 1.0) };
    if (mcol) { [unroll] for (int ni = 0; ni < 5; ni++) neon[ni] = BL_PART[ni]; }
    // speed lines: thin rays rushing outward
    float ru = length(uv), au = atan2(uv.y, uv.x);
    float ray = hash(float2(floor(au * 60.0), 1.3));
    float flow = frac(log(max(ru, 1e-3)) * 1.2 - Time * 1.1 + ray * 10.0);
    float sline = step(0.9, ray) * smoothstep(0.0, 0.08, flow) * smoothstep(0.45, 0.1, flow) * smoothstep(0.04, 0.5, ru);
    glow += neon[(int)(ray * 47.0) % 5] * sline * 0.18;
    glow += float3(0.5, 0.3, 1.0) * exp(-ru * 7.0) * 0.25;   // glow at the vanishing point
    // the parts of the music, from the data row: kick (cell 1), snare (6), hat (7) ages in seconds; bass tone (8)
    float agK = 9.0, agS = 9.0, agH = 9.0, toneL = 0.3;
    if (kind == 1.0 && cw0 > 0.0) {
      float3 c1 = shaderTexture.SampleLevel(samplerState, float2(cw0 * 1.5 * px.x, rowY), 0).rgb;
      float3 c6 = shaderTexture.SampleLevel(samplerState, float2(cw0 * 6.5 * px.x, rowY), 0).rgb;
      float3 c7 = shaderTexture.SampleLevel(samplerState, float2(cw0 * 7.5 * px.x, rowY), 0).rgb;
      float3 c8 = shaderTexture.SampleLevel(samplerState, float2(cw0 * 8.5 * px.x, rowY), 0).rgb;
      if (isAge(c1)) agK = c1.r * 255.0 * 0.008;
      if (isSig(c6)) agS = c6.r * 255.0 * 0.008;
      if (isSig(c7)) agH = c7.r * 255.0 * 0.008;
      if (isSig(c8)) toneL = c8.r;
    }
    float pK = exp(-agK * 6.0), pS = exp(-agS * 8.0), pH = exp(-agH * 14.0);
    // hit flare (3, 5): ~0.5 s per part after it hits; bass orbs flare half on the kick
    float fK = flare ? exp(-agK * 5.0) : 0.0, fS = flare ? exp(-agS * 5.0) : 0.0, fH = flare ? exp(-agH * 5.0) : 0.0;
    bool anyF = max(fK, max(fS, fH)) > 0.02;
    [loop] for (int k2 = 0; k2 < 24; k2++) {
      // spacing: trips evenly staggered (a new orb every 1/24 of a trip) instead of random clumps (bloomOrb)
      float z, cyc;
      float2 p = bloomOrb(k2, z, cyc);                         // z: 1 = far, 0 = at the camera
      float zz = 0.05 + 1.4 * z;
      // each orb listens to one part (equal shares, neighbours differ): 0 kick, 1 snare, 2 hat, 3 bass
      int role = k2 & 3;
      // Cull before the audio reads: the orb's radius depends on its level l (0..1), so test with the largest it can
      // be (l = 1). An orb too far from this pixel for disc, halo, trail or flare streak is skipped without its 3
      // reads; the exact test below still runs with the real radius, so the look is unchanged. Most of the 24 orbs
      // are far from any given pixel (2026-12-04: bloom was the cost, not the row scan).
      float growM = role == 0 ? 1.0 + 0.45 * pK : role == 3 ? 0.85 + 0.3 * toneL : 1.0;
      float rM = 0.019 / zz * growM;
      float2 dvM = uv - p;
      float2 rdM = length(p) > 1e-4 ? normalize(p) : float2(1, 0);
      float alongM = dot(dvM, rdM), acrossM = dot(dvM, float2(-rdM.y, rdM.x));
      float tlM = min(length(p) * 0.45, 0.35) * (1.0 - z);
      float efM = role == 1 ? fS : role == 2 ? fH : role == 0 ? fK : 0.5 * fK;
      bool streakM = anyF && efM > 0.02 && abs(dvM.y) < rM * 0.6 && abs(dvM.x) < rM * 14.0;
      // How far an orb can matter: its halo is at most ~2.6 * exp(-1.4 d) (bass, flare, lift at their peaks), < 0.003
      // past 6 radii; the hit flare's exp(-0.9 d) needs 9. It was 14: near orbs are huge, so nearly every orb passed
      // for nearly every pixel and ran all its maths (~60 of bloom's 75% at 1440p, measured 2026-12-04).
      float reach = efM > 0.02 && anyF ? 9.0 : 6.0;
      if (length(dvM) > reach * rM && !streakM && (alongM > 0.0 || alongM < -tlM - rM || abs(acrossM) > rM)) continue;
      float fx = hash(float2(k2 * 1.7, cyc));                      // which part of the spectrum this orb hears
      float l = 0.0;
      [loop] for (int k3 = -1; k3 <= 1; k3++) {
        float3 sm = shaderTexture.SampleLevel(samplerState, float2(saturate(fx + k3 * 0.015), rowY), 0).rgb;
        l += isData(sm) ? sm.r : 0.3;
      }
      l /= 3.0;
      float grow = role == 0 ? 1.0 + 0.45 * pK : role == 3 ? 0.85 + 0.3 * toneL : 1.0;   // kick swells, bass breathes
      float lift = role == 0 ? 1.0 + 0.4 * pK : role == 1 ? 1.0 + 0.8 * pS : role == 2 ? 1.0 + 0.4 * pH : 0.85 + 0.3 * toneL;
      float r = (0.011 + 0.008 * l) / zz * grow;
      float2 dv = uv - p;
      float2 rd = length(p) > 1e-4 ? normalize(p) : float2(1, 0);
      float along = dot(dv, rd), across = dot(dv, float2(-rd.y, rd.x));
      float tl = min(length(p) * 0.45, 0.35) * (1.0 - z);           // trail length
      float d = length(dv) / r;
      float ag = role == 1 ? agS : role == 2 ? agH : agK, amp = role == 3 ? 0.5 : 1.0;
      float ef = role == 1 ? fS : role == 2 ? fH : role == 0 ? fK : 0.5 * fK;
      bool streak = anyF && ef > 0.02 && abs(dv.y) < r * 0.6 && abs(dv.x) < r * 14.0;
      if (d > (ef > 0.02 && anyF ? 9.0 : 6.0) && !streak && (along > 0.0 || along < -tl - r || abs(across) > r)) continue;
      float fade = smoothstep(1.0, 0.85, z) * smoothstep(0.0, 0.12, z);
      float3 oc = mcol ? neon[role] : neon[(int)(hash(float2(k2, cyc + 9.1)) * 4.999)];
      if (mcol) oc *= lerp(float3(1.15, 1.05, 0.9), float3(0.6, 0.75, 1.05), z);   // depth: near warm and bright, far cool and dim
      if (role == 1) oc = lerp(oc, float3(1, 1, 1), 0.5 * pS);    // snare: flashes toward white
      float disk = smoothstep(1.0, 0.9, d);                        // crisp edge
      // rubber-band ring: on its part's hit it springs out, wobbles back (~5 Hz, gone in ~0.4 s) and drops a faint echo ring
      float e = exp(-ag * 7.0);
      float rr = 0.9 + 0.15 * amp * e * cos(ag * 30.0), rw = 0.09 * (1.0 + 0.8 * e);
      float rim = exp(-pow((d - rr) / rw, 2.0)) * (1.0 + 1.3 * amp * e);
      float shock = exp(-pow((d - 1.0 - ag * 5.0) / 0.12, 2.0)) * exp(-ag * 9.0) * 0.25 * amp;
      float3 rc = lerp(oc, float3(1, 1, 1), 0.2 * e);              // the ring runs hot white at the snap
      float halo = exp(-d * 1.4) * 0.3 * (role == 3 ? 0.6 + 1.2 * toneL : 1.0) * (1.0 + 1.5 * ef);   // bass: the halo breathes
      // the tail starts at the rim (it used to run through the disc as a thin line) and is as wide as a third of the orb
      float trail = step(along, 0.0) * smoothstep(0.95, 1.6, d) * exp(-across * across / (r * r * 0.1)) * saturate(1.0 + along / max(tl, 1e-3)) * 0.6;
      float3 body = oc * disk * 0.35 + float3(1, 1, 1) * exp(-d * d * 4.0) * 0.7;   // flat disc + hot core
      [branch] if (g3d && d < 1.0) {
        // 3D: the disc is the front of a sphere; key light from the upper left, highlight, fresnel edge, and the
        // light the glass gathers on the far side (lower right)
        float3 n = float3(dv / r, sqrt(max(1.0 - d * d, 0.0)));
        float dif = saturate(dot(n, BL_L)), fr = pow(1.0 - n.z, 3.0);
        float3 base = oc;
        float sp = bv == 2 ? pow(saturate(dot(n, BL_H)), 20.0) * 0.8 : pow(saturate(dot(n, BL_H)), 60.0) * 1.6;
        if (bv == 2) {                                             // pearl: thin-film colours that shift with the angle
          float3 film = 0.55 + 0.45 * cos(6.2832 * (n.z * 1.3 + dot(n.xy, float2(0.3, 0.2)) + Time * 0.05 + float3(0.0, 0.33, 0.67)));
          base = lerp(oc, film, 0.55);
        }
        float2 cq = n.xy + BL_L.xy * 0.55;
        float caust = bv == 2 ? 0.0 : exp(-dot(cq, cq) * 14.0) * 0.35;
        body = disk * (base * (0.08 + 0.42 * dif + caust + (bv == 2 ? 0.25 : 0.5) * fr) + float3(1, 1, 1) * sp);
      }
      float3 fl = 0.0;
      [branch] if (anyF && ef > 0.02) {                            // flare: wide soft bloom + a short horizontal lens streak
        float sx = dv.x / r, sy = dv.y / r;
        fl = (oc * exp(-d * 0.9) * 0.3 + lerp(oc, float3(0.8, 0.9, 1.0), 0.5) * exp(-sy * sy * 40.0) * exp(-abs(sx) * 0.4) * 0.5) * ef;
      }
      glow += (oc * (halo + trail) + body + rc * (rim * 1.3 + shock) + fl) * fade * (0.45 + 0.5 * l) * lift;
    }
  }
  // ---- warp, grid, cubes: scenes behind the text ------------------------------
  float2 cuv = float2((tex.x - 0.5) * aspect, 0.5 - tex.y);    // centred, aspect-correct, y up
  if (preset == 8.0) {
    // warp: three layers of stars streaking out of the centre, hyperspace style.
    [loop] for (int L = 0; L < 3; L++) {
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
  } else if (preset == 11.0) {
    // grid: synthwave valley. A neon grid floor rushes toward you between gridded hills that rise on both sides;
    // a striped sun sets behind a far mountain ridge and is mirrored on the floor; stars twinkle, a shooting star
    // now and then; the camera sways gently.
    float2 v = cuv + float2(0.035 * sin(Time * 0.21), 0.0);
    float hor = 0.06 + 0.008 * sin(Time * 0.17);
    // the parts of the music (same cells as bloom): kick, snare, hat ages in seconds, bass tone level
    float gaK = 9.0, gaS = 9.0, gaH = 9.0, gT = bass;
    if (kind == 1.0 && cw0 > 0.0) {
      float3 c1 = shaderTexture.SampleLevel(samplerState, float2(cw0 * 1.5 * px.x, rowY), 0).rgb;
      float3 c6 = shaderTexture.SampleLevel(samplerState, float2(cw0 * 6.5 * px.x, rowY), 0).rgb;
      float3 c7 = shaderTexture.SampleLevel(samplerState, float2(cw0 * 7.5 * px.x, rowY), 0).rgb;
      float3 c8 = shaderTexture.SampleLevel(samplerState, float2(cw0 * 8.5 * px.x, rowY), 0).rgb;
      if (isAge(c1)) gaK = c1.r * 255.0 * 0.008;
      if (isSig(c6)) gaS = c6.r * 255.0 * 0.008;
      if (isSig(c7)) gaH = c7.r * 255.0 * 0.008;
      if (isSig(c8)) gT = c8.r;
    }
    float gS = exp(-gaS * 6.0), gH = exp(-gaH * 10.0);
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
    sky += float3(0.85, 0.85, 1.0) * step(0.965, hash(sc)) * exp(-sd * sd / (srad * srad)) * (0.4 + 0.6 * tw) * (1.0 + 1.2 * gH) * saturate((v.y - hor) * 6.0);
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
    sky += float3(1.0, 0.3, 0.6) * exp(-max(sl - sunR, 0.0) * 9.0) * (0.22 + 0.3 * gT);   // the bass line warms the sun glow
    // far mountain ridge in front of the sun: dark fill with a neon edge
    // Mountains on the horizon: two ranges, tall at the sides and low in the middle so the sun shows; neon
    // wireframe (contour lines + ribs) on dark rock, the near range brighter.
    [loop] for (int mr = 1; mr >= 0; mr--) {                 // far range first, near range drawn over it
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
        sky = float3(0.03, 0.0, 0.06) + mc * (edge * (0.9 + 1.2 * gS) + (contour * 0.25 + rib * 0.15) * u) * (mr == 0 ? 1.0 : 0.6);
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
      // kick: a band of light rolls down the floor from the horizon to your feet (~0.5 s), lighting the lines it crosses
      float kz = 30.0 * (1.0 - gaK / 0.5);
      ln *= 1.0 + 1.6 * exp(-pow((t - kz) / (1.0 + 0.08 * t), 2.0)) * step(gaK, 0.5);
      float fog = exp(-t * 0.075);
      float3 lc = lerp(float3(1.0, 0.2, 0.8), float3(0.25, 0.85, 1.0), saturate(t * 0.05));
      lc = lerp(lc, float3(0.7, 0.3, 1.0), wall * 0.6);
      float3 ground = float3(0.06, 0.0, 0.1) * fog;                     // dark floor, not see-through
      // the sun mirrored on the floor: a shimmering vertical streak
      float refl = exp(-abs(v.x) * 7.0 * (0.4 + 0.15 * t)) * smoothstep(0.2, 0.9, 0.5 + 0.5 * sin(t * 4.0 - Time * 2.0)) * exp(-t * 0.08) * 0.6;   // broad, broken shimmer
      glow = ground + lc * ln * fog * 1.3 + sunCol * refl * 0.45;
      glow += float3(0.6, 0.1, 0.5) * exp(-abs(v.y - hor) * 30.0) * 0.25;   // horizon haze
    }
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
    glow = wpal(t * 0.03 + Time * 0.02) * (acc * 0.03 + edge * 0.5);
  }
  if (preset == 24.0 || preset == 27.0) {
    // alien: a slowly flowing alien skin, lit by a cold key light and a warm rim light. No audio on purpose: new
    // looks first run exactly like their original (the bass-driven warp made it twitch); reactivity comes later.
    // alienlab (27): the same skin and lights with a better material (below); alien (24) stays the reference.
    float2 aq = float2(tex.x, 1.0 - tex.y), ap = (2.0 * aq - 1.0) * float2(aspect, 1.0);
    float wob = 0.0, e = 2.0 / Resolution.y;
    int oct = preset == 27.0 ? 5 : 6;                                           // alienlab: one octave less (it pays for the material)
    float hh = akHeight(ap, Time, wob, oct), hx = akHeight(ap + float2(e, 0.0), Time, wob, oct), hz = akHeight(ap + float2(0.0, e), Time, wob, oct);
    float3 n = normalize(float3(hh - hx, -e, hh - hz)), sp = float3(ap.x, hh, ap.y);
    float d1 = max(dot(normalize(float3(0.8, -0.75, 0.8) - sp), n), 0.0), d2 = max(dot(normalize(float3(0.0, -1.5, -1.0) - sp), n), 0.0);
    float3 c1 = float3(0.6, 0.8, 1.0), c2 = sqrt(float3(1.0, 0.8, 0.6));
    float3 sk = c1 * pow(d1, 16.0) + 0.1 * c1 * pow(d1, 4.0) + 0.15 * c2 * pow(d2, 8.0) + 0.015 * c2 * pow(d2, 2.0);
    sk = lerp(0.05 * c1, saturate(sk), 1.0 - (1.0 - 0.5 * d1) * exp(-2.0 * smoothstep(-0.1, 0.05, hh)));
    if (preset == 27.0) {
      // The original lights the skin without a viewer, so its highlights are soft blobs that never look wet. Here:
      // a viewer above the screen and crease shadow from the height (high hh = ridge, low = crease), then
      // LAB_VARIANT: 1 wet gloss, 2 light through the skin, 3 both, 4 = 3 + soft self-shadows,
      // 5 = 4 + a wet clearcoat reflecting two studio softboxes. Same lights, same colours.
      const int lv = LAB_VARIANT;
      float3 L1 = normalize(float3(0.8, -0.75, 0.8) - sp), L2 = normalize(float3(0.0, -1.5, -1.0) - sp);
      float3 V = normalize(float3(0.0, -2.5, 0.0) - sp);
      float nv = saturate(dot(n, V)), F = 0.04 + 0.96 * pow(1.0 - nv, 5.0);    // Schlick: wetter at grazing angles
      float cav = lerp(0.55, 1.0, smoothstep(-0.11, 0.06, hh));                  // the creases sit in shadow
      // Budget (288 fps at 1440p): the skin's 3 height taps already cost about all of it, so the material reuses
      // them - the slope (from the normal taps) stands in for "how much skin rises toward the light" - and only the
      // shadow takes one extra, cheap low-octave sample.
      float2 gr = float2(hx - hh, hz - hh) / e;                                  // height change per unit, along x / y
      float sh = 1.0;
      if (lv >= 4) {
        // Soft self-shadow: one look toward the key light over the large shapes; a ridge there that rises above the
        // (low, grazing) light ray darkens this point, softly by how far.
        float hq = akHeightLo(ap + normalize(L1.xz) * 0.07, Time);
        sh = saturate(0.5 + 6.0 * (hh + 0.07 * 0.45 - hq));
        sh = sh * sh * (3.0 - 2.0 * sh);
      }
      sk *= cav * lerp(0.35, 1.0, sh);
      if (lv != 2) {                                                             // wet gloss: sharp, angle-dependent
        float s1 = pow(saturate(dot(n, normalize(L1 + V))), 40.0), s2 = pow(saturate(dot(n, normalize(L2 + V))), 20.0);
        sk += (c1 * s1 * 0.9 * sh + c2 * s2 * 0.35) * (0.3 + 0.7 * F) * cav;
      }
      if (lv >= 2) {
        // Light through the skin (subsurface): how much skin lies between this point and the warm light (does the
        // surface rise toward it?) sets the thickness; Beer-Lambert absorption turns thick flesh deep red and thin
        // flesh bright orange. It shows most on the side turned away from the light and on the ridge tops.
        float rise = clamp(dot(gr, normalize(L2.xz)) * 0.05, -0.08, 0.08);       // skin rising toward the light = thicker
        float tk = saturate(0.45 + rise * 7.0 - smoothstep(0.0, 0.12, hh) * 0.35);   // ridges are thin
        float3 tr = exp(-tk * float3(1.6, 3.8, 5.5));                            // red passes, blue is absorbed
        float away = saturate(0.6 - 0.5 * dot(n, L2));                           // the far side of the fold
        float ridge = smoothstep(-0.04, 0.1, hh);
        sk += c2 * tr * (0.35 * away + 0.25 * ridge) * (1.0 - 0.4 * nv) * 0.9;
      }
      if (lv >= 5) {
        // Clearcoat: a thin wet layer on top reflects two studio softboxes (a large cold one in the key light's
        // place, a warm strip at the rim light's), sharp where the coat faces them, scaled by the fresnel term.
        float3 R = reflect(-V, n);
        float b1 = smoothstep(0.86, 0.96, dot(R, L1)), b2 = smoothstep(0.93, 0.985, dot(R, L2));
        sk += (c1 * b1 * sh + c2 * 0.6 * b2) * (0.15 + 0.85 * F) * 0.4;   // half of round 2's: it was a bit much
      }
    }
    sk = pow(saturate(sk), 0.75); sk = sk * 0.6 + 0.4 * sk * sk * (3.0 - 2.0 * sk);
    sk = lerp(sk, dot(sk, 0.33), -0.4);
    glow = max(sk, 0.0) * (0.5 + 0.5 * pow(max(19.0 * aq.x * aq.y * (1.0 - aq.x) * (1.0 - aq.y), 0.0), 0.7));
  }
  if (preset == 25.0) {
    // plasma: Plasma Globe by nimitz (CC BY-NC-SA 3.0), in its own file shader/looks/plasma.hlsl, which jam joins in
    // front of this one when /vibe loads the shader. Without it (this file loaded on its own) the look stays dark.
#ifdef JAM_LOOK_PLASMA
    glow = plasmaGlobe(tex, aspect, Time);
#endif
  }
  if (preset == 26.0) {
    // plasmalab: colour experiments on the plasma globe (plasma stays the reference). /vibe plasmalab <n> writes
    // LAB_VARIANT into the live shader: 1 gas colours, 2 per-tentacle tint, 3 heat.
#ifdef JAM_LOOK_PLASMA
#ifndef LAB_VARIANT
#define LAB_VARIANT 1
#endif
    glow = plasmaGlobeV(tex, aspect, Time, LAB_VARIANT);
#endif
  }
  if (preset == 21.0) {
    // eq: a glowing LED spectrum meter across the whole screen. 32 bars of 24 rounded LEDs, green at the bottom
    // through yellow to red at the top. A lit LED has a hot, whitish centre and a soft glow that spills into the
    // gaps and onto its neighbours (so each pixel adds up the 3x3 LEDs around it); unlit LEDs are faint dark glass.
    const float NB = 64.0, NS = 40.0;
    float sc = max(Scale, 1.0);
    float2 cellPx = Resolution / float2(NB, NS);
    float bj = floor(pos.x / cellPx.x), sjD = floor(pos.y / cellPx.y);   // this pixel's LED (row counted from the top)
    float3 acc = 0.0;
    [loop] for (int db = -1; db <= 1; db++) {
      float bb = bj + db;
      if (bb < 0.0 || bb >= NB) continue;
      float lv = 0.0;
      [loop] for (int k5 = -1; k5 <= 1; k5++) {
        float3 sm = shaderTexture.SampleLevel(samplerState, float2(saturate((bb + 0.5) / NB + k5 * 0.004), rowY), 0).rgb;
        lv += isData(sm) ? sm.r : 0.25 + 0.1 * sin(Time * 0.7 + bb * 0.5);
      }
      lv = saturate(lv / 3.0) * NS;
      [loop] for (int ds = -1; ds <= 1; ds++) {
        float sD = sjD + ds;
        if (sD < 0.0 || sD >= NS) continue;
        float sj = NS - 1.0 - sD;                                   // 0 = bottom LED
        float lit = saturate(lv - sj);                              // the top LED fades in with the level (no on/off popping)
        float top = lit * step(lv, sj + 1.5);
        float hg = sj / (NS - 1.0);
        float3 c = hg < 0.55 ? lerp(float3(0.10, 0.90, 0.15), float3(1.00, 0.80, 0.10), hg / 0.55)
                             : lerp(float3(1.00, 0.80, 0.10), float3(1.00, 0.12, 0.05), (hg - 0.55) / 0.45);
        float2 ctr = (float2(bb, sD) + 0.5) * cellPx;
        float2 hs = cellPx * 0.5 - 1.5 * sc;                        // 3 px gaps
        float rad = 2.5 * sc;                                       // rounded corners
        float2 qd = abs(pos.xy - ctr) - (hs - rad);
        float sd = length(max(qd, 0.0)) + min(max(qd.x, qd.y), 0.0) - rad;   // px, < 0 inside the LED
        float body = 1.0 - smoothstep(-0.8, 0.8, sd);
        float2 rq = (pos.xy - ctr) / max(hs, 1.0);
        float inner = exp(-dot(rq, rq) * 1.6);                      // smooth oval glow (the box distance made X-shaped creases)
        float spill = exp(-max(sd, 0.0) / (3.0 * sc)) * 0.30 + exp(-max(sd, 0.0) / (9.0 * sc)) * 0.10;
        float e = lit * (1.0 + 0.6 * top + 0.3 * kick);
        acc += e * (c * (body * (0.55 + 0.45 * inner) + spill) + float3(1.0, 1.0, 1.0) * body * inner * inner * 0.25);
        if (db == 0 && ds == 0) acc += (1.0 - lit) * body * c * 0.025;
      }
    }
    glow = acc * 0.7;
  }
  if (preset == 22.0) {
    // neon: a mirrored neon sound wave across the middle of the screen. Thin glowing lines (one every 6 px) reach up
    // and down from the centre line as tall as their band is loud, coloured orange > pink > violet > blue > cyan from
    // left to right, over a soft halo; loud lines get a bright tip; a few sparks twinkle around the wave (hats make
    // them flash); a faint coloured haze lies on the floor.
    float sc = max(Scale, 1.0), spc = 6.0 * sc;
    float li = floor(pos.x / spc), lx = (li + 0.5) * spc, dx = abs(pos.x - lx);
    float xf = saturate(lx / Resolution.x);
    float3 s0 = shaderTexture.SampleLevel(samplerState, float2(xf, rowY), 0).rgb;
    float3 s1 = shaderTexture.SampleLevel(samplerState, float2(saturate(tex.x), rowY), 0).rgb;
    float lv = isData(s0) ? s0.r : 0.25 + 0.15 * sin(Time * 0.8 + xf * 9.0);
    float env = isData(s1) ? s1.r : 0.25 + 0.15 * sin(Time * 0.8 + tex.x * 9.0);
    float nH = 9.0;
    if (kind == 1.0 && cw0 > 0.0) {
      float3 c7 = shaderTexture.SampleLevel(samplerState, float2(cw0 * 7.5 * px.x, rowY), 0).rgb;
      if (isSig(c7)) nH = c7.r * 255.0 * 0.008;
    }
    float pH2 = exp(-nH * 10.0);
    static const float3 RB[5] = { float3(1.0, 0.55, 0.10), float3(1.0, 0.12, 0.55), float3(0.55, 0.20, 1.0), float3(0.20, 0.45, 1.0), float3(0.20, 0.95, 1.0) };
    float rt = xf * 4.0; int ri = min((int)rt, 3);
    float3 c = lerp(RB[ri], RB[ri + 1], smoothstep(0.0, 1.0, rt - ri));
    float ends = smoothstep(0.0, 0.06, xf) * smoothstep(1.0, 0.94, xf);
    float Hmax = Resolution.y * 0.28, cy = Resolution.y * 0.5, dy = abs(pos.y - cy);
    float H = Hmax * (0.025 + lv * (0.5 + 0.5 * hash(float2(li, 5.3)))) * (0.3 + 0.7 * ends);
    float core = exp(-dx * dx / (0.55 * sc * sc));
    float along = 1.0 - smoothstep(H * 0.8, H, dy);
    float lineI = core * along * (0.45 + 0.55 * exp(-dy / max(H, 1.0)));
    float tip = exp(-(dx * dx + (dy - H) * (dy - H)) / (5.0 * sc * sc)) * smoothstep(0.35, 0.75, lv);
    float Henv = Hmax * (0.05 + 0.5 * env) * (0.3 + 0.7 * smoothstep(0.0, 0.06, tex.x) * smoothstep(1.0, 0.94, tex.x));
    float3 cE = lerp(RB[min((int)(tex.x * 4.0), 3)], RB[min((int)(tex.x * 4.0), 3) + 1], smoothstep(0.0, 1.0, tex.x * 4.0 - min((int)(tex.x * 4.0), 3)));
    float halo = exp(-dy / max(Henv * 0.7, 1.0)) * (0.06 + 0.22 * env);
    glow = c * lineI * (1.1 + 0.3 * kick) + cE * halo + lerp(c, float3(1, 1, 1), 0.6) * tip * 0.9;
    // sparks: one per lucky cell near the wave, a pixel or two, twinkling
    float2 sg = pos.xy / (16.0 * sc), scl = floor(sg);
    float2 sp2 = (float2(hash(scl + 1.7), hash(scl + 8.3)) * 0.7 + 0.15) * 16.0 * sc;
    float sd2 = length(pos.xy - scl * 16.0 * sc - sp2);
    float near = exp(-abs((scl.y + 0.5) * 16.0 * sc - cy) / (Hmax * 0.7));
    float tw2 = 0.5 + 0.5 * sin(Time * (1.5 + 2.0 * hash(scl + 4.4)) + hash(scl) * 30.0);
    glow += cE * step(0.9, hash(scl + 2.2)) * exp(-sd2 * sd2 / (1.2 * sc * sc)) * tw2 * near * (0.35 + 1.0 * pH2) * (0.3 + env);
    // the floor: a faint coloured haze along the bottom, brighter where the wave above is loud
    glow += cE * exp(-(Resolution.y - pos.y) / (Resolution.y * 0.12)) * 0.06 * (0.3 + env);
  }
  if (preset == 23.0) {
    // ring: a round visualizer in the middle of the screen. A thin neon circle, and around it 128 thin bars pointing
    // outward, each as long as its band is loud (bass at the top, highs at the bottom, mirrored left and right), in a
    // colour sweep magenta > cyan > blue > violet around the circle. The whole thing turns very slowly; kicks brighten
    // the circle, the bass line fills its inside with a faint glow.
    float sc = max(Scale, 1.0), pxu = 1.0 / Resolution.y;        // one pixel in cuv units
    float rA = Time * 0.015;
    float2 q = float2(cuv.x * cos(rA) - cuv.y * sin(rA), cuv.x * sin(rA) + cuv.y * cos(rA));
    float r = length(q), ang = atan2(q.x, q.y);                    // 0 at the top, clockwise
    float a01 = frac(ang / 6.28318 + 1.0);
    float rT = 0.0;
    float tK = 9.0;
    if (kind == 1.0 && cw0 > 0.0) {
      float3 c1 = shaderTexture.SampleLevel(samplerState, float2(cw0 * 1.5 * px.x, rowY), 0).rgb;
      float3 c8 = shaderTexture.SampleLevel(samplerState, float2(cw0 * 8.5 * px.x, rowY), 0).rgb;
      if (isAge(c1)) tK = c1.r * 255.0 * 0.008;
      rT = isSig(c8) ? c8.r : bass;
    }
    float pK2 = exp(-tK * 6.0);
    static const float3 RC[5] = { float3(0.85, 0.20, 1.0), float3(0.20, 0.95, 0.90), float3(0.15, 0.55, 1.0), float3(0.55, 0.25, 1.0), float3(0.85, 0.20, 1.0) };
    float ct = a01 * 4.0; int ci = min((int)ct, 3);
    float3 c = lerp(RC[ci], RC[ci + 1], smoothstep(0.0, 1.0, ct - ci));
    const float N = 128.0, R0 = 0.13;
    float bi = floor(a01 * N), ac = (bi + 0.5) / N;
    float fm = abs(ac - 0.5) * 2.0;                                // 1 at the top (bass) .. 0 at the bottom (highs)
    float3 sm = shaderTexture.SampleLevel(samplerState, float2(saturate((1.0 - fm) * 0.8), rowY), 0).rgb;   // up to ~6 kHz: the very top is mostly hiss
    float lv = isData(sm) ? sm.r : 0.25 + 0.12 * sin(Time * 0.8 + bi * 0.3);
    lv = saturate(lv * lerp(0.55, 1.4, fm));                     // even out: the highs read louder than the bass
    lv = lv * lv * (3.0 - 2.0 * lv);                              // more contrast: quiet bands stay short, loud ones spike
    float L = 0.008 + 0.16 * lv * (0.35 + 0.65 * hash(float2(bi, 2.9)));   // uneven neighbours: spikes, not a sunburst
    float across = abs(frac(a01 * N) - 0.5) / N * 6.28318 * r / pxu;   // px from the bar's centre line
    float hw = min(0.36 * 6.28318 * r / N / pxu, 2.2 * sc);
    float r1 = R0 + 0.018, r2 = r1 + L;
    float bar = (1.0 - smoothstep(hw - 0.7, hw + 0.7, across)) * smoothstep(r1 - pxu, r1 + pxu, r) * (1.0 - smoothstep(r2 - pxu, r2 + pxu, r));
    float circ = exp(-pow((r - R0) / (1.8 * sc * pxu), 2.0)) * (1.3 + 0.8 * pK2) + exp(-abs(r - R0) / 0.012) * 0.25;
    float ct2 = frac(a01 + 0.5) * 4.0; int ci2 = min((int)ct2, 3);
    float3 cR = lerp(RC[ci2], RC[ci2 + 1], smoothstep(0.0, 1.0, ct2 - ci2));   // the circle runs the sweep half a turn on (smooth, no seam)   // the circle runs a shifted sweep, like the picture
    glow = c * bar * (1.1 + 0.6 * lv) + cR * circ;
    glow += c * exp(-max(r - r1, 0.0) / 0.05) * step(r1, r) * 0.05 * lv;        // soft glow at the bars' feet
    glow += lerp(c, float3(0.5, 0.4, 1.0), 0.5) * smoothstep(R0, 0.0, r) * 0.05 * rT; // the bass line fills the inside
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
