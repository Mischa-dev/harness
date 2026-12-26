/* An agent inside a C program: embedded FOLDER NAME WORDS...
 *
 *   cc embedded.c -I ../../bin -L ../../bin -lharness -Wl,-rpath,'$ORIGIN/../../bin' -o embedded
 *
 * FOLDER is a home made by `harness init`, with its broker running (`broker FOLDER/broker.settings`). It prints what the
 * agent says while it says it, asks you before it orders anything, and Ctrl-C stops the agent and not the program. */
#include "harness.h"
#include <inttypes.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* What the agent may use here, and the one that hears. `may` is said by you, and no model can change it. */
static const char TOOLS[] =
    "[{\"name\":\"stock\",\"description\":\"What is in the store room.\",\"may\":\"read\"},"
    "{\"name\":\"order\",\"description\":\"Order something from the supplier.\",\"may\":\"ask\",\"parameters\":"
    "{\"type\":\"object\",\"properties\":{\"item\":{\"type\":\"string\"}},\"required\":[\"item\"]}},"
    "{\"name\":\"hears\",\"may\":\"hear\"}]";

static volatile sig_atomic_t stopped;
static void on_interrupt(int signal) { (void)signal; stopped = 1; }

static int is(const uint8_t *text, size_t length, const char *what) { return length == strlen(what) && !memcmp(text, what, length); }

static int64_t answer(uint8_t *out, size_t room, const char *text) {
    size_t length = strlen(text);
    if (length > room) length = room;
    memcpy(out, text, length);
    return (int64_t)length;
}

/* Does one call. The arguments are JSON that fits the schema above. `key` is the same if this very call is ever made again,
 * after a crash: whoever does the work uses it to do it once. A negative length says that it failed, and `out` why. */
static int64_t tool(uint64_t context, const uint8_t *name, size_t name_length, const uint8_t *arguments, size_t arguments_length,
                    const uint8_t *key, size_t key_length, uint8_t *out, size_t room) {
    FILE *orders = (FILE *)(uintptr_t)context;
    if (is(name, name_length, "hears")) { /* A line of JSON for each thing that happens. Anything but 0 stops the agent. */
        printf("%.*s\n", (int)arguments_length, (const char *)arguments);
        fflush(stdout);
        return stopped;
    }
    if (is(name, name_length, "stock")) return answer(out, room, "flour: 3 bags. yeast: none.");
    if (is(name, name_length, "order")) {
        fprintf(orders, "%.*s %.*s\n", (int)key_length, (const char *)key, (int)arguments_length, (const char *)arguments);
        if (fflush(orders)) return -answer(out, room, "the order book can't be written");
        return answer(out, room, "ordered");
    }
    return -answer(out, room, "there is no such tool");
}

/* Lets it live until it rests. Gives how many bytes `out` has, or a negative number if it can't live at all. */
static int64_t live(const char *folder, const char *name, const char *line, FILE *orders, char *out, size_t room) {
#define TEXT(t) (const uint8_t *)(t), strlen(t)
    int64_t size = harness_live(TEXT(folder), TEXT(name), TEXT(line), TEXT(TOOLS), (uint64_t)(uintptr_t)tool, (uint64_t)(uintptr_t)orders, (uint8_t *)out, room - 1);
#undef TEXT
    if (size == 0) { fprintf(stderr, "the library broke off: %s\n", blood_last_trap_msg()); exit(3); }
    size_t length = (size_t)(size < 0 ? -size : size);
    out[length < room - 1 ? length : room - 1] = 0;
    return size;
}

int main(int count, char **given) {
    if (count < 4) { fprintf(stderr, "embedded FOLDER NAME WORDS...\n"); return 2; }
    static char line[1 << 16], out[1 << 20];
    size_t at = (size_t)snprintf(line, sizeof line, "{\"say\":\"");
    for (int i = 3; i < count; i++) {
        if (i > 3) line[at++] = ' ';
        for (const char *c = given[i]; *c && at < sizeof line - 16; c++) {
            if (*c == '"' || *c == '\\') line[at++] = '\\';
            line[at++] = (unsigned char)*c < ' ' ? ' ' : *c;
        }
    }
    snprintf(line + at, sizeof line - at, "\"}");
    FILE *orders = fopen("orders", "a");
    if (!orders) { perror("orders"); return 1; }
    signal(SIGINT, on_interrupt);
    for (;;) {
        stopped = 0;
        if (live(given[1], given[2], line, orders, out, sizeof out) < 0) { fprintf(stderr, "%s", out); return 1; }
        /* It waits for a yes on disk. It doesn't matter if that comes now, tomorrow or from another program. */
        const char *asks = strstr(out, "\"needs_yes\":");
        if (!asks) break;
        intmax_t call = strtoimax(asks + strlen("\"needs_yes\":"), NULL, 10);
        fprintf(stderr, "Allow it? [y/n] ");
        int c = getchar(), rest = c;
        while (rest != '\n' && rest != EOF) rest = getchar();
        snprintf(line, sizeof line, "{\"answer\":%jd,\"yes\":%s}", call, c == 'y' ? "true" : "false");
    }
    /* The last line says when to call again with an empty line, for a reminder: {"wake_at":0} if there is none. */
    return fclose(orders) ? 1 : 0;
}
