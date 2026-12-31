// The wall on Windows (Qixi Q0480), and the two small things around it that Node can't do there: starting without a window at sign-in, and forgetting the wall.
//
//   qixi-wall wall <policy>        starts an AI's program in an AppContainer of its own, with its three streams, and ends it with all it started
//   qixi-wall forget <name>...     takes such containers away again
//   qixi-wall behind <folder>      runs Qixi Connect without a window, as <folder>\behind.txt says
//   qixi-wall startup set|clear|show   Qixi Connect at sign-in, for this person only: Task Manager lists it under Startup apps
//
// It is compiled on the person's computer from this very text, by the C# compiler that is part of Windows (.NET Framework 4, C# 5: no newer words here), so
// nothing unsigned is downloaded. NOT YET TRIED ON WINDOWS: see `PASSED` in ../src/wall.ts.
//
// Read 2026-12-30 at learn.microsoft.com: "Implementing an AppContainer", "UpdateProcThreadAttribute", "Process Creation Flags", "Job Objects",
// "CreateWindowStationW", "Run and RunOnce Registry Keys".
using System;
using System.Collections;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Threading;
using Microsoft.Win32;

static class QixiWall
{
    const int Failed = 250;

    static int Main(string[] a)
    {
        try
        {
            if (a.Length == 2 && a[0] == "wall") return Wall(a[1]);
            if (a.Length >= 2 && a[0] == "forget") return Forget(a);
            if (a.Length == 2 && a[0] == "behind") return Behind(a[1]);
            if (a.Length == 2 && a[0] == "startup") return Startup(a[1]);
            throw new Exception("not a thing it can do");
        }
        catch (Exception e)
        {
            try { Console.Error.WriteLine("qixi-wall: " + e.Message); } catch (Exception) { }
            return Failed;
        }
    }

    // ---------------------------------------------------------------- what is asked for

    sealed class Policy
    {
        public string Name = "", Own = "", Cwd = "";
        public int Parent;
        public bool Lpac = true, Try;
        public readonly List<string> Read = new List<string>(), Write = new List<string>(), Programs = new List<string>(), Args = new List<string>(), Env = new List<string>(), Caps = new List<string>();

        /// <summary>Lines of a word and, in base64, what it is. An unknown word is an error: never a wall with less in it than was asked for.</summary>
        public static Policy From(string file)
        {
            Policy p = new Policy();
            string[] lines = File.ReadAllLines(file, Encoding.ASCII);
            File.Delete(file);
            foreach (string line in lines)
            {
                if (line.Length == 0) continue;
                int at = line.IndexOf(' ');
                if (at < 1) throw new Exception("a line of the policy can't be read");
                string v = new UTF8Encoding(false, true).GetString(Convert.FromBase64String(line.Substring(at + 1)));
                if (v.IndexOf('\0') >= 0) throw new Exception("a line of the policy can't be read");
                switch (line.Substring(0, at))
                {
                    case "name": p.Name = v; break;
                    case "own": p.Own = v; break;
                    case "cwd": p.Cwd = v; break;
                    case "parent": p.Parent = int.Parse(v); break;
                    case "read": p.Read.Add(v); break;
                    case "write": p.Write.Add(v); break;
                    case "program": p.Programs.Add(v); break;
                    case "arg": p.Args.Add(v); break;
                    case "env": p.Env.Add(v); break;
                    case "cap": p.Caps.Add(v); break;
                    // Only the trials' table of what works (test/windows-matrix.ts) asks for the weaker kind.
                    case "lpac": p.Lpac = v != "0"; break;
                    case "try": p.Try = true; break;
                    default: throw new Exception("a line of the policy can't be read");
                }
            }
            CheckName(p.Name);
            if (p.Own.Length == 0 || p.Cwd.Length == 0 || p.Programs.Count == 0 || p.Parent <= 0) throw new Exception("the policy isn't whole");
            return p;
        }
    }

    static void CheckName(string name)
    {
        if (!name.StartsWith("Qixi.Connect.", StringComparison.Ordinal) || name.Length > 60) throw new Exception("not one of Qixi Connect's names");
        foreach (char c in name) if (!(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '.' || c == '-')) throw new Exception("not one of Qixi Connect's names");
    }

    // ---------------------------------------------------------------- the wall

