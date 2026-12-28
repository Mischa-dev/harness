/* A clock that can be set, for one program and what it starts. `clock_gettime` says the real time and what stands in the file
   that LAB_CLOCK names: eight bytes, the seconds to add. Nothing else changes, and time still passes as it does. */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <fcntl.h>
#include <stdint.h>
#include <stdlib.h>
#include <sys/mman.h>
#include <time.h>
#include <unistd.h>

static volatile int64_t *more;

__attribute__((constructor)) static void begin(void) {
    const char *path = getenv("LAB_CLOCK");
    int f = path ? open(path, O_RDONLY | O_CLOEXEC) : -1;
    if (f < 0) return;
    void *p = mmap(0, sizeof *more, PROT_READ, MAP_SHARED, f, 0);
    if (p != MAP_FAILED) more = p;
    close(f);
}

int clock_gettime(clockid_t which, struct timespec *t) {
    static int (*real)(clockid_t, struct timespec *);
    if (!real) real = (int (*)(clockid_t, struct timespec *))dlsym(RTLD_NEXT, "clock_gettime");
    int r = real(which, t);
    if (!r && more && (which == CLOCK_REALTIME || which == CLOCK_REALTIME_COARSE)) t->tv_sec += *more;
    return r;
}
