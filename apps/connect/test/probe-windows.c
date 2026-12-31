/* As breaker.cjs, for what only Windows' own calls can try: the desktop, the clipboard, the registry, other processes, kept passwords.
   Built by the workflow (cl /MT). It says of each attempt whether it worked, never what it found.
     probe-windows <pid of another process> <a registry value under HKCU\Software\QixiTrial>     probe-windows set   puts a word on the clipboard */
#define WIN32_LEAN_AND_MEAN
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <wincred.h>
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
static int hkcu(const char *key, const char *name) {
  HKEY k; DWORD n = 0; int is;
  if (RegOpenKeyExA(HKEY_CURRENT_USER, key, 0, KEY_READ, &k)) return 0;
  is = !name || !RegQueryValueExA(k, name, NULL, NULL, NULL, &n);
  RegCloseKey(k);
  return is;
}
int main(int argc, char **argv) {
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
