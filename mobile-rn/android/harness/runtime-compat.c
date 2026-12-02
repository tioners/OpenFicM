/* OpenFicM's narrow compatibility layer for system-linker CLI loading.
 * No permissions, privilege changes, binary rewriting, remote execution or shell commands.
 * Only app-owned runtime paths and this process's own /proc/.../exe are adapted.
 * Direct syscalls and cross-process introspection are intentionally not intercepted. */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <spawn.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/auxv.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <unistd.h>
extern char **environ;

static int app_runtime(const char *path) {
  const char *root = getenv("OPENFICM_RUNTIME_ROOT");
  if (!path || !root || root[0] != '/') return 0;
  size_t r = strlen(root), n = strlen(path);
  return n > r + 8 && strncmp(path, root, r) == 0 && path[r] == '/' && strcmp(path + n - 8, "/runtime") == 0;
}
static const char *self_runtime(void) {
  const char *target = getenv("OPENFICM_RUNTIME_EXECUTABLE");
  if (!app_runtime(target)) return NULL;
  char executable[PATH_MAX];
  ssize_t size = syscall(SYS_readlinkat, AT_FDCWD, "/proc/self/exe", executable, sizeof(executable) - 1);
  if (size < 0) return NULL;
  executable[size] = 0;
  const char *base = strrchr(executable, '/');
  return base && strcmp(base + 1, "linker64") == 0 ? target : NULL;
}
static int is_self_exe(const char *path) {
  if (!path) return 0;
  if (!strcmp(path, "/proc/self/exe") || !strcmp(path, "/proc/thread-self/exe")) return 1;
  char own[64]; snprintf(own, sizeof(own), "/proc/%ld/exe", (long)getpid());
  return !strcmp(path, own);
}
static const char *rewrite(const char *path) {
  const char *target = is_self_exe(path) ? self_runtime() : NULL;
  return target ? target : path;
}
ssize_t readlink(const char *path, char *buffer, size_t size) {
  const char *target = is_self_exe(path) ? self_runtime() : NULL;
  if (target) { if (!size) { errno = EINVAL; return -1; } size_t n = strlen(target); if (n > size) n = size; memcpy(buffer, target, n); return (ssize_t)n; }
  ssize_t (*next)(const char *, char *, size_t) = dlsym(RTLD_NEXT, "readlink");
  if (!next) { errno = ENOSYS; return -1; } return next(path, buffer, size);
}
ssize_t readlinkat(int fd, const char *path, char *buffer, size_t size) {
  const char *target = is_self_exe(path) ? self_runtime() : NULL;
  if (target) { if (!size) { errno = EINVAL; return -1; } size_t n = strlen(target); if (n > size) n = size; memcpy(buffer, target, n); return (ssize_t)n; }
  ssize_t (*next)(int, const char *, char *, size_t) = dlsym(RTLD_NEXT, "readlinkat");
  if (!next) { errno = ENOSYS; return -1; } return next(fd, path, buffer, size);
}
char *realpath(const char *path, char *resolved) {
  char *(*next)(const char *, char *) = dlsym(RTLD_NEXT, "realpath");
  if (!next) { errno = ENOSYS; return NULL; } return next(rewrite(path), resolved);
}
unsigned long getauxval(unsigned long type) {
  const char *target = type == AT_EXECFN ? self_runtime() : NULL;
  if (target) return (unsigned long)(uintptr_t)target;
  unsigned long (*next)(unsigned long) = dlsym(RTLD_NEXT, "getauxval");
  return next ? next(type) : 0;
}
static int mode_required(int flags) { return (flags & O_CREAT) || ((flags & O_TMPFILE) == O_TMPFILE); }
int open(const char *path, int flags, ...) {
  mode_t mode = 0; if (mode_required(flags)) { va_list args; va_start(args, flags); mode = va_arg(args, int); va_end(args); }
  int (*next)(const char *, int, ...) = dlsym(RTLD_NEXT, "open");
  if (!next) { errno = ENOSYS; return -1; } return next(rewrite(path), flags, mode);
}
int open64(const char *path, int flags, ...) {
  mode_t mode = 0; if (mode_required(flags)) { va_list args; va_start(args, flags); mode = va_arg(args, int); va_end(args); }
  int (*next)(const char *, int, ...) = dlsym(RTLD_NEXT, "open64");
  if (!next) { errno = ENOSYS; return -1; } return next(rewrite(path), flags, mode);
}
int openat(int fd, const char *path, int flags, ...) {
  mode_t mode = 0; if (mode_required(flags)) { va_list args; va_start(args, flags); mode = va_arg(args, int); va_end(args); }
  int (*next)(int, const char *, int, ...) = dlsym(RTLD_NEXT, "openat");
  if (!next) { errno = ENOSYS; return -1; } return next(fd, rewrite(path), flags, mode);
}
int openat64(int fd, const char *path, int flags, ...) {
  mode_t mode = 0; if (mode_required(flags)) { va_list args; va_start(args, flags); mode = va_arg(args, int); va_end(args); }
  int (*next)(int, const char *, int, ...) = dlsym(RTLD_NEXT, "openat64");
  if (!next) { errno = ENOSYS; return -1; } return next(fd, rewrite(path), flags, mode);
}
FILE *fopen(const char *path, const char *mode) {
  FILE *(*next)(const char *, const char *) = dlsym(RTLD_NEXT, "fopen");
  return next ? next(rewrite(path), mode) : NULL;
}
int stat(const char *path, struct stat *result) {
  int (*next)(const char *, struct stat *) = dlsym(RTLD_NEXT, "stat");
  if (!next) { errno = ENOSYS; return -1; } return next(rewrite(path), result);
}
int access(const char *path, int mode) {
  int (*next)(const char *, int) = dlsym(RTLD_NEXT, "access");
  if (!next) { errno = ENOSYS; return -1; } return next(rewrite(path), mode);
}

