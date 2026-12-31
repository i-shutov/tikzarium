"""Win32 input and small desktop ROI sampling for a disposable Studio QA window.

Run inside the test application's interactive Windows session. Stdin/stdout
carry UTF-8 JSON Lines. All timestamps use perf_counter_ns and are strings so
the CDP driver can parse them as BigInt without losing precision.
"""

from __future__ import annotations

import base64
import ctypes as c
from ctypes import wintypes as w
import hashlib
import json
import re
import sys
import time


DIALOG_CLASS = '#32770'
MAX_ROI_PIXELS = 65_536
MAX_TEXT_UNITS = 1_024
MAX_TIMEOUT_MS = 120_000
POLL_INTERVAL_SECONDS = 0.001
DIGEST = re.compile(r'[0-9a-f]{64}\Z')
KEYS = {
    'Enter': (0x0D,),
    'Backspace': (0x08,),
    'Ctrl+A': (0x11, 0x41),
    'Ctrl+Z': (0x11, 0x5A),
    'Ctrl+S': (0x11, 0x53),
}
KEYUP = 0x0002
UNICODE = 0x0004
SRCCOPY = 0x00CC0020
CAPTUREBLT = 0x40000000


class MouseInput(c.Structure):
    _fields_ = [('dx', w.LONG), ('dy', w.LONG), ('data', w.DWORD),
                ('flags', w.DWORD), ('time', w.DWORD), ('extra', c.c_size_t)]


class KeyboardInput(c.Structure):
    _fields_ = [('virtual', w.WORD), ('scan', w.WORD), ('flags', w.DWORD),
                ('time', w.DWORD), ('extra', c.c_size_t)]


class InputPayload(c.Union):
    _fields_ = [('mouse', MouseInput), ('keyboard', KeyboardInput)]


class Input(c.Structure):
    _fields_ = [('kind', w.DWORD), ('payload', InputPayload)]


class BitmapInfoHeader(c.Structure):
    _fields_ = [('size', w.DWORD), ('width', w.LONG), ('height', w.LONG),
                ('planes', w.WORD), ('bit_count', w.WORD), ('compression', w.DWORD),
                ('size_image', w.DWORD), ('x_pixels_per_meter', w.LONG),
                ('y_pixels_per_meter', w.LONG), ('colors_used', w.DWORD),
                ('colors_important', w.DWORD)]


class BitmapInfo(c.Structure):
    _fields_ = [('header', BitmapInfoHeader), ('colors', w.DWORD * 1)]


class MonitorInfo(c.Structure):
    _fields_ = [('size', w.DWORD), ('bounds', w.RECT), ('work', w.RECT),
                ('flags', w.DWORD), ('device', w.WCHAR * 32)]


EnumWindowsCallback = c.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
user32 = c.WinDLL('user32', use_last_error=True)
gdi32 = c.WinDLL('gdi32', use_last_error=True)
kernel32 = c.WinDLL('kernel32', use_last_error=True)


def declare(library, name, result, *arguments):
    function = getattr(library, name)
    function.argtypes = arguments
    function.restype = result
    return function