    static int Wall(string file)
    {
        Policy p = Policy.From(file);
        string own = Final(p.Own);
        if (Path.GetPathRoot(own).TrimEnd('\\').Length >= own.TrimEnd('\\').Length) throw new Exception("its own folder can't be a whole drive");
        string cmd = Final(Path.Combine(Environment.SystemDirectory, "cmd.exe"));
        List<string> programs = new List<string>(), places = new List<string>();
        foreach (string x in p.Programs)
        {
            string at = Final(x);
            // The one program of Windows' own: it tries the wall from inside before each run.
            if (!Within(own, at) && !(p.Try && Same(at, cmd))) throw new Exception("a program lies outside Qixi Connect's own folder");
            programs.Add(at);
        }
        foreach (string x in p.Read) places.Add(Inside(own, x));
        foreach (string x in p.Write) places.Add(Inside(own, x));
        string cwd = Inside(own, p.Cwd);

        IntPtr parent = OpenProcess(SYNCHRONIZE, false, p.Parent);
        if (parent == IntPtr.Zero) throw Bad("Qixi Connect is gone");

        IntPtr sid = Container(p.Name, true);
        SecurityIdentifier who = new SecurityIdentifier(sid);
        foreach (string x in programs) if (Within(own, x)) Give(x, who, FileSystemRights.ReadAndExecute, places);
        for (int i = 0; i < places.Count; i++) Give(places[i], who, i < p.Read.Count ? FileSystemRights.ReadAndExecute : FileSystemRights.Modify, places);

        string desktop = Desktop();
        IntPtr job = Job(programs.Count > 1 ? 8u : 1u);
        bool several = programs.Count > 1;
        if (several) Watch(job, programs);

        PROCESS_INFORMATION pi = Begin(p, programs[0], cwd, desktop, sid, several);
        try
        {
            if (!AssignProcessToJobObject(job, pi.hProcess)) throw Bad("the AI couldn't be bound to its bounds");
            Verify(pi.hProcess, job, who);
        }
        catch (Exception)
        {
            TerminateProcess(pi.hProcess, Failed);
            throw;
        }
        // Ends with Qixi Connect, however that ended: this program's end closes the job, and the job's end takes all in it with it.
        Thread watch = new Thread(delegate() { WaitForSingleObject(parent, INFINITE); TerminateJobObject(job, Failed); Environment.Exit(Failed); });
        watch.IsBackground = true;
        watch.Start();
        if (ResumeThread(pi.hThread) == 0xFFFFFFFF) { TerminateJobObject(job, Failed); throw Bad("the AI couldn't be started"); }
        CloseHandle(pi.hThread);
        if (several) Follow(pi, programs, job);
        WaitForSingleObject(pi.hProcess, INFINITE);
        uint code;
        if (!GetExitCodeProcess(pi.hProcess, out code)) code = Failed;
        TerminateJobObject(job, Failed);
        return unchecked((int)code);
    }

    static bool Same(string a, string b) { return string.Equals(a, b, StringComparison.OrdinalIgnoreCase); }
    static bool Within(string folder, string path) { return path.StartsWith(folder.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase); }
    static string Inside(string own, string path)
    {
        string at = Final(path);
        if (!Within(own, at)) throw new Exception("a place lies outside Qixi Connect's own folder");
        return at;
    }

