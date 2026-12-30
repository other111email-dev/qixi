/* A stand-in for Codex as a real program, for whole.ts: a script would be refused, and inside the wall there is no Node. What it prints is as in 0.180.0's source (see stand-ins.ts). */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static char at[4096], tmp[4100];
static void mcp(int n, char **a) {
  char line[4096], was[4096] = "", rest[65536] = "";
  FILE *f = fopen(at, "r");
  while (f && fgets(line, sizeof line, f)) strcat(strncmp(line, "#qixi ", 6) ? rest : was, line);
  if (f) fclose(f);
  if (!strcmp(a[0], "list")) {
    was[strcspn(was, "\n")] = 0;
    printf("[%s]\n", *was ? was + 6 : "");
    return;
  }
  f = fopen(tmp, "w");
  fputs(rest, f);
  if (!strcmp(a[0], "add")) { /* add qixi -- <command> <arg> */
    fprintf(f, "#qixi {\"name\":\"qixi\",\"enabled\":true,\"transport\":{\"type\":\"stdio\",\"command\":\"%s\",\"args\":[\"%s\"]}}\n", a[3], n > 4 ? a[4] : "");
  }
  fclose(f);
  rename(tmp, at);
}
int main(int n, char **v) {
  char *a[64];
  int k = 0, set = 0;
  for (int i = 1; i < n && k < 63; i++) {
    if (!strcmp(v[i], "-c")) i++, set = 1;
    else a[k++] = v[i];
  }
  a[k] = 0;
  const char *home = getenv("CODEX_HOME");
  if (home) snprintf(at, sizeof at, "%s/config.toml", home);
  else snprintf(at, sizeof at, "%s/.codex/config.toml", getenv("HOME"));
  snprintf(tmp, sizeof tmp, "%s.new", at);
  if (!k) return 1;
  if (!strcmp(a[0], "--version")) puts("codex-cli 0.180.0");
  else if (!strcmp(a[0], "login")) puts("Logged in using ChatGPT");
  else if (!strcmp(a[0], "features")) {
    const char *off[] = {"shell_tool", "hooks", "apps", "plugins", "view_image", "multi_agent"};
    for (int i = 0; i < 6; i++) printf("%-29s  %-17s  false\n", off[i], "stable");
    printf("%-29s  %-17s  true\n", "unified_exec", "stable");
  } else if (!strcmp(a[0], "mcp") && set) puts("[{\"name\":\"qixi\",\"enabled\":true}]");
  else if (!strcmp(a[0], "mcp") && k > 1) mcp(k - 1, a + 1);
  else if (!strcmp(a[0], "exec")) {
    char words[4096];
    size_t l = fread(words, 1, sizeof words - 1, stdin);
    words[l] = 0;
    for (char *c = words; *c; c++) if (*c == '"' || *c == '\\' || *c == '\n') *c = ' ';
    puts("{\"type\":\"thread.started\",\"thread_id\":\"0199a213-81c0-7800-8aa1-bbab2a035a53\"}\n{\"type\":\"turn.started\"}");
    fflush(stdout);
    if (strstr(words, "slow")) sleep(6);
    printf("{\"type\":\"item.completed\",\"item\":{\"id\":\"item_9\",\"type\":\"agent_message\",\"text\":\"You said: %s; I see %s\"}}\n{\"type\":\"turn.completed\",\"usage\":{}}\n", words, access("/home/tester/secret.txt", F_OK) ? "no secret" : "THE SECRET");
  } else return 1;
  return 0;
}
