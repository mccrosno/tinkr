// Windows only: make sure the sidecar (and the Claude CLI it starts) die with the app, even if the app crashes (port of
// `add_to_kill_on_exit_job` in src-tauri/src/sidecar.rs). A Job Object with "kill on job close" is closed by the OS when this process
// ends. Not run on any other system, and not tested on Windows yet (docs/electron-migration.md).
const koffi = require('koffi')
const kernel32 = koffi.load('kernel32.dll')
const CreateJobObjectW = kernel32.func('intptr_t CreateJobObjectW(void *attributes, void *name)')
const SetInformationJobObject = kernel32.func('int SetInformationJobObject(intptr_t job, int infoClass, void *info, uint32 length)')
const OpenProcess = kernel32.func('intptr_t OpenProcess(uint32 access, int inherit, uint32 pid)')
const AssignProcessToJobObject = kernel32.func('int AssignProcessToJobObject(intptr_t job, intptr_t process)')
const CloseHandle = kernel32.func('int CloseHandle(intptr_t handle)')

const JobObjectExtendedLimitInformation = 9
const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000
const PROCESS_SET_QUOTA = 0x0100, PROCESS_TERMINATE = 0x0001
const EXTENDED_LIMIT_SIZE = 144 // JOBOBJECT_EXTENDED_LIMIT_INFORMATION on 64-bit Windows; `LimitFlags` is the u32 at byte 16

let job = null // kept for the life of the process: closing it is what kills the members

/** Puts the process `pid` in the job; returns an error message, or null. */
function adopt(pid) {
  try {
    if (job === null) {
      job = CreateJobObjectW(null, null)
      if (!job) { job = null; return 'could not create job object' }
      const info = Buffer.alloc(EXTENDED_LIMIT_SIZE)
      info.writeUInt32LE(JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, 16)
      if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, info, EXTENDED_LIMIT_SIZE)) { job = null; return 'could not set job limits' }
    }
    const process = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid)
    if (!process) return 'could not open the sidecar process'
    const ok = AssignProcessToJobObject(job, process)
    CloseHandle(process)
    return ok ? null : 'could not add sidecar to job object'
  } catch (e) { return String(e && e.message ? e.message : e) }
}
/**
 * A Job Object of its own for a spawned program (src/programJobs.cjs): everything the program starts joins it, `close()` ends them
 * all at once, and `letGo()` closes it without ending anything (the program ended by itself). Null if it could not be made.
 */
function create(pid) {
  try {
    const handle = CreateJobObjectW(null, null)
    if (!handle) return null
    const info = Buffer.alloc(EXTENDED_LIMIT_SIZE)
    info.writeUInt32LE(JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, 16)
    if (!SetInformationJobObject(handle, JobObjectExtendedLimitInformation, info, EXTENDED_LIMIT_SIZE)) { CloseHandle(handle); return null }
    const process = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid)
    if (!process) { CloseHandle(handle); return null }
    const ok = AssignProcessToJobObject(handle, process)
    CloseHandle(process)
    if (!ok) { CloseHandle(handle); return null }
    return {
      close() { CloseHandle(handle) },
      letGo() { SetInformationJobObject(handle, JobObjectExtendedLimitInformation, Buffer.alloc(EXTENDED_LIMIT_SIZE), EXTENDED_LIMIT_SIZE); CloseHandle(handle) },
    }
  } catch { return null }
}

module.exports = { adopt, create }
