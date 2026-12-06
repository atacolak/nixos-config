"""Relay the internal KMonad Caps gesture to the COSMIC user session."""

import errno
import os
import select
import signal
import struct
import subprocess
import sys
import time

INPUT_EVENT = struct.Struct("@llHHi")  # sfnix's x86_64 Linux evdev ABI
EV_KEY, KEY_UNKNOWN = 1, 240
EV_SYN, SYN_REPORT, SYN_DROPPED = 0, 0, 3
HOLD_SECONDS = 0.300


def stop(*_):
    raise SystemExit(0)



def send(fifo, edge):
    try:
        fd = os.open(fifo, os.O_WRONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    except OSError as error:
        if error.errno == errno.ENXIO:  # no COSMIC session listening
            return
        raise
    try:
        os.write(fd, edge)
    except BrokenPipeError:
        pass  # the COSMIC session ended
    finally:
        os.close(fd)


def relay(device, fifo):
    armed = dropped = False
    held = set()
    with open(device, "rb", buffering=0) as source:
        try:
            while data := source.read(INPUT_EVENT.size * 32):
                for _, _, kind, code, value in INPUT_EVENT.iter_unpack(data):
                    if kind == EV_SYN and code == SYN_DROPPED:
                        dropped = True
                        held.clear()
                    elif dropped and kind == EV_SYN and code == SYN_REPORT:
                        dropped = False
                    elif not dropped and kind == EV_KEY and value in (0, 1):
                        if code == KEY_UNKNOWN:
                            if value == 1 and not held and not armed:
                                send(fifo, b"+")
                                armed = True
                                continue
                        elif value == 1:
                            held.add(code)
                            continue  # KMonad releases the marker on a chord
                        else:
                            held.discard(code)
                            continue
                    else:
                        continue
                    if armed:
                        send(fifo, b"-")
                        armed = False
        except OSError as error:
            if error.errno != errno.ENODEV:
                raise
        finally:
            if armed:
                send(fifo, b"-")


def session(fifo, busctl):
    def overview(method):
        result = subprocess.run(
            [busctl, "--user", "--auto-start=no", "--timeout=1s", "call",
             "com.system76.CosmicWorkspaces", "/com/system76/CosmicWorkspaces",
             "com.system76.CosmicWorkspaces", method],
            check=False,
        )
        return result.returncode == 0

    fd = os.open(fifo, os.O_RDWR | os.O_NONBLOCK | os.O_NOFOLLOW)
    deadline = None
    showing = False
    try:
        while True:
            timeout = None if deadline is None else max(0, deadline - time.monotonic())
            readable, _, _ = select.select([fd], [], [], timeout)
            if not readable:
                deadline = None
                showing = overview("Show")
                continue
            for edge in os.read(fd, 4096):
                if edge == ord("+") and not showing and deadline is None:
                    deadline = time.monotonic() + HOLD_SECONDS
                elif edge == ord("-"):
                    deadline = None
                    if showing:
                        showing = not overview("Hide")
    finally:
        try:
            if showing:
                overview("Hide")
        finally:
            os.close(fd)


if __name__ == "__main__":
    mode, *arguments = sys.argv[1:]
    signal.signal(signal.SIGTERM, stop)
    (relay if mode == "input" else session)(*arguments)