    /// <summary>Where a file or folder really is, past every link.</summary>
    static string Final(string path)
    {
        IntPtr h = CreateFile(path, 0, 7, IntPtr.Zero, 3, FILE_FLAG_BACKUP_SEMANTICS, IntPtr.Zero);
        if (h == INVALID) throw Bad("something it needs isn't there (" + Path.GetFileName(path) + ")");
        try { return FinalOf(h); }
        finally { CloseHandle(h); }
    }
    static string FinalOf(IntPtr h)
    {
        StringBuilder b = new StringBuilder(33000);
        uint n = GetFinalPathNameByHandle(h, b, (uint)b.Capacity, 0);
        if (n == 0 || n >= b.Capacity) throw Bad("a place can't be found out");
        string s = b.ToString();
        if (s.StartsWith(@"\\?\UNC\", StringComparison.Ordinal)) return @"\\" + s.Substring(8);
        return s.StartsWith(@"\\?\", StringComparison.Ordinal) ? s.Substring(4) : s;
    }

    static IntPtr Container(string name, bool make)
    {
        IntPtr sid;
        int hr = make ? CreateAppContainerProfile(name, name, "Keeps an AI that Qixi Connect starts away from your files", IntPtr.Zero, 0, out sid) : Derive(name, out sid);
        if (make && hr == unchecked((int)0x800700B7)) hr = Derive(name, out sid);
        if (hr != 0 || sid == IntPtr.Zero) throw new Exception("this Windows made no container for the AI (" + hr.ToString("X8") + ")");
        return sid;
    }
    static int Derive(string name, out IntPtr sid) { return DeriveAppContainerSidFromAppContainerName(name, out sid); }

    /// <summary>
    /// Lets this container at one place inside Qixi Connect's own folder. Where that is so already nothing is touched: rights are handed down to what lies in a folder,
    /// and an AI may have put a link there. For the same reason such links are taken away first.
    /// </summary>
    static void Give(string path, SecurityIdentifier who, FileSystemRights rights, List<string> places)
    {
        bool folder = Directory.Exists(path);
        if (folder) NoLinksOut(path, places);
        FileSystemSecurity s = folder ? (FileSystemSecurity)Directory.GetAccessControl(path, AccessControlSections.Access) : File.GetAccessControl(path, AccessControlSections.Access);
        InheritanceFlags down = folder ? InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit : InheritanceFlags.None;
        FileSystemRights full = rights | FileSystemRights.Synchronize;
        int has = 0, right = 0;
        foreach (FileSystemAccessRule r in s.GetAccessRules(true, false, typeof(SecurityIdentifier)))
        {
            if (!r.IdentityReference.Equals(who)) continue;
            has++;
            if (r.AccessControlType == AccessControlType.Allow && r.FileSystemRights == full && r.InheritanceFlags == down && r.PropagationFlags == PropagationFlags.None) right++;
        }
        if (has == 1 && right == 1) return;
        s.PurgeAccessRules(who);
        s.AddAccessRule(new FileSystemAccessRule(who, full, down, PropagationFlags.None, AccessControlType.Allow));
        if (folder) Directory.SetAccessControl(path, (DirectorySecurity)s); else File.SetAccessControl(path, (FileSecurity)s);
    }

    static void NoLinksOut(string folder, List<string> places)
    {
        foreach (string x in Directory.GetFileSystemEntries(folder))
        {
            FileAttributes at = File.GetAttributes(x);
            bool dir = (at & FileAttributes.Directory) != 0;
            if ((at & FileAttributes.ReparsePoint) == 0) { if (dir) NoLinksOut(x, places); continue; }
            string to = null;
            try { to = Final(x); } catch (Exception) { }
            bool ours = false;
            foreach (string p in places) if (to != null && Same(p, to)) ours = true;
            if (ours) continue;
            // The link itself, never what it leads to.
            if (dir) Directory.Delete(x, false); else File.Delete(x);
        }
    }

    /// <summary>A desktop that nobody sees, on a window station (with its own clipboard) that isn't the person's.</summary>
    static string Desktop()
    {
        string sddl = "D:P(A;;GA;;;SY)(A;;GA;;;" + WindowsIdentity.GetCurrent().User.Value + ")(A;;GA;;;S-1-15-2-1)(A;;GA;;;S-1-15-2-2)S:(ML;;NW;;;LW)";
        SECURITY_ATTRIBUTES sa = new SECURITY_ATTRIBUTES();
        sa.nLength = Marshal.SizeOf(typeof(SECURITY_ATTRIBUTES));
        if (!ConvertStringSecurityDescriptorToSecurityDescriptor(sddl, 1, out sa.lpSecurityDescriptor, IntPtr.Zero)) throw Bad("no desktop of its own");
        // Without a name: only an administrator may give one. Windows names it by this sign-in.
        IntPtr station = CreateWindowStation(null, 0, WINSTA_ALL, ref sa);
        if (station == IntPtr.Zero) throw Bad("no desktop of its own");
        StringBuilder name = new StringBuilder(256);
        int need;
        if (!GetUserObjectInformation(station, 2, name, name.Capacity * 2, out need)) throw Bad("no desktop of its own");
        if (Same(name.ToString(), "WinSta0")) throw new Exception("no desktop of its own");
        if (!SetProcessWindowStation(station)) throw Bad("no desktop of its own");
        string desk = "qixi-" + Guid.NewGuid().ToString("N");
        if (CreateDesktop(desk, null, IntPtr.Zero, 0, DESKTOP_ALL, ref sa) == IntPtr.Zero) throw Bad("no desktop of its own");
        return name + "\\" + desk;
    }

    static IntPtr Job(uint most)
    {
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero) throw Bad("no bounds for the AI");
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION x = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
        // KILL_ON_JOB_CLOSE, DIE_ON_UNHANDLED_EXCEPTION, ACTIVE_PROCESS
        x.Basic.LimitFlags = 0x2000 | 0x400 | 0x8;
        x.Basic.ActiveProcessLimit = most;
        if (!SetInformationJobObject(job, 9, ref x, Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION)))) throw Bad("no bounds for the AI");
        // Others' windows, reading and writing the clipboard, system parameters, display settings, global atoms, other desktops, signing out.
        uint ui = 0xFF;
        if (!SetInformationJobObject(job, 4, ref ui, 4)) throw Bad("no bounds for the AI");
        return job;
    }

