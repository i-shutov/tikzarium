import ctypes as c, ctypes.wintypes as w, time, sys, json
u=c.WinDLL('user32',use_last_error=True);u.SetProcessDPIAware()
u.GetForegroundWindow.restype=w.HWND;u.GetWindowThreadProcessId.argtypes=[w.HWND,c.POINTER(w.DWORD)];u.GetWindowThreadProcessId.restype=w.DWORD;u.ClientToScreen.argtypes=[w.HWND,c.POINTER(w.POINT)]
class MI(c.Structure): _fields_=[('dx',w.LONG),('dy',w.LONG),('mouseData',w.DWORD),('dwFlags',w.DWORD),('time',w.DWORD),('dwExtraInfo',c.c_size_t)]
class KI(c.Structure): _fields_=[('wVk',w.WORD),('wScan',w.WORD),('dwFlags',w.DWORD),('time',w.DWORD),('dwExtraInfo',c.c_size_t)]
class HI(c.Structure): _fields_=[('uMsg',w.DWORD),('wParamL',w.WORD),('wParamH',w.WORD)]
class UI(c.Union): _fields_=[('mi',MI),('ki',KI),('hi',HI)]
class IN(c.Structure): _fields_=[('type',w.DWORD),('u',UI)]
u.SendInput.argtypes=[w.UINT,c.POINTER(IN),c.c_int];u.SendInput.restype=w.UINT
pid=17820; h=330320
fg=u.GetForegroundWindow(); fp=w.DWORD();u.GetWindowThreadProcessId(fg,c.byref(fp))
if fp.value != pid: raise RuntimeError(f'Foreground process mismatch {fp.value}, hwnd={fg}')
def inp(vk,scan=0,flags=0):
 i=IN(type=1,u=UI(ki=KI(vk,scan,flags,0,0))); assert u.SendInput(1,c.byref(i),c.sizeof(i))==1
def keys(vks):
 for vk in vks: inp(0,u.MapVirtualKeyW(vk,0),8)
 for vk in reversed(vks): inp(0,u.MapVirtualKeyW(vk,0),10)
if sys.argv[1]=='click':
 p=w.POINT(int(sys.argv[2]),int(sys.argv[3]));u.ClientToScreen(h,c.byref(p));u.SetCursorPos(p.x,p.y);u.mouse_event(2,0,0,0,0);u.mouse_event(4,0,0,0,0);time.sleep(.4); print(json.dumps({'click': [p.x,p.y]}))
elif sys.argv[1]=='key':
 keys([int(x,0) for x in sys.argv[2:]]);time.sleep(.5);print('sent')
elif sys.argv[1]=='repeat':
 for i in range(int(sys.argv[2])): keys([int(x,0) for x in sys.argv[3:]])
 time.sleep(.5);print('sent repeated keys')
elif sys.argv[1]=='text':
 for b in sys.argv[2].encode('utf-16-le'):
  pass
 s=sys.argv[2].encode('utf-16-le')
 for i in range(0,len(s),2):
  v=int.from_bytes(s[i:i+2],'little');inp(0,v,4);inp(0,v,6)
 time.sleep(.5);print('sent unicode')


