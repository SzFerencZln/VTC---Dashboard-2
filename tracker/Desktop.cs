using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly:System.Reflection.AssemblyVersion("9.0.0.0")]
class Desktop : Form {
    const string DashboardUrl="https://norrfood-express.com/";
    static readonly Version Version=typeof(Desktop).Assembly.GetName().Version;
    static readonly string Folder=AppDomain.CurrentDomain.BaseDirectory;
    static readonly string Prefs=Path.Combine(Folder,"desktop.json");
    readonly NotifyIcon tray=new NotifyIcon();
    readonly Presence discord=new Presence();
    readonly System.Windows.Forms.Timer timer=new System.Windows.Forms.Timer { Interval=500 };
    readonly EventWaitHandle stop;
    readonly EventWaitHandle show;
    readonly bool background;
    readonly Color orange=Color.FromArgb(255,139,56);
    readonly Color muted=Color.FromArgb(177,181,193);
    readonly Label state,route,load,speed,network,queue,map,rpc,updates;
    readonly CheckBox enabled,details,automatic;
    readonly Button check;
    readonly JavaScriptSerializer json=new JavaScriptSerializer();
    Process watcher;
    Snapshot current;
    bool quitting,busy;
    DateTime lastFrame=DateTime.MinValue,nextCheck=DateTime.MinValue,restart=DateTime.MinValue;
    string installer;
    class Preferences { public bool discord,details,automatic; }
    class Release { public string version {get;set;} public string sha256 {get;set;} }
    [STAThread]
    static void Main(string[] args) {
        Application.EnableVisualStyles();
        ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
        bool first;
        using (var signal=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\NorrFoodOpen",out first)) {
            if (!first) {signal.Set();return;}
            using (var form=new Desktop(signal,Array.IndexOf(args,"--tray")>=0)) Application.Run(form);
        }
    }

