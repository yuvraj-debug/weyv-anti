using System;
using System.Diagnostics;
using System.IO;

// Windows screen saver stub for Weyv.
//
// Windows requires a .scr executable and calls it with /s to run, /c to
// configure and /p <hwnd> to draw the little preview in Settings. This stub
// does none of the drawing: it launches the widget app in screen-saver mode and
// then *waits*, because Windows treats the stub exiting as the screen saver
// finishing.
//
// The command line to launch is read from saver-target.txt beside this file,
// written when the user enables the screen saver:
//   line 1  the executable
//   line 2+ one argument per line
//
// Exit codes: 0 normal, 2 no target configured.

class PulseScreenSaver
{
    static string TargetFile()
    {
        string dir = Path.GetDirectoryName(Process.GetCurrentProcess().MainModule.FileName);
        return Path.Combine(dir, "saver-target.txt");
    }

    /// <summary>Quote an argument the way CreateProcess expects it back.</summary>
    static string Quote(string value)
    {
        if (value.Length > 0 && value.IndexOf(' ') < 0 && value.IndexOf('"') < 0) return value;
        return "\"" + value.Replace("\"", "\\\"") + "\"";
    }

    static int Launch(string extraArgument, bool wait)
    {
        string file = TargetFile();
        if (!File.Exists(file)) return 2;

        string[] lines = File.ReadAllLines(file);
        if (lines.Length == 0 || lines[0].Trim().Length == 0) return 2;

        string exe = lines[0].Trim();
        string arguments = "";
        for (int i = 1; i < lines.Length; i++)
        {
            string value = lines[i].Trim();
            if (value.Length == 0) continue;
            arguments += Quote(value) + " ";
        }
        arguments += extraArgument;

        ProcessStartInfo start = new ProcessStartInfo(exe, arguments);
        start.UseShellExecute = false;
        start.WorkingDirectory = Path.GetDirectoryName(exe);

        Process child = Process.Start(start);
        // Windows ends the screen saver the moment this stub returns, so it has
        // to stay alive for as long as the saver is on screen.
        if (wait && child != null) child.WaitForExit();
        return 0;
    }

    static int Main(string[] args)
    {
        string mode = "s";
        if (args.Length > 0 && args[0].Length > 1)
        {
            char c = args[0][1];
            mode = char.ToLowerInvariant(c).ToString();
        }

        // The preview pane wants us to draw into someone else's window, which
        // is not worth an Electron process. Leaving it blank is harmless.
        if (mode == "p") return 0;

        if (mode == "c") return Launch("--settings", false);

        return Launch("--screensaver", true);
    }
}
