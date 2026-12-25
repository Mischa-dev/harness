/* The time of a pretend world for programs that ask libc: LD_PRELOAD this, and WORLD_CLOCK names a file with the difference
   to the real time, 8 bytes in nanoseconds. It moves on as real time does, and jumps when somebody writes another difference.
   The exam gives the harness a clock from within. This is the same from outside, for the program as it is shipped. */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <fcntl.h>
#include <stdint.h>
#include <stdlib.h>
#include <sys/mman.h>
#include <time.h>
#include <unistd.h>

static int (*real)(clockid_t, struct timespec *);
static volatile int64_t *ahead;

__attribute__((constructor)) static void begin(void) {
    const char *path = getenv("WORLD_CLOCK");
    int fd = path ? open(path, O_RDONLY | O_CLOEXEC) : -1;
    real = dlsym(RTLD_NEXT, "clock_gettime");
    if (fd < 0) _exit(97);   /* A life on the wrong time is worse than none. */
    ahead = mmap(0, 8, PROT_READ, MAP_SHARED, fd, 0);
    if (ahead == MAP_FAILED) _exit(97);
    close(fd);
}

int clock_gettime(clockid_t id, struct timespec *t) {
    if (!real) real = dlsym(RTLD_NEXT, "clock_gettime");
    int bad = real(id, t);
    /* Only the time of day. How long to wait is measured by the other clocks, and those stay real. */
    if (!bad && ahead && (id == CLOCK_REALTIME || id == CLOCK_REALTIME_COARSE)) {
        int64_t n = (int64_t)t->tv_sec * 1000000000 + t->tv_nsec + *ahead;
        t->tv_sec = n / 1000000000; t->tv_nsec = n % 1000000000;
    }
    return bad;
}
