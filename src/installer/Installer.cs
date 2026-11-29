using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace WeyvInstaller
{
    static class Program
    {
        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [STAThread]
        static void Main(string[] args)
        {
            try { SetProcessDPIAware(); } catch { }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool silent = false;
            string targetPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "weyv");

            foreach (string arg in args)
            {
                if (arg.Equals("/S", StringComparison.OrdinalIgnoreCase) || arg.Equals("--silent", StringComparison.OrdinalIgnoreCase) || arg.Equals("/silent", StringComparison.OrdinalIgnoreCase))
                {
                    silent = true;
                }
                else if (arg.StartsWith("/D=", StringComparison.OrdinalIgnoreCase))
                {
                    targetPath = arg.Substring(3).Trim('"');
                }
            }

            if (silent)
            {
                SilentInstall(targetPath);
                return;
            }

            Application.Run(new InstallerForm(targetPath));
        }

        static void SilentInstall(string installDir)
        {
            try
            {
                InstallerEngine.KillRunningProcesses();
                InstallerEngine.ExtractPayload(installDir, null);
                InstallerEngine.CreateShortcuts(installDir, true, true);
                InstallerEngine.RegisterUninstaller(installDir);
                InstallerEngine.LaunchApp(installDir);
            }
            catch (Exception ex)
            {
                File.WriteAllText(Path.Combine(Path.GetTempPath(), "weyv_install_error.log"), ex.ToString());
            }
        }
    }

    public static class InstallerEngine
    {
        public static void KillRunningProcesses()
        {
            string[] names = { "Weyv", "pulse-loopback", "pulse-nowplaying", "pulse-sysmon" };
            foreach (string name in names)
            {
                try
                {
                    foreach (Process p in Process.GetProcessesByName(name))
                    {
                        try
                        {
                            p.Kill();
                            p.WaitForExit(1500);
                        }
                        catch { }
                    }
                }
                catch { }
            }
            Thread.Sleep(500);
        }

        public static Stream GetPayloadStream()
        {
            Assembly asm = Assembly.GetExecutingAssembly();
            Stream s = asm.GetManifestResourceStream("WeyvPayload");
            if (s != null) return s;

            // Fallback: check next to executable
            string localZip = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "payload.zip");
            if (File.Exists(localZip))
            {
                return new FileStream(localZip, FileMode.Open, FileAccess.Read, FileShare.Read);
            }

            throw new FileNotFoundException("Could not locate Weyv installation payload inside installer or adjacent folder.");
        }

        public static void ExtractPayload(string installDir, Action<int, string> progressCallback)
        {
            Directory.CreateDirectory(installDir);

            using (Stream s = GetPayloadStream())
            using (ZipArchive archive = new ZipArchive(s, ZipArchiveMode.Read))
            {
                int total = archive.Entries.Count;
                int count = 0;

                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    count++;
                    string destinationPath = Path.GetFullPath(Path.Combine(installDir, entry.FullName));
                    if (!destinationPath.StartsWith(installDir, StringComparison.OrdinalIgnoreCase))
                    {
                        continue; // Protect against Zip Slip
                    }

                    if (string.IsNullOrEmpty(entry.Name))
                    {
                        Directory.CreateDirectory(destinationPath);
                    }
                    else
                    {
                        string dir = Path.GetDirectoryName(destinationPath);
                        if (!string.IsNullOrEmpty(dir))
                        {
                            Directory.CreateDirectory(dir);
                        }

                        // Retry up to 3 times in case of lingering file lock
                        for (int retry = 0; retry < 3; retry++)
                        {
                            try
                            {
                                entry.ExtractToFile(destinationPath, true);
                                break;
                            }
                            catch
                            {
                                if (retry == 2) throw;
                                Thread.Sleep(200);
                            }
                        }
                    }

                    if (progressCallback != null)
                    {
                        int percent = (int)((count / (float)total) * 100);
                        progressCallback(percent, entry.Name.Length > 0 ? entry.Name : entry.FullName);
                    }
                }
            }
        }

        public static void CreateShortcuts(string installDir, bool desktop, bool startMenu)
        {
            string exePath = Path.Combine(installDir, "Weyv.exe");
            string iconPath = Path.Combine(installDir, "icon.ico");
            if (!File.Exists(iconPath)) iconPath = exePath;

            try
            {
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType == null) return;
                object shell = Activator.CreateInstance(shellType);

                if (desktop)
                {
                    string desktopFolder = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                    string shortcutPath = Path.Combine(desktopFolder, "Weyv Ultra.lnk");
                    object shortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { shortcutPath });
                    Type scType = shortcut.GetType();
                    scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { exePath });
                    scType.InvokeMember("Arguments", BindingFlags.SetProperty, null, shortcut, new object[] { "--settings" });
                    scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { installDir });
                    scType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, new object[] { iconPath + ",0" });
                    scType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { "Weyv Ultra - Audio Reactive Ambient Visualizer" });
                    scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
                }

                if (startMenu)
                {
                    string programsFolder = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
                    string shortcutPath = Path.Combine(programsFolder, "Weyv Ultra.lnk");
                    object shortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { shortcutPath });
                    Type scType = shortcut.GetType();
                    scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { exePath });
                    scType.InvokeMember("Arguments", BindingFlags.SetProperty, null, shortcut, new object[] { "--settings" });
                    scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { installDir });
                    scType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, new object[] { iconPath + ",0" });
                    scType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { "Weyv Ultra - Audio Reactive Ambient Visualizer" });
                    scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
                }
            }
            catch { }
        }

        public static void RegisterUninstaller(string installDir)
        {
            try
            {
                string uninstallerBat = Path.Combine(installDir, "uninstall.bat");
                string batContent = "@echo off\r\n" +
                    "taskkill /F /IM Weyv.exe /IM pulse-loopback.exe /IM pulse-nowplaying.exe /IM pulse-sysmon.exe >nul 2>&1\r\n" +
                    "timeout /t 1 /nobreak >nul\r\n" +
                    "del /q \"" + Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Weyv Ultra.lnk") + "\" >nul 2>&1\r\n" +
                    "del /q \"" + Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Weyv Ultra.lnk") + "\" >nul 2>&1\r\n" +
                    "reg delete \"HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\WeyvUltra\" /f >nul 2>&1\r\n" +
                    "echo Weyv Ultra has been uninstalled.\r\n" +
                    "pause\r\n";
                File.WriteAllText(uninstallerBat, batContent);

                using (RegistryKey key = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\WeyvUltra"))
                {
                    if (key != null)
                    {
                        key.SetValue("DisplayName", "Weyv Ultra");
                        key.SetValue("DisplayVersion", "1.0.12");
                        key.SetValue("Publisher", "Weyv");
                        key.SetValue("DisplayIcon", Path.Combine(installDir, "icon.ico"));
                        key.SetValue("InstallLocation", installDir);
                        key.SetValue("UninstallString", "\"" + uninstallerBat + "\"");
                        key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                        key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                    }
                }
            }
            catch { }
        }

        public static void LaunchApp(string installDir)
        {
            string exePath = Path.Combine(installDir, "Weyv.exe");
            if (File.Exists(exePath))
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = exePath;
                psi.Arguments = "--settings";
                psi.WorkingDirectory = installDir;
                psi.UseShellExecute = true;
                Process.Start(psi);
            }
        }
    }

    public class InstallerForm : Form
    {
        private string _targetPath;
        private TextBox _txtPath;
        private Button _btnBrowse;
        private CheckBox _chkDesktop;
        private CheckBox _chkStartMenu;
        private CheckBox _chkLaunch;
        private ProgressBar _progressBar;
        private Label _lblStatus;
        private Label _lblDetail;
        private Button _btnInstall;
        private BackgroundWorker _worker;
        private bool _isCompleted = false;

        public InstallerForm(string initialPath)
        {
            _targetPath = initialPath;
            InitializeComponent();
        }

        private void InitializeComponent()
        {
            this.Text = "Weyv Ultra Setup — v1.0.12";
            this.Size = new Size(540, 470);
            this.StartPosition = FormStartPosition.CenterScreen;
            this.FormBorderStyle = FormBorderStyle.FixedDialog;
            this.MaximizeBox = false;
            this.BackColor = Color.FromArgb(11, 13, 20); // Weyv obsidian dark
            this.ForeColor = Color.FromArgb(241, 245, 249);
            this.Font = new Font("Segoe UI", 9F, FontStyle.Regular, GraphicsUnit.Point);

            try
            {
                string iconPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "icon.ico");
                if (File.Exists(iconPath)) this.Icon = new Icon(iconPath);
            }
            catch { }

            // Header Banner Panel
            Panel pnlHeader = new Panel();
            pnlHeader.Dock = DockStyle.Top;
            pnlHeader.Height = 88;
            pnlHeader.BackColor = Color.FromArgb(17, 24, 39);
            pnlHeader.Paint += (s, e) =>
            {
                // Gradient accent line at bottom
                using (LinearGradientBrush brush = new LinearGradientBrush(
                    new Point(0, pnlHeader.Height - 2),
                    new Point(pnlHeader.Width, pnlHeader.Height - 2),
                    Color.FromArgb(168, 85, 247),
                    Color.FromArgb(34, 211, 238)))
                {
                    e.Graphics.FillRectangle(brush, 0, pnlHeader.Height - 2, pnlHeader.Width, 2);
                }
            };

            Label lblTitle = new Label();
            lblTitle.Text = "WEYV ULTRA";
            lblTitle.Font = new Font("Segoe UI", 16F, FontStyle.Bold, GraphicsUnit.Point);
            lblTitle.ForeColor = Color.FromArgb(248, 250, 252);
            lblTitle.Location = new Point(24, 16);
            lblTitle.AutoSize = true;

            Label lblBadge = new Label();
            lblBadge.Text = "VIP PRO LIFETIME";
            lblBadge.Font = new Font("Segoe UI", 7.5F, FontStyle.Bold, GraphicsUnit.Point);
            lblBadge.ForeColor = Color.FromArgb(192, 132, 252);
            lblBadge.BackColor = Color.FromArgb(59, 7, 100);
            lblBadge.Location = new Point(190, 22);
            lblBadge.Padding = new Padding(4, 2, 4, 2);
            lblBadge.AutoSize = true;

            Label lblSubtitle = new Label();
            lblSubtitle.Text = "Ultra Reactive Audio & Ambient Engine • CPU & Battery Optimized";
            lblSubtitle.Font = new Font("Segoe UI", 9F, FontStyle.Regular, GraphicsUnit.Point);
            lblSubtitle.ForeColor = Color.FromArgb(148, 163, 184);
            lblSubtitle.Location = new Point(25, 48);
            lblSubtitle.AutoSize = true;

            pnlHeader.Controls.Add(lblTitle);
            pnlHeader.Controls.Add(lblBadge);
            pnlHeader.Controls.Add(lblSubtitle);
            this.Controls.Add(pnlHeader);

            // Installation Directory Card
            Panel pnlDir = new Panel();
            pnlDir.Location = new Point(24, 106);
            pnlDir.Size = new Size(476, 76);
            pnlDir.BackColor = Color.FromArgb(19, 23, 34);
            pnlDir.Paint += (s, e) =>
            {
                ControlPaint.DrawBorder(e.Graphics, pnlDir.ClientRectangle, Color.FromArgb(42, 50, 75), ButtonBorderStyle.Solid);
            };

            Label lblDirPrompt = new Label();
            lblDirPrompt.Text = "Destination Directory:";
            lblDirPrompt.ForeColor = Color.FromArgb(203, 213, 225);
            lblDirPrompt.Font = new Font("Segoe UI", 9F, FontStyle.Bold, GraphicsUnit.Point);
            lblDirPrompt.Location = new Point(14, 12);
            lblDirPrompt.AutoSize = true;

            _txtPath = new TextBox();
            _txtPath.Text = _targetPath;
            _txtPath.Location = new Point(16, 36);
            _txtPath.Size = new Size(350, 23);
            _txtPath.BackColor = Color.FromArgb(11, 13, 20);
            _txtPath.ForeColor = Color.FromArgb(226, 232, 240);
            _txtPath.BorderStyle = BorderStyle.FixedSingle;
            _txtPath.ReadOnly = true;

            _btnBrowse = new Button();
            _btnBrowse.Text = "Browse...";
            _btnBrowse.Location = new Point(376, 35);
            _btnBrowse.Size = new Size(84, 25);
            _btnBrowse.BackColor = Color.FromArgb(30, 41, 59);
            _btnBrowse.ForeColor = Color.FromArgb(241, 245, 249);
            _btnBrowse.FlatStyle = FlatStyle.Flat;
            _btnBrowse.FlatAppearance.BorderColor = Color.FromArgb(71, 85, 105);
            _btnBrowse.Click += (s, e) =>
            {
                using (FolderBrowserDialog fbd = new FolderBrowserDialog())
                {
                    fbd.Description = "Select Destination Folder for Weyv Ultra";
                    fbd.SelectedPath = _txtPath.Text;
                    if (fbd.ShowDialog() == DialogResult.OK)
                    {
                        _txtPath.Text = fbd.SelectedPath;
                        _targetPath = fbd.SelectedPath;
                    }
                }
            };

            pnlDir.Controls.Add(lblDirPrompt);
            pnlDir.Controls.Add(_txtPath);
            pnlDir.Controls.Add(_btnBrowse);
            this.Controls.Add(pnlDir);

            // Checkbox Options
            _chkDesktop = new CheckBox();
            _chkDesktop.Text = "Create Desktop Shortcut (Weyv Ultra)";
            _chkDesktop.Checked = true;
            _chkDesktop.ForeColor = Color.FromArgb(226, 232, 240);
            _chkDesktop.Location = new Point(32, 196);
            _chkDesktop.AutoSize = true;
            this.Controls.Add(_chkDesktop);

            _chkStartMenu = new CheckBox();
            _chkStartMenu.Text = "Create Start Menu Shortcut";
            _chkStartMenu.Checked = true;
            _chkStartMenu.ForeColor = Color.FromArgb(226, 232, 240);
            _chkStartMenu.Location = new Point(32, 224);
            _chkStartMenu.AutoSize = true;
            this.Controls.Add(_chkStartMenu);

            _chkLaunch = new CheckBox();
            _chkLaunch.Text = "Launch Weyv Ultra after installation finishes";
            _chkLaunch.Checked = true;
            _chkLaunch.ForeColor = Color.FromArgb(34, 211, 238);
            _chkLaunch.Location = new Point(32, 252);
            _chkLaunch.AutoSize = true;
            this.Controls.Add(_chkLaunch);

            // Progress Section
            _lblStatus = new Label();
            _lblStatus.Text = "Ready to install Weyv Ultra to your PC.";
            _lblStatus.Font = new Font("Segoe UI", 9.5F, FontStyle.Bold, GraphicsUnit.Point);
            _lblStatus.ForeColor = Color.FromArgb(248, 250, 252);
            _lblStatus.Location = new Point(26, 290);
            _lblStatus.Size = new Size(470, 22);

            _lblDetail = new Label();
            _lblDetail.Text = "No administrator permissions required. Installs cleanly to user profile.";
            _lblDetail.ForeColor = Color.FromArgb(148, 163, 184);
            _lblDetail.Location = new Point(26, 314);
            _lblDetail.Size = new Size(470, 20);

            _progressBar = new ProgressBar();
            _progressBar.Location = new Point(26, 338);
            _progressBar.Size = new Size(474, 18);
            _progressBar.Value = 0;
            _progressBar.Visible = false;

            this.Controls.Add(_lblStatus);
            this.Controls.Add(_lblDetail);
            this.Controls.Add(_progressBar);

            // Bottom Buttons
            _btnInstall = new Button();
            _btnInstall.Text = "Install Weyv Ultra";
            _btnInstall.Font = new Font("Segoe UI", 10F, FontStyle.Bold, GraphicsUnit.Point);
            _btnInstall.Location = new Point(290, 375);
            _btnInstall.Size = new Size(210, 40);
            _btnInstall.BackColor = Color.FromArgb(124, 58, 237); // Vibrant Violet
            _btnInstall.ForeColor = Color.White;
            _btnInstall.FlatStyle = FlatStyle.Flat;
            _btnInstall.FlatAppearance.BorderSize = 0;
            _btnInstall.Cursor = Cursors.Hand;
            _btnInstall.Click += BtnInstall_Click;
            this.Controls.Add(_btnInstall);

            Button btnCancel = new Button();
            btnCancel.Text = "Cancel";
            btnCancel.Location = new Point(190, 375);
            btnCancel.Size = new Size(90, 40);
            btnCancel.BackColor = Color.FromArgb(30, 41, 59);
            btnCancel.ForeColor = Color.FromArgb(203, 213, 225);
            btnCancel.FlatStyle = FlatStyle.Flat;
            btnCancel.FlatAppearance.BorderColor = Color.FromArgb(51, 65, 85);
            btnCancel.Click += (s, e) => this.Close();
            this.Controls.Add(btnCancel);

            // Worker setup
            _worker = new BackgroundWorker();
            _worker.WorkerReportsProgress = true;
            _worker.DoWork += Worker_DoWork;
            _worker.ProgressChanged += Worker_ProgressChanged;
            _worker.RunWorkerCompleted += Worker_RunWorkerCompleted;
        }

        private void BtnInstall_Click(object sender, EventArgs e)
        {
            if (_isCompleted)
            {
                if (_chkLaunch.Checked)
                {
                    InstallerEngine.LaunchApp(_txtPath.Text);
                }
                this.Close();
                return;
            }

            _btnInstall.Enabled = false;
            _btnBrowse.Enabled = false;
            _chkDesktop.Enabled = false;
            _chkStartMenu.Enabled = false;
            _progressBar.Visible = true;
            _progressBar.Value = 0;
            _lblStatus.Text = "Installing Weyv Ultra...";
            _lblDetail.Text = "Closing background processes and preparing files...";

            _targetPath = _txtPath.Text;
            _worker.RunWorkerAsync();
        }

        private void Worker_DoWork(object sender, DoWorkEventArgs e)
        {
            InstallerEngine.KillRunningProcesses();
            _worker.ReportProgress(10, "Extracting application package & runtime...");

            InstallerEngine.ExtractPayload(_targetPath, (percent, item) =>
            {
                int scaled = 10 + (int)(percent * 0.75f); // 10% to 85%
                _worker.ReportProgress(scaled, "Extracting: " + item);
            });

            _worker.ReportProgress(90, "Creating Desktop and Start Menu shortcuts...");
            InstallerEngine.CreateShortcuts(_targetPath, _chkDesktop.Checked, _chkStartMenu.Checked);

            _worker.ReportProgress(96, "Registering Windows uninstaller...");
            InstallerEngine.RegisterUninstaller(_targetPath);

            _worker.ReportProgress(100, "Installation Complete!");
        }

        private void Worker_ProgressChanged(object sender, ProgressChangedEventArgs e)
        {
            _progressBar.Value = Math.Min(100, Math.Max(0, e.ProgressPercentage));
            _lblDetail.Text = e.UserState != null ? e.UserState.ToString() : "";
        }

        private void Worker_RunWorkerCompleted(object sender, RunWorkerCompletedEventArgs e)
        {
            if (e.Error != null)
            {
                _lblStatus.ForeColor = Color.FromArgb(239, 68, 68);
                _lblStatus.Text = "Installation Encountered an Issue";
                _lblDetail.Text = e.Error.Message;
                _btnInstall.Enabled = true;
                _btnInstall.Text = "Retry";
            }
            else
            {
                _isCompleted = true;
                _progressBar.Value = 100;
                _lblStatus.ForeColor = Color.FromArgb(34, 211, 238);
                _lblStatus.Text = "✓ Installation Completed Successfully!";
                _lblDetail.Text = "Weyv Ultra is fully installed and ready to run.";
                _btnInstall.Enabled = true;
                _btnInstall.Text = _chkLaunch.Checked ? "Launch Now" : "Finish";
                _btnInstall.BackColor = Color.FromArgb(16, 185, 129); // Success Green

                if (_chkLaunch.Checked)
                {
                    InstallerEngine.LaunchApp(_targetPath);
                }
            }
        }
    }
}
