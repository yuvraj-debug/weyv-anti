Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public class WinDump {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc enumProc, IntPtr lParam);
    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
    [DllImport("user32.dll")]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")]
    public static extern int GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")]
    public static extern IntPtr GetParent(IntPtr hWnd);
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    public static void Run(int targetPid) {
        EnumWindows((h, l) => {
            uint pid;
            GetWindowThreadProcessId(h, out pid);
            if (pid == targetPid) {
                var sb = new StringBuilder(256);
                GetWindowText(h, sb, 256);
                RECT r;
                GetWindowRect(h, out r);
                bool vis = IsWindowVisible(h);
                IntPtr parent = GetParent(h);
                Console.WriteLine("PID:" + pid + " HWnd:0x" + h.ToString("X") + " Parent:0x" + parent.ToString("X") + " Vis:" + vis + " Rect:(" + r.Left + "," + r.Top + ")-(" + r.Right + "," + r.Bottom + ") Title:'" + sb.ToString() + "'");
            }
            return true;
        }, IntPtr.Zero);
    }
}
"@

$pids = Get-Process Weyv -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id
foreach ($p in $pids) {
    [WinDump]::Run($p)
}
