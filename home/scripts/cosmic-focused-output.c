// Read only the output of COSMIC's activated toplevel. Do not read window titles.
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wayland-client.h>
#include "cosmic-toplevel.h"

struct output {
    struct wl_output *proxy;
    char *name;
    struct output *next;
};
struct window {
    struct output *output;
    unsigned output_count;
    bool active;
    struct window *next;
};
static struct output *outputs;
static struct window *windows;
static bool allocation_failed;

static void output_name(void *data, struct wl_output *proxy, const char *name) {
    struct output *out = data;
    free(out->name);
    out->name = strdup(name);
    if (!out->name) allocation_failed = true;
}
static void output_geometry(void *d, struct wl_output *o, int32_t x, int32_t y,
                            int32_t w, int32_t h, int32_t subpixel,
                            const char *make, const char *model, int32_t transform) {}
static void output_mode(void *d, struct wl_output *o, uint32_t flags, int32_t w, int32_t h, int32_t hz) {}
static void output_done(void *d, struct wl_output *o) {}
static void output_scale(void *d, struct wl_output *o, int32_t scale) {}
static void output_description(void *d, struct wl_output *o, const char *text) {}
static const struct wl_output_listener output_listener = {
    .geometry = output_geometry, .mode = output_mode, .done = output_done, .scale = output_scale,
    .name = output_name, .description = output_description,
};

static void enter(void *data, struct zcosmic_toplevel_handle_v1 *handle, struct wl_output *proxy) {
    struct window *window = data;
    for (struct output *out = outputs; out; out = out->next) {
        if (out->proxy == proxy) {
            window->output_count++;
            window->output = out;
            break;
        }
    }
}
static void leave(void *data, struct zcosmic_toplevel_handle_v1 *handle, struct wl_output *proxy) {
    struct window *window = data;
    if (window->output_count) window->output_count--;
    if (window->output && window->output->proxy == proxy) window->output = NULL;
}
static void state(void *data, struct zcosmic_toplevel_handle_v1 *handle, struct wl_array *states) {
    struct window *window = data;
    uint32_t *value;
    window->active = false;
    wl_array_for_each(value, states) {
        if (*value == ZCOSMIC_TOPLEVEL_HANDLE_V1_STATE_ACTIVATED) window->active = true;
    }
}
static void closed(void *data, struct zcosmic_toplevel_handle_v1 *handle) {
    ((struct window *)data)->active = false;
    zcosmic_toplevel_handle_v1_destroy(handle);
}
static void window_done(void *d, struct zcosmic_toplevel_handle_v1 *h) {}
static void window_text(void *d, struct zcosmic_toplevel_handle_v1 *h, const char *text) {}
static void window_workspace(void *d, struct zcosmic_toplevel_handle_v1 *h, struct zcosmic_workspace_handle_v1 *w) {}
static const struct zcosmic_toplevel_handle_v1_listener window_listener = {
    .closed = closed, .done = window_done, .title = window_text, .app_id = window_text,
    .output_enter = enter, .output_leave = leave, .workspace_enter = window_workspace,
    .workspace_leave = window_workspace, .state = state,
};
static void toplevel(void *d, struct zcosmic_toplevel_info_v1 *info, struct zcosmic_toplevel_handle_v1 *handle) {
    struct window *window = calloc(1, sizeof *window);
    if (!window) { allocation_failed = true; zcosmic_toplevel_handle_v1_destroy(handle); return; }
    window->next = windows;
    windows = window;
    zcosmic_toplevel_handle_v1_add_listener(handle, &window_listener, window);
}
static void info_finished(void *d, struct zcosmic_toplevel_info_v1 *info) {}
static const struct zcosmic_toplevel_info_v1_listener info_listener = {
    .toplevel = toplevel, .finished = info_finished,
};
static void global(void *data, struct wl_registry *registry, uint32_t id, const char *interface, uint32_t version) {
    if (version >= 4 && !strcmp(interface, wl_output_interface.name)) {
        struct output *out = calloc(1, sizeof *out);
        if (!out) { allocation_failed = true; return; }
        out->proxy = wl_registry_bind(registry, id, &wl_output_interface, 4);
        out->next = outputs;
        outputs = out;
        wl_output_add_listener(out->proxy, &output_listener, out);
    } else if (!strcmp(interface, zcosmic_toplevel_info_v1_interface.name)) {
        // v1 broadcasts state and outputs; no additional foreign-list bindings needed.
        struct zcosmic_toplevel_info_v1 *info = wl_registry_bind(registry, id, &zcosmic_toplevel_info_v1_interface, 1);
        zcosmic_toplevel_info_v1_add_listener(info, &info_listener, NULL);
    }
}
static void global_remove(void *d, struct wl_registry *r, uint32_t id) {}
static const struct wl_registry_listener registry_listener = {.global = global, .global_remove = global_remove};

int main(void) {
    struct wl_display *display = wl_display_connect(NULL);
    if (!display) { fputs("Cannot connect to COSMIC.\n", stderr); return 1; }
    struct wl_registry *registry = wl_display_get_registry(display);
    wl_registry_add_listener(registry, &registry_listener, NULL);
    int result = 1;
    if (wl_display_roundtrip(display) >= 0 && wl_display_roundtrip(display) >= 0 && !allocation_failed && outputs) {
        struct output *selected = outputs->next ? NULL : outputs;
        if (outputs->next) {
            for (struct window *w = windows; w; w = w->next) {
                if (!w->active) continue;
                if (w->output_count != 1 || !w->output || (selected && selected != w->output)) {
                    selected = NULL;
                    break;
                }
                selected = w->output;
            }
        }
        if (selected && selected->name) { puts(selected->name); result = 0; }
        else result = 2; // ambiguous: caller must let the user pick, never guess
    }
    wl_display_disconnect(display);
    while (windows) { struct window *next = windows->next; free(windows); windows = next; }
    while (outputs) { struct output *next = outputs->next; free(outputs->name); free(outputs); outputs = next; }
    return result;
}
