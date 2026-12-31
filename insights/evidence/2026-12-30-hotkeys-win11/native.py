import ctypes as c, ctypes.wintypes as w, os, sys, json, time
u=c.WinDLL('user32',use_last_error=True); k=c.WinDLL('kernel32',use_last_error=True)
for name, restype, argtypes in [
 ('GetForegroundWindow',w.HWND,[]),('GetFocus',w.HWND,[]),('GetWindowThreadProcessId',w.DWORD,[w.HWND,c.POINTER(w.DWORD)]),('GetKeyboardLayout',w.HKL,[w.DWORD]),('LoadKeyboardLayoutW',w.HKL,[w.LPCWSTR,w.UINT]),('PostMessageW',w.BOOL,[w.HWND,w.UINT,w.WPARAM,w.LPARAM]),('SetForegroundWindow',w.BOOL,[w.HWND]),('GetWindowRect',w.BOOL,[w.HWND,c.POINTER(w.RECT)]),('ClientToScreen',w.BOOL,[w.HWND,c.POINTER(w.POINT)]),('ShowWindow',w.BOOL,[w.HWND,c.c_int])]:
 fn=getattr(u,name);fn.restype=restype;fn.argtypes=argtypes
class GUI(c.Structure):
 _fields_=[('cbSize',w.DWORD),('flags',w.DWORD),('hwndActive',w.HWND),('hwndFocus',w.HWND),('hwndCapture',w.HWND),('hwndMenuOwner',w.HWND),('hwndMoveSize',w.HWND),('hwndCaret',w.HWND),('rcCaret',w.RECT)]
u.GetGUIThreadInfo.argtypes=[w.DWORD,c.POINTER(GUI)];u.GetGUIThreadInfo.restype=w.BOOL
u.SetProcessDPIAware()
pid=17820; handles=[]
@c.WINFUNCTYPE(w.BOOL,w.HWND,w.LPARAM)
def enum(h,l):
 p=w.DWORD(); u.GetWindowThreadProcessId(h,c.byref(p))
 if p.value==pid and u.IsWindowVisible(h) and u.GetWindow(h,4)==0: handles.append(h)
 return True
u.EnumWindows(enum,0)
if not handles: raise RuntimeError('No window for process')
h=handles[0]
def state():
 fg=u.GetForegroundWindow(); pid2=w.DWORD(); tid=u.GetWindowThreadProcessId(fg,c.byref(pid2)); g=GUI();g.cbSize=c.sizeof(g);u.GetGUIThreadInfo(tid,c.byref(g)); fh=g.hwndFocus; fpid=w.DWORD();ftid=u.GetWindowThreadProcessId(fh,c.byref(fpid)) if fh else tid
 return {'main':h,'fg':fg,'fgpid':pid2.value,'focus':fh,'focuspid':fpid.value,'thread':ftid,'hkl':hex(u.GetKeyboardLayout(ftid) & 0xffffffff)}
def activate():
 u.ShowWindow(h,9);u.SetForegroundWindow(h);time.sleep(.4);print(json.dumps(state()))
def layout(lang):
 s=state(); assert s['fgpid']==pid, s
 desired={'en':'00000409','ru':'00000419'}[lang]; hkl=u.LoadKeyboardLayoutW(desired,0); assert hkl
 for target in [s['focus'],h]:
  if target:u.PostMessageW(target,0x0050,0,hkl)
 time.sleep(.8); print(json.dumps({'requested':desired,'after':state()}))
if sys.argv[1]=='state': print(json.dumps(state()))
elif sys.argv[1]=='activate': activate()
elif sys.argv[1]=='layout': layout(sys.argv[2])
# Additional keyboard and pointer commands use Windows SendInput.