declare(user32, 'SetProcessDpiAwarenessContext', w.BOOL, w.HANDLE)
declare(user32, 'GetThreadDpiAwarenessContext', w.HANDLE)
declare(user32, 'GetAwarenessFromDpiAwarenessContext', c.c_int, w.HANDLE)
declare(user32, 'GetDpiForWindow', w.UINT, w.HWND)
declare(user32, 'GetForegroundWindow', w.HWND)
declare(user32, 'GetWindowThreadProcessId', w.DWORD, w.HWND, c.POINTER(w.DWORD))
declare(user32, 'GetClassNameW', c.c_int, w.HWND, w.LPWSTR, c.c_int)
declare(user32, 'GetClientRect', w.BOOL, w.HWND, c.POINTER(w.RECT))
declare(user32, 'ClientToScreen', w.BOOL, w.HWND, c.POINTER(w.POINT))
declare(user32, 'IsWindowVisible', w.BOOL, w.HWND)
declare(user32, 'IsIconic', w.BOOL, w.HWND)
declare(user32, 'GetWindow', w.HWND, w.HWND, w.UINT)
declare(user32, 'WindowFromPoint', w.HWND, w.POINT)
declare(user32, 'GetAncestor', w.HWND, w.HWND, w.UINT)
declare(user32, 'EnumWindows', w.BOOL, EnumWindowsCallback, w.LPARAM)
declare(user32, 'MonitorFromWindow', w.HMONITOR, w.HWND, w.DWORD)
declare(user32, 'GetMonitorInfoW', w.BOOL, w.HMONITOR, c.POINTER(MonitorInfo))
declare(user32, 'GetSystemMetrics', c.c_int, c.c_int)
declare(user32, 'GetDC', w.HDC, w.HWND)
declare(user32, 'ReleaseDC', c.c_int, w.HWND, w.HDC)
declare(user32, 'SendInput', w.UINT, w.UINT, c.POINTER(Input), c.c_int)
declare(gdi32, 'CreateDCW', w.HDC, w.LPCWSTR, w.LPCWSTR, w.LPCWSTR, c.c_void_p)
declare(gdi32, 'GetDeviceCaps', c.c_int, w.HDC, c.c_int)
declare(gdi32, 'CreateCompatibleDC', w.HDC, w.HDC)
declare(gdi32, 'CreateCompatibleBitmap', w.HBITMAP, w.HDC, c.c_int, c.c_int)
declare(gdi32, 'SelectObject', w.HGDIOBJ, w.HDC, w.HGDIOBJ)
declare(gdi32, 'DeleteObject', w.BOOL, w.HGDIOBJ)
declare(gdi32, 'DeleteDC', w.BOOL, w.HDC)
declare(gdi32, 'BitBlt', w.BOOL, w.HDC, c.c_int, c.c_int, c.c_int, c.c_int,
        w.HDC, c.c_int, c.c_int, w.DWORD)
declare(gdi32, 'GetDIBits', c.c_int, w.HDC, w.HBITMAP, w.UINT, w.UINT,
        c.c_void_p, c.POINTER(BitmapInfo), w.UINT)
declare(kernel32, 'GetCurrentProcessId', w.DWORD)
declare(kernel32, 'ProcessIdToSessionId', w.BOOL, w.DWORD, c.POINTER(w.DWORD))


def require(result, operation):
    if not result:
        raise OSError(f'{operation} failed (Win32 error {c.get_last_error()})')
    return result


def configure_dpi_awareness():
    # DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, scoped to this Python process.
    if not user32.SetProcessDpiAwarenessContext(w.HANDLE(-4)):
        active = user32.GetThreadDpiAwarenessContext()
        if user32.GetAwarenessFromDpiAwarenessContext(active) != 2:
            raise RuntimeError('Per-monitor DPI awareness is unavailable in this process')


def window_pid(hwnd):
    pid = w.DWORD()
    require(user32.GetWindowThreadProcessId(hwnd, c.byref(pid)), 'GetWindowThreadProcessId')
    return pid.value


def window_class(hwnd):
    buffer = c.create_unicode_buffer(256)
    require(user32.GetClassNameW(hwnd, buffer, len(buffer)), 'GetClassNameW')
    return buffer.value


def session_id(pid):
    session = w.DWORD()
    require(kernel32.ProcessIdToSessionId(pid, c.byref(session)), 'ProcessIdToSessionId')
    return session.value


def client_geometry(hwnd):
    rect, origin = w.RECT(), w.POINT()
    require(user32.GetClientRect(hwnd, c.byref(rect)), 'GetClientRect')
    require(user32.ClientToScreen(hwnd, c.byref(origin)), 'ClientToScreen')
    return {'x': origin.x, 'y': origin.y,
            'width': rect.right - rect.left, 'height': rect.bottom - rect.top}


def foreground(pid, main, expected_kind=None, *, allow_missing=False):
    hwnd = user32.GetForegroundWindow()
    if not hwnd and allow_missing:
        return None
    if not hwnd or window_pid(hwnd) != pid:
        raise RuntimeError('The test process does not own the foreground window')
    class_name = window_class(hwnd)
    if hwnd == main and class_name != DIALOG_CLASS:
        kind = 'main'
        if user32.IsIconic(hwnd):
            raise RuntimeError('The main test window is minimized')
    elif class_name == DIALOG_CLASS:
        kind = 'dialog'
    else:
        raise RuntimeError(f'Unexpected foreground window class {class_name!r} in the test process')
    if expected_kind is not None and kind != expected_kind:
        raise RuntimeError(f'Expected foreground {expected_kind}, got {kind}')
    return hwnd, kind, class_name


