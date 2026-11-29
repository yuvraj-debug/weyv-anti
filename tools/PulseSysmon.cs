// System monitor helper for Weyv.
//
// Prints one JSON line a second with what Node cannot read on its own:
//
//   {"gpu":37.5,"down":182340,"up":9120}
//
// gpu   busiest GPU engine, 0-100, the figure Task Manager shows. -1 when
//       Windows has no GPU counters (very old drivers, some VMs).
// down  bytes received per second across the connected network adapters
// up    bytes sent per second
//
// CPU and memory come from Node itself (see src/main/sysmon.js). The helper
// stops when its stdin closes, so it never outlives the app.
//
// Built by scripts/build-helper.js with the C# compiler that ships with Windows.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net.NetworkInformation;
using System.Text;
using System.Threading;

static class PulseSysmon
{
    static Dictionary<string, CounterSample> lastGpu = new Dictionary<string, CounterSample>();
    static bool gpuBroken = false;
    static int gpuFailures = 0;

    static long lastDown = -1;
    static long lastUp = -1;
    static long lastNetAt = 0;

    static void Main()
    {
        Thread watcher = new Thread(WatchStdin);
        watcher.IsBackground = true;
        watcher.Start();

        Stream output = Console.OpenStandardOutput();
        Stopwatch clock = Stopwatch.StartNew();

        // The counters are rates: the first reading only sets the baseline.
        ReadGpu();
        ReadNetwork(clock.ElapsedMilliseconds);

        while (true)
        {
            Thread.Sleep(1000);
            double gpu = ReadGpu();
            double[] net = ReadNetwork(clock.ElapsedMilliseconds);
            string line = "{\"gpu\":" + gpu.ToString("0.#", CultureInfo.InvariantCulture)
                + ",\"down\":" + ((long)net[0]).ToString(CultureInfo.InvariantCulture)
                + ",\"up\":" + ((long)net[1]).ToString(CultureInfo.InvariantCulture) + "}\n";
            byte[] bytes = Encoding.UTF8.GetBytes(line);
            try
            {
                output.Write(bytes, 0, bytes.Length);
                output.Flush();
            }
            catch
            {
                return; // nobody is listening any more
            }
        }
    }

    /// <summary>Weyv closing its end of stdin is the signal to stop.</summary>
    static void WatchStdin()
    {
        try
        {
            Stream input = Console.OpenStandardInput();
            byte[] buffer = new byte[64];
            while (input.Read(buffer, 0, buffer.Length) > 0) { }
        }
        catch { }
        Environment.Exit(0);
    }

    /// <summary>
    /// "pid_1234_luid_0x0_0x1_phys_0_eng_3_engtype_3D" minus the process: one
    /// engine of one adapter, which is what a load is summed over.
    /// </summary>
    static string EngineOf(string instance)
    {
        int at = instance.IndexOf("_luid_", StringComparison.Ordinal);
        return at < 0 ? instance : instance.Substring(at + 1);
    }

    /// <summary>
    /// Every process's share of every GPU engine, summed per engine; the
    /// busiest engine is the GPU's load.
    /// </summary>
    static double ReadGpu()
    {
        if (gpuBroken) return -1;
        try
        {
            PerformanceCounterCategory category = new PerformanceCounterCategory("GPU Engine");
            InstanceDataCollectionCollection data = category.ReadCategory();
            InstanceDataCollection usage = data["Utilization Percentage"];
            if (usage == null)
            {
                gpuBroken = true;
                return -1;
            }

            Dictionary<string, CounterSample> now = new Dictionary<string, CounterSample>();
            Dictionary<string, double> engines = new Dictionary<string, double>();
            foreach (InstanceData instance in usage.Values)
            {
                string name = instance.InstanceName;
                CounterSample sample = instance.Sample;
                now[name] = sample;
                CounterSample before;
                if (!lastGpu.TryGetValue(name, out before)) continue;
                double value = CounterSample.Calculate(before, sample);
                if (double.IsNaN(value) || double.IsInfinity(value) || value <= 0) continue;
                string engine = EngineOf(name);
                double sum;
                engines.TryGetValue(engine, out sum);
                engines[engine] = sum + value;
            }
            lastGpu = now;
            gpuFailures = 0;

            double busiest = 0;
            foreach (double value in engines.Values) if (value > busiest) busiest = value;
            return Math.Min(100, busiest);
        }
        catch
        {
            // Counters can be briefly unavailable (driver update); give up only
            // if they never come back.
            if (++gpuFailures > 5) gpuBroken = true;
            return -1;
        }
    }

    /// <summary>
    /// Bytes per second down and up. Adapters with a gateway are the ones
    /// carrying traffic; counting virtual switches too would double it.
    /// </summary>
    static double[] ReadNetwork(long at)
    {
        long down = 0;
        long up = 0;
        long anyDown = 0;
        long anyUp = 0;
        bool routed = false;
        try
        {
            foreach (NetworkInterface adapter in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (adapter.OperationalStatus != OperationalStatus.Up) continue;
                if (adapter.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                if (adapter.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue;
                IPv4InterfaceStatistics stats = adapter.GetIPv4Statistics();
                anyDown += stats.BytesReceived;
                anyUp += stats.BytesSent;
                bool gateway = false;
                try { gateway = adapter.GetIPProperties().GatewayAddresses.Count > 0; } catch { }
                if (!gateway) continue;
                routed = true;
                down += stats.BytesReceived;
                up += stats.BytesSent;
            }
        }
        catch
        {
            return new double[] { 0, 0 };
        }
        if (!routed)
        {
            down = anyDown;
            up = anyUp;
        }

        double[] rate = new double[] { 0, 0 };
        double seconds = (at - lastNetAt) / 1000.0;
        // An adapter coming or going makes the totals jump; skip that reading.
        if (lastDown >= 0 && seconds > 0.2 && down >= lastDown && up >= lastUp)
        {
            rate[0] = (down - lastDown) / seconds;
            rate[1] = (up - lastUp) / seconds;
        }
        lastDown = down;
        lastUp = up;
        lastNetAt = at;
        return rate;
    }
}
