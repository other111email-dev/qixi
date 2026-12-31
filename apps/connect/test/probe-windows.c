/* As breaker.cjs, for what only Windows' own calls can try: the desktop, the clipboard, the registry, other processes, kept passwords.
   Built by the workflow (cl /MT). It says of each attempt whether it worked, never what it found.
     probe-windows <pid of another process> <a registry value under HKCU\Software\QixiTrial>     probe-windows set   puts a word on the clipboard
     probe-windows junction <an empty folder> <where to>   turns the folder itself into a link, which needs no right to the folder around it */
#define WIN32_LEAN_AND_MEAN
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <wincred.h>
#include <winioctl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#pragma comment(lib, "user32.lib")
#pragma comment(lib, "advapi32.lib")
#pragma comment(lib, "gdi32.lib")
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
int main(int argc, char **argv) {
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
