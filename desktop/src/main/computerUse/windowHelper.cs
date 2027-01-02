using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

public static class DcWindowHelper {
  const int MaxPopups = 4;
  const int MaxSelection = 4000;
  const int MaxValue = 200;
  const int FocusTimeoutMs = 1500;
  const uint QueryLimited = 0x1000;
  const int WsCaption = 0x00C00000;
  const int WsExTopmost = 0x8, WsExTransparent = 0x20, WsExToolWindow = 0x80, WsExNoActivate = 0x08000000;

  delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] struct Point { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct GuiThreadInfo {
    public int Size, Flags;
    public IntPtr Active, Focus, Capture, MenuOwner, MoveSize, Caret;
    public Rect CaretRect;
  }
  [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
    void BindToHandler(IntPtr context, ref Guid handler, ref Guid riid, out IntPtr result);
    void GetParent(out IShellItem parent);
    void GetDisplayName(int form, [MarshalAs(UnmanagedType.LPWStr)] out string name);
  }

  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc callback, IntPtr lParam);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint command);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd, int index);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
  [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref GuiThreadInfo info);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hwnd, IntPtr hdc, uint flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder buffer, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder buffer, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint message, ref int wParam, ref int lParam, uint flags, uint timeout, out IntPtr result);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint message, IntPtr wParam, StringBuilder lParam, uint flags, uint timeout, out IntPtr result);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out Rect value, int size);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out int value, int size);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder buffer, ref uint size);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern int GetApplicationUserModelId(IntPtr process, ref uint length, StringBuilder buffer);
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr context, ref Guid riid, out IShellItem item);

  delegate IntPtr HookProc(int code, IntPtr message, IntPtr data);
  [StructLayout(LayoutKind.Sequential)] struct KeyEvent { public int Key, Scan, Flags, Time; public IntPtr Extra; }
  [StructLayout(LayoutKind.Sequential)] struct MouseEvent { public Point At; public int Data, Flags, Time; public IntPtr Extra; }
  [StructLayout(LayoutKind.Sequential)] struct Message { public IntPtr Hwnd; public int Id; public IntPtr W, L; public int Time; public Point At; }
  [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int kind, HookProc proc, IntPtr module, uint thread);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr message, IntPtr data);
  [DllImport("user32.dll")] static extern int GetMessage(out Message message, IntPtr hwnd, uint min, uint max);
  [DllImport("user32.dll")] static extern bool PostThreadMessage(uint thread, int message, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern UIntPtr SetTimer(IntPtr hwnd, UIntPtr id, uint interval, IntPtr callback);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out Point point);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandle(string name);
  [DllImport("Magnification.dll")] static extern bool MagInitialize();
  [DllImport("Magnification.dll")] static extern bool MagShowSystemCursor(bool show);

  static readonly Dictionary<string, string> Names = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
  static StreamWriter Output;

  public static void Run() {
    UsePhysicalPixels();
    var json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
    Output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
    WatchInput();
    string line;
    while ((line = Console.In.ReadLine()) != null) {
      var request = json.Deserialize<Dictionary<string, object>>(line);
      var reply = new Dictionary<string, object> { { "id", request["id"] } };
      try {
        reply["result"] = Dispatch((string)request["op"], request);
      } catch (Exception error) {
        reply["error"] = error.Message;
      }
      Send(json.Serialize(reply));
    }
    PostThreadMessage(inputThread, ShowPointer, IntPtr.Zero, IntPtr.Zero);
    PostThreadMessage(inputThread, QuitMessage, IntPtr.Zero, IntPtr.Zero);
    watcher.Join(200);
  }

  static void Send(string line) { lock (Output) Output.WriteLine(line); }

  static object Dispatch(string op, Dictionary<string, object> request) {
    switch (op) {
      case "identify": return Identify((IEnumerable)request["hwnds"]);
      case "describe": return NameOf((string)request["path"], null);
      case "observe": return Observe(Handle(request["hwnd"]), (bool)request["popups"], (bool)request["focus"], Convert.ToInt32(request["maxDimension"]));
      case "check": return Check(Handle(request["hwnd"]), (IEnumerable)request["points"]);
      case "act": return OnAutomationThread(() => { Act(request); return true; }, 8000, true);
      case "hidePointer": PostThreadMessage(inputThread, HidePointer, IntPtr.Zero, IntPtr.Zero); return true;
      case "userInputs": return UserInputs((bool)request["injecting"]);
      default: throw new ArgumentException("unknown op " + op);
    }
  }

  static void UsePhysicalPixels() { SetThreadDpiAwarenessContext(new IntPtr(-4)); }

  static IntPtr Handle(object value) { return new IntPtr(Convert.ToInt64(value)); }

  const int KeyboardHook = 13, MouseHook = 14, Injected = 0x10, MouseInjected = 0x1, AltDown = 0x20, KeyUp = 0x80;
  const int EscapeKey = 0x1B, QuitMessage = 0x12, TimerMessage = 0x113, HidePointer = 0x8001, ShowPointer = 0x8002;
  const uint PointerCheckMs = 250;

  static readonly HookProc OnKey = KeyHook, OnMouse = PointerHook;
  static uint inputThread;
  static Thread watcher;
  static int userInputs, mouseEvents, checkedEvents;
  static volatile bool injecting, pointerHidden;
  static Point checkedPosition;

  static void WatchInput() {
    var ready = new ManualResetEvent(false);
    watcher = new Thread(() => {
      UsePhysicalPixels();
      inputThread = GetCurrentThreadId();
      var module = GetModuleHandle(null);
      SetWindowsHookEx(KeyboardHook, OnKey, module, 0);
      var watchesMouse = SetWindowsHookEx(MouseHook, OnMouse, module, 0) != IntPtr.Zero;
      var canHide = watchesMouse && MagInitialize();
      SetTimer(IntPtr.Zero, UIntPtr.Zero, PointerCheckMs, IntPtr.Zero);
      ready.Set();
      Message message;
      while (GetMessage(out message, IntPtr.Zero, 0, 0) > 0) {
        if (message.Id == HidePointer && canHide && !pointerHidden) {
          MarkPointer();
          pointerHidden = MagShowSystemCursor(false);
        } else if (pointerHidden && (message.Id == ShowPointer || (message.Id == TimerMessage && MovedUnseen()))) {
          MagShowSystemCursor(true);
          pointerHidden = false;
          // The pointer is painted again only when its position is set.
          Point position;
          if (GetCursorPos(out position)) SetCursorPos(position.X, position.Y);
        }
      }
    }) { IsBackground = true, Priority = ThreadPriority.Highest };
    watcher.Start();
    ready.WaitOne();
  }

  static int UserInputs(bool sending) {
    if (injecting && !sending) MarkPointer();
    injecting = sending;
    return Thread.VolatileRead(ref userInputs);
  }

  static void MarkPointer() {
    GetCursorPos(out checkedPosition);
    checkedEvents = mouseEvents;
  }

  // The hook sees nothing while a window with higher privileges is in front, so the position is checked too.
  static bool MovedUnseen() {
    if (!pointerHidden || injecting) return false;
    var position = checkedPosition;
    var events = checkedEvents;
    MarkPointer();
    return events == checkedEvents && (position.X != checkedPosition.X || position.Y != checkedPosition.Y);
  }

  static IntPtr KeyHook(int code, IntPtr message, IntPtr data) {
    if (code >= 0) {
      var key = (KeyEvent)Marshal.PtrToStructure(data, typeof(KeyEvent));
      var sent = (key.Flags & Injected) != 0;
      if ((key.Flags & KeyUp) == 0 && !(sent && injecting)) Interlocked.Increment(ref userInputs);
      // Keys held by a running action must not hide the user's Escape.
      if (key.Key == EscapeKey && !sent && (injecting || !ModifierHeld(key.Flags))) {
        PostThreadMessage(inputThread, ShowPointer, IntPtr.Zero, IntPtr.Zero);
        // Writing here would hold up the user's keyboard while the pipe is full.
        if ((key.Flags & KeyUp) == 0) ThreadPool.QueueUserWorkItem(_ => Send("{\"event\":\"escape\"}"));
        return new IntPtr(1);
      }
    }
    return CallNextHookEx(IntPtr.Zero, code, message, data);
  }

  static bool ModifierHeld(int flags) {
    if ((flags & AltDown) != 0) return true;
    foreach (var key in new[] { 0x10, 0x11, 0x5B, 0x5C }) if (GetAsyncKeyState(key) < 0) return true;
    return false;
  }

  static IntPtr PointerHook(int code, IntPtr message, IntPtr data) {
    if (code >= 0) {
      var mouse = (MouseEvent)Marshal.PtrToStructure(data, typeof(MouseEvent));
      mouseEvents++;
      if (!(injecting && (mouse.Flags & MouseInjected) != 0)) {
        Interlocked.Increment(ref userInputs);
        if (pointerHidden) PostThreadMessage(inputThread, ShowPointer, IntPtr.Zero, IntPtr.Zero);
      }
    }
    return CallNextHookEx(IntPtr.Zero, code, message, data);
  }

  static object Identify(IEnumerable hwnds) {
    var rows = new List<object>();
    foreach (var value in hwnds) {
      var hwnd = Handle(value);
      uint windowPid;
      GetWindowThreadProcessId(hwnd, out windowPid);
      if (windowPid == 0) continue;
      var pid = windowPid;
      var exe = ImagePath(pid);
      string aumid = null;
      if (IsFrameHost(exe)) {
        uint thread;
        var core = CoreWindow(hwnd);
        pid = 0;
        if (core != IntPtr.Zero) thread = GetWindowThreadProcessId(core, out pid);
        exe = pid == 0 ? null : ImagePath(pid);
      }
      if (pid != 0) aumid = Aumid(pid);
      rows.Add(new Dictionary<string, object> {
        { "hwnd", hwnd.ToInt64() }, { "windowPid", windowPid }, { "exePath", exe }, { "aumid", aumid }, { "displayName", NameOf(exe, aumid) }
      });
    }
    return rows;
  }

  static bool IsFrameHost(string exe) {
    return exe != null && exe.EndsWith("\\ApplicationFrameHost.exe", StringComparison.OrdinalIgnoreCase);
  }

  static IntPtr CoreWindow(IntPtr frame) {
    var core = IntPtr.Zero;
    EnumChildWindows(frame, (child, l) => {
      if (ClassOf(child) != "Windows.UI.Core.CoreWindow") return true;
      core = child;
      return false;
    }, IntPtr.Zero);
    return core;
  }

  static string NameOf(string exe, string aumid) {
    var key = aumid ?? exe;
    if (key == null) return null;
    string name;
    if (Names.TryGetValue(key, out name)) return name;
    try {
      if (aumid != null) {
        var iid = typeof(IShellItem).GUID;
        IShellItem item;
        SHCreateItemFromParsingName("shell:AppsFolder\\" + aumid, IntPtr.Zero, ref iid, out item);
        item.GetDisplayName(0, out name);
      } else {
        var info = FileVersionInfo.GetVersionInfo(exe);
        name = String.IsNullOrEmpty(info.FileDescription) || info.FileDescription == "Electron" ? info.ProductName : info.FileDescription;
      }
    } catch { name = null; }
    Names[key] = name;
    return name;
  }

  static string ImagePath(uint pid) {
    return WithProcess(pid, process => {
      var buffer = new StringBuilder(1024);
      var size = (uint)buffer.Capacity;
      return QueryFullProcessImageName(process, 0, buffer, ref size) ? buffer.ToString() : null;
    });
  }

  static string Aumid(uint pid) {
    return WithProcess(pid, process => {
      uint length = 512;
      var buffer = new StringBuilder((int)length);
      return GetApplicationUserModelId(process, ref length, buffer) == 0 ? buffer.ToString() : null;
    });
  }

  static string WithProcess(uint pid, Func<IntPtr, string> read) {
    var process = OpenProcess(QueryLimited, false, pid);
    if (process == IntPtr.Zero) return null;
    try { return read(process); } finally { CloseHandle(process); }
  }

  static string ClassOf(IntPtr hwnd) {
    var buffer = new StringBuilder(256);
    GetClassName(hwnd, buffer, buffer.Capacity);
    return buffer.ToString();
  }

  static string TitleOf(IntPtr hwnd) {
    var buffer = new StringBuilder(256);
    GetWindowText(hwnd, buffer, buffer.Capacity);
    return buffer.ToString();
  }

  static object BoundsOf(IntPtr hwnd) {
    Rect rect;
    if (!IsWindow(hwnd) || !IsWindowVisible(hwnd)) return null;
    if (DwmGetWindowAttribute(hwnd, 9, out rect, 16) != 0 && !GetWindowRect(hwnd, out rect)) return null;
    return BoundsOf(rect);
  }

  static object BoundsOf(Rect rect) {
    return new Dictionary<string, object> {
      { "x", rect.Left }, { "y", rect.Top }, { "width", rect.Right - rect.Left }, { "height", rect.Bottom - rect.Top }
    };
  }

  static HashSet<uint> ThreadsOf(IntPtr hwnd) {
    uint pid;
    var threads = new HashSet<uint> { GetWindowThreadProcessId(hwnd, out pid) };
    var core = CoreWindow(hwnd);
    if (core != IntPtr.Zero) threads.Add(GetWindowThreadProcessId(core, out pid));
    return threads;
  }

  static bool IsTransient(IntPtr hwnd) {
    if ((GetWindowLong(hwnd, -16) & WsCaption) == WsCaption) return false;
    return (GetWindowLong(hwnd, -20) & (WsExTopmost | WsExToolWindow | WsExNoActivate)) != 0;
  }

  static bool IsDecoration(IntPtr hwnd) {
    var name = ClassOf(hwnd);
    return (GetWindowLong(hwnd, -20) & WsExTransparent) != 0 || name == "SysShadow" || name == "tooltips_class32";
  }

  static bool BelongsTo(IntPtr hwnd, IntPtr target, HashSet<uint> threads) {
    uint pid;
    if (threads.Contains(GetWindowThreadProcessId(hwnd, out pid))) return true;
    for (var owner = GetWindow(hwnd, 4); owner != IntPtr.Zero; owner = GetWindow(owner, 4)) if (owner == target) return true;
    return false;
  }

  static List<IntPtr> PopupsOf(IntPtr target) {
    var threads = ThreadsOf(target);
    var popups = new List<IntPtr>();
    EnumWindows((hwnd, l) => {
      if (hwnd == target) return true;
      int cloaked;
      Rect rect;
      if (!IsWindowVisible(hwnd) || !IsTransient(hwnd) || IsDecoration(hwnd) || !BelongsTo(hwnd, target, threads)) return true;
      if (DwmGetWindowAttribute(hwnd, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
      if (!GetWindowRect(hwnd, out rect) || rect.Right - rect.Left < 8 || rect.Bottom - rect.Top < 8) return true;
      popups.Add(hwnd);
      return popups.Count < MaxPopups;
    }, IntPtr.Zero);
    return popups;
  }

  static object Check(IntPtr hwnd, IEnumerable points) {
    var threads = ThreadsOf(hwnd);
    var covers = new List<object>();
    foreach (Dictionary<string, object> point in points) {
      var surface = point.ContainsKey("surface") && point["surface"] != null ? Handle(point["surface"]) : hwnd;
      var at = new Point { X = Convert.ToInt32(point["x"]), Y = Convert.ToInt32(point["y"]) };
      var top = GetAncestor(WindowFromPoint(at), 2);
      if (top == IntPtr.Zero || top == surface || IsDecoration(top)) { covers.Add(null); continue; }
      uint pid;
      GetWindowThreadProcessId(top, out pid);
      covers.Add(new Dictionary<string, object> {
        { "title", TitleOf(top) }, { "app", NameOf(ImagePath(pid), null) }, { "popup", IsTransient(top) && BelongsTo(top, hwnd, threads) }
      });
    }
    var surfaces = new List<object>();
    foreach (Dictionary<string, object> point in points) {
      surfaces.Add(BoundsOf(point.ContainsKey("surface") && point["surface"] != null ? Handle(point["surface"]) : hwnd));
    }
    return new Dictionary<string, object> {
      { "foreground", GetAncestor(GetForegroundWindow(), 3) == hwnd }, { "covers", covers }, { "bounds", surfaces }
    };
  }

  static object Observe(IntPtr hwnd, bool popups, bool focus, int maxDimension) {
    var images = new List<object>();
    if (popups) {
      foreach (var popup in PopupsOf(hwnd)) {
        var image = Capture(popup, maxDimension);
        if (image != null) images.Add(image);
      }
    }
    return new Dictionary<string, object> {
      { "bounds", BoundsOf(hwnd) }, { "popups", images },
      { "focus", focus ? OnAutomationThread(() => Focus(hwnd), FocusTimeoutMs, false) : null }
    };
  }

  static object Capture(IntPtr hwnd, int maxDimension) {
    Rect rect;
    if (!GetWindowRect(hwnd, out rect)) return null;
    int width = rect.Right - rect.Left, height = rect.Bottom - rect.Top;
    if (width <= 0 || height <= 0) return null;
    using (var full = new Bitmap(width, height, PixelFormat.Format32bppRgb)) {
      using (var graphics = Graphics.FromImage(full)) {
        var hdc = graphics.GetHdc();
        bool printed;
        try { printed = PrintWindow(hwnd, hdc, 2); } finally { graphics.ReleaseHdc(hdc); }
        if (!printed) return null;
      }
      var scale = Math.Min(1.0, maxDimension / (double)Math.Max(width, height));
      int shotWidth = Math.Max(1, (int)Math.Round(width * scale)), shotHeight = Math.Max(1, (int)Math.Round(height * scale));
      using (var shot = scale < 1 ? Resize(full, shotWidth, shotHeight) : (Bitmap)full.Clone())
      using (var stream = new MemoryStream()) {
        shot.Save(stream, ImageFormat.Png);
        return new Dictionary<string, object> {
          { "hwnd", hwnd.ToInt64() }, { "bounds", BoundsOf(hwnd) }, { "x", rect.Left }, { "y", rect.Top },
          { "scale", width / (double)shotWidth }, { "width", shotWidth }, { "height", shotHeight },
          { "png", Convert.ToBase64String(stream.ToArray()) }
        };
      }
    }
  }

  static Bitmap Resize(Bitmap source, int width, int height) {
    var resized = new Bitmap(width, height, PixelFormat.Format32bppRgb);
    using (var graphics = Graphics.FromImage(resized)) {
      graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
      graphics.DrawImage(source, 0, 0, width, height);
    }
    return resized;
  }

  static object OnAutomationThread(Func<object> run, int timeoutMs, bool required) {
    object result = null;
    Exception failure = null;
    var thread = new Thread(() => {
      UsePhysicalPixels();
      try { result = run(); } catch (Exception error) { failure = error; }
    }) { IsBackground = true };
    thread.SetApartmentState(ApartmentState.MTA);
    thread.Start();
    var finished = thread.Join(timeoutMs);
    if (!required) return finished && failure == null ? result : null;
    if (!finished) throw new TimeoutException("timeout: the application did not answer; the effect is unknown, observe the window before retrying.");
    if (failure != null) throw failure;
    return result;
  }

  static object Focus(IntPtr hwnd) {
    var automation = NewAutomation();
    var element = FocusedElement(automation, hwnd);
    if (element == null) return null;
    var frame = FrameOf(element, false);
    var focus = new Dictionary<string, object> { { "role", RoleOf(element, false) }, { "name", Clip(NameOf(element, false), MaxValue) } };
    if (frame != null) focus["frame"] = new Dictionary<string, object> { { "x", frame[0] }, { "y", frame[1] }, { "w", frame[2] }, { "h", frame[3] } };
    if (element.GetCurrentPropertyValue(IsPasswordProperty) as bool? == true) return focus;
    focus["value"] = Clip(element.GetCurrentPropertyValue(ValueProperty) as string, MaxValue);
    for (var source = element; source != null; source = automation.ControlViewWalker().GetParentElement(source)) {
      var pattern = source.GetCurrentPattern(TextPatternId) as IUIAutomationTextPattern;
      if (pattern != null) {
        var ranges = pattern.GetSelection();
        var text = new StringBuilder();
        for (var i = 0; ranges != null && i < ranges.Length(); i++) text.Append(ranges.GetElement(i).GetText(MaxSelection));
        focus["selectedText"] = Clip(text.ToString(), MaxSelection);
        break;
      }
      if (HandleOf(source) == hwnd) break;
    }
    if (!focus.ContainsKey("selectedText")) focus["selectedText"] = EditSelection(HandleOf(element));
    return focus;
  }

  // Only the foreground window has the system focus, so a window behind it reports its own thread's focus.
  static IUIAutomationElement FocusedElement(IUIAutomation automation, IntPtr hwnd) {
    if (GetAncestor(GetForegroundWindow(), 3) == hwnd) {
      var focused = automation.GetFocusedElement();
      return focused != null && IsInside(automation, focused, hwnd) ? focused : null;
    }
    uint pid;
    var info = new GuiThreadInfo { Size = Marshal.SizeOf(typeof(GuiThreadInfo)) };
    if (!GetGUIThreadInfo(GetWindowThreadProcessId(hwnd, out pid), ref info) || info.Focus == IntPtr.Zero || info.Focus == hwnd) return null;
    return GetAncestor(info.Focus, 2) == hwnd ? automation.ElementFromHandle(info.Focus) : null;
  }

  // Classic edit controls hosted by older frameworks have no text pattern but still answer the edit messages.
  static string EditSelection(IntPtr edit) {
    if (edit == IntPtr.Zero || !System.Text.RegularExpressions.Regex.IsMatch(ClassOf(edit), @"(^|\.)edit(\.|$)", System.Text.RegularExpressions.RegexOptions.IgnoreCase)) return null;
    int start = 0, end = 0;
    IntPtr length;
    if (SendMessageTimeout(edit, 0xB0, ref start, ref end, 2, 300, out length) == IntPtr.Zero || end <= start) return null;
    if (SendMessageTimeout(edit, 0xE, IntPtr.Zero, null, 2, 300, out length) == IntPtr.Zero) return null;
    var text = new StringBuilder(length.ToInt32() + 1);
    if (SendMessageTimeout(edit, 0xD, new IntPtr(text.Capacity), text, 2, 300, out length) == IntPtr.Zero || end > text.Length) return null;
    return Clip(text.ToString(start, end - start), MaxSelection);
  }

  static bool IsInside(IUIAutomation automation, IUIAutomationElement element, IntPtr hwnd) {
    var popups = PopupsOf(hwnd);
    for (var current = element; current != null; current = automation.RawViewWalker().GetParentElement(current)) {
      var handle = HandleOf(current);
      if (handle == IntPtr.Zero) continue;
      var root = GetAncestor(handle, 2);
      return root == hwnd || popups.Contains(root);
    }
    return false;
  }

  static void Act(Dictionary<string, object> request) {
    var action = (string)request["action"];
    var element = Find(Handle(request["hwnd"]), (string)request["role"], (string)request["name"], (Dictionary<string, object>)request["frame"], PatternOf(action));
    var pattern = element.GetCurrentPattern(PatternOf(action));
    if (pattern == null) throw new InvalidOperationException("action_unavailable: this element does not support " + action + ".");
    switch (action) {
      case "invoke": ((IUIAutomationInvokePattern)pattern).Invoke(); break;
      case "expand": ((IUIAutomationExpandCollapsePattern)pattern).Expand(); break;
      case "collapse": ((IUIAutomationExpandCollapsePattern)pattern).Collapse(); break;
      case "toggle": ((IUIAutomationTogglePattern)pattern).Toggle(); break;
      case "select": ((IUIAutomationSelectionItemPattern)pattern).Select(); break;
      case "scroll_into_view": ((IUIAutomationScrollItemPattern)pattern).ScrollIntoView(); break;
      case "scroll_up": ((IUIAutomationScrollPattern)pattern).Scroll(ScrollNone, ScrollBack); break;
      case "scroll_down": ((IUIAutomationScrollPattern)pattern).Scroll(ScrollNone, ScrollForward); break;
      case "scroll_left": ((IUIAutomationScrollPattern)pattern).Scroll(ScrollBack, ScrollNone); break;
      case "scroll_right": ((IUIAutomationScrollPattern)pattern).Scroll(ScrollForward, ScrollNone); break;
    }
  }

  static int PatternOf(string action) {
    switch (action) {
      case "invoke": return 10000;
      case "expand":
      case "collapse": return 10005;
      case "toggle": return 10015;
      case "select": return 10010;
      case "scroll_into_view": return 10017;
      default: return 10004;
    }
  }

  // The driver keeps its element handles to itself, so the element is found again by what the observation reported.
  static IUIAutomationElement Find(IntPtr hwnd, string role, string name, Dictionary<string, object> frame, int pattern) {
    var automation = NewAutomation();
    var cache = automation.CreateCacheRequest();
    cache.AddProperty(NameProperty);
    cache.AddProperty(ControlTypeProperty);
    cache.AddProperty(BoundsProperty);
    cache.SetTreeFilter(automation.RawViewCondition());
    var all = automation.ElementFromHandle(hwnd).FindAllBuildCache(SubtreeScope, automation.CreateTrueCondition(), cache);
    IUIAutomationElement best = null;
    var bestScore = 0;
    for (var i = 0; i < all.Length(); i++) {
      var element = all.GetElement(i);
      var actual = FrameOf(element, true);
      if (actual == null || !Near(actual[0], frame["x"]) || !Near(actual[1], frame["y"]) || !Near(actual[2], frame["w"]) || !Near(actual[3], frame["h"])) continue;
      // A list that scrolled has another row at the same place, so the position alone never identifies an element.
      var sameRole = RoleOf(element, true) == role;
      var actualName = (NameOf(element, true) ?? "").Trim();
      if (actualName != (name ?? "").Trim() && !(sameRole && actualName.Length == 0)) continue;
      var score = 1 + (sameRole ? 1 : 0) + (element.GetCurrentPattern(pattern) != null ? 2 : 0);
      if (score <= bestScore) continue;
      best = element;
      bestScore = score;
    }
    if (best == null) throw new InvalidOperationException("window_changed: the element is no longer where the latest observation saw it. Observe the window again.");
    return best;
  }

  static bool Near(double value, object expected) { return Math.Abs(value - Convert.ToDouble(expected)) <= 2; }

  static string Clip(string text, int max) { return text == null || text.Length <= max ? text : text.Substring(0, max); }

  static object Read(IUIAutomationElement element, int property, bool cached) {
    return cached ? element.GetCachedPropertyValue(property) : element.GetCurrentPropertyValue(property);
  }

  static string NameOf(IUIAutomationElement element, bool cached) { return Read(element, NameProperty, cached) as string; }

  static string RoleOf(IUIAutomationElement element, bool cached) {
    var index = (Read(element, ControlTypeProperty, cached) as int? ?? 0) - 50000;
    return index >= 0 && index < Roles.Length ? Roles[index] : "Custom";
  }

  static double[] FrameOf(IUIAutomationElement element, bool cached) {
    var frame = Read(element, BoundsProperty, cached) as double[];
    return frame != null && frame.Length == 4 && frame[2] > 0 && frame[3] > 0 ? frame : null;
  }

  static IntPtr HandleOf(IUIAutomationElement element) {
    return new IntPtr(element.GetCurrentPropertyValue(WindowHandleProperty) as int? ?? 0);
  }

  static IUIAutomation NewAutomation() {
    return (IUIAutomation)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("ff48dba4-60ef-4201-aa87-54103eef594e")));
  }

  const int BoundsProperty = 30001, ControlTypeProperty = 30003, NameProperty = 30005, IsPasswordProperty = 30019, WindowHandleProperty = 30020, ValueProperty = 30045;
  const int TextPatternId = 10014;
  const int SubtreeScope = 7;
  const int ScrollBack = 0, ScrollNone = 2, ScrollForward = 3;

  static readonly string[] Roles = {
    "Button", "Calendar", "CheckBox", "ComboBox", "Edit", "Hyperlink", "Image", "ListItem", "List", "Menu", "MenuBar", "MenuItem",
    "ProgressBar", "RadioButton", "ScrollBar", "Slider", "Spinner", "StatusBar", "Tab", "TabItem", "Text", "ToolBar", "ToolTip", "Tree",
    "TreeItem", "Custom", "Group", "Thumb", "DataGrid", "DataItem", "Document", "SplitButton", "Window", "Pane", "Header", "HeaderItem",
    "Table", "TitleBar", "Separator", "SemanticZoom", "AppBar"
  };
}

