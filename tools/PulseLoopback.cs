using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

// WASAPI loopback capture helper for Weyv.
//
// Protocol: one ASCII header line "PULSE1 <sampleRate> <channels>\n", then a
// continuous stream of little-endian float32 mono samples.
//
// Automatically detects default audio output device changes (e.g. connecting or
// disconnecting Bluetooth headphones/speakers, USB DACs, or HDMI) via both
// IMMNotificationClient callbacks and active endpoint polling. Seamlessly
// re-initializes and continues streaming without process termination.

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class MMDeviceEnumeratorComObject { }

[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator
{
    int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
    int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice device);
    int RegisterEndpointNotificationCallback(IMMNotificationClient client);
    int UnregisterEndpointNotificationCallback(IMMNotificationClient client);
}

[ComImport, Guid("7991EEC9-7E89-4D85-8390-6C04204C0F66"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMNotificationClient
{
    void OnDeviceStateChanged([MarshalAs(UnmanagedType.LPWStr)] string deviceId, int newState);
    void OnDeviceAdded([MarshalAs(UnmanagedType.LPWStr)] string deviceId);
    void OnDeviceRemoved([MarshalAs(UnmanagedType.LPWStr)] string deviceId);
    void OnDefaultDeviceChanged(int dataFlow, int role, [MarshalAs(UnmanagedType.LPWStr)] string defaultDeviceId);
    void OnPropertyValueChanged([MarshalAs(UnmanagedType.LPWStr)] string deviceId, PropertyKey key);
}

[ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceCollection
{
    int GetCount(out int count);
    int Item(int index, out IMMDevice device);
}

[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice
{
    int Activate(ref Guid iid, int clsCtx, IntPtr activationParams,
        [MarshalAs(UnmanagedType.IUnknown)] out object iface);
    int OpenPropertyStore(int access, out IPropertyStore store);
    int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
    int GetState(out int state);
}

[ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPropertyStore
{
    int GetCount(out int count);
    int GetAt(int index, out PropertyKey key);
    int GetValue(ref PropertyKey key, out PropVariant value);
    int SetValue(ref PropertyKey key, ref PropVariant value);
    int Commit();
}

[StructLayout(LayoutKind.Sequential)]
struct PropertyKey
{
    public Guid FormatId;
    public int PropertyId;
}

[StructLayout(LayoutKind.Explicit)]
struct PropVariant
{
    [FieldOffset(0)] public short vt;
    [FieldOffset(8)] public IntPtr pointerValue;
}

[ComImport, Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioClient
{
    int Initialize(int shareMode, int streamFlags, long bufferDuration, long periodicity,
        IntPtr format, IntPtr audioSessionGuid);
    int GetBufferSize(out uint frames);
    int GetStreamLatency(out long latency);
    int GetCurrentPadding(out uint frames);
    int IsFormatSupported(int shareMode, IntPtr format, out IntPtr closestMatch);
    int GetMixFormat(out IntPtr format);
    int GetDevicePeriod(out long defaultPeriod, out long minimumPeriod);
    int Start();
    int Stop();
    int Reset();
    int SetEventHandle(IntPtr handle);
    int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
}

[ComImport, Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioCaptureClient
{
    int GetBuffer(out IntPtr data, out uint frames, out uint flags, out long position, out long qpcPosition);
    int ReleaseBuffer(uint frames);
    int GetNextPacketSize(out uint frames);
}

[StructLayout(LayoutKind.Sequential, Pack = 1)]
struct WaveFormatEx
{
    public short wFormatTag;
    public short nChannels;
    public int nSamplesPerSec;
    public int nAvgBytesPerSec;
    public short nBlockAlign;
    public short wBitsPerSample;
    public short cbSize;
}

class AudioNotificationClient : IMMNotificationClient
{
    public volatile bool DefaultDeviceChanged = false;

    public void OnDefaultDeviceChanged(int dataFlow, int role, string defaultDeviceId)
    {
        // 0 = eRender (playback), 0 = eConsole, 1 = eMultimedia
        if (dataFlow == 0 && (role == 0 || role == 1))
        {
            DefaultDeviceChanged = true;
        }
    }

    public void OnDeviceStateChanged(string deviceId, int newState) { }
    public void OnDeviceAdded(string deviceId) { }
    public void OnDeviceRemoved(string deviceId) { }
    public void OnPropertyValueChanged(string deviceId, PropertyKey key) { }
}

class PulseLoopback
{
    const int RENDER = 0;
    const int CONSOLE = 0;
    const int SHARED = 0;
    const int LOOPBACK = 0x00020000;
    const int CLSCTX_ALL = 23;
    const uint BUFFER_SILENT = 0x2;
    const int DEVICE_INVALIDATED = unchecked((int)0x88890004);
    const int RESOURCES_INVALIDATED = unchecked((int)0x88890026);

    static PropertyKey FriendlyName = new PropertyKey
    {
        FormatId = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"),
        PropertyId = 14
    };

    static string NameOf(IMMDevice device)
    {
        try
        {
            if (device == null) return "Default output";
            IPropertyStore store;
            if (device.OpenPropertyStore(0, out store) != 0) return "Default output";
            PropVariant value;
            if (store.GetValue(ref FriendlyName, out value) != 0) return "Default output";
            string name = Marshal.PtrToStringUni(value.pointerValue);
            return string.IsNullOrEmpty(name) ? "Default output" : name;
        }
        catch { return "Default output"; }
    }

    static float Downmix(float[] frame, int offset, int channels)
    {
        if (channels == 1) return frame[offset];
        if (channels == 2) return (frame[offset] + frame[offset + 1]) * 0.5f;

        float sum = 0;
        float weight = 0;
        for (int c = 0; c < channels; c++)
        {
            float w = (channels >= 6 && c == 3) ? 0.3f : 1f;
            sum += frame[offset + c] * w;
            weight += w;
        }
        return sum / weight;
    }

    static void Cleanup(ref IAudioClient client, ref IAudioCaptureClient capture, ref IMMDevice device)
    {
        if (client != null)
        {
            try { client.Stop(); } catch { }
            try { Marshal.ReleaseComObject(client); } catch { }
            client = null;
        }
        if (capture != null)
        {
            try { Marshal.ReleaseComObject(capture); } catch { }
            capture = null;
        }
        if (device != null)
        {
            try { Marshal.ReleaseComObject(device); } catch { }
            device = null;
        }
    }

    [MTAThread]
    static int Main(string[] args)
    {
        Stream output = Console.OpenStandardOutput();
        IMMDeviceEnumerator enumerator = null;
        AudioNotificationClient notifier = new AudioNotificationClient();

        try
        {
            enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
            try { enumerator.RegisterEndpointNotificationCallback(notifier); } catch { }
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine("Failed to create MMDeviceEnumerator: " + ex.Message);
            return 2;
        }

        int channels = 2;
        float[] interleaved = new float[0];
        byte[] monoBytes = new byte[0];

        while (true)
        {
            IMMDevice device = null;
            IAudioClient client = null;
            IAudioCaptureClient capture = null;
            WaveFormatEx format = default(WaveFormatEx);
            string activeDeviceId = "";

            // Wait/retry loop to obtain the default render endpoint (Bluetooth may take 200-1500ms to negotiate)
            int attempts = 0;
            while (true)
            {
                attempts++;
                int hr = enumerator.GetDefaultAudioEndpoint(RENDER, CONSOLE, out device);
                if (hr == 0 && device != null)
                {
                    try { device.GetId(out activeDeviceId); } catch { }

                    object clientObject;
                    Guid clientId = new Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2");
                    hr = device.Activate(ref clientId, CLSCTX_ALL, IntPtr.Zero, out clientObject);
                    if (hr == 0 && clientObject != null)
                    {
                        client = (IAudioClient)clientObject;
                        IntPtr formatPtr;
                        hr = client.GetMixFormat(out formatPtr);
                        if (hr == 0 && formatPtr != IntPtr.Zero)
                        {
                            format = (WaveFormatEx)Marshal.PtrToStructure(formatPtr, typeof(WaveFormatEx));
                            if (format.wBitsPerSample == 32)
                            {
                                hr = client.Initialize(SHARED, LOOPBACK, 10000000, 0, formatPtr, IntPtr.Zero);
                                if (hr == 0)
                                {
                                    object captureObject;
                                    Guid captureId = new Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317");
                                    hr = client.GetService(ref captureId, out captureObject);
                                    if (hr == 0 && captureObject != null)
                                    {
                                        capture = (IAudioCaptureClient)captureObject;
                                        hr = client.Start();
                                        if (hr == 0)
                                        {
                                            // Connected and capturing!
                                            break;
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // Cleanup failed attempt and retry shortly
                Cleanup(ref client, ref capture, ref device);

                if (attempts % 15 == 0)
                {
                    Console.Error.WriteLine("[loopback] Waiting for audio endpoint to stabilize...");
                }
                Thread.Sleep(100);
            }

            Console.Error.WriteLine("[loopback] Capturing " + NameOf(device) + " (" + format.nSamplesPerSec +
                " Hz, " + format.nChannels + " ch)");
            channels = format.nChannels;

            // Notify consumer of the stream format
            byte[] header = System.Text.Encoding.ASCII.GetBytes(
                "PULSE1 " + format.nSamplesPerSec + " " + format.nChannels + "\n");
            try
            {
                output.Write(header, 0, header.Length);
                output.Flush();
            }
            catch (IOException)
            {
                Cleanup(ref client, ref capture, ref device);
                return 0; // Parent closed pipe
            }

            notifier.DefaultDeviceChanged = false;
            int lastPollTicks = Environment.TickCount;

            // Active capture packet loop
            bool loopValid = true;
            while (loopValid)
            {
                // 1. Check COM notification
                if (notifier.DefaultDeviceChanged)
                {
                    Console.Error.WriteLine("[loopback] Audio device change detected via notification, re-binding...");
                    break;
                }

                // 2. Active poll every 250ms: verify default device ID hasn't shifted without notification
                if (Environment.TickCount - lastPollTicks > 250)
                {
                    lastPollTicks = Environment.TickCount;
                    try
                    {
                        IMMDevice curDevice;
                        if (enumerator.GetDefaultAudioEndpoint(RENDER, CONSOLE, out curDevice) == 0 && curDevice != null)
                        {
                            string curId;
                            curDevice.GetId(out curId);
                            Marshal.ReleaseComObject(curDevice);
                            if (!string.IsNullOrEmpty(curId) && curId != activeDeviceId)
                            {
                                Console.Error.WriteLine("[loopback] Audio default endpoint changed from " + activeDeviceId + " to " + curId);
                                break;
                            }
                        }
                    }
                    catch { }
                }

                uint packet;
                int hr = capture.GetNextPacketSize(out packet);
                if (hr == DEVICE_INVALIDATED || hr == RESOURCES_INVALIDATED || hr != 0)
                {
                    Console.Error.WriteLine("[loopback] Endpoint invalidated (0x" + hr.ToString("X8") + "), reconnecting...");
                    break;
                }

                if (packet == 0)
                {
                    Thread.Sleep(4);
                    continue;
                }

                IntPtr data;
                uint frames, flags;
                long position, qpc;
                hr = capture.GetBuffer(out data, out frames, out flags, out position, out qpc);
                if (hr == DEVICE_INVALIDATED || hr == RESOURCES_INVALIDATED || hr != 0)
                {
                    Console.Error.WriteLine("[loopback] GetBuffer invalidated (0x" + hr.ToString("X8") + "), reconnecting...");
                    break;
                }

                if (frames > 0)
                {
                    int samples = (int)frames * channels;
                    if (interleaved.Length < samples) interleaved = new float[samples];
                    if (monoBytes.Length < (int)frames * 4) monoBytes = new byte[frames * 4];

                    if ((flags & BUFFER_SILENT) != 0)
                    {
                        Array.Clear(monoBytes, 0, (int)frames * 4);
                    }
                    else
                    {
                        Marshal.Copy(data, interleaved, 0, samples);
                        for (int f = 0; f < (int)frames; f++)
                        {
                            float mono = Downmix(interleaved, f * channels, channels);
                            byte[] bits = BitConverter.GetBytes(mono);
                            monoBytes[f * 4] = bits[0];
                            monoBytes[f * 4 + 1] = bits[1];
                            monoBytes[f * 4 + 2] = bits[2];
                            monoBytes[f * 4 + 3] = bits[3];
                        }
                    }

                    try
                    {
                        output.Write(monoBytes, 0, (int)frames * 4);
                        output.Flush();
                    }
                    catch (IOException)
                    {
                        Cleanup(ref client, ref capture, ref device);
                        return 0; // Parent closed pipe
                    }
                }

                capture.ReleaseBuffer(frames);
            }

            // Clean up old endpoint and loop back to reconnect!
            Cleanup(ref client, ref capture, ref device);
            Thread.Sleep(100);
        }
    }
}
