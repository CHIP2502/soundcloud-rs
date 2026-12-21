use crate::rpc::UiWindowCmd;
use std::thread;
use tao::event_loop::EventLoopProxy;

#[cfg(windows)]
#[link(name = "kernel32", kind = "raw-dylib")]
extern "system" {
    fn CreateMutexW(
        lp_mutex_attributes: *const std::ffi::c_void,
        b_initial_owner: i32,
        lp_name: *const u16,
    ) -> isize;
    fn CreateEventW(
        lp_event_attributes: *const std::ffi::c_void,
        b_manual_reset: i32,
        b_initial_state: i32,
        lp_name: *const u16,
    ) -> isize;
    fn OpenEventW(dw_desired_access: u32, b_inherit_handle: i32, lp_name: *const u16) -> isize;
    fn SetEvent(h_event: isize) -> i32;
    fn WaitForSingleObject(h_handle: isize, dw_milliseconds: u32) -> u32;
    fn CloseHandle(h_object: isize) -> i32;
    fn GetLastError() -> u32;
}

#[cfg(windows)]
#[link(name = "user32", kind = "raw-dylib")]
extern "system" {
    fn AllowSetForegroundWindow(dw_process_id: u32) -> i32;
}

const ERROR_ALREADY_EXISTS: u32 = 183;
const EVENT_MODIFY_STATE: u32 = 0x0002;
const INFINITE_WAIT: u32 = 0xFFFF_FFFF;
const ASFW_ANY: u32 = 0xFFFF_FFFF;

pub struct SingleInstanceGuard {
    #[cfg(windows)]
    mutex_handle: isize,
    #[cfg(windows)]
    event_handle: isize,
}

impl Drop for SingleInstanceGuard {
    fn drop(&mut self) {
        #[cfg(windows)]
        unsafe {
            if self.event_handle != 0 {
                let _ = CloseHandle(self.event_handle);
            }
            if self.mutex_handle != 0 {
                let _ = CloseHandle(self.mutex_handle);
            }
        }
    }
}

#[cfg(windows)]
fn wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Checks if a primary `SoundCloud RS` instance is already running under this Windows user.
/// - If already running: grants foreground permission, signals the existing instance to restore its window, and returns `None`.
/// - If primary: holds the kernel mutex and returns `Some(SingleInstanceGuard)`.
pub fn acquire_or_signal_existing() -> Option<SingleInstanceGuard> {
    #[cfg(windows)]
    unsafe {
        let mutex_name = wide_null("Local\\SoundCloudRS_PrimaryInstance_v1");
        let event_name = wide_null("Local\\SoundCloudRS_ActivateEvent_v1");

        let mtx = CreateMutexW(std::ptr::null(), 0, mutex_name.as_ptr());
        if mtx == 0 {
            return Some(SingleInstanceGuard {
                mutex_handle: 0,
                event_handle: 0,
            });
        }

        if GetLastError() == ERROR_ALREADY_EXISTS {
            let _ = AllowSetForegroundWindow(ASFW_ANY);
            let ev = OpenEventW(EVENT_MODIFY_STATE, 0, event_name.as_ptr());
            if ev != 0 {
                let _ = SetEvent(ev);
                let _ = CloseHandle(ev);
            }
            let _ = CloseHandle(mtx);
            return None;
        }

        let ev = CreateEventW(std::ptr::null(), 0, 0, event_name.as_ptr());
        Some(SingleInstanceGuard {
            mutex_handle: mtx,
            event_handle: ev,
        })
    }

    #[cfg(not(windows))]
    Some(SingleInstanceGuard {})
}

impl SingleInstanceGuard {
    pub fn spawn_wakeup_listener(&self, proxy: EventLoopProxy<UiWindowCmd>) {
        #[cfg(windows)]
        {
            let ev = self.event_handle;
            if ev == 0 {
                return;
            }
            let _ = thread::Builder::new()
                .name("sc-single-instance-wake".into())
                .spawn(move || unsafe {
                    loop {
                        let res = WaitForSingleObject(ev, INFINITE_WAIT);
                        if res != 0 {
                            break;
                        }
                        if proxy.send_event(UiWindowCmd::OpenMainFromTray).is_err() {
                            break;
                        }
                    }
                });
        }
        #[cfg(not(windows))]
        let _ = proxy;
    }
}
