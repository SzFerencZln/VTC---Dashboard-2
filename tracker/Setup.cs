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
        Text = "NorrFood Express | Tracker setup";
        Font = new Font("Segoe UI", 10);
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(480, 310);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        var title = new Label { Text = "Connect your tracker", Font = new Font("Segoe UI", 16, FontStyle.Bold) };
        var help = new Label { Text = "Close your game and paste the private code from Tracker. Setup installs telemetry and starts the tracker at Windows sign-in." };
        title.SetBounds(22,16,430,38);
        help.SetBounds(22,60,436,60);
        code.SetBounds(22,125,436,30);
        browse.SetBounds(22,165,260,40);
        install.SetBounds(294,165,164,40);
        status.SetBounds(22,218,436,82);
        Controls.AddRange(new Control[]{title,help,code,browse,install,status});
        browse.Click += delegate {
            using (var picker = new FolderBrowserDialog()) {
                if (picker.ShowDialog() == DialogResult.OK) status.Text = folder = picker.SelectedPath;
            }
        };
        install.Click += Install;
        AcceptButton = install;
    }

    async void Install(object sender, EventArgs args) {
        string[] pair = code.Text.Trim().Split('#');
        Uri address;
        if (pair.Length != 2 || !Uri.TryCreate(pair[0], UriKind.Absolute, out address)
            || !System.Text.RegularExpressions.Regex.IsMatch(pair[1], @"^[A-Za-z0-9_-]{43}$")
            || address.UserInfo.Length != 0 || address.AbsolutePath != "/" || address.Query.Length != 0
            || !(address.Scheme == "https" || (address.Scheme == "http" && address.IsLoopback))) {
            status.Text = "Paste the complete pairing code from the dashboard.";
            return;
        }
        install.Enabled = browse.Enabled = code.Enabled = ControlBox = false;
        status.Text = "Checking your account and installing the tracker...";
        try {
            await Task.Run(() => RunSetup(address.GetLeftPart(UriPartial.Authority), pair[1], folder));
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
            foreach (string script in new[]{"Install.ps1","Watch.ps1","Jobs.ps1"}) {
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