def main_window(pid):
    candidates = []

    @EnumWindowsCallback
    def collect(hwnd, lparam):
        try:
            # GW_OWNER = 4. The open dialog is never a main-window candidate.
            if (user32.IsWindowVisible(hwnd) and not user32.IsIconic(hwnd)
                    and not user32.GetWindow(hwnd, 4) and window_pid(hwnd) == pid
                    and window_class(hwnd) != DIALOG_CLASS):
                rect = client_geometry(hwnd)
                candidates.append((rect['width'] * rect['height'], hwnd))
        except OSError:
            # A window can disappear during EnumWindows.
            pass
        return True

    require(user32.EnumWindows(collect, 0), 'EnumWindows')
    if not candidates or max(candidates)[0] <= 0:
        raise RuntimeError('No visible main window in the test process')
    return max(candidates)[1]


def monitor_info(hwnd):
    # MONITOR_DEFAULTTONEAREST = 2. Device context is used only for refresh rate.
    handle = require(user32.MonitorFromWindow(hwnd, 2), 'MonitorFromWindow')
    info = MonitorInfo(size=c.sizeof(MonitorInfo))
    require(user32.GetMonitorInfoW(handle, c.byref(info)), 'GetMonitorInfoW')
    display = gdi32.CreateDCW('DISPLAY', info.device, None, None)
    hz = 0
    if display:
        try:
            hz = gdi32.GetDeviceCaps(display, 116)  # VREFRESH
        finally:
            gdi32.DeleteDC(display)
    bounds = info.bounds
    return {'device': info.device, 'left': bounds.left, 'top': bounds.top,
            'right': bounds.right, 'bottom': bounds.bottom, 'refreshHz': hz if hz > 1 else None}


def virtual_screen():
    return dict(zip(('x', 'y', 'width', 'height'), map(user32.GetSystemMetrics, (76, 77, 78, 79))))