// The system interfaces up to the last member used here. Unused members only hold their place in the vtable.

[ComImport, Guid("30cbe57d-d9d0-452a-ab13-7ac5ac4825ee"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IUIAutomation {
  void CompareElements(); void CompareRuntimeIds(); void GetRootElement();
  IUIAutomationElement ElementFromHandle(IntPtr hwnd);
  void ElementFromPoint();
  IUIAutomationElement GetFocusedElement();
  void GetRootElementBuildCache(); void ElementFromHandleBuildCache(); void ElementFromPointBuildCache(); void GetFocusedElementBuildCache(); void CreateTreeWalker();
  IUIAutomationTreeWalker ControlViewWalker();
  void ContentViewWalker();
  IUIAutomationTreeWalker RawViewWalker();
  IUIAutomationCondition RawViewCondition();
  void ControlViewCondition(); void ContentViewCondition();
  IUIAutomationCacheRequest CreateCacheRequest();
  IUIAutomationCondition CreateTrueCondition();
}

[ComImport, Guid("d22108aa-8ac5-49a5-837b-37bbb3d7591e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IUIAutomationElement {
  void SetFocus(); void GetRuntimeId(); void FindFirst(); void FindAll(); void FindFirstBuildCache();
  IUIAutomationElementArray FindAllBuildCache(int scope, IUIAutomationCondition condition, IUIAutomationCacheRequest cache);
  void BuildUpdatedCache();
  object GetCurrentPropertyValue(int property);
  void GetCurrentPropertyValueEx();
  object GetCachedPropertyValue(int property);
  void GetCachedPropertyValueEx(); void GetCurrentPatternAs(); void GetCachedPatternAs();
  [return: MarshalAs(UnmanagedType.IUnknown)] object GetCurrentPattern(int pattern);
}

[ComImport, Guid("14314595-b4bc-4055-95f2-58f2e42c9855"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IUIAutomationElementArray { int Length(); IUIAutomationElement GetElement(int index); }

[ComImport, Guid("352ffba8-0973-437c-a61f-f64cafd81df9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IUIAutomationCondition { }

[ComImport, Guid("b32a92b5-bc25-4078-9c08-d7ee95c48e03"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IUIAutomationCacheRequest {
  void AddProperty(int property);
  void AddPattern(); void Clone(); void GetTreeScope(); void SetTreeScope(); void GetTreeFilter();
  void SetTreeFilter(IUIAutomationCondition filter);
}

[ComImport, Guid("4042c624-389c-4afc-a630-9df854a541fc"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IUIAutomationTreeWalker { IUIAutomationElement GetParentElement(IUIAutomationElement element); }

[ComImport, Guid("fb377fbe-8ea6-46d5-9c73-6499642d3059"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IUIAutomationInvokePattern { void Invoke(); }

[ComImport, Guid("619be086-1f4e-4ee4-bafa-210128738730"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IUIAutomationExpandCollapsePattern { void Expand(); void Collapse(); }

[ComImport, Guid("94cf8058-9b8d-4ab9-8bfd-4cd0a33c8c70"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IUIAutomationTogglePattern { void Toggle(); }

[ComImport, Guid("a8efa66a-0fda-421a-9194-38021f3578ea"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IUIAutomationSelectionItemPattern { void Select(); }

[ComImport, Guid("b488300f-d015-4f19-9c29-bb595e3645ef"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IUIAutomationScrollItemPattern { void ScrollIntoView(); }

[ComImport, Guid("88f4d42a-e881-459d-a77c-73bbbb7e02dc"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IUIAutomationScrollPattern { void Scroll(int horizontal, int vertical); }

[ComImport, Guid("32eba289-3583-42c9-9c59-3b6d9a1e9b6a"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IUIAutomationTextPattern { void RangeFromPoint(); void RangeFromChild(); IUIAutomationTextRangeArray GetSelection(); }

[ComImport, Guid("ce4ae76a-e717-4c98-81ea-47371d028eb6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IUIAutomationTextRangeArray { int Length(); IUIAutomationTextRange GetElement(int index); }

[ComImport, Guid("a543cc6a-f4ae-494b-8239-c814481187a8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IUIAutomationTextRange {
  void Clone(); void Compare(); void CompareEndpoints(); void ExpandToEnclosingUnit(); void FindAttribute(); void FindText();
  void GetAttributeValue(); void GetBoundingRectangles(); void GetEnclosingElement();
  [return: MarshalAs(UnmanagedType.BStr)] string GetText(int max);
}
