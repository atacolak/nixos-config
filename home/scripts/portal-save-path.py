"""Select a local path; 1 = cancelled, 3 = no portal available."""
import asyncio
import os
import sys
from pathlib import Path
from urllib.parse import unquote_to_bytes, urlsplit
from uuid import uuid4

from dbus_next import Message, MessageType, Variant
from dbus_next.aio import MessageBus


async def choose(name):
    try:
        bus = await MessageBus().connect()
    except OSError:
        return 3
    token = 'shot_' + uuid4().hex
    request = '/org/freedesktop/portal/desktop/request/{}/{}'.format(
        bus.unique_name[1:].replace('.', '_'), token)
    result = asyncio.get_running_loop().create_future()

    def on_signal(msg):
        if (msg.message_type == MessageType.SIGNAL and msg.path == request and
                msg.interface == 'org.freedesktop.portal.Request' and
                msg.member == 'Response' and not result.done()):
            result.set_result((msg.sender, msg.body))

    bus.add_message_handler(on_signal)
    try:
        folder = Path.home() / 'Pictures' / 'Screenshots'
        opts = {'handle_token': Variant('s', token), 'current_name': Variant('s', name),
                'filters': Variant('a(sa(us))', [['PNG images', [[0, '*.png'], [0, '*.PNG']]]])}
        if folder.is_dir():
            opts['current_folder'] = Variant('ay', os.fsencode(folder) + b'\0')
        reply = await bus.call(Message(destination='org.freedesktop.portal.Desktop',
            path='/org/freedesktop/portal/desktop', interface='org.freedesktop.portal.FileChooser',
            member='SaveFile', signature='ssa{sv}', body=['', 'Save screenshot', opts]))
        if reply.message_type == MessageType.ERROR:
            print(reply.error_name, file=sys.stderr)
            return 3
        request, = reply.body
        sender, (code, fields) = await result
        if sender != reply.sender or code not in (0, 1):
            return 2
        if code == 1:
            return 1
        uri = urlsplit(fields['uris'].value[0])
        if uri.scheme != 'file' or uri.netloc not in ('', 'localhost') or not uri.path.startswith('/'):
            raise ValueError('not a local file')
        sys.stdout.buffer.write(unquote_to_bytes(uri.path) + b'\n')
        return 0
    finally:
        bus.disconnect()


if __name__ == '__main__':
    sys.exit(asyncio.run(choose(sys.argv[1])))
