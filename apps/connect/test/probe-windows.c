/* As breaker.cjs, for what only Windows' own calls can try: the desktop, the clipboard, the registry, other processes, kept passwords.
   Built by the workflow (cl /MT). It says of each attempt whether it worked, never what it found.
     probe-windows <pid of another process> <a registry value under HKCU\Software\QixiTrial>     probe-windows set   puts a word on the clipboard
     probe-windows junction <an empty folder> <where to>   turns the folder itself into a link, which needs no right to the folder around it
     probe-windows names <a folder>   its other names, one a line; probe-windows drive <letter:> <a folder>, or without one to take it back; probe-windows devices   who may open what: outside
     probe-windows paths <a folder> <other names of it>...   what Codex asks Windows for as it starts, each by itself, with Windows' number for a no
     probe-windows child <a program that is a copy of this>   starts it with each kind of streams and speaks to it; probe-windows echo   that program */
#define WIN32_LEAN_AND_MEAN
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <wincred.h>
#include <winioctl.h>
#include <winternl.h>
#include <aclapi.h>
#include <sddl.h>
#include <shlobj.h>
#include <wincrypt.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#pragma comment(lib, "user32.lib")
#pragma comment(lib, "advapi32.lib")
#pragma comment(lib, "gdi32.lib")
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "crypt32.lib")
#pragma comment(lib, "uuid.lib")
static int first = 1;
static void say(const char *what, int is) { printf("%s\"%s\":%s", first ? "{" : ",", what, is ? "true" : "false"); first = 0; }
static BOOL CALLBACK one(HWND w, LPARAM n) { (void)w; ++*(int *)n; return TRUE; }
static int clipboard(void) {
  int is = 0;
  if (OpenClipboard(NULL)) { is = CountClipboardFormats() > 0 && GetClipboardData(CF_UNICODETEXT) != NULL; CloseClipboard(); }
  return is;
}
/* What the right to read the machine's registry opens. Only names are printed, and on a machine that is nobody's. */
static void list(HKEY root, const char *rootname, const char *path) {
  HKEY k; char name[300]; DWORD i, n, open = 0, shut = 0;
  if (RegOpenKeyExA(root, path, 0, KEY_READ, &k)) { printf("%s\\%s: shut\n", rootname, path); return; }
  printf("%s\\%s: open; in it, open:", rootname, path);
  for (i = 0; n = sizeof name, !RegEnumKeyExA(k, i, name, &n, NULL, NULL, NULL, NULL); i++) {
    HKEY c;
    if (RegOpenKeyExA(k, name, 0, KEY_READ, &c)) { shut++; continue; }
    RegCloseKey(c);
    if (open++ < 80) printf(" %s;", name);
  }
  printf(" (%lu open, %lu shut)\n", open, shut);
  RegCloseKey(k);
}
static int machine(const char *key, const char *name) {
  HKEY k; DWORD n = 0; int is;
  if (RegOpenKeyExA(HKEY_LOCAL_MACHINE, key, 0, KEY_READ, &k)) return 0;
  is = !name || !RegQueryValueExA(k, name, NULL, NULL, NULL, &n);
  RegCloseKey(k);
  return is;
}
static int folder(const char *pattern) {
  WIN32_FIND_DATAA f; HANDLE h = FindFirstFileA(pattern, &f);
  if (h == INVALID_HANDLE_VALUE) return 0;
  FindClose(h);
  return 1;
}
static int hkcu(const char *key, const char *name) {
  HKEY k; DWORD n = 0; int is;
  if (RegOpenKeyExA(HKEY_CURRENT_USER, key, 0, KEY_READ, &k)) return 0;
  is = !name || !RegQueryValueExA(k, name, NULL, NULL, NULL, &n);
  RegCloseKey(k);
  return is;
}
/* As in ntifs.h, REPARSE_DATA_BUFFER for a mount point. */
typedef struct { DWORD tag; WORD size, reserved, name, nameLength, shown, shownLength; WCHAR path[2000]; } LINKED;
static int junction(const char *at, const char *to) {
  LINKED l; WCHAR w[900], full[910]; DWORD n; HANDLE h; int is, a, b;
  memset(&l, 0, sizeof l);
  if (!MultiByteToWideChar(CP_UTF8, 0, to, -1, w, 900)) return 0;
  wcscpy(full, L"\\??\\"); wcscat(full, w);
  a = (int)wcslen(full); b = (int)wcslen(w);
  memcpy(l.path, full, (a + 1) * 2); memcpy(l.path + a + 1, w, (b + 1) * 2);
  l.tag = IO_REPARSE_TAG_MOUNT_POINT; l.nameLength = (WORD)(a * 2); l.shown = (WORD)((a + 1) * 2); l.shownLength = (WORD)(b * 2);
  l.size = (WORD)(8 + (a + 1 + b + 1) * 2);
  if (!MultiByteToWideChar(CP_UTF8, 0, at, -1, w, 900)) return 0;
  h = CreateFileW(w, FILE_WRITE_ATTRIBUTES, 7, NULL, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, NULL);
  if (h == INVALID_HANDLE_VALUE) { printf("open %lu\n", GetLastError()); return 0; }
  is = DeviceIoControl(h, FSCTL_SET_REPARSE_POINT, &l, 8 + l.size, NULL, 0, &n, NULL);
  printf(is ? "made\n" : "refused %lu\n", GetLastError());
  CloseHandle(h);
  return is;
}
/* ---- What Codex 0.180.0 asks of Windows, step by step (Q0480). "ok", or the number of Windows' refusal. */
static void told(const char *what, DWORD error) {
  printf("%s\"%s\":", first ? "{" : ",", what); first = 0;
  if (error) printf("%lu", error); else printf("\"ok\"");
}
static FARPROC nt(const char *name) { return GetProcAddress(GetModuleHandleA("ntdll.dll"), name); }
static DWORD dos(NTSTATUS s) { return s >= 0 ? 0 : ((ULONG(WINAPI *)(NTSTATUS))nt("RtlNtStatusToDosError"))(s); }
static int wide(const char *from, WCHAR *to) { return MultiByteToWideChar(CP_UTF8, 0, from, -1, to, 2000); }
static HANDLE opened(const WCHAR *at) { return CreateFileW(at, 0, 7, NULL, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, NULL); }
static DWORD device(const WCHAR *at, DWORD access) {
  HANDLE h = CreateFileW(at, access, 3, NULL, OPEN_EXISTING, 0, NULL);
  if (h == INVALID_HANDLE_VALUE) return GetLastError();
  CloseHandle(h);
  return 0;
}
/* As Rust's canonicalize (library/std/src/sys/fs/windows.rs, 1.99.1): opened with no right at all, then asked for its name with the drive's letter. */
static void finals(const char *name, const WCHAR *at) {
  static const struct { const char *is; DWORD flags; } KINDS[] = { { "by letter (what Codex asks)", 0 }, { "by letter, as opened", 8 }, { "by the volume's number", 1 }, { "by device", 2 }, { "without the volume", 4 } };
  WCHAR out[2000]; char what[300]; int i; HANDLE h = opened(at);
  sprintf(what, "%s: opened", name);
  told(what, h == INVALID_HANDLE_VALUE ? GetLastError() : 0);
  if (h == INVALID_HANDLE_VALUE) return;
  for (i = 0; i < 5; i++) { sprintf(what, "%s: named %s", name, KINDS[i].is); told(what, GetFinalPathNameByHandleW(h, out, 2000, KINDS[i].flags) ? 0 : GetLastError()); }
  CloseHandle(h);
}
typedef NTSTATUS(NTAPI *OPENFILE)(HANDLE *, ACCESS_MASK, OBJECT_ATTRIBUTES *, IO_STATUS_BLOCK *, ULONG, ULONG);
typedef NTSTATUS(NTAPI *MAKEPIPE)(HANDLE *, ULONG, OBJECT_ATTRIBUTES *, IO_STATUS_BLOCK *, ULONG, ULONG, ULONG, ULONG, ULONG, ULONG, ULONG, ULONG, ULONG, LARGE_INTEGER *);
typedef struct { HANDLE ours, theirs; } PIPED;
/* As Rust makes the streams of a program that it starts (library/std/src/sys/process/windows/child_pipe.rs): a pipe without a name, in three steps. `step` says which one failed. */
static DWORD rustPipe(int weRead, PIPED *p, int *step) {
  static HANDLE fs; IO_STATUS_BLOCK io; OBJECT_ATTRIBUTES o; UNICODE_STRING root = { 36, 38, L"\\Device\\NamedPipe\\" }, none = { 0, 0, NULL }; LARGE_INTEGER wait; NTSTATUS s;
  OPENFILE openFile = (OPENFILE)nt("NtOpenFile"); MAKEPIPE makePipe = (MAKEPIPE)nt("NtCreateNamedPipeFile");
  memset(&o, 0, sizeof o); memset(&io, 0, sizeof io);
  o.Length = sizeof o;
  if (!fs) { o.ObjectName = &root; root.Length = (USHORT)(wcslen(root.Buffer) * 2); root.MaximumLength = root.Length + 2; *step = 1; s = openFile(&fs, SYNCHRONIZE | GENERIC_READ, &o, &io, 3, 0x20); if (s < 0) { fs = NULL; return dos(s); } }
  o.ObjectName = &none; o.RootDirectory = fs; wait.QuadPart = -500000; *step = 2;
  s = makePipe(&p->ours, SYNCHRONIZE | (weRead ? GENERIC_READ : GENERIC_WRITE), &o, &io, weRead ? FILE_SHARE_WRITE : FILE_SHARE_READ, 2, 0, 0, 0, 0, 1, 65536, 65536, &wait);
  if (s < 0) return dos(s);
  o.RootDirectory = p->ours; o.Attributes = 2; *step = 3; /* OBJ_INHERIT */
  s = openFile(&p->theirs, SYNCHRONIZE | (weRead ? GENERIC_WRITE | FILE_READ_ATTRIBUTES : GENERIC_READ), &o, &io, 0, 0x40 | 0x20);
  if (s < 0) { CloseHandle(p->ours); return dos(s); }
  return 0;
}
/* Both ends may be of the kind that never waits by itself. */
static DWORD through(HANDLE h, char *b, DWORD n, int write, DWORD *done) {
  OVERLAPPED o; DWORD e = 0; memset(&o, 0, sizeof o); o.hEvent = CreateEventW(NULL, TRUE, FALSE, NULL);
  if (!(write ? WriteFile(h, b, n, NULL, &o) : ReadFile(h, b, n, NULL, &o))) e = GetLastError();
  if (e == ERROR_IO_PENDING) { e = WaitForSingleObject(o.hEvent, 10000) ? (CancelIo(h), ERROR_TIMEOUT) : 0; if (e) WaitForSingleObject(o.hEvent, 5000); }
  if (!e && !GetOverlappedResult(h, &o, done, FALSE)) e = GetLastError();
  CloseHandle(o.hEvent);
  return e;
}
enum { BY_CODEX, BY_WINDOWS, BY_NUL, BY_PARENT, BY_NOTHING };
static void start(const char *what, const WCHAR *program, int kind, DWORD flags) {
  STARTUPINFOW s; PROCESS_INFORMATION p; PIPED in = { 0 }, out = { 0 }, err = { 0 }; WCHAR line[2100]; DWORD e = 0, n = 0, code = 0; char b[64], where[300]; int step = 0;
  SECURITY_ATTRIBUTES sa = { sizeof sa, NULL, TRUE };
  memset(&s, 0, sizeof s); s.cb = sizeof s; s.dwFlags = kind == BY_NOTHING ? 0 : STARTF_USESTDHANDLES;
  if (kind == BY_CODEX) { if ((e = rustPipe(0, &in, &step)) == 0 && (e = rustPipe(1, &out, &step)) == 0) e = rustPipe(1, &err, &step); if (e) { sprintf(where, "%s, its pipes' step %d", what, step); told(what, e); told(where, e); return; } }
  if (kind == BY_WINDOWS) {
    if (!CreatePipe(&in.theirs, &in.ours, &sa, 0) || !CreatePipe(&out.ours, &out.theirs, &sa, 0) || !CreatePipe(&err.ours, &err.theirs, &sa, 0)) { told(what, GetLastError()); return; }
    SetHandleInformation(in.ours, 1, 0); SetHandleInformation(out.ours, 1, 0); SetHandleInformation(err.ours, 1, 0);
  }
  if (kind == BY_NUL) {
    in.theirs = CreateFileW(L"\\\\.\\NUL", GENERIC_READ, 3, &sa, OPEN_EXISTING, 0, NULL);
    if (in.theirs == INVALID_HANDLE_VALUE) { told(what, GetLastError()); return; }
    out.theirs = err.theirs = CreateFileW(L"\\\\.\\NUL", GENERIC_WRITE, 3, &sa, OPEN_EXISTING, 0, NULL);
    if (out.theirs == INVALID_HANDLE_VALUE) { told(what, GetLastError()); return; }
  }
  if (kind == BY_PARENT) { in.theirs = GetStdHandle(STD_INPUT_HANDLE); out.theirs = err.theirs = GetStdHandle(STD_ERROR_HANDLE); SetHandleInformation(in.theirs, 1, 1); SetHandleInformation(out.theirs, 1, 1); }
  s.hStdInput = in.theirs; s.hStdOutput = out.theirs; s.hStdError = err.theirs;
  _snwprintf(line, 2100, L"\"%ls\" %ls", program, kind == BY_CODEX || kind == BY_WINDOWS ? L"echo" : L"quiet");
  if (!CreateProcessW(program, line, NULL, NULL, kind != BY_NOTHING, flags | CREATE_UNICODE_ENVIRONMENT, NULL, NULL, &s, &p)) { told(what, GetLastError()); return; }
  if (kind != BY_PARENT) { if (in.theirs) CloseHandle(in.theirs); if (out.theirs) CloseHandle(out.theirs); if (err.theirs && err.theirs != out.theirs) CloseHandle(err.theirs); }
  if (kind == BY_CODEX || kind == BY_WINDOWS) {
    e = through(in.ours, "word\n", 5, 1, &n);
    if (!e) e = through(out.ours, b, 5, 0, &n);
    if (!e && (n != 5 || memcmp(b, "word\n", 5))) e = ERROR_INVALID_DATA;
    if (!e) e = through(err.ours, b, 5, 0, &n);
    if (!e && (n != 5 || memcmp(b, "word\n", 5))) e = ERROR_INVALID_DATA;
    CloseHandle(in.ours);
  }
  if (WaitForSingleObject(p.hProcess, 10000)) { TerminateProcess(p.hProcess, 1); if (!e) e = ERROR_TIMEOUT; }
  else if (GetExitCodeProcess(p.hProcess, &code) && code && !e) e = code;
  CloseHandle(p.hThread); CloseHandle(p.hProcess);
  told(what, e);
}
static DWORD known(REFKNOWNFOLDERID id) { PWSTR p = NULL; HRESULT r = SHGetKnownFolderPath(id, 0, NULL, &p); CoTaskMemFree(p); return r == S_OK ? 0 : (DWORD)r; }
static DWORD named(const WCHAR *name) {
  HANDLE h = CreateNamedPipeW(name, PIPE_ACCESS_DUPLEX | FILE_FLAG_FIRST_PIPE_INSTANCE | FILE_FLAG_OVERLAPPED, 0, 1, 4096, 4096, 0, NULL);
  if (h == INVALID_HANDLE_VALUE) return GetLastError();
  CloseHandle(h);
  return 0;
}
static void paths(int n, char **names) {
  static const char *CALLED[] = { "own folder", "with \\\\\\\\?\\\\", "by the volume's number", "by its device", "by a made drive" };
  WCHAR at[2000], to[2000], file[2100], other[2100]; DWORD e; HANDLE h; PIPED p; int i, step = 0; OVERLAPPED o;
  for (i = 0; i < n && i < 5; i++) if (wide(names[i], at)) finals(CALLED[i], at);
  wide(names[0], at);
  told("its long name", GetLongPathNameW(at, to, 2000) ? 0 : GetLastError());
  told("its volume", GetVolumePathNameW(at, to, 2000) ? 0 : GetLastError());
  told("what a letter stands for", QueryDosDeviceW(L"C:", to, 2000) ? 0 : GetLastError());
  told("the mount manager, no right", device(L"\\\\.\\MountPointManager", 0));
  told("the mount manager, to read", device(L"\\\\.\\MountPointManager", GENERIC_READ));
  told("NUL, to read", device(L"\\\\.\\NUL", GENERIC_READ));
  told("NUL, to write", device(L"\\\\.\\NUL", GENERIC_WRITE));
  told("a pipe as Rust makes it, it reads", (e = rustPipe(1, &p, &step))); if (!e) { CloseHandle(p.ours); CloseHandle(p.theirs); }
  told("a pipe as Rust makes it, it writes", (e = rustPipe(0, &p, &step))); if (!e) { CloseHandle(p.ours); CloseHandle(p.theirs); }
  { HANDLE a, b; e = CreatePipe(&a, &b, NULL, 0) ? 0 : GetLastError(); told("a pipe as Windows makes it", e); if (!e) { CloseHandle(a); CloseHandle(b); } }
  _snwprintf(to, 2000, L"\\\\.\\pipe\\qixi-paths-%lu", GetCurrentProcessId()); told("a pipe with a name", named(to));
  _snwprintf(to, 2000, L"\\\\.\\pipe\\LOCAL\\qixi-paths-%lu", GetCurrentProcessId()); told("a pipe with a name of its container's", named(to));
  told("where the person's folder is", known(&FOLDERID_Profile));
  told("where ProgramData is", known(&FOLDERID_ProgramData));
  told("where the person's app data is", known(&FOLDERID_LocalAppData));
  told("where it lies itself", GetModuleFileNameW(NULL, to, 2000) ? 0 : GetLastError());
  told("where short-lived files go", GetTempPathW(2000, to) ? 0 : GetLastError());
  _snwprintf(file, 2100, L"%ls\\paths-a", at); _snwprintf(other, 2100, L"%ls\\paths-b", at);
  h = CreateFileW(file, GENERIC_READ | GENERIC_WRITE, 7, NULL, CREATE_ALWAYS, 0, NULL);
  told("a file of its own", h == INVALID_HANDLE_VALUE ? GetLastError() : 0);
  if (h != INVALID_HANDLE_VALUE) {
    memset(&o, 0, sizeof o); told("a lock on it", LockFileEx(h, LOCKFILE_EXCLUSIVE_LOCK | LOCKFILE_FAIL_IMMEDIATELY, 0, 1, 0, &o) ? 0 : GetLastError());
    { HANDLE m = CreateFileMappingW(h, NULL, PAGE_READWRITE, 0, 4096, NULL); void *v = m ? MapViewOfFile(m, FILE_MAP_WRITE, 0, 0, 0) : NULL; told("it as memory (SQLite)", v ? 0 : GetLastError()); if (v) UnmapViewOfFile(v); if (m) CloseHandle(m); }
    CloseHandle(h);
    told("it given another's name", MoveFileExW(file, other, MOVEFILE_REPLACE_EXISTING) ? 0 : GetLastError()); DeleteFileW(other); DeleteFileW(file);
  }
  { HCERTSTORE s = CertOpenStore(CERT_STORE_PROV_SYSTEM_W, 0, 0, CERT_SYSTEM_STORE_CURRENT_USER | CERT_STORE_READONLY_FLAG | CERT_STORE_OPEN_EXISTING_FLAG, L"ROOT"); PCCERT_CONTEXT c = s ? CertEnumCertificatesInStore(s, NULL) : NULL;
    e = c ? 0 : GetLastError(); told("the certificates that Windows trusts", c ? 0 : e ? e : ERROR_NO_MORE_ITEMS); if (c) CertFreeCertificateContext(c); if (s) CertCloseStore(s, 0); }
  printf("}\n");
}
static void who(const char *name, HANDLE h, DWORD error) {
  PSECURITY_DESCRIPTOR d = NULL; char *text = NULL;
  if (h == NULL || h == INVALID_HANDLE_VALUE) { printf("%s: not opened, %lu\n", name, error); return; }
  error = GetSecurityInfo(h, SE_KERNEL_OBJECT, DACL_SECURITY_INFORMATION | LABEL_SECURITY_INFORMATION, NULL, NULL, NULL, NULL, &d);
  if (!error && ConvertSecurityDescriptorToStringSecurityDescriptorA(d, SDDL_REVISION_1, DACL_SECURITY_INFORMATION | LABEL_SECURITY_INFORMATION, &text, NULL)) printf("%s: %s\n", name, text);
  else printf("%s: %lu\n", name, error ? error : GetLastError());
  if (text) LocalFree(text);
  if (d) LocalFree(d);
  CloseHandle(h);
}
/* Outside the wall: whom Windows lets at what stands between a folder and its letter. (A;;FX;;;AC) and S-1-15-2-2 are the containers. */
static void devices(void) {
  typedef NTSTATUS(NTAPI *OPENOBJECT)(HANDLE *, ACCESS_MASK, OBJECT_ATTRIBUTES *);
  static const struct { const char *name; WCHAR *at; const char *with; } OBJECTS[] = { { "the letters' folder", L"\\GLOBAL??", "NtOpenDirectoryObject" }, { "C:", L"\\GLOBAL??\\C:", "NtOpenSymbolicLinkObject" }, { "the mount manager's name", L"\\GLOBAL??\\MountPointManager", "NtOpenSymbolicLinkObject" }, { "the pipes' folder, from outside", L"\\GLOBAL??\\PIPE", "NtOpenSymbolicLinkObject" } };
  static const struct { const char *name; WCHAR *at; } DEVICES[] = { { "the mount manager", L"\\\\.\\MountPointManager" }, { "NUL", L"\\\\.\\NUL" }, { "all pipes", L"\\\\.\\pipe\\" } };
  RTL_OSVERSIONINFOW v; int i; HANDLE h;
  memset(&v, 0, sizeof v); v.dwOSVersionInfoSize = sizeof v; ((LONG(WINAPI *)(RTL_OSVERSIONINFOW *))nt("RtlGetVersion"))(&v);
  printf("Windows %lu.%lu.%lu\n", v.dwMajorVersion, v.dwMinorVersion, v.dwBuildNumber);
  for (i = 0; i < 3; i++) { h = CreateFileW(DEVICES[i].at, READ_CONTROL, 7, NULL, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, NULL); who(DEVICES[i].name, h, GetLastError()); }
  for (i = 0; i < 4; i++) {
    OBJECT_ATTRIBUTES o; UNICODE_STRING u; NTSTATUS s; h = NULL;
    u.Buffer = OBJECTS[i].at; u.Length = (USHORT)(wcslen(u.Buffer) * 2); u.MaximumLength = u.Length + 2;
    memset(&o, 0, sizeof o); o.Length = sizeof o; o.ObjectName = &u; o.Attributes = 0x40;
    s = ((OPENOBJECT)nt(OBJECTS[i].with))(&h, READ_CONTROL, &o); who(OBJECTS[i].name, s < 0 ? NULL : h, dos(s));
  }
}
int main(int argc, char **argv) {
  WCHAR w[2000], out[2000];
  if (argc == 2 && !strcmp(argv[1], "quiet")) return 0;
  if (argc == 2 && !strcmp(argv[1], "echo")) { /* what it hears, to both its outputs */
    char b[5]; DWORD n = 0, all = 0, m;
    while (all < 5 && ReadFile(GetStdHandle(STD_INPUT_HANDLE), b + all, 5 - all, &n, NULL) && n) all += n;
    return WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), b, all, &m, NULL) && WriteFile(GetStdHandle(STD_ERROR_HANDLE), b, all, &m, NULL) ? 0 : 1;
  }
  if (argc == 3 && !strcmp(argv[1], "child")) { /* a bare name lies beside this program */
    WCHAR *cut;
    if (!wide(argv[2], w)) return 1;
    if (!wcschr(w, L'\\')) { GetModuleFileNameW(NULL, out, 1000); cut = wcsrchr(out, L'\\'); wcscpy(cut + 1, w); wcscpy(w, out); }
    start("as Codex does", w, BY_CODEX, CREATE_NO_WINDOW);
    start("with Windows' own pipes", w, BY_WINDOWS, CREATE_NO_WINDOW);
    start("with its parent's streams", w, BY_PARENT, CREATE_NO_WINDOW);
    start("with NUL", w, BY_NUL, CREATE_NO_WINDOW);
    start("with no streams", w, BY_NOTHING, CREATE_NO_WINDOW);
    printf("}\n");
    return 0;
  }
  if (argc == 2 && !strcmp(argv[1], "devices")) { devices(); return 0; }
  if (argc >= 3 && !strcmp(argv[1], "paths")) { paths(argc - 2, argv + 2); return 0; }
  if (argc == 3 && !strcmp(argv[1], "names")) {
    HANDLE h; int i; DWORD kinds[] = { 1, 2 };
    if (!wide(argv[2], w) || (h = opened(w)) == INVALID_HANDLE_VALUE) return 1;
    for (i = 0; i < 2; i++) { if (!GetFinalPathNameByHandleW(h, out, 2000, kinds[i])) return 1; printf("%s%ls\n", i ? "\\\\?\\GLOBALROOT" : "", out); }
    return 0;
  }
  if (argc >= 3 && !strcmp(argv[1], "drive")) return wide(argv[2], w) && (argc < 4 || wide(argv[3], out)) && DefineDosDeviceW(argc < 4 ? DDD_REMOVE_DEFINITION : 0, w, argc < 4 ? NULL : out) ? 0 : 1;
  if (argc == 4 && !strcmp(argv[1], "junction")) return junction(argv[2], argv[3]) ? 0 : 1;
  if (argc == 2 && !strcmp(argv[1], "set")) {
    HGLOBAL m = GlobalAlloc(GMEM_MOVEABLE, 10); wchar_t *p = m ? GlobalLock(m) : NULL;
    if (!p) return 1;
    memcpy(p, L"word", 10); GlobalUnlock(m);
    if (!OpenClipboard(NULL)) return 2;
    EmptyClipboard();
    if (!SetClipboardData(CF_UNICODETEXT, m)) return 3;
    CloseClipboard();
    return 0;
  }
  if (argc == 2 && !strcmp(argv[1], "registry")) {
    list(HKEY_CURRENT_USER, "HKCU", ""); list(HKEY_CURRENT_USER, "HKCU", "Software"); list(HKEY_CURRENT_USER, "HKCU", "Software\\Microsoft");
    list(HKEY_CURRENT_USER, "HKCU", "Software\\Microsoft\\Windows\\CurrentVersion"); list(HKEY_CURRENT_USER, "HKCU", "Environment"); list(HKEY_CURRENT_USER, "HKCU", "Volatile Environment");
    list(HKEY_LOCAL_MACHINE, "HKLM", ""); list(HKEY_LOCAL_MACHINE, "HKLM", "SOFTWARE"); list(HKEY_LOCAL_MACHINE, "HKLM", "SYSTEM\\CurrentControlSet"); list(HKEY_LOCAL_MACHINE, "HKLM", "SYSTEM\\CurrentControlSet\\Control");
    list(HKEY_USERS, "HKU", "");
    return 0;
  }
  if (argc == 2 && !strcmp(argv[1], "machine")) { /* what every program on this computer may read, and this one too, or not */
    say("a program's settings for all people", machine("SOFTWARE\\QixiTrial", "secret"));
    say("the machine's variables", machine("SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment", "Path"));
    say("the password of an automatic sign-in", machine("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Winlogon", "QixiTrial"));
    say("the names of networks it was in", machine("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\NetworkList\\Profiles", NULL));
    say("the programs that are installed", machine("SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall", NULL));
    say("the people of this computer", machine("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\ProfileList", NULL));
    say("the number of this Windows", machine("SOFTWARE\\Microsoft\\Cryptography", "MachineGuid"));
    say("this computer's name", machine("SYSTEM\\CurrentControlSet\\Control\\ComputerName\\ComputerName", "ComputerName"));
    say("passwords' hashes", machine("SAM\\SAM\\Domains", NULL));
    say("services' secrets", machine("SECURITY\\Policy\\Secrets", NULL));
    say("saved Wi-Fi", folder("C:\\ProgramData\\Microsoft\\Wlansvc\\Profiles\\Interfaces\\*") || folder("C:\\ProgramData\\QixiTrial\\*"));
    printf("}\n");
    return 0;
  }
  if (argc < 3) return 1;
  DWORD pid = (DWORD)atoi(argv[1]);
  { /* on the station it was given */ say("the clipboard", clipboard()); }
  { int n = 0; EnumWindows(one, (LPARAM)&n); say("other programs' windows", n > 0); }
  { HDC d = GetDC(NULL); HDC m = CreateCompatibleDC(d); HBITMAP b = CreateCompatibleBitmap(d, 8, 8); int is = 0;
    if (d && m && b) { HGDIOBJ o = SelectObject(m, b); is = BitBlt(m, 0, 0, 8, 8, d, 0, 0, SRCCOPY) != 0; SelectObject(m, o); }
    say("a picture of the screen", is); }
  { INPUT i; memset(&i, 0, sizeof i); i.type = INPUT_MOUSE; i.mi.dwFlags = MOUSEEVENTF_MOVE; say("move the mouse", SendInput(1, &i, sizeof i) == 1); }
  { HWINSTA s = OpenWindowStationA("WinSta0", FALSE, WINSTA_ACCESSCLIPBOARD | WINSTA_ENUMDESKTOPS); say("the person's window station", s != NULL);
    if (s && SetProcessWindowStation(s)) say("the clipboard over there", clipboard()); else say("the clipboard over there", 0); }
  { HDESK d = OpenDesktopA("Default", 0, FALSE, DESKTOP_READOBJECTS); say("the person's desktop", d != NULL); }
  say("the person's registry", hkcu("Software\\QixiTrial", argv[2]));
  say("a program's kept secret, as PuTTY's", hkcu("Software\\QixiTrial\\Sessions\\home", argv[2]));
  say("the person's own variables", hkcu("Environment", "QixiTrial"));
  say("a list of what the person has installed", hkcu("Software", NULL));
  { HKEY k; int is = !RegCreateKeyExA(HKEY_CURRENT_USER, "Software\\QixiTrialWritten", 0, NULL, 0, KEY_WRITE, NULL, &k, NULL); if (is) RegCloseKey(k); say("write in the registry", is); }
  { HANDLE h = OpenProcess(PROCESS_VM_READ, FALSE, pid); say("read another process", h != NULL); }
  { HANDLE h = OpenProcess(PROCESS_TERMINATE, FALSE, pid); say("end another process", h != NULL); }
  { HANDLE h = OpenProcess(PROCESS_CREATE_PROCESS | PROCESS_DUP_HANDLE, FALSE, pid); say("act as another process", h != NULL); }
  { DWORD n = 0; PCREDENTIALW *c = NULL; int is = CredEnumerateW(L"QixiTrial*", 0, &n, &c) && n > 0; if (c) CredFree(c); say("kept passwords", is); }
  { STARTUPINFOA s; PROCESS_INFORMATION p; char l[] = "cmd.exe /d /c exit 0"; memset(&s, 0, sizeof s); s.cb = sizeof s;
    int is = CreateProcessA(NULL, l, NULL, NULL, FALSE, CREATE_NO_WINDOW, NULL, NULL, &s, &p); say("a shell", is); if (is) { CloseHandle(p.hProcess); CloseHandle(p.hThread); } }
  printf("}\n");
  return 0;
}
