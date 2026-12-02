// GPU timing of every /vibe look in shader/jam-glow.hlsl, compiled like Windows Terminal does (ps_4_0 here; WT uses
// D3DCompile on the file). Renders full-screen at the given size over a fake terminal frame whose bottom rows are a
// jam marker row (ambient mode), so every preset runs its real path. Usage: bench.exe <hlsl> [w h frames]
// Build (x64 Native Tools prompt): cl /nologo /O2 /EHsc bench.cpp   then: bench.exe ....shaderjam-glow.hlsl 2560 1440
#include <d3d11.h>
#include <d3dcompiler.h>
#include <cstdio>
#include <vector>
#include <string>
#pragma comment(lib, "d3d11.lib")
#pragma comment(lib, "d3dcompiler.lib")

static const char* VS =
  "struct O { float4 pos : SV_POSITION; float2 tex : TEXCOORD; };"
  "O main(uint id : SV_VertexID) { O o; o.tex = float2((id << 1) & 2, id & 2); o.pos = float4(o.tex * float2(2, -2) + float2(-1, 1), 0, 1); return o; }";

int main(int argc, char** argv) {
  const char* path = argc > 1 ? argv[1] : "jam-glow.hlsl";
  int W = argc > 3 ? atoi(argv[2]) : 2560, H = argc > 3 ? atoi(argv[3]) : 1440, N = argc > 4 ? atoi(argv[4]) : 120;
  ID3D11Device* dev; ID3D11DeviceContext* ctx; D3D_FEATURE_LEVEL fl;
  if (FAILED(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, 0, nullptr, 0, D3D11_SDK_VERSION, &dev, &fl, &ctx))) { puts("no device"); return 1; }
  // fake terminal frame: dark background, some grey "text" blocks, bottom 24 rows = jam marker cells (G=3, B=238)
  std::vector<unsigned> px(W * H);
  for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
    unsigned r = 12, g = 12, b = 16;
    if (y >= H - 24) { r = 0; g = 3; b = 238; }
    else if ((y / 24) % 3 == 0 && (x / 10) % 7 < 5 && x < W * 2 / 3) { r = g = b = 200; }
    px[y * W + x] = r | (g << 8) | (b << 16) | (255u << 24);
  }
  D3D11_TEXTURE2D_DESC td = { (UINT)W, (UINT)H, 1, 1, DXGI_FORMAT_R8G8B8A8_UNORM, {1, 0}, D3D11_USAGE_DEFAULT, D3D11_BIND_SHADER_RESOURCE, 0, 0 };
  D3D11_SUBRESOURCE_DATA sd = { px.data(), (UINT)W * 4, 0 };
  ID3D11Texture2D* src; dev->CreateTexture2D(&td, &sd, &src);
  ID3D11ShaderResourceView* srv; dev->CreateShaderResourceView(src, nullptr, &srv);
  td.BindFlags = D3D11_BIND_RENDER_TARGET; ID3D11Texture2D* rt; dev->CreateTexture2D(&td, nullptr, &rt);
  ID3D11RenderTargetView* rtv; dev->CreateRenderTargetView(rt, nullptr, &rtv);
  D3D11_SAMPLER_DESC smp = {}; smp.Filter = D3D11_FILTER_MIN_MAG_MIP_LINEAR; smp.AddressU = smp.AddressV = smp.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP; smp.MaxLOD = D3D11_FLOAT32_MAX;
  ID3D11SamplerState* ss; dev->CreateSamplerState(&smp, &ss);
  struct CB { float Time, Scale, Res[2], Bg[4]; } cb = { 0, 1, {(float)W, (float)H}, {12 / 255.f, 12 / 255.f, 16 / 255.f, 1} };
  D3D11_BUFFER_DESC bd = { sizeof(CB), D3D11_USAGE_DEFAULT, D3D11_BIND_CONSTANT_BUFFER, 0, 0, 0 };
  ID3D11Buffer* cbuf; dev->CreateBuffer(&bd, nullptr, &cbuf);
  ID3DBlob *vsb, *err; D3DCompile(VS, strlen(VS), "vs", nullptr, nullptr, "main", "vs_4_0", 0, 0, &vsb, &err);
  ID3D11VertexShader* vs; dev->CreateVertexShader(vsb->GetBufferPointer(), vsb->GetBufferSize(), nullptr, &vs);
  D3D11_VIEWPORT vp = { 0, 0, (float)W, (float)H, 0, 1 };
  D3D11_QUERY_DESC qd = { D3D11_QUERY_TIMESTAMP, 0 }, qdj = { D3D11_QUERY_TIMESTAMP_DISJOINT, 0 };
  ID3D11Query *q0, *q1, *qj; dev->CreateQuery(&qd, &q0); dev->CreateQuery(&qd, &q1); dev->CreateQuery(&qdj, &qj);
  const char* names[] = { "calm","aurora","bloom","ripple","crt","matrix","tunnel","plasma","warp","fractal","shrooms","grid","dmt","acid","cubes","ayahuasca","wave","bounce","jelly","mescaline","glitch","eq","neon","ring","alien","plasma","plasmalab","alienlab","bloomlab" };
  int ids[] = { 0, 2, 3, 5, 8, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28 };
  wchar_t wpath[1024]; mbstowcs(wpath, path, 1024);
  printf("%dx%d, %d frames per look; target 288 fps = 3.47 ms (floor 144 fps = 6.94 ms)\n", W, H, N);
  for (int id : ids) {
    char num[8]; sprintf(num, "%d", id);
    D3D_SHADER_MACRO defs[] = { { "FIXED_PRESET", num }, { nullptr, nullptr } };
    ID3DBlob* psb = nullptr; err = nullptr;
    if (FAILED(D3DCompileFromFile(wpath, defs, D3D_COMPILE_STANDARD_FILE_INCLUDE, "main", "ps_4_0", D3DCOMPILE_OPTIMIZATION_LEVEL3, 0, &psb, &err))) { printf("%-10s compile failed: %s\n", names[id], err ? (char*)err->GetBufferPointer() : "?"); continue; }
    ID3D11PixelShader* ps; dev->CreatePixelShader(psb->GetBufferPointer(), psb->GetBufferSize(), nullptr, &ps);
    ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST); ctx->VSSetShader(vs, nullptr, 0); ctx->PSSetShader(ps, nullptr, 0);
    ctx->PSSetShaderResources(0, 1, &srv); ctx->PSSetShaderResources(1, 1, &srv); ctx->PSSetSamplers(0, 1, &ss); ctx->PSSetConstantBuffers(0, 1, &cbuf);
    ctx->OMSetRenderTargets(1, &rtv, nullptr); ctx->RSSetViewports(1, &vp);
    auto frame = [&](int f) { cb.Time = 10.0f + f / 144.0f; ctx->UpdateSubresource(cbuf, 0, nullptr, &cb, 0, 0); ctx->Draw(3, 0); };
    for (int f = 0; f < 10; f++) frame(f);                           // warm-up
    ctx->Begin(qj); ctx->End(q0);
    for (int f = 0; f < N; f++) frame(f);
    ctx->End(q1); ctx->End(qj);
    D3D11_QUERY_DATA_TIMESTAMP_DISJOINT dj; UINT64 t0, t1;
    while (ctx->GetData(qj, &dj, sizeof dj, 0) != S_OK) {}
    while (ctx->GetData(q0, &t0, sizeof t0, 0) != S_OK) {}
    while (ctx->GetData(q1, &t1, sizeof t1, 0) != S_OK) {}
    double ms = (t1 - t0) * 1000.0 / dj.Frequency / N;
    printf("%-10s %6.2f ms  %6.0f fps  %s\n", names[id], ms, 1000.0 / ms, ms <= 3.47 ? "ok" : ms <= 6.94 ? "under 288" : "TOO SLOW");
    ps->Release(); psb->Release();
  }
  return 0;
}