    Label TextAt(string text,int x,int y,int width,int height,float size,Color color,bool bold=false) {
        var label=new Label {Text=text,AutoEllipsis=true,ForeColor=color,UseMnemonic=false,
            Font=new Font("Segoe UI",size,bold?FontStyle.Bold:FontStyle.Regular)};
        label.SetBounds(x,y,width,height);
        Controls.Add(label);return label;
    }
    Button ActionButton(string text,int x,int y,int w) {
        var b=new Button {Text=text,FlatStyle=FlatStyle.Flat,BackColor=Color.FromArgb(43,46,54),Cursor=Cursors.Hand};
        b.FlatAppearance.BorderSize=0;
        b.SetBounds(x,y,w,34);Controls.Add(b);return b;
    }
    CheckBox Toggle(string text,int y,bool value) {
        var c=new CheckBox {Text=text,Checked=value,AutoSize=false};
        c.SetBounds(26,y,448,27);Controls.Add(c);return c;
    }
    Desktop(EventWaitHandle signal,bool trayOnly) {
        show=signal; background=trayOnly;
        stop=new EventWaitHandle(false,EventResetMode.ManualReset,@"Local\NorrFoodStop"+Process.GetCurrentProcess().Id);
        Text="NorrFood Express | Tracker "+Version.ToString(2);
        Font=new Font("Segoe UI",10);ForeColor=Color.White;BackColor=Color.FromArgb(24,26,31);
        AutoScaleMode=AutoScaleMode.Dpi;AutoScroll=true;
        ClientSize=new Size(500,584);FormBorderStyle=FormBorderStyle.FixedSingle;
        StartPosition=FormStartPosition.CenterScreen;MaximizeBox=false;
        Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        TextAt("NORRFOOD EXPRESS   /   TRACKER "+Version.ToString(2),24,19,449,25,10,orange,true);
        state=TextAt("Starting tracker...",22,53,458,41,18,ForeColor,true);
        route=TextAt("",24,101,450,28,12,ForeColor);
        load=TextAt("",24,133,320,28,10,muted);
        speed=TextAt("",352,130,124,30,12,orange,true);
        TextAt("DASHBOARD",24,177,200,21,9,muted,true);
        TextAt("QUEUE",235,177,105,21,9,muted,true);
        TextAt("LIVE MAP",352,177,118,21,9,muted,true);
        network=TextAt("Checking...",24,201,208,27,10,ForeColor,true);
        queue=TextAt("-",235,201,108,27,10,ForeColor,true);
        map=TextAt("-",352,201,122,27,10,ForeColor,true);
        Preferences settings=new Preferences {automatic=true};
        try { if (File.Exists(Prefs)) settings=json.Deserialize<Preferences>(File.ReadAllText(Prefs))??settings; }
        catch { settings=new Preferences(); }
        TextAt("DISCORD RICH PRESENCE",24,249,440,23,9,orange,true);
        enabled=Toggle("Show game and driving status on my Discord profile",276,settings.discord);
        details=Toggle("Also show delivery route and cargo",306,settings.details && settings.discord);
        details.Enabled=enabled.Checked;
        rpc=TextAt("",25,342,440,25,10,muted);
        TextAt("SOFTWARE UPDATES",24,385,445,22,9,orange,true);
        automatic=Toggle("Check daily and download updates automatically",409,settings.automatic);
        updates=TextAt("Installation always asks first.",25,447,292,52,9,muted);
        check=ActionButton("Check now",329,441,145);
        check.Click+=async delegate {if (installer==null) await CheckRelease(); else Upgrade();};
        enabled.CheckedChanged+=SaveSettings;
        details.CheckedChanged+=SaveSettings;
        automatic.CheckedChanged+=SaveSettings;
        ActionButton("Dashboard",24,518,141).Click+=delegate {Process.Start(DashboardUrl);};
        ActionButton("Hide to tray",179,518,144).Click+=delegate {Hide();};
        ActionButton("Exit tracker",337,518,137).Click+=delegate {ExitTracker();};
        tray.Icon=Icon;tray.Text="NorrFood Express Tracker";
        tray.DoubleClick+=delegate {OpenWindow();};
        tray.ContextMenu=new ContextMenu();
        tray.ContextMenu.MenuItems.Add("Open tracker",delegate {OpenWindow();});
        tray.ContextMenu.MenuItems.Add("Exit tracker",delegate {ExitTracker();});
        tray.Visible=true;
        FormClosing+=(sender,e)=>{
            if (!quitting && e.CloseReason==CloseReason.UserClosing) {e.Cancel=true;Hide();return;}
            timer.Stop();discord.Dispose();stop.Set();
            if (watcher!=null && !watcher.HasExited) watcher.WaitForExit(3500);
            tray.Dispose();stop.Dispose();
        };
        Shown+=delegate { if (background) Hide(); StartWatcher();timer.Start(); };
        if (background) {WindowState=FormWindowState.Minimized;ShowInTaskbar=false;}
        timer.Tick+=delegate {Tick();};
    }

    void OpenWindow() { ShowInTaskbar=true;Show();WindowState=FormWindowState.Normal;Activate(); }
    void ExitTracker() {
        if (current!=null && current.game!="" && MessageBox.Show("Tracking will stop. Jobs completed while closed may be missed. Exit?",
            Text,MessageBoxButtons.YesNo)!=DialogResult.Yes) return;
        quitting=true;Close();
    }
    void SaveSettings(object sender,EventArgs e) {
        details.Enabled=enabled.Checked;
        if (!enabled.Checked) details.Checked=false;
        discord.Set(current,enabled.Checked,details.Checked);
        try {
            File.WriteAllText(Prefs,json.Serialize(new Preferences { discord=enabled.Checked,
                details=details.Checked,automatic=automatic.Checked }));
        } catch { MessageBox.Show("Preferences could not be saved. Check folder permissions.",Text); }
    }

