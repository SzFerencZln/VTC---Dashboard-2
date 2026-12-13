using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows.Forms;

class Setup : Form {
    readonly TextBox code = new TextBox { UseSystemPasswordChar = true };
    readonly Button browse = new Button { Text = "Choose game folder (optional)" };
    readonly Button install = new Button { Text = "Install", BackColor = Color.SandyBrown };
    readonly Label status = new Label { Text = "Steam games are detected automatically." };
    string folder = "";

    [STAThread]
    static void Main() {
        Application.EnableVisualStyles();
        Application.Run(new Setup());
    }

    Setup() {
        bool existing = HasPairing();
        Text = "NorrFood Express | Tracker 9 setup";
        BackColor=Color.FromArgb(25,27,32);
        ForeColor=Color.WhiteSmoke;
        install.ForeColor=browse.ForeColor=Color.Black;
        Font = new Font("Segoe UI", 10);
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(480, 482);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        var title = new Label { Text = existing ? "Upgrade your tracker" : "Connect your tracker", Font = new Font("Segoe UI", 16, FontStyle.Bold) };
        var help = new Label();
        if (existing) help.Text="Close your game and exit the old tray app. Leave the code blank to keep your pairing and job queue. To change drivers, finish all uploads first and enter a new code.\n\nIncludes job and distance uploads, optional Discord sharing and daily update downloads. You choose when to install.";
        else help.Text="Close ETS2 and ATS. Paste your private pairing code below.\n\nSetup adds a plugin and starts at Windows sign-in. Routes, cargo and distance upload even in single-player. Offline jobs retry. Live Map and Discord are optional. Updates download automatically and ask before installing.";
        var privacy = new LinkLabel { LinkColor=Color.SandyBrown, Text = "Tracker privacy and removal instructions" };
        privacy.LinkClicked += delegate {
            Process.Start(new ProcessStartInfo("https://norrfood-express.com/legal#tracker") { UseShellExecute = true });
        };
        title.SetBounds(22,16,430,38);
        help.SetBounds(22,60,436,157);
        privacy.SetBounds(22,220,436,28);
        code.SetBounds(22,253,436,30);
        var consent = new CheckBox { Text = "I agree to automatic collection and upload of my game activity as described above." };
        consent.SetBounds(22,286,436,46);
        browse.SetBounds(22,337,260,40);
        install.SetBounds(294,337,164,40);
        status.SetBounds(22,390,436,82);
        install.Enabled = false;
        consent.CheckedChanged += delegate { install.Enabled = consent.Checked && code.Enabled; };
        Controls.AddRange(new Control[]{title,help,privacy,code,consent,browse,install,status});
        browse.Click += delegate {
            using (var picker = new FolderBrowserDialog()) {
                if (picker.ShowDialog() == DialogResult.OK) status.Text = folder = picker.SelectedPath;
            }
        };
        install.Click += async delegate {
            if (!consent.Checked) return;
            consent.Enabled = false;
            try { await Install(); }
            finally { if (!IsDisposed) consent.Enabled = true; }
        };
        AcceptButton = install;
    }

    static bool HasPairing() {
        return File.Exists(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"VTC Dispatch","config.json"));
    }

    async Task Install() {
        string[] pair = code.Text.Trim().Split('#');
        Uri address=null;
        bool keep=code.Text.Trim().Length==0 && HasPairing();
        if (!keep && (pair.Length != 2 || !Uri.TryCreate(pair[0], UriKind.Absolute, out address)
            || !System.Text.RegularExpressions.Regex.IsMatch(pair[1], @"^[A-Za-z0-9_-]{43}$")
            || address.UserInfo.Length != 0 || address.AbsolutePath != "/" || address.Query.Length != 0
            || !(address.Scheme == "https" || (address.Scheme == "http" && address.IsLoopback)))) {
            status.Text = "Paste the complete pairing code from the dashboard.";
            return;
        }
        install.Enabled = browse.Enabled = code.Enabled = ControlBox = false;
        status.Text = "Checking your account and installing the tracker...";
        try {
            await Task.Run(() => RunSetup(keep ? "KeepPairing" : address.GetLeftPart(UriPartial.Authority), keep ? "" : pair[1], folder));
            MessageBox.Show("Tracker installed. Start ETS2 or ATS and accept the SDK prompt.", Text);
            Close();
        } catch (Exception error) {
            status.Text = "Installation failed. Check the message and try again.";
            MessageBox.Show(error.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
            install.Enabled = browse.Enabled = code.Enabled = ControlBox = true;
        }
    }

    static void RunSetup(string address, string key, string folder) {
        string temp = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString());
        Directory.CreateDirectory(temp);
        try {
            foreach (string script in new[]{"Install.ps1","Watch.ps1","Jobs.ps1","NorrFoodTracker.exe"}) {
                using (var input = Assembly.GetExecutingAssembly().GetManifestResourceStream(script))
                using (var file = File.Create(Path.Combine(temp, script))) input.CopyTo(file);
            }
            var start = new ProcessStartInfo {
                FileName = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"),
                WorkingDirectory = Path.GetTempPath(),
                Arguments = "-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File \"" +
                    Path.Combine(temp, "Install.ps1") + "\" DesktopSetup",
                CreateNoWindow = true, UseShellExecute = false,
                RedirectStandardInput = true, RedirectStandardError = true
            };
            using (var process = Process.Start(start)) {
                process.StandardInput.WriteLine(address);
                process.StandardInput.WriteLine(key);
                process.StandardInput.WriteLine(folder);
                process.StandardInput.Close();
                string error = process.StandardError.ReadToEnd();
                process.WaitForExit();
                if (process.ExitCode != 0) {
                    string message = error.Split(new[]{"\r\nAt "}, StringSplitOptions.None)[0].Trim();
                    throw new Exception(message.Length == 0 ? "Windows could not complete setup." : message);
                }
            }
        } finally {
            // A transient Windows file lock must not override the installation result.
            try { Directory.Delete(temp, true); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }
}
