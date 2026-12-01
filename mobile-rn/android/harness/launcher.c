/* OpenFicM local CLI launcher. No shell, no privilege escalation.
 * A separate process group lets cancellation terminate normal CLI descendants. */
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>

int main(int argc, char **argv) {
  if (argc < 2 || argv[1][0] != '/') return 64;
  const char *token = getenv("OPENFICM_LAUNCHER_TOKEN");
  if (!token || setsid() < 0) return 70;
  fprintf(stderr, "OPENFICM_RUN_GROUP:%s:%ld\n", token, (long)getpid());
  fflush(stderr);
  unsetenv("OPENFICM_LAUNCHER_TOKEN");
  execv(argv[1], argv + 1);
  perror("OpenFicM CLI exec failed");
  return 71;
}