    void StartWatcher() {
        restart=DateTime.UtcNow.AddSeconds(30);
        try {
            if (watcher!=null) watcher.Dispose();
            var start=new ProcessStartInfo {
                FileName=Path.Combine(Environment.SystemDirectory,@"WindowsPowerShell\v1.0\powershell.exe"),
                Arguments="-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File \""+
                    Path.Combine(Folder,"Watch.ps1")+"\" -DesktopId "+Process.GetCurrentProcess().Id,
                WorkingDirectory=Folder,UseShellExecute=false,CreateNoWindow=true,
                RedirectStandardOutput=true,StandardOutputEncoding=Encoding.UTF8
            };
            watcher=Process.Start(start);
            watcher.OutputDataReceived+=(sender,e)=>{
                if (e.Data==null || quitting || !IsHandleCreated) return;
                try { BeginInvoke(new Action(()=>Display(e.Data))); }
                catch (InvalidOperationException) {}
            };
            watcher.BeginOutputReadLine();
        } catch { watcher=null; }
    }
    void Display(string line) {
        try {
            var s=json.Deserialize<Snapshot>(line);
            if (s==null || s.status==null) return;
            current=s;lastFrame=DateTime.UtcNow;
            state.Text=String.IsNullOrEmpty(s.game)?s.status:s.game+"  /  "+s.status;
            route.Text=!String.IsNullOrEmpty(s.route)?s.route:s.game==""?"Start your game and accept the SDK prompt.":"No active delivery";
            load.Text=s.cargo;speed.Text=s.game==""?"":s.speed+" km/h";
            network.Text=s.connection;network.ForeColor=s.connection=="Connected"?Color.LightGreen:orange;
            queue.Text=s.queued+" pending";map.Text=s.map?"Enabled":s.game=="" || s.status=="Paused"?"Idle":"Not sharing";
            discord.Set(s,enabled.Checked,details.Checked);
        } catch (ArgumentException) {}
    }
    void Tick() {
        if (show.WaitOne(0)) OpenWindow();
        bool stopped=watcher==null || watcher.HasExited;
        if (stopped || (current!=null && (DateTime.UtcNow-lastFrame).TotalSeconds>12)) {
            current=null;discord.Set(null,enabled.Checked,false);
            state.Text="Tracker disconnected";route.Text="Check pairing, plugin and Windows PowerShell.";
            load.Text=speed.Text="";network.Text="Offline";network.ForeColor=orange;queue.Text=map.Text="-";
            if (stopped && DateTime.UtcNow>=restart) StartWatcher();
        }
        rpc.Text=enabled.Checked?discord.Status:"Off. Your activity stays off Discord.";
        if (automatic.Checked && !busy && installer==null && DateTime.UtcNow>=nextCheck) BeginCheck();
    }
    async void BeginCheck() { await CheckRelease(); }

    async Task CheckRelease() {
        if (busy) return;
        busy=true;check.Enabled=false;nextCheck=DateTime.UtcNow.AddDays(1);
        updates.Text="Checking for updates...";
        try {
            using (var client=new HttpClient(new HttpClientHandler {AllowAutoRedirect=false})) {
                client.Timeout=TimeSpan.FromSeconds(25);
                client.MaxResponseContentBufferSize=8388608;
                var release=json.Deserialize<Release>(await client.GetStringAsync(DashboardUrl+"tracker-release.json"));
                if (new Version(release.version)<=Version) {updates.Text="Your tracker is up to date.";return;}
                var bytes=await client.GetByteArrayAsync(DashboardUrl+"NorrFoodSetup.exe");
                if (!Verified(bytes,release.sha256)) throw new InvalidDataException();
                string path=Path.Combine(Path.GetTempPath(),"NorrFood-"+Guid.NewGuid().ToString("N")+".exe");
                File.WriteAllBytes(path,bytes);
                installer=path;checksum=release.sha256;
                updates.Text="Version "+release.version+" ready. Close your game to install.";
                check.Text="Install update";
                tray.ShowBalloonTip(5000,Text,"Update ready. Open the tracker to install.",ToolTipIcon.Info);
            }
        } catch { updates.Text="Check failed. Try again later."; }
        finally { busy=false;check.Enabled=true; }
    }
    string checksum;
    public static bool Verified(byte[] bytes,string checksum) {
        using (var sha=SHA256.Create())
            return String.Equals(BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-",""),checksum,StringComparison.OrdinalIgnoreCase);
    }
    void Upgrade() {
        if (current==null || current.queued>0 || current.game!="" || current.status!="Waiting for ETS2 or ATS") {
            MessageBox.Show("Close your game and let uploads finish first.",Text);return;
        }
        try {
            if (!Verified(File.ReadAllBytes(installer),checksum)) throw new InvalidDataException();
            Process.Start(new ProcessStartInfo(installer){UseShellExecute=true});
            quitting=true;Close();
        } catch { installer=null;check.Text="Check now";updates.Text="Download again to retry."; }
    }
}