    static PROCESS_INFORMATION Begin(Policy p, string program, string cwd, string desktop, IntPtr sid, bool several)
    {
        List<IntPtr> caps = new List<IntPtr>();
        foreach (string c in p.Caps) caps.Add(Capability(c));
        int one = Marshal.SizeOf(typeof(SID_AND_ATTRIBUTES));
        IntPtr all = Marshal.AllocHGlobal(Math.Max(1, caps.Count) * one);
        for (int i = 0; i < caps.Count; i++)
        {
            SID_AND_ATTRIBUTES sa = new SID_AND_ATTRIBUTES();
            sa.Sid = caps[i];
            sa.Attributes = 4; // SE_GROUP_ENABLED
            Marshal.StructureToPtr(sa, new IntPtr(all.ToInt64() + i * one), false);
        }
        SECURITY_CAPABILITIES sc = new SECURITY_CAPABILITIES();
        sc.AppContainerSid = sid;
        sc.Capabilities = caps.Count > 0 ? all : IntPtr.Zero;
        sc.CapabilityCount = (uint)caps.Count;
        IntPtr scp = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(SECURITY_CAPABILITIES)));
        Marshal.StructureToPtr(sc, scp, false);

        // Its three streams, and no other handle of ours.
        IntPtr streams = Marshal.AllocHGlobal(3 * IntPtr.Size);
        IntPtr[] std = new IntPtr[3];
        for (int i = 0; i < 3; i++)
        {
            IntPtr h = GetStdHandle(-10 - i);
            if (h == IntPtr.Zero || h == INVALID || !DuplicateHandle(GetCurrentProcess(), h, GetCurrentProcess(), out std[i], 0, true, 2)) throw Bad("a stream is missing");
            Marshal.WriteIntPtr(streams, i * IntPtr.Size, std[i]);
        }

        int count = 5;
        IntPtr size = IntPtr.Zero;
        InitializeProcThreadAttributeList(IntPtr.Zero, count, 0, ref size);
        IntPtr list = Marshal.AllocHGlobal(size);
        if (!InitializeProcThreadAttributeList(list, count, 0, ref size)) throw Bad("the wall couldn't be described");
        Attribute(list, 0x20009, scp, Marshal.SizeOf(typeof(SECURITY_CAPABILITIES)));
        Attribute(list, 0x20002, streams, 3 * IntPtr.Size);
        // No old-style extension points, no fonts but the system's, no program part from another computer.
        IntPtr mitigations = Marshal.AllocHGlobal(8);
        Marshal.WriteInt64(mitigations, (1L << 32) | (1L << 48) | (1L << 52));
        Attribute(list, 0x20007, mitigations, 8);
        // The stricter kind of container: what Windows opens to every app stays shut, the person's registry above all.
        IntPtr strict = Marshal.AllocHGlobal(4);
        Marshal.WriteInt32(strict, p.Lpac ? 1 : 0);
        Attribute(list, 0x2000F, strict, 4);
        // It may start nothing at all, or (Codex, its helper) only what `Follow` lets through.
        IntPtr children = Marshal.AllocHGlobal(4);
        Marshal.WriteInt32(children, several ? 0 : 1);
        Attribute(list, 0x2000E, children, 4);

        STARTUPINFOEX si = new STARTUPINFOEX();
        si.Info.cb = Marshal.SizeOf(typeof(STARTUPINFOEX));
        si.Info.lpDesktop = desktop;
        si.Info.dwFlags = 0x100; // STARTF_USESTDHANDLES
        si.Info.hStdInput = std[0];
        si.Info.hStdOutput = std[1];
        si.Info.hStdError = std[2];
        si.List = list;
        StringBuilder line = new StringBuilder(Quoted(program));
        foreach (string a in p.Args) line.Append(' ').Append(p.Try ? a : Quoted(a));
        // SUSPENDED, DETACHED (no console), UNICODE_ENVIRONMENT, EXTENDED_STARTUPINFO, and for several programs DEBUG_PROCESS
        uint flags = 0x4 | 0x8 | 0x400 | 0x80000 | (several ? 0x1u : 0u);
        IntPtr env = Environ(p.Env, several);
        PROCESS_INFORMATION pi;
        bool ok = CreateProcess(program, line, IntPtr.Zero, IntPtr.Zero, true, flags, env, cwd, ref si, out pi);
        int error = Marshal.GetLastWin32Error();
        foreach (IntPtr h in std) CloseHandle(h);
        if (!ok) throw new Exception("the AI's program couldn't be started in its container: " + new Win32Exception(error).Message + " (" + error + ")");
        return pi;
    }

    static void Attribute(IntPtr list, int which, IntPtr value, int size)
    {
        if (!UpdateProcThreadAttribute(list, 0, new IntPtr(which), value, new IntPtr(size), IntPtr.Zero, IntPtr.Zero)) throw Bad("this Windows can't put up a part of the wall (" + which.ToString("X") + ")");
    }

    static IntPtr Capability(string name)
    {
        IntPtr sid;
        if (name.StartsWith("S-1-15-3-", StringComparison.Ordinal))
        {
            if (!ConvertStringSidToSid(name, out sid)) throw Bad("a right can't be named");
            return sid;
        }
        IntPtr groups, sids;
        uint g, n;
        if (!DeriveCapabilitySidsFromName(name, out groups, out g, out sids, out n) || n < 1) throw Bad("a right can't be named");
        return Marshal.ReadIntPtr(sids);
    }

    /// <summary>Only the named ones: Node adds some of the person's by itself (their name, their folder).</summary>
    static IntPtr Environ(List<string> names, bool debugged)
    {
        SortedDictionary<string, string> env = new SortedDictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (string n in names)
        {
            string v = Environment.GetEnvironmentVariable(n);
            if (v != null) env[n] = v;
        }
        if (debugged) env["_NO_DEBUG_HEAP"] = "1";
        StringBuilder b = new StringBuilder();
        foreach (KeyValuePair<string, string> e in env) b.Append(e.Key).Append('=').Append(e.Value).Append('\0');
        b.Append('\0');
        if (env.Count == 0) b.Append('\0');
        byte[] bytes = Encoding.Unicode.GetBytes(b.ToString());
        IntPtr at = Marshal.AllocHGlobal(bytes.Length);
        Marshal.Copy(bytes, 0, at, bytes.Length);
        return at;
    }

    /// <summary>One argument as programs read it back (learn.microsoft.com, "Parsing C command-line arguments").</summary>
    static string Quoted(string a)
    {
        if (a.Length > 0 && a.IndexOfAny(new char[] { ' ', '\t', '\n', '\v', '"' }) < 0) return a;
        StringBuilder b = new StringBuilder("\"");
        int slashes = 0;
        foreach (char c in a)
        {
            if (c == '\\') { slashes++; continue; }
            b.Append('\\', c == '"' ? slashes * 2 + 1 : slashes);
            slashes = 0;
            b.Append(c);
        }
        return b.Append('\\', slashes * 2).Append('"').ToString();
    }

    /// <summary>It hasn't run yet: whether it is in this container and in these bounds, as Windows says it, not as we asked for it.</summary>
    static void Verify(IntPtr process, IntPtr job, SecurityIdentifier who)
    {
        bool inside;
        if (!IsProcessInJob(process, job, out inside) || !inside) throw new Exception("the AI isn't in its bounds");
        IntPtr token;
        if (!OpenProcessToken(process, 8, out token)) throw Bad("the AI's rights can't be read");
        try
        {
            IntPtr b = Marshal.AllocHGlobal(256);
            int n;
            if (!GetTokenInformation(token, 29, b, 4, out n) || Marshal.ReadInt32(b) == 0) throw new Exception("the AI isn't in a container");
            if (!GetTokenInformation(token, 31, b, 256, out n) || Marshal.ReadIntPtr(b) == IntPtr.Zero || !new SecurityIdentifier(Marshal.ReadIntPtr(b)).Equals(who)) throw new Exception("the AI isn't in its own container");
            Marshal.FreeHGlobal(b);
        }
        finally { CloseHandle(token); }
    }

    // ---------------------------------------------------------------- an AI that comes in several programs

    static bool Allowed(string image, List<string> programs)
    {
        foreach (string p in programs) if (Same(p, image)) return true;
        // Windows starts it by itself for a program without a window that writes to a console.
        return Same(image, Path.Combine(Environment.SystemDirectory, "conhost.exe"));
    }

    /// <summary>Each new process stands still until this let it go on: one that isn't on the list is ended before its first step.</summary>
    static void Follow(PROCESS_INFORMATION first, List<string> programs, IntPtr job)
    {
        const uint CONTINUE = 0x00010002, NOT_HANDLED = 0x80010001;
        IntPtr e = Marshal.AllocHGlobal(512);
        Dictionary<int, bool> begun = new Dictionary<int, bool>();
        while (true)
        {
            if (!WaitForDebugEventEx(e, INFINITE)) { TerminateJobObject(job, Failed); throw Bad("what the AI starts can't be watched"); }
            int what = Marshal.ReadInt32(e, 0), pid = Marshal.ReadInt32(e, 4), tid = Marshal.ReadInt32(e, 8);
            uint go = CONTINUE;
            bool last = false;
            if (what == 3) // CREATE_PROCESS
            {
                IntPtr file = Marshal.ReadIntPtr(e, 16), process = Marshal.ReadIntPtr(e, 24);
                bool ok = false;
                try { ok = Allowed(file != IntPtr.Zero ? FinalOf(file) : ImageOf(process), programs); } catch (Exception) { }
                if (!ok) TerminateProcess(process, Failed);
                begun[pid] = false;
                if (file != IntPtr.Zero) CloseHandle(file);
            }
            else if (what == 6) // LOAD_DLL
            {
                IntPtr file = Marshal.ReadIntPtr(e, 16);
                if (file != IntPtr.Zero) CloseHandle(file);
            }
            else if (what == 1) // EXCEPTION: the first breakpoint of each is Windows' own greeting; the rest is the program's to deal with
            {
                bool greeted;
                if (Marshal.ReadInt32(e, 16) == unchecked((int)0x80000003) && begun.TryGetValue(pid, out greeted) && !greeted) begun[pid] = true;
                else go = NOT_HANDLED;
            }
            else if (what == 5) last = pid == first.dwProcessId; // EXIT_PROCESS
            ContinueDebugEvent(pid, tid, go);
            if (last) { Marshal.FreeHGlobal(e); return; }
        }
    }

    /// <summary>The second line: whatever comes into the job and isn't on the list ends all of it.</summary>
    static void Watch(IntPtr job, List<string> programs)
    {
        IntPtr port = CreateIoCompletionPort(INVALID, IntPtr.Zero, IntPtr.Zero, 1);
        if (port == IntPtr.Zero) throw Bad("what the AI starts can't be watched");
        JOBOBJECT_ASSOCIATE_COMPLETION_PORT x = new JOBOBJECT_ASSOCIATE_COMPLETION_PORT();
        x.Key = new IntPtr(1);
        x.Port = port;
        if (!SetInformationJobObject(job, 7, ref x, Marshal.SizeOf(typeof(JOBOBJECT_ASSOCIATE_COMPLETION_PORT)))) throw Bad("what the AI starts can't be watched");
        Thread t = new Thread(delegate()
        {
            uint what;
            IntPtr key, pid;
            while (GetQueuedCompletionStatus(port, out what, out key, out pid, INFINITE))
            {
                if (what != 6) continue; // NEW_PROCESS
                IntPtr h = OpenProcess(0x1000, false, pid.ToInt32());
                if (h == IntPtr.Zero) continue; // gone already
                bool ok = false, ended = false;
                try { ok = Allowed(Final(ImageOf(h)), programs); }
                catch (Exception) { ended = WaitForSingleObject(h, 0) == 0; }
                uint code;
                if (!ok && !ended && GetExitCodeProcess(h, out code) && code == 259) TerminateJobObject(job, Failed);
                CloseHandle(h);
            }
            TerminateJobObject(job, Failed);
        });
        t.IsBackground = true;
        t.Start();
    }

    static string ImageOf(IntPtr process)
    {
        StringBuilder b = new StringBuilder(33000);
        int n = b.Capacity;
        if (!QueryFullProcessImageName(process, 0, b, ref n)) throw Bad("a program can't be named");
        return b.ToString();
    }

    static int Forget(string[] a)
    {
        int bad = 0;
        for (int i = 1; i < a.Length; i++)
        {
            CheckName(a[i]);
            int hr = DeleteAppContainerProfile(a[i]);
            if (hr != 0 && hr != unchecked((int)0x80070002)) bad++;
        }
        return bad == 0 ? 0 : 1;
    }

    // ---------------------------------------------------------------- without a window, and at sign-in

    /// <summary>behind.txt: the program, its arguments, one a line. Started again ten seconds after it failed; not after it ended well.</summary>
    static int Behind(string folder)
    {
        string own = Path.GetFullPath(folder);
        string[] lines = File.ReadAllLines(Path.Combine(own, "behind.txt"), new UTF8Encoding(false, true));
        if (lines.Length < 2) throw new Exception("behind.txt isn't whole");
        StringBuilder args = new StringBuilder();
        for (int i = 1; i < lines.Length; i++) if (lines[i].Length > 0) args.Append(args.Length > 0 ? " " : "").Append(Quoted(lines[i]));
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION x = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
        x.Basic.LimitFlags = 0x2000;
        if (job == IntPtr.Zero || !SetInformationJobObject(job, 9, ref x, Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION)))) throw Bad("no bounds");
        string log = Path.Combine(own, "log.txt");
        while (true)
        {
            FileInfo f = new FileInfo(log);
            if (f.Exists && f.Length > 1000000) { File.Delete(log + ".old"); File.Move(log, log + ".old"); }
            int code;
            using (StreamWriter w = new StreamWriter(new FileStream(log, FileMode.Append, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete), new UTF8Encoding(false)))
            using (Process p = new Process())
            {
                w.AutoFlush = true;
                p.StartInfo = new ProcessStartInfo(lines[0], args.ToString());
                p.StartInfo.UseShellExecute = false;
                p.StartInfo.CreateNoWindow = true;
                p.StartInfo.WorkingDirectory = own;
                p.StartInfo.RedirectStandardInput = p.StartInfo.RedirectStandardOutput = p.StartInfo.RedirectStandardError = true;
                p.StartInfo.StandardOutputEncoding = p.StartInfo.StandardErrorEncoding = new UTF8Encoding(false);
                DataReceivedEventHandler keep = delegate(object o, DataReceivedEventArgs d) { if (d.Data != null) lock (w) w.WriteLine(d.Data); };
                p.OutputDataReceived += keep;
                p.ErrorDataReceived += keep;
                p.Start();
                if (!AssignProcessToJobObject(job, p.Handle)) { p.Kill(); throw Bad("no bounds"); }
                p.StandardInput.Close();
                p.BeginOutputReadLine();
                p.BeginErrorReadLine();
                p.WaitForExit();
                code = p.ExitCode;
            }
            if (code == 0) return 0;
            Thread.Sleep(10000);
            if (!File.Exists(Path.Combine(own, "behind.txt"))) return 0; // It was told meanwhile not to go on ("qixi-connect stop").
        }
    }

    const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run", RunName = "Qixi Connect";
    static int Startup(string what)
    {
        string me = Process.GetCurrentProcess().MainModule.FileName;
        string line = "\"" + me + "\" behind \"" + Path.GetDirectoryName(me) + "\"";
        if (what == "set")
        {
            if (line.Length > 260) throw new Exception("the folder's name is too long for Windows' list of what starts at sign-in");
            using (RegistryKey k = Registry.CurrentUser.CreateSubKey(RunKey)) k.SetValue(RunName, line, RegistryValueKind.String);
            return 0;
        }
        using (RegistryKey k = Registry.CurrentUser.OpenSubKey(RunKey, what == "clear"))
        {
            string now = k == null ? null : k.GetValue(RunName) as string;
            if (what == "clear") { if (now != null) k.DeleteValue(RunName, false); return 0; }
            if (what != "show") throw new Exception("not a thing it can do");
            Console.Out.WriteLine(now == null ? "no" : Same(now, line) ? "yes" : "other");
            return 0;
        }
    }

    // ---------------------------------------------------------------- Windows' own names

    static Exception Bad(string what)
    {
        int e = Marshal.GetLastWin32Error();
        return new Exception(e == 0 ? what : what + ": " + new Win32Exception(e).Message + " (" + e + ")");
    }

    static readonly IntPtr INVALID = new IntPtr(-1);
    const uint INFINITE = 0xFFFFFFFF, SYNCHRONIZE = 0x00100000, FILE_FLAG_BACKUP_SEMANTICS = 0x02000000, WINSTA_ALL = 0x000F037F, DESKTOP_ALL = 0x000F01FF;

    [StructLayout(LayoutKind.Sequential)] struct SECURITY_ATTRIBUTES { public int nLength; public IntPtr lpSecurityDescriptor; public int bInheritHandle; }
    [StructLayout(LayoutKind.Sequential)] struct SID_AND_ATTRIBUTES { public IntPtr Sid; public uint Attributes; }
    [StructLayout(LayoutKind.Sequential)] struct SECURITY_CAPABILITIES { public IntPtr AppContainerSid; public IntPtr Capabilities; public uint CapabilityCount; public uint Reserved; }
    [StructLayout(LayoutKind.Sequential)] struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO
    {
        public int cb;
        public string lpReserved, lpDesktop, lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2;
        public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct STARTUPINFOEX { public STARTUPINFO Info; public IntPtr List; }
    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION Basic;
        public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }
    [StructLayout(LayoutKind.Sequential)] struct JOBOBJECT_ASSOCIATE_COMPLETION_PORT { public IntPtr Key, Port; }

    [DllImport("userenv.dll", CharSet = CharSet.Unicode)] static extern int CreateAppContainerProfile(string name, string display, string description, IntPtr capabilities, uint count, out IntPtr sid);
    [DllImport("userenv.dll", CharSet = CharSet.Unicode)] static extern int DeriveAppContainerSidFromAppContainerName(string name, out IntPtr sid);
    [DllImport("userenv.dll", CharSet = CharSet.Unicode)] static extern int DeleteAppContainerProfile(string name);
    [DllImport("kernelbase.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool DeriveCapabilitySidsFromName(string name, out IntPtr groups, out uint groupCount, out IntPtr sids, out uint count);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool ConvertStringSidToSid(string text, out IntPtr sid);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool ConvertStringSecurityDescriptorToSecurityDescriptor(string text, uint revision, out IntPtr descriptor, IntPtr size);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetTokenInformation(IntPtr token, int what, IntPtr buffer, int size, out int needed);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateWindowStation(string name, uint flags, uint access, ref SECURITY_ATTRIBUTES sa);
    [DllImport("user32.dll", SetLastError = true)] static extern bool SetProcessWindowStation(IntPtr station);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateDesktop(string name, string device, IntPtr mode, uint flags, uint access, ref SECURITY_ATTRIBUTES sa);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool GetUserObjectInformation(IntPtr what, int which, StringBuilder text, int size, out int needed);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateFile(string name, uint access, uint share, IntPtr sa, uint how, uint flags, IntPtr template);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern uint GetFinalPathNameByHandle(IntPtr file, StringBuilder path, uint size, uint flags);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder name, ref int size);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateJobObject(IntPtr sa, string name);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int what, ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION info, int size);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int what, ref JOBOBJECT_ASSOCIATE_COMPLETION_PORT info, int size);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int what, ref uint info, int size);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool inside);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateJobObject(IntPtr job, uint code);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateProcess(IntPtr process, uint code);
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateIoCompletionPort(IntPtr file, IntPtr port, IntPtr key, uint threads);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetQueuedCompletionStatus(IntPtr port, out uint bytes, out IntPtr key, out IntPtr overlapped, uint ms);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr which, IntPtr value, IntPtr size, IntPtr previous, IntPtr returned);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcess(string program, StringBuilder line, IntPtr processSa, IntPtr threadSa, bool inherit, uint flags, IntPtr env, string cwd, ref STARTUPINFOEX si, out PROCESS_INFORMATION pi);
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr GetStdHandle(int which);
    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool DuplicateHandle(IntPtr fromProcess, IntPtr handle, IntPtr toProcess, out IntPtr copy, uint access, bool inherit, uint options);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", SetLastError = true)] static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError = true)] static extern uint WaitForSingleObject(IntPtr handle, uint ms);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool WaitForDebugEventEx(IntPtr e, uint ms);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool ContinueDebugEvent(int pid, int tid, uint how);
}
