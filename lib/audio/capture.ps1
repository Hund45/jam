# jam audio capture: WASAPI, no installs. Prints one JSON line per ~21 ms hop to stdout:
#   {"b":bass,"m":mid,"h":high,"r":rms,"s":[32 log bands 40 Hz-16 kHz]}   (raw magnitudes; lib/audio.cjs normalises)
# -Device "<part of a capture device name>" (e.g. "What U Hear", "Stereomix", "CABLE Output"),
# empty or "loopback" = whatever the default playback device is playing. -List prints capture devices.
# Exits when stdin closes (the parent jam process went away).
param([string]$Device = '', [switch]$List)
$ErrorActionPreference = 'Stop'

$src = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

namespace JamAudio {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCo {}

  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);
    [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
  }
  [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceCollection {
    [PreserveSig] int GetCount(out int n);
    [PreserveSig] int Item(int i, out IMMDevice d);
  }
  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
    [PreserveSig] int OpenPropertyStore(int access, out IPropertyStore props);
  }
  [StructLayout(LayoutKind.Sequential)] struct PropKey { public Guid fmtid; public int pid; }
  [StructLayout(LayoutKind.Sequential)] struct PropVariant { public ushort vt; public ushort r1, r2, r3; public IntPtr p; public IntPtr p2; }
  [Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPropertyStore {
    [PreserveSig] int GetCount(out int c);
    [PreserveSig] int GetAt(int i, out PropKey k);
    [PreserveSig] int GetValue(ref PropKey k, out PropVariant v);
  }
  [Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioClient {
    [PreserveSig] int Initialize(int shareMode, int streamFlags, long bufferDuration, long periodicity, IntPtr format, IntPtr sessionGuid);
    [PreserveSig] int GetBufferSize(out uint frames);
    [PreserveSig] int GetStreamLatency(out long latency);
    [PreserveSig] int GetCurrentPadding(out int padding);
    [PreserveSig] int IsFormatSupported(int shareMode, IntPtr format, out IntPtr closest);
    [PreserveSig] int GetMixFormat(out IntPtr format);
    [PreserveSig] int GetDevicePeriod(out long def, out long min);
    [PreserveSig] int Start();
    [PreserveSig] int Stop();
    [PreserveSig] int Reset();
    [PreserveSig] int SetEventHandle(IntPtr h);
    [PreserveSig] int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
  }
  [Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioCaptureClient {
    [PreserveSig] int GetBuffer(out IntPtr data, out int frames, out int flags, out long devPos, out long qpcPos);
    [PreserveSig] int ReleaseBuffer(int frames);
    [PreserveSig] int GetNextPacketSize(out int frames);
  }

  public static class Capture {
    const int eRender = 0, eCapture = 1, ACTIVE = 1, LOOPBACK = 0x00020000, SILENT = 0x2;
    const int BANDS = 32;
    static int N = 2048, HOP = 1024;  // ~43 ms window, ~21 ms hop; doubled above 60 kHz

    static void Check(int hr, string what) { if (hr < 0) throw new Exception(what + " failed: 0x" + hr.ToString("X8")); }

    static string Name(IMMDevice d) {
      IPropertyStore ps; if (d.OpenPropertyStore(0, out ps) < 0) return "?";
      PropKey k = new PropKey { fmtid = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), pid = 14 };
      PropVariant v; if (ps.GetValue(ref k, out v) < 0 || v.vt != 31) return "?";
      return Marshal.PtrToStringUni(v.p);
    }

    static List<KeyValuePair<string, IMMDevice>> Devices(IMMDeviceEnumerator en, int flow) {
      var list = new List<KeyValuePair<string, IMMDevice>>();
      IMMDeviceCollection col; Check(en.EnumAudioEndpoints(flow, ACTIVE, out col), "EnumAudioEndpoints");
      int n; col.GetCount(out n);
      for (int i = 0; i < n; i++) { IMMDevice d; if (col.Item(i, out d) >= 0) list.Add(new KeyValuePair<string, IMMDevice>(Name(d), d)); }
      return list;
    }

    static string Esc(string s) { return s.Replace("\\", "\\\\").Replace("\"", "\\\""); }

    public static void List() {
      var en = (IMMDeviceEnumerator)new MMDeviceEnumeratorCo();
      foreach (var kv in Devices(en, eCapture)) Console.WriteLine("{\"capture\":\"" + Esc(kv.Key) + "\"}");
      foreach (var kv in Devices(en, eRender)) Console.WriteLine("{\"playback\":\"" + Esc(kv.Key) + "\"}");
    }

    public static void Run(string want) {
      var en = (IMMDeviceEnumerator)new MMDeviceEnumeratorCo();
      IMMDevice dev = null; string name = null; bool loop = true;
      if (!string.IsNullOrEmpty(want) && want != "loopback") {
        foreach (var kv in Devices(en, eCapture))
          if (kv.Key.IndexOf(want, StringComparison.OrdinalIgnoreCase) >= 0) { dev = kv.Value; name = kv.Key; loop = false; break; }
        if (dev == null) Console.WriteLine("{\"info\":\"no capture device matching '" + Esc(want) + "', using playback loopback\"}");
      }
      if (dev == null) { Check(en.GetDefaultAudioEndpoint(eRender, 0, out dev), "GetDefaultAudioEndpoint"); name = Name(dev); }

      Guid iidClient = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2");
      object o; Check(dev.Activate(ref iidClient, 0x17, IntPtr.Zero, out o), "Activate");
      var client = (IAudioClient)o;
      IntPtr fmt; Check(client.GetMixFormat(out fmt), "GetMixFormat");
      int tag = (ushort)Marshal.ReadInt16(fmt, 0), ch = (ushort)Marshal.ReadInt16(fmt, 2), rate = Marshal.ReadInt32(fmt, 4);
      int align = (ushort)Marshal.ReadInt16(fmt, 12), bits = (ushort)Marshal.ReadInt16(fmt, 14);
      if (rate > 60000) { N = 4096; HOP = 2048; }
      bool isFloat = tag == 3 || (tag == 0xFFFE && Marshal.ReadInt32(fmt, 24) == 3);
      Check(client.Initialize(0, loop ? LOOPBACK : 0, 2000000, 0, fmt, IntPtr.Zero), "Initialize");
      Guid iidCap = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317");
      object co; Check(client.GetService(ref iidCap, out co), "GetService");
      var cap = (IAudioCaptureClient)co;
      Check(client.Start(), "Start");
      Console.WriteLine("{\"ready\":true,\"device\":\"" + Esc(name) + "\",\"mode\":\"" + (loop ? "loopback" : "capture") +
        "\",\"rate\":" + rate + ",\"channels\":" + ch + ",\"bits\":" + bits + ",\"float\":" + (isFloat ? "true" : "false") + "}");

      var stdinWatch = new Thread(() => { try { while (Console.In.ReadLine() != null) {} } catch {} Environment.Exit(0); });
      stdinWatch.IsBackground = true; stdinWatch.Start();

      float[] ring = new float[N]; int filled = 0, sinceHop = 0;
      double[] win = new double[N]; for (int i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.Cos(2 * Math.PI * i / (N - 1));
      double[] re = new double[N], im = new double[N];
      double binHz = (double)rate / N;
      var lastData = DateTime.UtcNow;
      byte[] buf = new byte[0];

      while (true) {
        int pkt; Check(cap.GetNextPacketSize(out pkt), "GetNextPacketSize");
        if (pkt == 0) {
          // Loopback delivers nothing while nothing plays: keep the meter alive with silent frames.
          if ((DateTime.UtcNow - lastData).TotalMilliseconds > 100) { Console.WriteLine("{\"b\":0,\"m\":0,\"h\":0,\"r\":0}"); lastData = DateTime.UtcNow; }
          Thread.Sleep(5); continue;
        }
        IntPtr data; int frames, flags; long dp, qp;
        Check(cap.GetBuffer(out data, out frames, out flags, out dp, out qp), "GetBuffer");
        int bytes = frames * align; if (buf.Length < bytes) buf = new byte[bytes];
        if ((flags & SILENT) == 0) Marshal.Copy(data, buf, 0, bytes); else Array.Clear(buf, 0, bytes);
        cap.ReleaseBuffer(frames);
        lastData = DateTime.UtcNow;
        int bps = bits / 8;
        for (int f = 0; f < frames; f++) {
          double s = 0;
          for (int c = 0; c < ch; c++) {
            int off = f * align + c * bps;
            if (isFloat && bits == 32) s += BitConverter.ToSingle(buf, off);
            else if (bits == 16) s += BitConverter.ToInt16(buf, off) / 32768.0;
            else if (bits == 24) s += ((buf[off] << 8 | buf[off + 1] << 16 | buf[off + 2] << 24) >> 8) / 8388608.0;
            else if (bits == 32) s += BitConverter.ToInt32(buf, off) / 2147483648.0;
          }
          Array.Copy(ring, 1, ring, 0, N - 1); ring[N - 1] = (float)(s / ch);
          if (filled < N) filled++;
          if (++sinceHop >= HOP && filled == N) { sinceHop = 0; Emit(ring, win, re, im, binHz); }
        }
      }
    }

    static void Emit(float[] ring, double[] win, double[] re, double[] im, double binHz) {
      double rms = 0;
      for (int i = 0; i < N; i++) { re[i] = ring[i] * win[i]; im[i] = 0; rms += ring[i] * ring[i]; }
      Fft(re, im);
      double b = 0, m = 0, h = 0;
      for (int k = 1; k < N / 2; k++) {
        double hz = k * binHz, mag = Math.Sqrt(re[k] * re[k] + im[k] * im[k]);
        re[k] = mag;   // keep magnitudes for the spectrum bands below
        if (hz < 150) { if (hz >= 30) b += mag; } else if (hz < 2000) m += mag; else if (hz < 12000) h += mag;
      }
      var ci = System.Globalization.CultureInfo.InvariantCulture;
      var sb = new System.Text.StringBuilder();
      sb.Append("{\"b\":").Append((b / N).ToString("0.######", ci)).Append(",\"m\":").Append((m / N).ToString("0.######", ci))
        .Append(",\"h\":").Append((h / N).ToString("0.######", ci)).Append(",\"r\":").Append(Math.Sqrt(rms / N).ToString("0.######", ci)).Append(",\"s\":[");
      // BANDS log-spaced bands, 40 Hz .. 16 kHz: RMS magnitude of the FFT bins inside each (at least one bin).
      for (int i = 0; i < BANDS; i++) {
        double lo = 40 * Math.Pow(400, (double)i / BANDS), hi = 40 * Math.Pow(400, (double)(i + 1) / BANDS);
        int k0 = Math.Max(1, (int)Math.Round(lo / binHz)), k1 = Math.Min(N / 2 - 1, Math.Max(k0, (int)Math.Round(hi / binHz) - 1));
        double e = 0; for (int k = k0; k <= k1; k++) e += re[k] * re[k];
        if (i > 0) sb.Append(',');
        sb.Append((Math.Sqrt(e / (k1 - k0 + 1)) / N).ToString("0.######", ci));
      }
      Console.WriteLine(sb.Append("]}").ToString());
    }

    static void Fft(double[] re, double[] im) {
      int n = re.Length;
      for (int i = 1, j = 0; i < n; i++) {
        int bit = n >> 1; for (; (j & bit) != 0; bit >>= 1) j ^= bit; j ^= bit;
        if (i < j) { double t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
      }
      for (int len = 2; len <= n; len <<= 1) {
        double a = -2 * Math.PI / len, wr = Math.Cos(a), wi = Math.Sin(a);
        for (int i = 0; i < n; i += len) {
          double cr = 1, ci = 0;
          for (int k = 0; k < len / 2; k++) {
            int p = i + k, q = p + len / 2;
            double xr = re[q] * cr - im[q] * ci, xi = re[q] * ci + im[q] * cr;
            re[q] = re[p] - xr; im[q] = im[p] - xi; re[p] += xr; im[p] += xi;
            double t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
          }
        }
      }
    }
  }
}
'@

# Compile once per source version into %TEMP%, then load the DLL (Add-Type on every start costs ~1-2 s).
$hash = [BitConverter]::ToString([Security.Cryptography.SHA1]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($src))).Replace('-', '').Substring(0, 12)
$dll = Join-Path $env:TEMP "jam-audio-$hash.dll"
if (-not (Test-Path $dll)) { Add-Type -TypeDefinition $src -OutputAssembly $dll -OutputType Library }
Add-Type -Path $dll
[Console]::OutputEncoding = [Text.Encoding]::UTF8
try {
  if ($List) { [JamAudio.Capture]::List() } else { [JamAudio.Capture]::Run($Device) }
} catch {
  $msg = $_.Exception.InnerException; if (-not $msg) { $msg = $_.Exception }
  Write-Output ('{"error":"' + ($msg.Message -replace '\\', '\\' -replace '"', '\"') + '"}')
  exit 1
}
