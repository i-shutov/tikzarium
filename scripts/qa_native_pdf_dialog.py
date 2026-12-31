"""Enter an absolute QA file path in a dialog owned by the test Studio process."""

import ctypes as c
from ctypes import wintypes as w
from pathlib import Path
import sys
import time


user32 = c.WinDLL('user32', use_last_error=True)
user32.GetForegroundWindow.restype = w.HWND
user32.GetWindowThreadProcessId.argtypes = [w.HWND, c.POINTER(w.DWORD)]
user32.GetClassNameW.argtypes = [w.HWND, w.LPWSTR, c.c_int]


class MouseInput(c.Structure):
    _fields_ = [('dx', w.LONG), ('dy', w.LONG), ('data', w.DWORD),
                ('flags', w.DWORD), ('time', w.DWORD), ('extra', c.c_size_t)]


class KeyboardInput(c.Structure):
    _fields_ = [('virtual', w.WORD), ('scan', w.WORD), ('flags', w.DWORD),
                ('time', w.DWORD), ('extra', c.c_size_t)]


class InputPayload(c.Union):
    _fields_ = [('keyboard', KeyboardInput), ('mouse', MouseInput)]


class Input(c.Structure):
    _fields_ = [('kind', w.DWORD), ('payload', InputPayload)]


user32.SendInput.argtypes = [w.UINT, c.POINTER(Input), c.c_int]
user32.SendInput.restype = w.UINT


def owned_dialog(pid):
    hwnd = user32.GetForegroundWindow()
    actual_pid = w.DWORD()
    user32.GetWindowThreadProcessId(hwnd, c.byref(actual_pid))
    class_name = c.create_unicode_buffer(256)
    user32.GetClassNameW(hwnd, class_name, len(class_name))
    return hwnd if actual_pid.value == pid and class_name.value == '#32770' else None


def send(pid, expected, *keys):
    if owned_dialog(pid) != expected:
        raise RuntimeError('Test dialog lost focus before input')
    batch = (Input * len(keys))(*(Input(1, InputPayload(keyboard=key)) for key in keys))
    if user32.SendInput(len(keys), batch, c.sizeof(Input)) != len(keys):
        raise c.WinError(c.get_last_error())


def main(pid, action, file):
    root = Path(__file__).resolve().parent
    target = Path(file).resolve()
    if not target.is_relative_to(root):
        raise ValueError(f'Path outside QA workspace: {target}')
    if action == 'open':
        if target.suffix != '.tex' or not target.is_file():
            raise ValueError(f'Expected an existing .tex fixture: {target}')
    elif action != 'save' or target.suffix != '.pdf' or target.exists():
        raise ValueError(f'Expected a new .pdf destination: {target}')
    deadline = time.monotonic() + 10
    hwnd = None
    while hwnd is None and time.monotonic() < deadline:
        hwnd = owned_dialog(pid)
        time.sleep(0.1)
    if hwnd is None:
        raise RuntimeError('Expected the test file dialog in the foreground')
    # The Win11 file dialog appears before its filename control is ready.
    time.sleep(3)
    send(pid, hwnd, KeyboardInput(0x11, 0, 0), KeyboardInput(0x41, 0, 0),
         KeyboardInput(0x41, 0, 2), KeyboardInput(0x11, 0, 2))
    raw = str(target).encode('utf-16-le')
    for offset in range(0, len(raw), 2):
        code = int.from_bytes(raw[offset:offset + 2], 'little')
        send(pid, hwnd, KeyboardInput(0, code, 4), KeyboardInput(0, code, 6))
    send(pid, hwnd, KeyboardInput(0x0D, 0, 0), KeyboardInput(0x0D, 0, 2))


if __name__ == '__main__':
    main(int(sys.argv[1]), sys.argv[2], sys.argv[3])
