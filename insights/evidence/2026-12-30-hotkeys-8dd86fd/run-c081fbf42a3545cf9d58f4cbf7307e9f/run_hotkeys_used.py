"""Interactive Win11 QA. Run only in the active RDP session, never over SSH."""
import base64
import ctypes as c
import ctypes.wintypes as w
import hashlib
import json
import os
import pathlib
import socket
import subprocess
import sys
import time
import traceback
import uuid

ROOT = pathlib.Path(__file__).resolve().parent
EXE = ROOT / 'Tikzarium-Studio-Tauri' / 'tikzarium-studio-tauri.exe'
EXPECTED_EXE = 'aa499bbf2170dac54d7dc4d83179e7d6aa7c671722a662c870f736dad58ac862'
NODE = r'C:\Program Files\nodejs\node.exe'
OUT = None
u = c.WinDLL('user32', use_last_error=True)
k = c.WinDLL('kernel32', use_last_error=True)
u.GetForegroundWindow.restype = w.HWND
u.GetWindowThreadProcessId.argtypes = [w.HWND, c.POINTER(w.DWORD)]
u.GetWindowThreadProcessId.restype = w.DWORD
u.GetKeyboardLayout.argtypes = [w.DWORD]
u.GetKeyboardLayout.restype = w.HKL
u.LoadKeyboardLayoutW.argtypes = [w.LPCWSTR,w.UINT]
u.LoadKeyboardLayoutW.restype = w.HKL
u.PostMessageW.argtypes = [w.HWND,w.UINT,w.WPARAM,w.LPARAM]
u.PostMessageW.restype = w.BOOL
u.ClientToScreen.argtypes = [w.HWND,c.POINTER(w.POINT)]
u.GetClassNameW.argtypes = [w.HWND,w.LPWSTR,c.c_int]
u.SetForegroundWindow.argtypes = [w.HWND]
u.IsWindowVisible.argtypes = [w.HWND]
u.GetWindow.argtypes = [w.HWND,w.UINT]
u.GetWindow.restype = w.HWND
u.MapVirtualKeyW.argtypes = [w.UINT,w.UINT]
u.MapVirtualKeyW.restype = w.UINT

class GUI(c.Structure):
    _fields_=[('cbSize',w.DWORD),('flags',w.DWORD),('hwndActive',w.HWND),('hwndFocus',w.HWND),('hwndCapture',w.HWND),('hwndMenuOwner',w.HWND),('hwndMoveSize',w.HWND),('hwndCaret',w.HWND),('rcCaret',w.RECT)]
u.GetGUIThreadInfo.argtypes=[w.DWORD,c.POINTER(GUI)]
u.GetGUIThreadInfo.restype=w.BOOL
class MI(c.Structure):
    _fields_=[('dx',w.LONG),('dy',w.LONG),('mouseData',w.DWORD),('dwFlags',w.DWORD),('time',w.DWORD),('dwExtraInfo',c.c_size_t)]
class KI(c.Structure):
    _fields_=[('wVk',w.WORD),('wScan',w.WORD),('dwFlags',w.DWORD),('time',w.DWORD),('dwExtraInfo',c.c_size_t)]
class HI(c.Structure):
    _fields_=[('uMsg',w.DWORD),('wParamL',w.WORD),('wParamH',w.WORD)]
class UNION(c.Union):
    _fields_=[('mi',MI),('ki',KI),('hi',HI)]
class INPUT(c.Structure):
    _fields_=[('type',w.DWORD),('u',UNION)]
u.SendInput.argtypes=[w.UINT,c.POINTER(INPUT),c.c_int]
u.SendInput.restype=w.UINT
u.SetProcessDPIAware()

