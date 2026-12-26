/* Only for tests: the clock on the wall, moved by HARNESS_DAYS seconds. See days.py. */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <stdlib.h>
#include <sys/timerfd.h>
#include <time.h>

static long shift(void) { const char *s = getenv("HARNESS_DAYS"); return s ? atol(s) : 0; }

int clock_gettime(clockid_t which, struct timespec *t) {
    static int (*real)(clockid_t, struct timespec *);
    if (!real) real = dlsym(RTLD_NEXT, "clock_gettime");
    int r = real(which, t);
    if (!r && (which == CLOCK_REALTIME || which == CLOCK_REALTIME_COARSE)) t->tv_sec += shift();
    return r;
}

/* The kernel knows only the real time, so what is planned for a time of day is moved back. */
static unsigned char wall[65536];
int timerfd_create(int which, int flags) {
    static int (*real)(int, int);
    if (!real) real = dlsym(RTLD_NEXT, "timerfd_create");
    int fd = real(which, flags);
    if (fd >= 0 && fd < (int)sizeof wall) wall[fd] = which == CLOCK_REALTIME;
    return fd;
}

int timerfd_settime(int fd, int flags, const struct itimerspec *new, struct itimerspec *old) {
    static int (*real)(int, int, const struct itimerspec *, struct itimerspec *);
    if (!real) real = dlsym(RTLD_NEXT, "timerfd_settime");
    struct itimerspec t = *new;
    if (flags & TFD_TIMER_ABSTIME && fd >= 0 && fd < (int)sizeof wall && wall[fd] && (t.it_value.tv_sec || t.it_value.tv_nsec)) {
        t.it_value.tv_sec -= shift();
        if (t.it_value.tv_sec < 1) t.it_value.tv_sec = 1;
    }
    return real(fd, flags, &t, old);
}
