/* How long a program takes to start. Python's own start adds about a millisecond to such times, and
   its fork costs more the more memory Python has.

   cc -O2 -o start tools/start.c
   ./start 200 exit PROGRAM [ARGUMENT ...]            until it has ended
   ./start 200 ready TEXT PROGRAM [ARGUMENT ...]      until TEXT is on its output, then it is stopped
   ./start 200 listens SOCKET PROGRAM [ARGUMENT ...]  until it takes calls on that socket, the same

   Times are from just before the program is started, in microseconds. `busy` is how long it had a
   processor on average. On a machine that has other work, only the fastest and 25% mean much. The
   program's input is empty. The floor of a machine is a program that does
   nothing: `echo 'int main(){return 0;}' | cc -O2 -static -xc -`. */
#define _GNU_SOURCE
#include <fcntl.h>
#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

extern char **environ;

static double now(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return t.tv_sec * 1e6 + t.tv_nsec / 1e3;
}

static int by_size(const void *a, const void *b) {
    double x = *(const double *)a, y = *(const double *)b;
    return (x > y) - (x < y);
}

static int usage(void) {
    fprintf(stderr, "usage: start TIMES exit PROGRAM [ARGUMENT ...]\n"
        "       start TIMES ready TEXT PROGRAM [ARGUMENT ...]\n       start TIMES listens SOCKET PROGRAM [ARGUMENT ...]\n");
    return 2;
}

/* Reads until `text` came by. 0 if the program closed its output before that. */
static int wait_for(int fd, const char *text) {
    char seen[65536];
    size_t n = 0;
    while (n < sizeof seen - 1) {
        ssize_t got = read(fd, seen + n, sizeof seen - 1 - n);
        if (got <= 0) return 0;
        n += got;
        seen[n] = 0;
        if (strstr(seen, text)) return 1;
    }
    return 0;
}

/* Knocks every 20 microseconds. 0 if nobody answered for 10 seconds. */
static int wait_to_listen(const char *path) {
    struct sockaddr_un at = { .sun_family = AF_UNIX };
    strncpy(at.sun_path, path, sizeof at.sun_path - 1);
    for (double end = now() + 1e7; now() < end; usleep(20)) {
        int fd = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
        int answered = !connect(fd, (struct sockaddr *)&at, sizeof at);
        close(fd);
        if (answered) return 1;
    }
    return 0;
}

int main(int count, char **words) {
    if (count < 4) return usage();
    int times = atoi(words[1]), listens = !strcmp(words[2], "listens"), ready = listens || !strcmp(words[2], "ready");
    if (times < 1 || (!ready && strcmp(words[2], "exit")) || (ready && count < 5)) return usage();
    char **program = words + (ready ? 4 : 3);
    double *took = malloc(times * sizeof *took);
    long faults = 0, memory = 0, busy = 0;
    for (int i = 0; i < times; i++) {
        int out[2];
        if (pipe2(out, O_CLOEXEC)) { perror("pipe2"); return 1; }
        posix_spawn_file_actions_t files;
        posix_spawn_file_actions_init(&files);
        posix_spawn_file_actions_addopen(&files, 0, "/dev/null", O_RDONLY, 0);
        posix_spawn_file_actions_adddup2(&files, out[1], 1);
        posix_spawn_file_actions_adddup2(&files, out[1], 2);
        pid_t child;
        double start = now();
        int failed = posix_spawnp(&child, program[0], &files, NULL, program, environ);
        if (failed) { fprintf(stderr, "%s: %s\n", program[0], strerror(failed)); return 1; }
        close(out[1]);
        int status, came = 1;
        struct rusage used;
        if (ready) {
            came = listens ? wait_to_listen(words[3]) : wait_for(out[0], words[3]);
            took[i] = now() - start;
            kill(child, SIGTERM);
        }
        wait4(child, &status, 0, &used);
        if (!ready) took[i] = now() - start;
        if (!came) { fprintf(stderr, "%s was never ready\n", program[0]); return 1; }
        faults += used.ru_minflt;
        busy += (used.ru_utime.tv_sec + used.ru_stime.tv_sec) * 1000000 + used.ru_utime.tv_usec + used.ru_stime.tv_usec;
        memory = used.ru_maxrss;
        close(out[0]);
        // What it started itself needs a moment to notice that it is gone.
        if (ready) usleep(20000);
        posix_spawn_file_actions_destroy(&files);
    }
    qsort(took, times, sizeof *took, by_size);
    printf("%6.0f fastest %6.0f at 25%% %6.0f median %6.0f at 90%% %6ld busy %5ld page faults %6ld KB  %s\n", took[0],
        took[times / 4], took[times / 2], took[times * 9 / 10], busy / times, faults / times, memory, program[0]);
    return 0;
}