def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def write(name,obj): (OUT/name).write_text(json.dumps(obj,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
def cdp(expression):
    encoded=base64.b64encode(expression.encode('utf-8')).decode('ascii')
    p=subprocess.run([NODE,str(ROOT/'cdp.js'),'eval',encoded],capture_output=True,encoding='utf-8',timeout=15,check=True)
    return json.loads(p.stdout)
def screenshot(name):
    subprocess.run([NODE,str(ROOT/'cdp.js'),'screenshot',str(OUT/name)],capture_output=True,timeout=15,check=True)
def wait_for(fn, label, timeout=20):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        try:
            value=fn()
            if value: return value
        except (OSError,ValueError,subprocess.SubprocessError): pass
        time.sleep(.2)
    raise RuntimeError('Timed out: '+label)
def foreground():
    hwnd=u.GetForegroundWindow(); pid=w.DWORD(); tid=u.GetWindowThreadProcessId(hwnd,c.byref(pid))
    info=GUI(); info.cbSize=c.sizeof(info)
    if not u.GetGUIThreadInfo(tid,c.byref(info)): raise c.WinError(c.get_last_error())
    fpid=w.DWORD(); ftid=u.GetWindowThreadProcessId(info.hwndFocus,c.byref(fpid)) if info.hwndFocus else 0
    cls=c.create_unicode_buffer(256);u.GetClassNameW(hwnd,cls,len(cls))
    return {'hwnd':hwnd,'pid':pid.value,'thread':tid,'focus':info.hwndFocus,'focus_pid':fpid.value,'focus_thread':ftid,'hkl':f'0x{u.GetKeyboardLayout(ftid)&0xffffffff:08x}','class':cls.value}
def owned(pid, allow_dialog=False):
    s=foreground()
    if s['pid']!=pid or (s['class']=='#32770' and not allow_dialog): raise RuntimeError('Unexpected foreground: '+str(s))
    return s
def input_key(scan,flags):
    item=INPUT(type=1,u=UNION(ki=KI(0,scan,flags,0,0)))
    if u.SendInput(1,c.byref(item),c.sizeof(item))!=1: raise c.WinError(c.get_last_error())
def keys(pid,*vks,dialog=False):
    owned(pid,dialog)
    scans=[(u.MapVirtualKeyW(v,0), 1 if v in (0x23,0x24,0x25,0x26,0x27,0x28) else 0) for v in vks]
    if not all(scan for scan,_ in scans): raise RuntimeError('Cannot map key')
    for scan,ext in scans: input_key(scan,8|ext)
    for scan,ext in reversed(scans): input_key(scan,10|ext)
    time.sleep(.25)
def text_input(pid,text,dialog=False):
    owned(pid,dialog)
    data=text.encode('utf-16-le')
    for i in range(0,len(data),2):
        char=int.from_bytes(data[i:i+2],'little');input_key(char,4);input_key(char,6)
    time.sleep(.3)
def click(pid,hwnd,selector):
    owned(pid)
    rect=cdp(f"(() => {{ const e=document.querySelector({json.dumps(selector)}); if(!e)return null; const r=e.getBoundingClientRect();return {{x:r.x+r.width/2,y:r.y+r.height/2,dpr:devicePixelRatio}}; }})()")
    if not rect or rect['dpr'] <= 0: raise RuntimeError('Unsupported element or scaling: '+str(rect))
    pt=w.POINT(round(rect['x']*rect['dpr']),round(rect['y']*rect['dpr']))
    if not u.ClientToScreen(hwnd,c.byref(pt)): raise c.WinError(c.get_last_error())
    u.SetCursorPos(pt.x,pt.y);u.mouse_event(2,0,0,0,0);u.mouse_event(4,0,0,0,0);time.sleep(.4)
    owned(pid)
def layout(pid,hwnd,lang,log,stage):
    state=owned(pid); desired={'EN':'00000409','RU':'00000419'}[lang]
    hkl=u.LoadKeyboardLayoutW(desired,0)
    if not hkl: raise c.WinError(c.get_last_error())
    for target in [state['focus'],hwnd]:
        if target and not u.PostMessageW(target,0x0050,0,hkl): raise c.WinError(c.get_last_error())
    time.sleep(.5); state=owned(pid)
    log.append({'time':time.time(),'stage':stage,'lang':lang,'win32':state})
    if state['hkl'] != {'EN':'0x04090409','RU':'0x04190419'}[lang]: raise RuntimeError('Layout mismatch: '+str(state))
def gui_state():
    return cdp("(() => ({title:document.title,focus:document.activeElement?.outerHTML?.slice(0,400),query:document.querySelector('input[aria-label=\"Строка поиска в исходном коде\"]')?.value ?? null,editor:document.querySelector('[data-testid=tex-body-textarea]')?.value ?? null,dirty:document.body.innerText.includes('не сохранён')}))()")
def observed_hotkey(pid, hwnd, lang, log, stage, vk, code, key):
    layout(pid,hwnd,lang,log,'before-'+stage)
    count=len(cdp('window.__qaEvents'))
    keys(pid,0x11,vk)
    state=owned(pid)
    log.append({'time':time.time(),'stage':'after-'+stage,'lang':lang,'win32':state})
    if state['hkl'] != {'EN':'0x04090409','RU':'0x04190419'}[lang]: raise RuntimeError('Layout changed during '+stage)
    events=cdp('window.__qaEvents')[count:]
    if not any(e['code']==code and e['key']==key and e['ctrl'] and e['trusted'] and 'tex-body-textarea' in (e['focus'] or '') for e in events):
        raise RuntimeError('Expected editor key event missing: '+json.dumps(events,ensure_ascii=False))
def find_window(pid):
    handles=[]
    @c.WINFUNCTYPE(w.BOOL,w.HWND,w.LPARAM)
    def cb(h,_):
        p=w.DWORD();u.GetWindowThreadProcessId(h,c.byref(p))
        if p.value==pid and u.IsWindowVisible(h) and not u.GetWindow(h,4): handles.append(h)
        return True
    u.EnumWindows(cb,0)
    return handles[0] if handles else None

def run():
    session=w.DWORD();k.ProcessIdToSessionId(os.getpid(),c.byref(session))
    if session.value != 2: raise RuntimeError(f'Expected active RDP Session 2, got {session.value}')
    if sha(EXE)!=EXPECTED_EXE: raise RuntimeError('Wrong EXE SHA-256')
    provenance=json.loads((EXE.parent/'PROVENANCE.json').read_text(encoding='utf-8'))
    if provenance['source_sha']!='8dd86fd0a1591f630d227a9a323d218522f6e5e2': raise RuntimeError('Wrong source revision')
    with socket.socket() as sock:
        if sock.connect_ex(('127.0.0.1',19481))==0: raise RuntimeError('CDP port is already in use')
    env=os.environ.copy();env['WEBVIEW2_USER_DATA_FOLDER']=str(OUT/'webview-profile')
    env['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS']='--remote-debugging-address=127.0.0.1 --remote-debugging-port=19481'
    app=subprocess.Popen([str(EXE)],cwd=str(EXE.parent),env=env)
    log=[]; result={'source_sha':provenance['source_sha'],'exe_sha256':EXPECTED_EXE,'session':session.value,'app_pid':app.pid,'matrix':{}}
    try:
        hwnd=wait_for(lambda:find_window(app.pid),'Studio window')
        u.ShowWindow(hwnd,3);u.SetForegroundWindow(hwnd)
        wait_for(lambda: foreground()['pid']==app.pid,'Studio foreground')
        wait_for(lambda: cdp("Boolean(document.querySelector('[data-testid=tex-body-textarea]'))"),'Studio editor',45)
        cdp("window.__qaEvents=[];window.addEventListener('keydown',e=>window.__qaEvents.push({time:Date.now(),key:e.key,code:e.code,ctrl:e.ctrlKey,shift:e.shiftKey,alt:e.altKey,trusted:e.isTrusted,focus:document.activeElement?.outerHTML?.slice(0,300)}),true);true")
        editor='[data-testid="tex-body-textarea"]'
        query='input[aria-label="Строка поиска в исходном коде"]'
        for lang in ('EN','RU'):
            source=('\\documentclass[tikz,border=4pt]{standalone}\n\\begin{document}\n\\begin{tikzpicture}\n  % SAVEPROBE_'+lang+'_BEFORE\n  \\node at (0,0) {FindProbe'+lang+'};\n\\end{tikzpicture}\n\\end{document}\n').encode('utf-8')
            file=OUT/f'hotkeys-{lang}.tex'; before=OUT/f'before-{lang}.tex'
            if file.exists() or before.exists(): raise RuntimeError('Test file already exists')
            file.write_bytes(source);before.write_bytes(source)
            click(app.pid,hwnd,editor);layout(app.pid,hwnd,lang,log,'before-open')
            keys(app.pid,0x11,0x4f)
            wait_for(lambda: foreground()['pid']==app.pid and foreground()['class']=='#32770','Open dialog')
            time.sleep(3)
            text_input(app.pid,str(file),dialog=True);keys(app.pid,0x0d,dialog=True)
            wait_for(lambda: f'hotkeys-{lang}.tex' in (gui_state()['title'] or ''),'active file')
            click(app.pid,hwnd,editor)
            layout(app.pid,hwnd,lang,log,'before-edit')
            keys(app.pid,0x11,0x24);keys(app.pid,0x28);keys(app.pid,0x23)
            for _ in range(6): keys(app.pid,0x08)
            text_input(app.pid,'AFTER')
            state=gui_state();write(f'{lang}-before-save.json',state)
            if f'SAVEPROBE_{lang}_AFTER' not in state['editor'] or not state['dirty']: raise RuntimeError('Edit or dirty marker not observed')
            if file.read_bytes()!=source: raise RuntimeError('Disk changed before save')
            screenshot(f'{lang}-before-save.png')
            observed_hotkey(app.pid,hwnd,lang,log,'ctrl-s',0x53,'KeyS',{'EN':'s','RU':'ы'}[lang])
            expected=source.replace(f'SAVEPROBE_{lang}_BEFORE'.encode(),f'SAVEPROBE_{lang}_AFTER'.encode(),1)
            wait_for(lambda:file.read_bytes()==expected,'save bytes')
            wait_for(lambda:not gui_state()['dirty'],'cleared dirty state')
            write(f'{lang}-after-save.json',gui_state());screenshot(f'{lang}-after-save.png')
            result['matrix'][f'{lang}/Ctrl+S']={'status':'PASS','before_sha256':sha(before),'after_sha256':sha(file),'expected_sha256':hashlib.sha256(expected).hexdigest()}
            observed_hotkey(app.pid,hwnd,lang,log,'first-ctrl-f',0x46,'KeyF',{'EN':'f','RU':'а'}[lang])
            wait_for(lambda: cdp(f"document.activeElement===document.querySelector({json.dumps(query)})"),'first search focus')
            keys(app.pid,0x11,0x41);text_input(app.pid,'FindProbe'+lang)
            click(app.pid,hwnd,editor)
            if not cdp(f"document.activeElement===document.querySelector({json.dumps(editor)})"): raise RuntimeError('Editor did not receive focus')
            observed_hotkey(app.pid,hwnd,lang,log,'repeat-ctrl-f',0x46,'KeyF',{'EN':'f','RU':'а'}[lang])
            time.sleep(.5);state=gui_state();write(f'{lang}-after-repeat-find.json',state);screenshot(f'{lang}-after-repeat-find.png')
            focused=cdp(f"document.activeElement===document.querySelector({json.dumps(query)})")
            result['matrix'][f'{lang}/Ctrl+F']={'status':'PASS' if focused and state['query']=='FindProbe'+lang else 'FAIL','query':state['query'],'search_focused':focused}
            keys(app.pid,0x1b)
    finally:
        try: write('events.json',cdp('window.__qaEvents'))
        except Exception as exc: write('events-error.json',{'error':str(exc)})
        write('hkl-readings.json',log);write('result.json',result)
        app.terminate()
        try: app.wait(timeout=10)
        except subprocess.TimeoutExpired: pass
    return result

if __name__=='__main__':
    OUT=ROOT/('run-'+uuid.uuid4().hex)
    OUT.mkdir()
    print('QA_OUTPUT='+str(OUT),flush=True)
    try:
        print(json.dumps(run(),ensure_ascii=False,indent=2))
    except Exception:
        (OUT/'error.txt').write_text(traceback.format_exc(),encoding='utf-8')
        print(traceback.format_exc(),file=sys.stderr)
        sys.exit(1)