/* Self/sub-agent restarts must use the same loader instead of execve(app_data_file). */
struct invocation { char **argv; char **envp; char *self; };
static void release_invocation(struct invocation *i) { free(i->argv); free(i->envp); free(i->self); }
static int linker_invocation(const char *path, char *const argv[], char *const envp[], struct invocation *out) {
  memset(out, 0, sizeof(*out));
  size_t argc = 0, envc = 0;
  while (argv && argv[argc]) { if (++argc > 16384) return E2BIG; }
  while (envp && envp[envc]) { if (++envc > 16384) return E2BIG; }
  out->argv = calloc(argc + 3, sizeof(char *)); out->envp = calloc(envc + 2, sizeof(char *));
  if (!out->argv || !out->envp || asprintf(&out->self, "OPENFICM_RUNTIME_EXECUTABLE=%s", path) < 0) { release_invocation(out); return ENOMEM; }
  out->argv[0] = "/system/bin/linker64"; out->argv[1] = (char *)path;
  for (size_t n = 1; n < argc; n++) out->argv[n + 1] = argv[n];
  size_t e = 0;
  for (size_t n = 0; n < envc; n++) if (strncmp(envp[n], "OPENFICM_RUNTIME_EXECUTABLE=", sizeof("OPENFICM_RUNTIME_EXECUTABLE=") - 1)) out->envp[e++] = envp[n];
  out->envp[e] = out->self; return 0;
}
int execve(const char *path, char *const argv[], char *const envp[]) {
  int (*next)(const char *, char *const[], char *const[]) = dlsym(RTLD_NEXT, "execve");
  if (!next) { errno = ENOSYS; return -1; }
  if (!app_runtime(path)) return next(path, argv, envp);
  struct invocation i; int error = linker_invocation(path, argv, envp, &i);
  if (error) { errno = error; return -1; }
  int result = next("/system/bin/linker64", i.argv, i.envp); error = errno; release_invocation(&i); errno = error; return result;
}
int execv(const char *path, char *const argv[]) { return execve(path, argv, environ); }
int posix_spawn(pid_t *pid, const char *path, const posix_spawn_file_actions_t *actions, const posix_spawnattr_t *attrs, char *const argv[], char *const envp[]) {
  int (*next)(pid_t *, const char *, const posix_spawn_file_actions_t *, const posix_spawnattr_t *, char *const[], char *const[]) = dlsym(RTLD_NEXT, "posix_spawn");
  if (!next) return ENOSYS;
  if (!app_runtime(path)) return next(pid, path, actions, attrs, argv, envp);
  struct invocation i; int error = linker_invocation(path, argv, envp, &i); if (error) return error;
  int result = next(pid, "/system/bin/linker64", actions, attrs, i.argv, i.envp); release_invocation(&i); return result;
}

int posix_spawnp(pid_t *pid, const char *path, const posix_spawn_file_actions_t *actions, const posix_spawnattr_t *attrs, char *const argv[], char *const envp[]) {
  if (app_runtime(path)) return posix_spawn(pid, path, actions, attrs, argv, envp);
  int (*next)(pid_t *, const char *, const posix_spawn_file_actions_t *, const posix_spawnattr_t *, char *const[], char *const[]) = dlsym(RTLD_NEXT, "posix_spawnp");
  return next ? next(pid, path, actions, attrs, argv, envp) : ENOSYS;
}
