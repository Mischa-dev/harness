/* How long a program takes to start. Python's own start adds about a millisecond to such times, and
   its fork costs more the more memory Python has.

   cc -O2 -o start tools/start.c
   ./start 200 exit PROGRAM [ARGUMENT ...]            until it has ended
   ./start 200 ready TEXT PROGRAM [ARGUMENT ...]      until TEXT is on its output, then it is stopped

   Times are from just before the program is started, in microseconds. Its input is empty. The floor of
   a machine is a program that does nothing: `echo 'int main(){return 0;}' | cc -O2 -static -xc -`. */
#define _GNU_SOURCE
#include <fcntl.h>
#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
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
    fprintf(stderr, "usage: start TIMES exit PROGRAM [ARGUMENT ...]\n       start TIMES ready TEXT PROGRAM [ARGUMENT ...]\n");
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

int main(int count, char **words) {
    if (count < 4) return usage();
    int times = atoi(words[1]), ready = !strcmp(words[2], "ready");
    if (times < 1 || (!ready && strcmp(words[2], "exit")) || (ready && count < 5)) return usage();
    char **program = words + (ready ? 4 : 3);
    double *took = malloc(times * sizeof *took);
    long faults = 0, memory = 0;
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
            came = wait_for(out[0], words[3]);
            took[i] = now() - start;
            kill(child, SIGTERM);
        }
        wait4(child, &status, 0, &used);
        if (!ready) took[i] = now() - start;
        if (!came) { fprintf(stderr, "%s ended before it said `%s`\n", program[0], words[3]); return 1; }
        faults += used.ru_minflt;
        memory = used.ru_maxrss;
        close(out[0]);
        posix_spawn_file_actions_destroy(&files);
    }
    qsort(took, times, sizeof *took, by_size);
    printf("%7.0f median  %7.0f fastest  %7.0f at 90%%  %5ld page faults  %6ld KB at most  %s\n",
        took[times / 2], took[0], took[times * 9 / 10], faults / times, memory, program[0]);
    return 0;
}