def validate_roi(roi, main, active):
    if not isinstance(roi, list) or len(roi) != 4 or any(type(value) is not int for value in roi):
        raise ValueError('ROI must be [x, y, width, height] in desktop pixels')
    x, y, width, height = roi
    if width <= 0 or height <= 0 or width * height > MAX_ROI_PIXELS:
        raise ValueError(f'ROI dimensions must be positive and cover at most {MAX_ROI_PIXELS} pixels')
    for rect in (client_geometry(main), virtual_screen()):
        if (x < rect['x'] or y < rect['y'] or x + width > rect['x'] + rect['width']
                or y + height > rect['y'] + rect['height']):
            raise ValueError('ROI falls outside the test client or virtual desktop')
    # Reject an unrelated window obscuring an edge or the center of the test ROI.
    for px, py in ((x, y), (x + width - 1, y), (x, y + height - 1),
                   (x + width - 1, y + height - 1), (x + width // 2, y + height // 2)):
        hit = user32.WindowFromPoint(w.POINT(px, py))
        root = user32.GetAncestor(hit, 2) if hit else None  # GA_ROOT
        if root not in (main, active):
            raise RuntimeError('The test window does not cover the ROI')


class DesktopCapture:
    """Reuse a compatible memory DC/bitmap while polling one bounded ROI."""

    def __init__(self, roi):
        self.x, self.y, self.width, self.height = roi
        self.desktop = self.memory = self.bitmap = None
        self.bgra = c.create_string_buffer(self.width * self.height * 4)
        self.info = BitmapInfo(header=BitmapInfoHeader(
            size=c.sizeof(BitmapInfoHeader), width=self.width, height=-self.height,
            planes=1, bit_count=32, compression=0))  # Top-down BI_RGB.

    def __enter__(self):
        try:
            self.desktop = require(user32.GetDC(None), 'GetDC')
            self.memory = require(gdi32.CreateCompatibleDC(self.desktop), 'CreateCompatibleDC')
            self.bitmap = require(
                gdi32.CreateCompatibleBitmap(self.desktop, self.width, self.height),
                'CreateCompatibleBitmap')
        except BaseException:
            self.close()
            raise
        return self

    def __exit__(self, *_):
        self.close()

    def close(self):
        if self.memory:
            gdi32.DeleteDC(self.memory)
        if self.bitmap:
            gdi32.DeleteObject(self.bitmap)
        if self.desktop:
            user32.ReleaseDC(None, self.desktop)
        self.desktop = self.memory = self.bitmap = None

    def sample(self):
        previous = require(gdi32.SelectObject(self.memory, self.bitmap), 'SelectObject')
        try:
            require(gdi32.BitBlt(self.memory, 0, 0, self.width, self.height,
                                 self.desktop, self.x, self.y, SRCCOPY | CAPTUREBLT), 'BitBlt')
        finally:
            # GetDIBits requires a bitmap that is not selected into a DC.
            require(gdi32.SelectObject(self.memory, previous), 'Restore selected bitmap')
        rows = gdi32.GetDIBits(self.desktop, self.bitmap, 0, self.height, self.bgra,
                               c.byref(self.info), 0)
        stamp = time.perf_counter_ns()
        if rows != self.height:
            raise OSError(f'GetDIBits returned {rows}/{self.height} rows (Win32 error {c.get_last_error()})')
        raw = self.bgra.raw
        rgb = bytearray(self.width * self.height * 3)
        rgb[0::3] = raw[2::4]
        rgb[1::3] = raw[1::4]
        rgb[2::3] = raw[0::4]
        return stamp, hashlib.sha256(rgb).hexdigest(), rgb


def input_batch(request, optional=False):
    key, text = request.get('key'), request.get('text')
    if key is not None and text is not None:
        raise ValueError('Provide key or text, not both')
    if key is not None:
        if not isinstance(key, str) or key not in KEYS:
            raise ValueError(f'Unsupported key {key!r}')
        virtual = KEYS[key]
        keys = [KeyboardInput(vk, 0, 0) for vk in virtual]
        keys += [KeyboardInput(vk, 0, KEYUP) for vk in reversed(virtual)]
    elif text is not None:
        if not isinstance(text, str) or not text:
            raise ValueError('Text must be a non-empty string')
        raw = text.encode('utf-16-le')
        if len(raw) > MAX_TEXT_UNITS * 2:
            raise ValueError(f'Text exceeds {MAX_TEXT_UNITS} UTF-16 code units')
        keys = []
        for offset in range(0, len(raw), 2):
            unit = int.from_bytes(raw[offset:offset + 2], 'little')
            keys.extend((KeyboardInput(0, unit, UNICODE), KeyboardInput(0, unit, UNICODE | KEYUP)))
    elif optional:
        return None
    else:
        raise ValueError('A key or text is required')
    return (Input * len(keys))(*(Input(1, InputPayload(keyboard=key)) for key in keys))


def send(pid, main, batch, kind):
    foreground(pid, main, kind)
    stamp = time.perf_counter_ns()
    count = user32.SendInput(len(batch), batch, c.sizeof(Input))
    if count != len(batch):
        raise OSError(f'SendInput accepted {count}/{len(batch)} events (Win32 error {c.get_last_error()})')
    return stamp


def watch(request, pid, main, active, kind):
    expected = request.get('expected')
    if (not isinstance(expected, list) or not expected or len(expected) > 256
            or any(not isinstance(sha, str) or not DIGEST.fullmatch(sha) for sha in expected)):
        raise ValueError('Expected must contain 1–256 lowercase SHA-256 digests')
    expected = set(expected)
    timeout_ms = request.get('timeoutMs')
    if type(timeout_ms) is not int or not 1 <= timeout_ms <= MAX_TIMEOUT_MS:
        raise ValueError(f'timeoutMs must be in [1, {MAX_TIMEOUT_MS}]')
    batch = input_batch(request, optional=True)
    roi = request.get('roi')
    validate_roi(roi, main, active)
    with DesktopCapture(roi) as capture:
        baseline_ns, baseline_sha, _ = capture.sample()
        if baseline_sha in expected:
            raise RuntimeError('Baseline already matches an expected frame; no input was sent')
        input_ns = send(pid, main, batch, kind) if batch is not None else None
        deadline = (input_ns or baseline_ns) + timeout_ms * 1_000_000
        previous_ns = baseline_ns
        matched_ns = matched_sha = None
        samples = gap = 0
        while time.perf_counter_ns() < deadline:
            # A dialog can relinquish foreground briefly while reopening the editor.
            # Guard again before exposing a result, and never capture from another app.
            if foreground(pid, main, allow_missing=True) is None:
                time.sleep(POLL_INTERVAL_SECONDS)
                continue
            stamp, sha, _ = capture.sample()
            samples += 1
            gap = max(gap, stamp - previous_ns)
            previous_ns = stamp
            if stamp <= deadline and sha in expected:
                matched_ns, matched_sha = stamp, sha
                break
            time.sleep(POLL_INTERVAL_SECONDS)
        active, _, _ = foreground(pid, main)
        validate_roi(roi, main, active)
    return {
        'status': 'match' if matched_ns is not None else 'timeout',
        'baselineSha256': baseline_sha,
        'baselineQpcNs': str(baseline_ns),
        'inputQpcNs': str(input_ns) if input_ns is not None else None,
        'matchedSha256': matched_sha,
        'matchQpcNs': str(matched_ns) if matched_ns is not None else None,
        'samples': samples,
        'maxPollGapNs': str(gap),
    }


def handle(request):
    if not isinstance(request, dict) or 'id' not in request:
        raise ValueError('Expected a JSON request with id')
    pid = request.get('pid')
    if type(pid) is not int or not 0 < pid <= 0xFFFFFFFF:
        raise ValueError('A positive Win32 process ID is required')
    session = session_id(pid)
    if not session or session != session_id(kernel32.GetCurrentProcessId()):
        raise RuntimeError('The test process must share this interactive Windows session')
    kind = request.get('foregroundKind')
    if kind is not None and kind not in ('main', 'dialog'):
        raise ValueError('foregroundKind must be main or dialog')
    main = main_window(pid)
    active, active_kind, class_name = foreground(pid, main, kind)
    if 'foregroundHwnd' in request and request['foregroundHwnd'] != str(active):
        raise RuntimeError('The expected dialog is no longer in the foreground')
    op = request.get('op')
    if op == 'info':
        return {'pid': pid, 'hwnd': str(main), 'foregroundHwnd': str(active),
                'foregroundKind': active_kind, 'foregroundClass': class_name,
                'client': client_geometry(main), 'sessionId': session,
                'dpi': require(user32.GetDpiForWindow(main), 'GetDpiForWindow'),
                'monitor': monitor_info(main), 'virtualScreen': virtual_screen(),
                'qpcNs': str(time.perf_counter_ns())}
    if op == 'send':
        stamp = send(pid, main, input_batch(request), kind)
        foreground(pid, main)
        return {'inputQpcNs': str(stamp)}
    if op == 'capture':
        roi = request.get('roi')
        validate_roi(roi, main, active)
        with DesktopCapture(roi) as capture:
            stamp, sha, rgb = capture.sample()
        active, _, _ = foreground(pid, main, kind)
        validate_roi(roi, main, active)
        result = {'sha256': sha, 'qpcNs': str(stamp), 'width': roi[2], 'height': roi[3]}
        if request.get('debug') is True:
            result['rgbBase64'] = base64.b64encode(rgb).decode('ascii')
        return result
    if op == 'watch':
        return watch(request, pid, main, active, kind)
    raise ValueError(f'Unknown operation {op!r}')


def main():
    sys.stdin.reconfigure(encoding='utf-8')
    sys.stdout.reconfigure(encoding='utf-8')
    configure_dpi_awareness()
    for line in sys.stdin:
        if not line.strip():
            continue
        request_id = None
        try:
            request = json.loads(line)
            if isinstance(request, dict):
                request_id = request.get('id')
            response = {'id': request_id, 'ok': True, 'result': handle(request)}
        except Exception as error:
            response = {'id': request_id, 'ok': False,
                        'error': {'type': type(error).__name__, 'message': str(error)}}
        print(json.dumps(response, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
