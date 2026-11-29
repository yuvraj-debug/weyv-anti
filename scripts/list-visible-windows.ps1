Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public class WinCheck {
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
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    public static string[] GetWindows() {
        var list = new List<string>();
        EnumWindows((h, l) => {
            uint pid;
            GetWindowThreadProcessId(h, out pid);
            var sb = new StringBuilder(256);
            GetWindowText(h, sb, 256);
            RECT r;
            GetWindowRect(h, out r);
            bool vis = IsWindowVisible(h);
            string title = sb.ToString();
            int w = r.Right - r.Left;
            int h2 = r.Bottom - r.Top;
            if (vis && w > 50 && h2 > 50) {
                list.Add("PID:" + pid + " (" + r.Left + "," + r.Top + " " + w + "x" + h2 + ") Title: '" + title + "'");
            }
            return true;
        }, IntPtr.Zero);
        return list.ToArray();
    }
}
"@
[WinCheck]::GetWindows() | ForEach-Object { Write-Output $_ }
