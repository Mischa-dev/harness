/* The quickest MCP server there can be: it finds the id and the method, and answers from memory.
   cc -O2 -o server server.c */
#include <stdio.h>
#include <string.h>
#include <stdlib.h>

int main(void) {
    static char line[1 << 20];
    while (fgets(line, sizeof line, stdin)) {
        char *id = strstr(line, "\"id\":");
        if (!id) continue;
        long n = atol(id + 5);
        const char *result = "{\"content\":[{\"type\":\"text\",\"text\":\"ok\"}]}";
        if (strstr(line, "\"initialize\"")) result = "{\"protocolVersion\":\"2025-06-18\",\"capabilities\":{\"tools\":{}}}";
        if (strstr(line, "\"tools/list\"")) result = "{\"tools\":[{\"name\":\"echo\",\"description\":\"Echo.\",\"inputSchema\":{\"type\":\"object\",\"properties\":{}}}]}";
        printf("{\"jsonrpc\":\"2.0\",\"id\":%ld,\"result\":%s}\n", n, result);
        fflush(stdout);
    }
}
